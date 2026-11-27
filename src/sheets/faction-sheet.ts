import {
  FACTION_CATEGORIES,
  FACTION_CATEGORY_LABELS,
  matchesActorRef,
  normalizeFactionCategory,
} from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { createCategorizedClock } from "../documents/clock.js";
import { getClientCrossActorEditState, warnGmRequired } from "../documents/gm-queries.js";
import {
  linkNpcToFaction,
  removeSymmetricFactionRelation,
  setFactionParent,
  setSymmetricFactionRelation,
  unlinkNpcFromFaction,
} from "../documents/relationships.js";
import { getWorldBooleanSetting } from "../logging/settings.js";
import { CLOCK_STYLE_CONFIG } from "../logic/clocks.js";
import { clampRelationStatus, formatRelationStatus } from "../logic/relations.js";
import {
  bindAutoSizeInputs,
  bindInlineClickEdits,
  bindInteractiveClockClicks,
  deleteLinkedClockFromTarget,
  openLinkedClockFromTarget,
  resolveLinkedClocks,
  unlinkLinkedClockFromTarget,
} from "./sheet-helpers.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

interface FactionMemberView {
  readonly uuid: string;
  readonly name: string;
  readonly img: string;
  readonly slug: string;
  readonly factionRole: string;
  readonly canEditNpc: boolean;
}

interface FactionRelationView {
  readonly uuid: string;
  readonly name: string;
  readonly img: string;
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
export class FactionSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["disjunctus", "sheet", "faction"],
    position: { width: 580, height: 680 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      openActor: FactionSheet.prototype._onOpenActor,
      clearParent: FactionSheet.prototype._onClearParent,
      unlinkChild: FactionSheet.prototype._onUnlinkChild,
      unlinkMember: FactionSheet.prototype._onUnlinkMember,
      adjustRelationStatus: FactionSheet.prototype._onAdjustRelationStatus,
      removeRelation: FactionSheet.prototype._onRemoveRelation,
      createFactionClock: FactionSheet.prototype._onCreateFactionClock,
      openLinkedClock: FactionSheet.prototype._onOpenLinkedClock,
      unlinkClock: FactionSheet.prototype._onUnlinkClock,
      deleteLinkedClock: FactionSheet.prototype._onDeleteLinkedClock,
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
      template: "systems/disjunctus/templates/character/tabs.hbs",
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

  get faction(): DisjunctusActor {
    return this.actor as unknown as DisjunctusActor;
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sys = this.actor.system;
    const category = normalizeFactionCategory(sys.category);
    const rawTier = Number(sys.tier ?? 1);
    const tier = Number.isFinite(rawTier) ? Math.max(1, Math.min(5, Math.trunc(rawTier))) : 1;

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

    const rawParentUuid = typeof sys.parentUuid === "string" ? sys.parentUuid.trim() : "";
    const parentDoc = rawParentUuid ? await fromUuid(rawParentUuid) : null;
    const parentFaction =
      parentDoc && "items" in parentDoc && parentDoc.type === "faction"
        ? { uuid: parentDoc.uuid, name: parentDoc.name, img: parentDoc.img }
        : null;

    const childFactions = game.actors
      .filter((a) => a.type === "faction" && matchesActorRef(a.system.parentUuid, this.actor))
      .map((a) => ({
        uuid: a.uuid,
        name: a.name,
        img: a.img,
        tier: typeof a.system.tier === "number" ? a.system.tier : 1,
        canEditChild: a.isOwner,
      }));

    const members: FactionMemberView[] = game.actors
      .filter((a) => a.type === "npc" && matchesActorRef(a.system.factionUuid, this.actor))
      .map((a) => ({
        uuid: a.uuid,
        name: a.name,
        img: a.img,
        slug: typeof a.system.slug === "string" ? a.system.slug : "",
        factionRole: typeof a.system.factionRole === "string" ? a.system.factionRole : "",
        canEditNpc: this.isEditable && a.isOwner,
      }));

    const rawRelations = Array.isArray(sys.relations)
      ? (sys.relations as Array<{ actorUuid?: unknown; status?: unknown }>)
      : [];
    const relations: FactionRelationView[] = [];
    for (const rel of rawRelations) {
      if (typeof rel.actorUuid !== "string" || !rel.actorUuid.trim()) continue;
      const partner = await fromUuid(rel.actorUuid.trim());
      if (!partner || !("items" in partner)) continue;
      if (partner.type !== "faction" && partner.type !== "crew") continue;
      const status = clampRelationStatus(rel.status);
      const statusClass =
        status > 0 ? "status-pos" : status < 0 ? "status-neg" : "status-neutral";
      relations.push({
        uuid: partner.uuid,
        name: partner.name,
        img: partner.img,
        typeLabel: partner.type === "crew" ? "Crew" : "Faction",
        status,
        statusLabel: formatRelationStatus(status),
        statusClass,
        relationGmOffline: getClientCrossActorEditState(partner) === "gm-offline",
      });
    }

    const linkedClocks = await resolveLinkedClocks(sys.clocks);
    const isGM = game.user?.isGM === true;

    return {
      actor: this.actor,
      system: sys,
      tabs: this._prepareTabs("primary"),
      categoryOptions,
      tierOptions,
      parentFaction,
      childFactions,
      members,
      relations,
      linkedClocks,
      canCreateClock: isGM || !getWorldBooleanSetting("restrictPlayerClocks"),
      viewBoxSize: CLOCK_STYLE_CONFIG.viewBoxSize,
      center: CLOCK_STYLE_CONFIG.center,
      radius: CLOCK_STYLE_CONFIG.radius,
      previewSize: CLOCK_STYLE_CONFIG.listPreviewSize,
      editable: this.isEditable,
    };
  }

  override async _onRender(
    context: Record<string, unknown>,
    options: Record<string, unknown>,
  ): Promise<void> {
    await super._onRender(context, options);

    bindAutoSizeInputs(this.element, this.isEditable);
    bindInlineClickEdits(this.element, this.isEditable);

    if (!this.isEditable) return;

    bindInteractiveClockClicks(this.element);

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

  override _onChangeForm(formConfig: unknown, event: Event): void {
    const target = event.target;
    if (target instanceof HTMLElement && !target.getAttribute("name")) {
      return;
    }
    super._onChangeForm(formConfig, event);
  }

  override async _onDropActor(event: DragEvent, actor: Actor): Promise<Actor | null> {
    if (!this.isEditable || actor.uuid === this.actor.uuid) return null;

    if (actor.type === "clock") {
      await this.faction.linkClock(actor.uuid);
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

  async _onOpenActor(_event: Event, target: HTMLElement): Promise<void> {
    const uuid =
      target.dataset.uuid ??
      target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (!uuid) return;
    const doc = await fromUuid(uuid);
    doc?.sheet?.render(true);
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
    await removeSymmetricFactionRelation(this.actor, uuid);
  }

  async _onCreateFactionClock(): Promise<void> {
    const created = await createCategorizedClock("faction", this.faction);
    created?.sheet?.render(true);
  }

  async _onOpenLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    await openLinkedClockFromTarget(target);
  }

  async _onUnlinkClock(_event: Event, target: HTMLElement): Promise<void> {
    await unlinkLinkedClockFromTarget(this.faction, target);
  }

  async _onDeleteLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    await deleteLinkedClockFromTarget(this.faction, target);
  }
}
