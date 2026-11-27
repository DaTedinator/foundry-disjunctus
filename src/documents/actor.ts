import {
  ATTRIBUTE_KEYS,
  matchesActorRef,
  type Alignment,
  type AttributeKey,
  type Standing,
} from "../data/constants.js";
import { recordSheetChange } from "../logging/change-log.js";
import type { LogCategory } from "../logging/settings.js";
import { GRANT_CONTACT_OBSERVER_QUERY } from "./actor-links.js";
import {
  computeAttributeRating,
  getActionCaps,
  getAttributeDisplayName,
  mapTraditionAttributes,
  type ActionPipCaps,
  type AttributeState,
} from "../logic/attributes.js";
import { computeCarriedLoad, computeLifestyleRating } from "../logic/rolls.js";
import { computeStressChange } from "../logic/stress.js";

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
 * Type guard checking whether an unknown value is a plain record.
 *
 * @param val - Candidate value.
 * @returns `true` if `val` is a non-null object.
 */
function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null;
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

    const sys = this.system;
    const forceSensitive = sys.forceSensitive === true;
    const actualized = sys.actualized === true;
    const actionCaps = getActionCaps(forceSensitive, actualized);
    const carriedLoad = computeCarriedLoad(this.items.contents);
    const stash = typeof sys.stash === "number" ? sys.stash : 0;
    const lifestyle = computeLifestyleRating(stash);

    const rawAttrs = isRecord(sys.attributes) ? sys.attributes : {};
    const derivedAttrs = {} as Record<AttributeKey, { rating: number; displayName: string }>;

    for (const key of ATTRIBUTE_KEYS) {
      const attr = rawAttrs[key] as AttributeState | undefined;
      if (attr && isRecord(attr.actions)) {
        const bonus = typeof attr.bonus === "number" ? attr.bonus : 0;
        derivedAttrs[key] = {
          rating: computeAttributeRating(attr.actions, bonus),
          displayName: getAttributeDisplayName(attr),
        };
      } else {
        derivedAttrs[key] = {
          rating: 0,
          displayName: key.charAt(0).toUpperCase() + key.slice(1),
        };
      }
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
  ): Promise<void> {
    const target = itemId ? this.items.get(itemId) : this;
    if (!target) return;
    const before = foundry.utils.getProperty(target, path);
    await target.update({ [path]: nextValue });
    await recordSheetChange(category, this, label, path, before, nextValue, itemId);
  }

  /**
   * Apply a Stress delta using Temptation reversal and Actualization rules.
   *
   * @param delta - Stress delta (positive adds Stress normally; negative clears it).
   */
  async adjustStress(delta: number): Promise<void> {
    if (this.type !== "character") return;
    const stress = isRecord(this.system.stress) ? this.system.stress : {};
    const currentVal = typeof stress.value === "number" ? stress.value : 0;
    const maxVal = typeof stress.max === "number" ? stress.max : 6;
    const tempted = this.system.tempted === true;
    const actualized = this.system.actualized === true;

    const result = computeStressChange(
      { value: currentVal, max: maxVal, tempted, actualized },
      delta,
    );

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
      );
      ui.notifications.warn(`${this.name} has entered Temptation!`);
    } else if (result.triggeredTrauma) {
      ui.notifications.error(`${this.name} suffered a Trauma from Stress overflow!`);
    }
  }

  /**
   * Set Stress directly to a clicked segment value (`0..max`) and log it.
   *
   * @param targetValue - Target Stress value.
   */
  async setStressValue(targetValue: number): Promise<void> {
    if (this.type !== "character") return;
    const stress = isRecord(this.system.stress) ? this.system.stress : {};
    const currentVal = typeof stress.value === "number" ? stress.value : 0;
    const maxVal = typeof stress.max === "number" ? stress.max : 6;
    const clamped = Math.max(0, Math.min(maxVal, Math.round(targetValue)));

    await this.updateLogged(
      "stress",
      `Stress: ${currentVal} → ${clamped}`,
      "system.stress.value",
      clamped,
    );
  }

  /**
   * Exit Temptation and increment Trauma by 1 (e.g., when using the Force while Tempted).
   */
  async exitTemptationWithTrauma(): Promise<void> {
    if (this.type !== "character") return;
    const trauma = isRecord(this.system.trauma) ? this.system.trauma : {};
    const currentTrauma = typeof trauma.value === "number" ? trauma.value : 0;
    const maxTrauma = typeof trauma.max === "number" ? trauma.max : 4;
    const nextTrauma = Math.min(maxTrauma, currentTrauma + 1);

    await this.update({
      "system.tempted": false,
      "system.stress.value": 0,
      "system.trauma.value": nextTrauma,
    });

    await recordSheetChange(
      "stress",
      this,
      "Tempted: Yes → No",
      "system.tempted",
      true,
      false,
    );
    await recordSheetChange(
      "trauma",
      this,
      `Trauma: ${currentTrauma} → ${nextTrauma}`,
      "system.trauma.value",
      currentTrauma,
      nextTrauma,
    );
    ui.notifications.warn(`${this.name} exited Temptation and suffered 1 Trauma.`);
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
    const existing = Array.isArray(this.system.clocks)
      ? this.system.clocks.filter((u): u is string => typeof u === "string")
      : [];
    const next = existing.filter((u) => u !== clockUuid);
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
    const existing = Array.isArray(this.system.contacts)
      ? (this.system.contacts as Array<{ actorUuid: string; standing: Standing }>)
      : [];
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
    const existing = Array.isArray(this.system.contacts)
      ? (this.system.contacts as Array<{ actorUuid: string; standing: Standing }>)
      : [];
    const next = existing.filter((c) => !matchesActorRef(c.actorUuid, targetRef));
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
    const existing = Array.isArray(this.system.contacts)
      ? (this.system.contacts as Array<{ actorUuid: string; standing: Standing }>)
      : [];
    const next = existing.map((c) =>
      matchesActorRef(c.actorUuid, targetRef) ? { ...c, standing } : c,
    );
    if (this.type === "character") {
      await this.updateLogged("contacts", `Contact Standing → ${standing}`, "system.contacts", next);
    } else {
      await this.update({ "system.contacts": next });
    }
  }

  /**
   * Clear Edge pool (typically at Downtime).
   */
  async clearEdge(): Promise<void> {
    if (this.type !== "character") return;
    const current =
      isRecord(this.system.edge) && typeof this.system.edge.value === "number"
        ? this.system.edge.value
        : 0;
    await this.updateLogged("edge", `Edge cleared (${current} → 0)`, "system.edge.value", 0);
  }

  /**
   * Sync `actor.name` with `system.trueName` or `system.alias` based on `system.useAliasAsName`,
   * preserving both values without overwriting either.
   */
  async syncDisplayName(): Promise<void> {
    if (this.type !== "character") return;
    const useAlias = this.system.useAliasAsName === true;
    const alias = typeof this.system.alias === "string" ? this.system.alias.trim() : "";
    const trueName = typeof this.system.trueName === "string" ? this.system.trueName.trim() : "";

    if (useAlias) {
      const updates: Record<string, unknown> = {};
      if (!trueName && this.name && this.name !== alias) {
        updates["system.trueName"] = this.name;
      }
      if (alias && this.name !== alias) {
        updates.name = alias;
      }
      if (Object.keys(updates).length > 0) {
        await this.update(updates);
      }
      return;
    }

    if (trueName && this.name !== trueName) {
      await this.update({ name: trueName });
    }
  }
}
