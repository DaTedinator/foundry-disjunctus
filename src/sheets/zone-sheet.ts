import {
  FACTION_CATEGORY_LABELS,
  ZONE_MAX_HEAT,
  ZONE_MAX_REP,
  ZONE_MAX_WANTED,
  matchesActorRef,
  normalizeFactionCategory,
} from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { createCategorizedClock } from "../documents/clock.js";
import { linkZoneToCrew, unlinkZoneFromCrew } from "../documents/relationships.js";
import { getWorldBooleanSetting } from "../logging/settings.js";
import { CLOCK_STYLE_CONFIG } from "../logic/clocks.js";
import {
  partitionZoneUpgrades,
  removeZoneNpc,
  upsertZoneNpc,
} from "../logic/relations.js";
import {
  bindAutoSizeInputs,
  bindInlineClickEdits,
  bindInteractiveClockClicks,
  buildUpgradeView,
  deleteLinkedClockFromTarget,
  openLinkedClockFromTarget,
  resolveLinkedClocks,
  toggleEmbeddedUpgradePip,
  unlinkLinkedClockFromTarget,
} from "./sheet-helpers.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

const ZONE_TRACK_MAX: Record<"heat" | "wanted" | "rep", number> = {
  heat: ZONE_MAX_HEAT,
  wanted: ZONE_MAX_WANTED,
  rep: ZONE_MAX_REP,
};

interface ZoneNpcView {
  readonly uuid: string;
  readonly name: string;
  readonly img: string;
  readonly slug: string;
  readonly role: string;
}

interface ZoneFactionView {
  readonly uuid: string;
  readonly name: string;
  readonly img: string;
  readonly meta: string;
}

/**
 * Sheet for `zone` Actors (planets/sectors) managing Location, Heat (0–8), Wanted (0–4),
 * Rep (0–6), Point of Contact, Zone Upgrades, Description, Clocks, Notes, and
 * connected Factions, NPCs (with Zone roles), and Crews.
 */
