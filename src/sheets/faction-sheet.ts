import {
  FACTION_CATEGORIES,
  FACTION_CATEGORY_LABELS,
  matchesActorRef,
} from "../data/constants.js";
import { createCategorizedClock } from "../documents/clock.js";
import { getClientCrossActorEditState, warnGmRequired } from "../documents/gm-queries.js";
import {
  linkNpcToFaction,
  removeSymmetricFactionRelation,
  setFactionParent,
  setSymmetricFactionRelation,
  unlinkNpcFromFaction,
} from "../documents/relationships.js";
import { recordLogNote } from "../logging/change-log.js";
import { clampRelationStatus, formatRelationStatus } from "../logic/relations.js";
import { isDefaultDocumentImage } from "../logic/text.js";
import { getFactionSystem, getNpcSystem } from "../types/system.js";
import { BaseDisjunctusActorSheet } from "./base-actor-sheet.js";
import { enrichRichTextField, resolveLinkedClocks } from "./sheet-helpers.js";

interface FactionMemberView {
  readonly uuid: string;
  readonly name: string;
  readonly img: string;
  readonly hasCustomImage: boolean;
  readonly slug: string;
  readonly factionRole: string;
  readonly canEditNpc: boolean;
}

interface FactionRelationView {
  readonly uuid: string;
  readonly name: string;
  readonly img: string;
  readonly hasCustomImage: boolean;
  readonly typeLabel: string;
  readonly status: number;
  readonly statusLabel: string;
  readonly statusClass: string;
  readonly relationGmOffline: boolean;
}

/**
 * Sheet for `faction` Actors supporting header Logo, Slug, Tier (1–5), Category,
 * Parent/Children hierarchy, NPC Members & inline-editable Roles, linked Clocks,
 * and symmetric Faction/Crew relations (`-3..+3`).
 */
