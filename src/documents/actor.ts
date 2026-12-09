import {
  ATTRIBUTE_KEYS,
  matchesActorRef,
  type Alignment,
  type AttributeKey,
  type Standing,
} from "../data/constants.js";
import {
  buildEnterTemptationPublicLog,
  recordSheetChange,
  type RecordChangeOptions,
} from "../logging/change-log.js";
import type { LogCategory } from "../logging/settings.js";
import {
  computeAttributeRating,
  getActionCaps,
  getAttributeDisplayName,
  mapTraditionAttributes,
  type ActionPipCaps,
} from "../logic/attributes.js";
import { computeCarriedLoad, computeLifestyleRating } from "../logic/rolls.js";
import { computeStressChange } from "../logic/stress.js";
import { makeSupplyCarryKey } from "../logic/supply.js";
import { getCharacterSystem, getClockSystem, getCrewSystem } from "../types/system.js";
import { GRANT_CONTACT_OBSERVER_QUERY } from "./actor-links.js";
import { queueEnterTemptationEvent, queueTraumaEvent } from "./events.js";

/**
 * Derived data computed on `character` Actors during `prepareDerivedData()`.
 */
export interface CharacterDerivedData {
  readonly actionCaps: ActionPipCaps;
  readonly carriedLoad: number;
  readonly lifestyle: number;
  readonly attributes: Record<
    AttributeKey,
    {
      readonly rating: number;
      readonly displayName: string;
    }
  >;
}

/**
 * Custom Actor document class for Disjunctus.
 *
 * Isolates Foundry `Document.update()` side effects while delegating
 * rules calculations to pure functions in `src/logic/`.
 */
export class DisjunctusActor extends Actor {
  declare derived?: CharacterDerivedData;

  override prepareDerivedData(): void {
    super.prepareDerivedData();
    if (this.type !== "character") return;

    const sys = getCharacterSystem(this);
    const actionCaps = getActionCaps(sys.forceSensitive, sys.actualized);
    const crewActor =
      sys.crewUuid.trim() && typeof game !== "undefined" && Array.isArray(game.actors?.contents)
        ? game.actors.contents.find(
            (a) => a.type === "crew" && matchesActorRef(sys.crewUuid, a),
          )
        : undefined;
    const armoryItems = crewActor ? crewActor.items.contents.filter((i) => i.type === "gear") : [];
    const supplyLoadItems: Array<{
      readonly supplyKey: string;
      readonly type: string;
      readonly system: Record<string, unknown>;
    }> = [];
    if (typeof game !== "undefined" && Array.isArray(game.actors?.contents)) {
      for (const clkRef of sys.clocks) {
        const clk = game.actors.contents.find(
          (a) => a.type === "clock" && matchesActorRef(clkRef, a),
        );
        if (!clk || getClockSystem(clk).category !== "supply") continue;
        for (const it of clk.items.contents) {
          if (it.type !== "gear") continue;
          supplyLoadItems.push({
            supplyKey: makeSupplyCarryKey(clk.uuid, it.id),
            type: it.type,
            system: it.system,
          });
        }
      }
    }
    const carriedLoad = computeCarriedLoad(
      this.items.contents,
      armoryItems,
      sys.load.carriedArmoryIds,
      supplyLoadItems,
      sys.load.carriedSupplyKeys,
    );
    const lifestyle = computeLifestyleRating(sys.stash);

    const derivedAttrs = {} as Record<AttributeKey, { rating: number; displayName: string }>;
    for (const key of ATTRIBUTE_KEYS) {
      const attr = sys.attributes[key];
      derivedAttrs[key] = {
        rating: computeAttributeRating(attr.actions, attr.bonus),
        displayName: getAttributeDisplayName(attr),
      };
    }

    this.derived = {
      actionCaps,
      carriedLoad,
      lifestyle,
      attributes: derivedAttrs,
    };
  }

  /**
   * Update a field on this Actor (or an embedded Item) and record an undoable
   * entry in the chat change log if the category is enabled.
   *
   * @param category - Change-log setting category.
   * @param label - Human-readable log description.
   * @param path - Dot-path on target Document.
   * @param nextValue - New value to write.
   * @param itemId - Optional embedded Item ID.
   */
  async updateLogged(
    category: LogCategory,
    label: string,
    path: string,
    nextValue: unknown,
    itemId?: string,
    options?: RecordChangeOptions,
  ): Promise<void> {
    const target = itemId ? this.items.get(itemId) : this;
    if (!target) return;
    const before = foundry.utils.getProperty(target, path);
    await target.update({ [path]: nextValue });
    await recordSheetChange(category, this, label, path, before, nextValue, itemId, options);
  }