export class ZoneSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["disjunctus", "sheet", "zone"],
    position: { width: 620, height: 720 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      setZoneTrack: ZoneSheet.prototype._onSetZoneTrack,
      openActor: ZoneSheet.prototype._onOpenActor,
      unlinkFaction: ZoneSheet.prototype._onUnlinkFaction,
      unlinkNpc: ZoneSheet.prototype._onUnlinkNpc,
      unlinkCrew: ZoneSheet.prototype._onUnlinkCrew,
      createZoneUpgrade: ZoneSheet.prototype._onCreateZoneUpgrade,
      setEmbeddedUpgradePip: ZoneSheet.prototype._onSetEmbeddedUpgradePip,
      openItem: ZoneSheet.prototype._onOpenItem,
      deleteItem: ZoneSheet.prototype._onDeleteItem,
      createZoneClock: ZoneSheet.prototype._onCreateZoneClock,
      openLinkedClock: ZoneSheet.prototype._onOpenLinkedClock,
      unlinkClock: ZoneSheet.prototype._onUnlinkClock,
      deleteLinkedClock: ZoneSheet.prototype._onDeleteLinkedClock,
    },
  };

  static override TABS = {
    primary: {
      initial: "details",
      tabs: [
        { id: "details", label: "Details" },
        { id: "connections", label: "Connections" },
      ],
    },
  };

  static override PARTS = {
    header: {
      template: "systems/disjunctus/templates/zone/header.hbs",
    },
    tabs: {
      template: "systems/disjunctus/templates/character/tabs.hbs",
    },
    details: {
      template: "systems/disjunctus/templates/zone/details.hbs",
      scrollable: [""],
    },
    connections: {
      template: "systems/disjunctus/templates/zone/connections.hbs",
      scrollable: [""],
    },
  };

  get zone(): DisjunctusActor {
    return this.actor as unknown as DisjunctusActor;
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sys = this.actor.system;
    const heat = Math.max(0, Math.min(ZONE_MAX_HEAT, Math.trunc(Number(sys.heat ?? 0) || 0)));
    const wanted = Math.max(0, Math.min(ZONE_MAX_WANTED, Math.trunc(Number(sys.wanted ?? 0) || 0)));
    const rep = Math.max(0, Math.min(ZONE_MAX_REP, Math.trunc(Number(sys.rep ?? 0) || 0)));

    const heatBoxes = Array.from({ length: ZONE_MAX_HEAT }, (_, i) => ({
      value: i + 1,
      filled: i + 1 <= heat,
    }));
    const wantedBoxes = Array.from({ length: ZONE_MAX_WANTED }, (_, i) => ({
      value: i + 1,
      filled: i + 1 <= wanted,
    }));
    const repBoxes = Array.from({ length: ZONE_MAX_REP }, (_, i) => ({
      value: i + 1,
      filled: i + 1 <= rep,
    }));

    const rawNpcs = Array.isArray(sys.npcs)
      ? (sys.npcs as Array<{ actorUuid?: unknown; role?: unknown }>)
      : [];
    const linkedNpcs: ZoneNpcView[] = [];
    for (const entry of rawNpcs) {
      if (typeof entry.actorUuid !== "string" || !entry.actorUuid.trim()) continue;
      const npc = await fromUuid(entry.actorUuid.trim());
      if (!npc || !("items" in npc) || npc.type !== "npc") continue;
      linkedNpcs.push({
        uuid: npc.uuid,
        name: npc.name,
        img: npc.img,
        slug: typeof npc.system.slug === "string" ? npc.system.slug : "",
        role: typeof entry.role === "string" ? entry.role : "",
      });
    }

    const pocUuid =
      typeof sys.pointOfContactUuid === "string" ? sys.pointOfContactUuid.trim() : "";
    const pocDoc = pocUuid ? await fromUuid(pocUuid) : null;
    const pointOfContact =
      pocDoc && "items" in pocDoc && pocDoc.type === "npc"
        ? { uuid: pocDoc.uuid, name: pocDoc.name, img: pocDoc.img }
        : null;

    const pocOptions: Array<{ value: string; label: string; selected: boolean }> = [
      { value: "", label: "— None —", selected: !pointOfContact },
      ...linkedNpcs.map((n) => ({
        value: n.uuid,
        label: n.name,
        selected: pointOfContact ? matchesActorRef(n.uuid, { uuid: pointOfContact.uuid, id: pointOfContact.uuid.split(".").pop() ?? "" }) : false,
      })),
    ];
    if (pointOfContact && !pocOptions.some((o) => o.selected)) {
      pocOptions.push({
        value: pointOfContact.uuid,
        label: pointOfContact.name,
        selected: true,
      });
    }

    const rawFactions = Array.isArray(sys.factions)
      ? sys.factions.filter((u): u is string => typeof u === "string" && u.trim().length > 0)
      : [];
    const linkedFactions: ZoneFactionView[] = [];
    for (const fUuid of rawFactions) {
      const faction = await fromUuid(fUuid.trim());
      if (!faction || !("items" in faction) || faction.type !== "faction") continue;
      const tier = typeof faction.system.tier === "number" ? faction.system.tier : 1;
      const cat = FACTION_CATEGORY_LABELS[normalizeFactionCategory(faction.system.category)];
      linkedFactions.push({
        uuid: faction.uuid,
        name: faction.name,
        img: faction.img,
        meta: `Tier ${tier} · ${cat}`,
      });
    }

    const linkedCrews = game.actors
      .filter(
        (a) =>
          a.type === "crew" &&
          Array.isArray(a.system.zones) &&
          a.system.zones.some((z) => matchesActorRef(z, this.actor)),
      )
      .map((a) => ({
        uuid: a.uuid,
        name: a.name,
        img: a.img,
        shipName: typeof a.system.shipName === "string" ? a.system.shipName : "",
        canEditCrew: a.isOwner,
      }));

    const zoneUpgrades = this.actor.items
      .filter((i) => i.type === "upgrade" && i.system.scope === "zone")
      .map(buildUpgradeView);
    const { unlocked: unlockedUpgrades, locked: lockedUpgrades } =
      partitionZoneUpgrades(zoneUpgrades);

    const linkedClocks = await resolveLinkedClocks(sys.clocks);
    const isGM = game.user?.isGM === true;

    return {
      actor: this.actor,
      system: sys,
      tabs: this._prepareTabs("primary"),
      heat,
      wanted,
      rep,
      heatBoxes,
      wantedBoxes,
      repBoxes,
      pointOfContact,
      pocOptions,
      unlockedUpgrades,
      lockedUpgrades,
      linkedFactions,
      linkedNpcs,
      linkedCrews,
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

    this.element.querySelectorAll<HTMLElement>("[data-item-id]").forEach((el) => {
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        const itemId = el.dataset.itemId;
        if (itemId) this.actor.items.get(itemId)?.sheet?.render(true);
      });
    });

    if (!this.isEditable) return;

    bindInteractiveClockClicks(this.element);

    this.element.querySelectorAll<HTMLInputElement>(".zone-npc-role-input").forEach((input) => {
      if (input.dataset.roleBound === "true") return;
      input.dataset.roleBound = "true";
      input.addEventListener("change", async () => {
        const npcUuid = input.dataset.npcUuid;
        if (!npcUuid) return;
        const next = upsertZoneNpc(
          this.actor.system.npcs,
          { uuid: npcUuid, id: npcUuid.split(".").pop() ?? npcUuid },
          input.value,
        );
        await this.actor.update({ "system.npcs": next });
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

  override async _onDropActor(_event: DragEvent, actor: Actor): Promise<Actor | null> {
    if (!this.isEditable || actor.uuid === this.actor.uuid) return null;

    if (actor.type === "clock") {
      await this.zone.linkClock(actor.uuid);
      return actor;
    }
    if (actor.type === "faction") {
      const existing = Array.isArray(this.actor.system.factions)
        ? this.actor.system.factions.filter((u): u is string => typeof u === "string")
        : [];
      if (!existing.some((u) => matchesActorRef(u, actor))) {
        await this.actor.update({ "system.factions": [...existing, actor.uuid] });
      }
      return actor;
    }
    if (actor.type === "npc") {
      const next = upsertZoneNpc(this.actor.system.npcs, actor);
      await this.actor.update({ "system.npcs": next });
      return actor;
    }
    if (actor.type === "crew") {
      await linkZoneToCrew(actor, this.actor.uuid);
      return actor;
    }
    return null;
  }

  override async _onDropItem(_event: DragEvent, item: Item): Promise<Item | null> {
    if (!this.isEditable) return null;
    if (item.parent?.id === this.actor.id) return null;
    if (item.type !== "upgrade" || item.system.scope !== "zone") {
      ui.notifications.warn("Only Zone Upgrades can be added to a Zone sheet.");
      return null;
    }
    await this.actor.createEmbeddedDocuments("Item", [item.toObject()]);
    return item;
  }

  async _onSetZoneTrack(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const field = target.dataset.field as "heat" | "wanted" | "rep" | undefined;
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!field || !(field in ZONE_TRACK_MAX) || !clickedVal) return;
    const maxVal = ZONE_TRACK_MAX[field];
    const current = Math.max(
      0,
      Math.min(maxVal, Math.trunc(Number(this.actor.system[field] ?? 0) || 0)),
    );
    const next = clickedVal === current ? current - 1 : clickedVal;
    await this.actor.update({
      [`system.${field}`]: Math.max(0, Math.min(maxVal, next)),
    });
  }

  async _onOpenActor(_event: Event, target: HTMLElement): Promise<void> {
    const uuid =
      target.dataset.uuid ??
      target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (!uuid) return;
    const doc = await fromUuid(uuid);
    doc?.sheet?.render(true);
  }

  async _onUnlinkFaction(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid = target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (!uuid) return;
    const ref = { uuid, id: uuid.split(".").pop() ?? uuid };
    const existing = Array.isArray(this.actor.system.factions)
      ? this.actor.system.factions.filter((u): u is string => typeof u === "string")
      : [];
    await this.actor.update({
      "system.factions": existing.filter((u) => !matchesActorRef(u, ref)),
    });
  }

  async _onUnlinkNpc(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid = target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (!uuid) return;
    const ref = { uuid, id: uuid.split(".").pop() ?? uuid };
    const nextNpcs = removeZoneNpc(this.actor.system.npcs, ref);
    const updates: Record<string, unknown> = { "system.npcs": nextNpcs };
    if (matchesActorRef(this.actor.system.pointOfContactUuid, ref)) {
      updates["system.pointOfContactUuid"] = "";
    }
    await this.actor.update(updates);
  }

  async _onUnlinkCrew(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid = target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (!uuid) return;
    const crew = await fromUuid(uuid);
    if (crew && "items" in crew && crew.type === "crew" && crew.isOwner) {
      await unlinkZoneFromCrew(crew, this.actor.uuid);
    }
  }

  async _onCreateZoneUpgrade(): Promise<void> {
    if (!this.isEditable) return;
    const created = await this.actor.createEmbeddedDocuments("Item", [
      {
        name: "New Zone Upgrade",
        type: "upgrade",
        system: { scope: "zone", boxes: 1, filledBoxes: 0 },
      },
    ]);
    created[0]?.sheet?.render(true);
  }

  async _onSetEmbeddedUpgradePip(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const itemId = target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    const clickedVal = Number(target.dataset.value ?? 0);
    if (itemId && clickedVal) {
      await toggleEmbeddedUpgradePip(this.actor, itemId, clickedVal);
    }
  }

  async _onOpenItem(_event: Event, target: HTMLElement): Promise<void> {
    const itemId = target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    this.actor.items.get(itemId ?? "")?.sheet?.render(true);
  }

  async _onDeleteItem(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const itemId = target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    if (itemId) await this.actor.deleteEmbeddedDocuments("Item", [itemId]);
  }

  async _onCreateZoneClock(): Promise<void> {
    const created = await createCategorizedClock("other", this.zone);
    created?.sheet?.render(true);
  }

  async _onOpenLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    await openLinkedClockFromTarget(target);
  }

  async _onUnlinkClock(_event: Event, target: HTMLElement): Promise<void> {
    await unlinkLinkedClockFromTarget(this.zone, target);
  }

  async _onDeleteLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    await deleteLinkedClockFromTarget(this.zone, target);
  }
}