export class FactionSheet extends BaseDisjunctusActorSheet {
  static override DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    classes: ["faction"],
    position: { width: 580, height: 680 },
    actions: {
      clearParent: FactionSheet.prototype._onClearParent,
      unlinkChild: FactionSheet.prototype._onUnlinkChild,
      unlinkMember: FactionSheet.prototype._onUnlinkMember,
      adjustRelationStatus: FactionSheet.prototype._onAdjustRelationStatus,
      removeRelation: FactionSheet.prototype._onRemoveRelation,
      createFactionClock: FactionSheet.prototype._onCreateFactionClock,
    },
  };

  static override TABS = {
    primary: {
      initial: "details",
      tabs: [
        { id: "details", label: "Details" },
        { id: "relations", label: "Relations" },
      ],
    },
  };

  static override PARTS = {
    header: {
      template: "systems/disjunctus/templates/faction/header.hbs",
    },
    tabs: {
      template: "systems/disjunctus/templates/partials/sheet-tabs.hbs",
    },
    details: {
      template: "systems/disjunctus/templates/faction/details.hbs",
      scrollable: [""],
    },
    relations: {
      template: "systems/disjunctus/templates/faction/relations.hbs",
      scrollable: [""],
    },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sys = getFactionSystem(this.actor);
    const { category, tier } = sys;

    const categoryOptions = FACTION_CATEGORIES.map((val) => ({
      value: val,
      label: FACTION_CATEGORY_LABELS[val],
      selected: val === category,
    }));

    const tierOptions = [1, 2, 3, 4, 5].map((n) => ({
      value: n,
      label: `Tier ${n}`,
      selected: n === tier,
    }));

    const rawParentUuid = sys.parentUuid.trim();
    const parentDoc = rawParentUuid ? await fromUuid(rawParentUuid) : null;
    const parentFaction =
      parentDoc && "items" in parentDoc && parentDoc.type === "faction"
        ? { uuid: parentDoc.uuid, name: parentDoc.name, img: parentDoc.img }
        : null;

    const childFactions = game.actors
      .filter((a) => a.type === "faction" && matchesActorRef(getFactionSystem(a).parentUuid, this.actor))
      .map((a) => ({
        uuid: a.uuid,
        name: a.name,
        img: a.img,
        hasCustomImage: !isDefaultDocumentImage(a.img),
        tier: getFactionSystem(a).tier,
        canEditChild: this.isEditable && a.isOwner,
      }));

    const members: FactionMemberView[] = game.actors
      .filter((a) => a.type === "npc" && matchesActorRef(getNpcSystem(a).factionUuid, this.actor))
      .map((a) => {
        const npcSys = getNpcSystem(a);
        return {
          uuid: a.uuid,
          name: a.name,
          img: a.img,
          hasCustomImage: !isDefaultDocumentImage(a.img),
          slug: npcSys.slug,
          factionRole: npcSys.factionRole,
          canEditNpc: this.isEditable && a.isOwner,
        };
      });

    const relations: FactionRelationView[] = [];
    for (const rel of sys.relations) {
      const partner = await fromUuid(rel.actorUuid);
      if (!partner || !("items" in partner)) continue;
      if (partner.type !== "faction" && partner.type !== "crew") continue;
      const status = rel.status;
      const statusClass =
        status > 0 ? "status-pos" : status < 0 ? "status-neg" : "status-neutral";
      relations.push({
        uuid: partner.uuid,
        name: partner.name,
        img: partner.img,
        hasCustomImage: !isDefaultDocumentImage(partner.img),
        typeLabel: partner.type === "crew" ? "Crew" : "Faction",
        status,
        statusLabel: formatRelationStatus(status),
        statusClass,
        relationGmOffline: getClientCrossActorEditState(partner) === "gm-offline",
      });
    }

    const linkedClocks = await resolveLinkedClocks(sys.clocks);
    const [descriptionField, notesField] = await Promise.all([
      enrichRichTextField(sys.description, this.actor, this.isEditable),
      enrichRichTextField(sys.notes, this.actor, this.isEditable),
    ]);

    return {
      actor: this.actor,
      system: sys,
      descriptionField,
      notesField,
      tabs: this._prepareTabs("primary"),
      categoryOptions,
      tierOptions,
      parentFaction,
      childFactions,
      members,
      relations,
      linkedClocks,
      ...this.prepareClockStyleContext(),
      hasCustomImage: !isDefaultDocumentImage(this.actor.img),
      editable: this.isEditable,
    };
  }

  override async _onRender(
    context: Record<string, unknown>,
    options: Record<string, unknown>,
  ): Promise<void> {
    await super._onRender(context, options);

    this.bindCommonEnhancements(this.element);

    if (!this.isEditable) return;

    this.element.querySelectorAll<HTMLInputElement>(".member-role-input").forEach((input) => {
      if (input.dataset.roleBound === "true") return;
      input.dataset.roleBound = "true";
      input.addEventListener("change", async () => {
        const memberUuid = input.dataset.memberUuid;
        if (!memberUuid) return;
        const npc = await fromUuid(memberUuid);
        if (npc && "items" in npc && npc.type === "npc" && npc.isOwner) {
          await npc.update({ "system.factionRole": input.value.trim() });
        }
      });
    });
  }

  override async _onDropActor(event: DragEvent, actor: Actor): Promise<Actor | null> {
    if (!this.isEditable || actor.uuid === this.actor.uuid) return null;

    if (actor.type === "clock") {
      await this.disjunctusActor.linkClock(actor.uuid);
      return actor;
    }
    if (actor.type === "npc") {
      await linkNpcToFaction(actor, this.actor);
      return actor;
    }
    if (actor.type === "crew") {
      await setSymmetricFactionRelation(this.actor, actor, 0);
      return actor;
    }
    if (actor.type === "faction") {
      const targetEl = event.target instanceof HTMLElement ? event.target : null;
      if (targetEl?.closest(".faction-header")) {
        const ok = await setFactionParent(this.actor, actor);
        return ok ? actor : null;
      }
      await setSymmetricFactionRelation(this.actor, actor, 0);
      return actor;
    }
    return null;
  }

  async _onClearParent(): Promise<void> {
    if (!this.isEditable) return;
    await setFactionParent(this.actor, null);
  }

  async _onUnlinkChild(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid =
      target.dataset.uuid ??
      target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (!uuid) return;
    const child = await fromUuid(uuid);
    if (child && "items" in child && child.type === "faction" && child.isOwner) {
      await setFactionParent(child, null);
    }
  }

  async _onUnlinkMember(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid =
      target.dataset.uuid ??
      target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (!uuid) return;
    const npc = await fromUuid(uuid);
    if (npc && "items" in npc && npc.type === "npc" && npc.isOwner) {
      await unlinkNpcFromFaction(npc);
    }
  }

  async _onAdjustRelationStatus(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const uuid =
      target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid ?? target.dataset.uuid;
    const delta = Number(target.dataset.delta ?? 0);
    if (!uuid || !delta) return;
    const current = Number(target.dataset.status ?? 0);
    const next = clampRelationStatus(current + delta);
    if (next === current) return;
    const partner = await fromUuid(uuid);
    if (partner && "items" in partner) {
      await setSymmetricFactionRelation(this.actor, partner, next);
      if (partner.type === "crew") {
        await recordLogNote(
          "crewFactionStatus",
          partner,
          `Status with ${this.actor.name}: ${formatRelationStatus(current)} → ${formatRelationStatus(next)}`,
        );
      }
    }
  }

  async _onRemoveRelation(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const uuid =
      target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid ?? target.dataset.uuid;
    if (!uuid) return;
    const partner = await fromUuid(uuid);
    await removeSymmetricFactionRelation(this.actor, uuid);
    if (partner && "items" in partner && partner.type === "crew") {
      await recordLogNote(
        "crewFactionStatus",
        partner,
        `Removed faction relation with ${this.actor.name}`,
      );
    }
  }

  async _onCreateFactionClock(): Promise<void> {
    const created = await createCategorizedClock("faction", this.disjunctusActor);
    created?.sheet?.render(true);
  }
}