  /**
   * Apply a Stress delta using Temptation reversal and Actualization rules.
   *
   * @param delta - Stress delta (positive adds Stress normally; negative clears it).
   */
  async adjustStress(delta: number): Promise<void> {
    if (this.type !== "character") return;
    const sys = getCharacterSystem(this);
    const currentVal = sys.stress.value;
    const maxVal = sys.stress.max;

    const result = computeStressChange(
      { value: currentVal, max: maxVal, tempted: sys.tempted, actualized: sys.actualized },
      delta,
    );

    if (!sys.forceSensitive && (result.triggeredTemptation || result.triggeredTrauma)) {
      await this.update({
        "system.stress.value": 0,
        "system.tempted": false,
      });
      await recordSheetChange(
        "stress",
        this,
        `Stress: ${currentVal} → 0 (Maxed)`,
        "system.stress.value",
        currentVal,
        0,
      );
      await queueTraumaEvent(this, "Stress overflow", false);
      return;
    }

    await this.update({
      "system.stress.value": result.nextValue,
      "system.tempted": result.nextTempted,
    });
    await recordSheetChange(
      "stress",
      this,
      `Stress: ${currentVal} → ${result.nextValue}`,
      "system.stress.value",
      currentVal,
      result.nextValue,
    );

    if (result.triggeredTemptation) {
      await recordSheetChange(
        "stress",
        this,
        "Tempted: No → Yes",
        "system.tempted",
        false,
        true,
        undefined,
        { publicLog: buildEnterTemptationPublicLog(this, "Max Stress") },
      );
      ui.notifications.warn(`${this.name} has entered Temptation!`);
      await queueEnterTemptationEvent(this);
    } else if (result.triggeredTrauma) {
      ui.notifications.error(`${this.name} suffered a Trauma from Stress overflow!`);
      await queueTraumaEvent(this, "Stress overflow", false);
    }
  }

  /**
   * Set Stress directly to a clicked segment value (`0..max`), logging it and
   * triggering Temptation or Trauma Events when hitting `max`.
   *
   * @param targetValue - Target Stress value.
   */
  async setStressValue(targetValue: number): Promise<void> {
    if (this.type !== "character") return;
    const sys = getCharacterSystem(this);
    const currentVal = sys.stress.value;
    const clamped = Math.max(0, Math.min(sys.stress.max, Math.round(targetValue)));

    if (!sys.tempted && currentVal < sys.stress.max && clamped >= sys.stress.max) {
      if (!sys.forceSensitive || sys.actualized) {
        await this.updateLogged(
          "stress",
          `Stress: ${currentVal} → 0 (Maxed)`,
          "system.stress.value",
          0,
        );
        await queueTraumaEvent(this, "Maxed Stress", false);
        return;
      }

      await this.update({
        "system.stress.value": clamped,
        "system.tempted": true,
      });
      await recordSheetChange(
        "stress",
        this,
        `Stress: ${currentVal} → ${clamped}`,
        "system.stress.value",
        currentVal,
        clamped,
      );
      await recordSheetChange(
        "stress",
        this,
        "Tempted: No → Yes",
        "system.tempted",
        false,
        true,
        undefined,
        { publicLog: buildEnterTemptationPublicLog(this, "Max Stress") },
      );
      await queueEnterTemptationEvent(this);
      return;
    }

    await this.updateLogged(
      "stress",
      `Stress: ${currentVal} → ${clamped}`,
      "system.stress.value",
      clamped,
    );
  }

  /**
   * Exit Temptation (e.g., when using the Force while Tempted) and clear Stress to 0
   * so the player can select a new Trauma condition.
   */
  async exitTemptationWithTrauma(): Promise<void> {
    if (this.type !== "character") return;

    await this.update({
      "system.tempted": false,
      "system.stress.value": 0,
    });

    await recordSheetChange(
      "stress",
      this,
      "Tempted: Yes → No",
      "system.tempted",
      true,
      false,
    );
    ui.notifications.warn(`${this.name} exited Temptation and suffers 1 Trauma — choose a condition.`);
  }

  /**
   * Apply a Heritage item's alignment to this character's Tradition Attribute labels.
   *
   * @param alignment - Heritage alignment (`"light" | "dark" | "gray"`).
   */
  async applyHeritageAlignment(alignment: Alignment): Promise<void> {
    if (this.type !== "character") return;
    const labels = mapTraditionAttributes(alignment);
    await this.update({
      "system.attributes.insight.traditionLabel": labels.insight,
      "system.attributes.prowess.traditionLabel": labels.prowess,
      "system.attributes.resolve.traditionLabel": labels.resolve,
    });
  }

  /**
   * Link a world `clock` Actor UUID to this Actor sheet if not already linked.
   *
   * @param clockUuid - Foundry UUID of a `clock` Actor.
   */
  async linkClock(clockUuid: string): Promise<void> {
    if (!["character", "npc", "faction", "zone", "crew"].includes(this.type)) return;
    const existing = Array.isArray(this.system.clocks)
      ? this.system.clocks.filter((u): u is string => typeof u === "string")
      : [];
    if (existing.includes(clockUuid)) return;
    const next = [...existing, clockUuid];
    if (this.type === "character") {
      await this.updateLogged("clocks", "Linked Clock", "system.clocks", next);
    } else {
      await this.update({ "system.clocks": next });
    }
  }

  /**
   * Unlink a world `clock` Actor UUID from this Actor sheet.
   *
   * @param clockUuid - Foundry UUID of a `clock` Actor.
   */
  async unlinkClock(clockUuid: string): Promise<void> {
    if (!["character", "npc", "faction", "zone", "crew"].includes(this.type)) return;
    const targetRef = { uuid: clockUuid, id: clockUuid.split(".").pop() ?? clockUuid };
    const existing = Array.isArray(this.system.clocks)
      ? this.system.clocks.filter((u): u is string => typeof u === "string")
      : [];
    const next = existing.filter((u) => !matchesActorRef(u, targetRef));
    if (next.length === existing.length) return;
    if (this.type === "character") {
      await this.updateLogged("clocks", "Unlinked Clock", "system.clocks", next);
    } else {
      await this.update({ "system.clocks": next });
    }
  }

  /**
   * Link an `npc` Actor UUID to this Character's or Crew's contacts list and ensure the NPC
   * has at least Observer (`2`) default ownership so all players can view contacts.
   *
   * @param actorUuid - Foundry UUID of an `npc` Actor.
   */
  async linkContact(actorUuid: string): Promise<void> {
    if (this.type !== "character" && this.type !== "crew") return;
    const targetRef = { uuid: actorUuid, id: actorUuid.split(".").pop() ?? actorUuid };
    const existing = this.type === "crew" ? getCrewSystem(this).contacts : getCharacterSystem(this).contacts;
    if (!existing.some((c) => matchesActorRef(c.actorUuid, targetRef))) {
      const next = [...existing, { actorUuid, standing: 0 as Standing }];
      if (this.type === "character") {
        await this.updateLogged("contacts", "Linked Contact", "system.contacts", next);
      } else {
        await this.update({ "system.contacts": next });
      }
    }

    const npcDoc = await fromUuid(actorUuid);
    if (npcDoc && "items" in npcDoc && npcDoc.type === "npc") {
      const currentDefault = npcDoc.ownership?.default ?? 0;
      if (currentDefault < 2) {
        if (npcDoc.isOwner || game.user?.isGM === true) {
          await npcDoc.update({ "ownership.default": 2 });
        } else if (game.users?.activeGM?.query) {
          try {
            await game.users.activeGM.query(GRANT_CONTACT_OBSERVER_QUERY, { uuid: npcDoc.uuid });
          } catch {
            // Silently ignore if GM query fails or is denied for a non-GM client.
          }
        }
      }
    }
  }

  /**
   * Remove a linked `npc` Actor UUID from this Character's or Crew's contacts list.
   *
   * @param actorUuid - Foundry UUID of an `npc` Actor.
   */
  async unlinkContact(actorUuid: string): Promise<void> {
    if (this.type !== "character" && this.type !== "crew") return;
    const targetRef = { uuid: actorUuid, id: actorUuid.split(".").pop() ?? actorUuid };
    const existing = this.type === "crew" ? getCrewSystem(this).contacts : getCharacterSystem(this).contacts;
    const next = existing.filter((c) => !matchesActorRef(c.actorUuid, targetRef));
    if (next.length === existing.length) return;
    if (this.type === "character") {
      await this.updateLogged("contacts", "Unlinked Contact", "system.contacts", next);
    } else {
      await this.update({ "system.contacts": next });
    }
  }

  /**
   * Update this Character's or Crew's standing (`-1 | 0 | 1`) toward a linked Contact.
   *
   * @param actorUuid - Contact `npc` Actor UUID.
   * @param standing - New standing (`-1 | 0 | 1`).
   */
  async setContactStanding(actorUuid: string, standing: Standing): Promise<void> {
    if (this.type !== "character" && this.type !== "crew") return;
    const targetRef = { uuid: actorUuid, id: actorUuid.split(".").pop() ?? actorUuid };
    const existing = this.type === "crew" ? getCrewSystem(this).contacts : getCharacterSystem(this).contacts;
    const next = existing.map((c) =>
      matchesActorRef(c.actorUuid, targetRef) ? { ...c, standing } : c,
    );
    if (this.type === "character") {
      await this.updateLogged("contacts", `Contact Standing → ${standing}`, "system.contacts", next);
    } else {
      await this.update({ "system.contacts": next });
    }
  }
}
