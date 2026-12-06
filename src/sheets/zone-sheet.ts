import {
  FACTION_CATEGORY_LABELS,
  ZONE_MAX_HEAT,
  ZONE_MAX_REP,
  matchesActorRef,
} from "../data/constants.js";
import { createCategorizedClock } from "../documents/clock.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { ensureNpcObserverOwnership } from "../documents/gm-queries.js";
import { linkZoneToCrew, unlinkZoneFromCrew } from "../documents/relationships.js";
import { recordLogNote, recordSheetChange } from "../logging/change-log.js";
import {
  computeZoneHeatUpdate,
  groupZoneUpgradesByType,
  removeZoneMedic,
  removeZoneMerchant,
  removeZoneNpc,
  removeZoneTutor,
  toggleZoneMedicUnlocked,
  toggleZoneMerchantUnlocked,
  toggleZoneTutorUnlocked,
  upsertZoneMedic,
  upsertZoneMerchant,
  upsertZoneNpc,
  upsertZoneTutor,
} from "../logic/relations.js";
import { isDefaultDocumentImage } from "../logic/text.js";
import {
  getCrewSystem,
  getFactionSystem,
  getNpcSystem,
  getUpgradeSystem,
  getZoneSystem,
} from "../types/system.js";
import { BaseDisjunctusActorSheet } from "./base-actor-sheet.js";
import { openEntanglementsForCrewZone } from "./entanglements-dialog.js";
import { MerchantShopWindow } from "./merchant-shop.js";
import {
  buildUpgradeView,
  enrichRichTextField,
  improveEmbeddedUpgrade,
  resolveLinkedClocks,
  toggleEmbeddedUpgradeUnlocked,
} from "./sheet-helpers.js";

const ZONE_TRACK_MAX: Record<"heat" | "rep", number> = {
  heat: ZONE_MAX_HEAT,
  rep: ZONE_MAX_REP,
};

interface ZoneNpcView {
  readonly uuid: string;
  readonly name: string;
  readonly img: string;
  readonly hasCustomImage: boolean;
  readonly slug: string;
  readonly role: string;
}

interface ZoneTutorView {
  readonly uuid: string;
  readonly name: string;
  readonly img: string;
  readonly hasCustomImage: boolean;
  readonly slug: string;
  readonly unlocked: boolean;
}

interface ZoneMerchantView extends ZoneTutorView {
  readonly itemCount: number;
}

interface ZoneMedicView extends ZoneTutorView {
  readonly medicTier: number;
}

interface ZoneFactionView {
  readonly uuid: string;
  readonly name: string;
  readonly img: string;
  readonly hasCustomImage: boolean;
  readonly meta: string;
}

/**
 * Sheet for `zone` Actors (planets/sectors) managing Location, Heat (0–8), Wanted (0–4),
 * Rep (0–6), Point of Contact, Zone Upgrades, Description, Clocks, Notes, and
 * connected Factions, NPCs (with Zone roles), and Crews.
 */
export class ZoneSheet extends BaseDisjunctusActorSheet {
  static override DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    classes: ["zone"],
    position: { width: 620, height: 720 },
    actions: {
      setZoneTrack: ZoneSheet.prototype._onSetZoneTrack,
      openEntanglements: ZoneSheet.prototype._onOpenEntanglements,
      toggleZoneKnown: ZoneSheet.prototype._onToggleZoneKnown,
      unlinkFaction: ZoneSheet.prototype._onUnlinkFaction,
      unlinkNpc: ZoneSheet.prototype._onUnlinkNpc,
      toggleZoneTutor: ZoneSheet.prototype._onToggleZoneTutor,
      unlinkZoneTutor: ZoneSheet.prototype._onUnlinkZoneTutor,
      toggleZoneMerchant: ZoneSheet.prototype._onToggleZoneMerchant,
      unlinkZoneMerchant: ZoneSheet.prototype._onUnlinkZoneMerchant,
      toggleZoneMedic: ZoneSheet.prototype._onToggleZoneMedic,
      unlinkZoneMedic: ZoneSheet.prototype._onUnlinkZoneMedic,
      openMerchantShop: ZoneSheet.prototype._onOpenMerchantShop,
      unlinkCrew: ZoneSheet.prototype._onUnlinkCrew,
      createZoneUpgrade: ZoneSheet.prototype._onCreateZoneUpgrade,
      toggleEmbeddedUpgrade: ZoneSheet.prototype._onToggleEmbeddedUpgrade,
      improveEmbeddedUpgrade: ZoneSheet.prototype._onImproveEmbeddedUpgrade,
      createZoneClock: ZoneSheet.prototype._onCreateZoneClock,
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
      template: "systems/disjunctus/templates/partials/sheet-tabs.hbs",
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

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sys = getZoneSystem(this.actor);
    const { heat, known, rep } = sys;

    const heatBoxes = Array.from({ length: ZONE_MAX_HEAT }, (_, i) => ({
      value: i + 1,
      filled: i + 1 <= heat,
    }));
    const repBoxes = Array.from({ length: ZONE_MAX_REP }, (_, i) => ({
      value: i + 1,
      filled: i + 1 <= rep,
    }));

    const linkedNpcs: ZoneNpcView[] = [];
    for (const entry of sys.npcs) {
      const npc = await fromUuid(entry.actorUuid);
      if (!npc || !("items" in npc) || npc.type !== "npc") continue;
      linkedNpcs.push({
        uuid: npc.uuid,
        name: npc.name,
        img: npc.img,
        hasCustomImage: !isDefaultDocumentImage(npc.img),
        slug: getNpcSystem(npc).slug,
        role: entry.role,
      });
    }

    const pocUuid = sys.pointOfContactUuid.trim();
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
        selected: pointOfContact
          ? matchesActorRef(n.uuid, {
              uuid: pointOfContact.uuid,
              id: pointOfContact.uuid.split(".").pop() ?? "",
            })
          : false,
      })),
    ];
    if (pointOfContact && !pocOptions.some((o) => o.selected)) {
      pocOptions.push({
        value: pointOfContact.uuid,
        label: pointOfContact.name,
        selected: true,
      });
    }

    const linkedFactions: ZoneFactionView[] = [];
    for (const fUuid of sys.factions) {
      if (!fUuid.trim()) continue;
      const faction = await fromUuid(fUuid.trim());
      if (!faction || !("items" in faction) || faction.type !== "faction") continue;
      const fSys = getFactionSystem(faction);
      linkedFactions.push({
        uuid: faction.uuid,
        name: faction.name,
        img: faction.img,
        hasCustomImage: !isDefaultDocumentImage(faction.img),
        meta: `Tier ${fSys.tier} · ${FACTION_CATEGORY_LABELS[fSys.category]}`,
      });
    }

    const linkedCrews = game.actors
      .filter(
        (a) =>
          a.type === "crew" &&
          getCrewSystem(a).zones.some((z) => matchesActorRef(z, this.actor)),
      )
      .map((a) => ({
        uuid: a.uuid,
        name: a.name,
        img: a.img,
        hasCustomImage: !isDefaultDocumentImage(a.img),
        shipName: getCrewSystem(a).shipName,
        canEditCrew: a.isOwner,
      }));

    const zoneUpgrades = this.actor.items
      .filter((i) => i.type === "upgrade" && getUpgradeSystem(i).scope === "zone")
      .map(buildUpgradeView);
    const zoneUpgradeGroups = groupZoneUpgradesByType(zoneUpgrades);

    const zoneTutors: ZoneTutorView[] = [];
    for (const tEntry of sys.tutors) {
      const tutorDoc = await fromUuid(tEntry.actorUuid);
      if (!tutorDoc || !("items" in tutorDoc) || tutorDoc.type !== "npc") continue;
      zoneTutors.push({
        uuid: tutorDoc.uuid,
        name: tutorDoc.name,
        img: tutorDoc.img,
        hasCustomImage: !isDefaultDocumentImage(tutorDoc.img),
        slug: getNpcSystem(tutorDoc).slug,
        unlocked: tEntry.unlocked,
      });
    }

    const zoneMerchants: ZoneMerchantView[] = [];
    for (const mEntry of sys.merchants) {
      const merchDoc = await fromUuid(mEntry.actorUuid);
      if (!merchDoc || !("items" in merchDoc) || merchDoc.type !== "npc") continue;
      zoneMerchants.push({
        uuid: merchDoc.uuid,
        name: merchDoc.name,
        img: merchDoc.img,
        hasCustomImage: !isDefaultDocumentImage(merchDoc.img),
        slug: getNpcSystem(merchDoc).slug,
        unlocked: mEntry.unlocked,
        itemCount: merchDoc.items.contents.filter((i) => i.type === "gear").length,
      });
    }

    const zoneMedics: ZoneMedicView[] = [];
    for (const medEntry of sys.medics) {
      const medicDoc = await fromUuid(medEntry.actorUuid);
      if (!medicDoc || !("items" in medicDoc) || medicDoc.type !== "npc") continue;
      const mSys = getNpcSystem(medicDoc);
      zoneMedics.push({
        uuid: medicDoc.uuid,
        name: medicDoc.name,
        img: medicDoc.img,
        hasCustomImage: !isDefaultDocumentImage(medicDoc.img),
        slug: mSys.slug,
        unlocked: medEntry.unlocked,
        medicTier: mSys.medicTier,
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
      heat,
      known,
      rep,
      heatBoxes,
      repBoxes,
      pointOfContact,
      pocOptions,
      zoneUpgradeGroups,
      zoneTutors,
      zoneMerchants,
      zoneMedics,
      linkedFactions,
      linkedNpcs,
      linkedCrews,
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

    this.bindCommonEnhancements(this.element, { bindItemContextMenu: true });

    if (!this.isEditable) return;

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

  override async _onDropActor(_event: DragEvent, actor: Actor): Promise<Actor | null> {
    if (!this.isEditable || actor.uuid === this.actor.uuid) return null;

    if (actor.type === "clock") {
      await this.disjunctusActor.linkClock(actor.uuid);
      return actor;
    }
    if (actor.type === "faction") {
      const existing = getZoneSystem(this.actor).factions;
      if (!existing.some((u) => matchesActorRef(u, actor))) {
        await this.actor.update({ "system.factions": [...existing, actor.uuid] });
      }
      return actor;
    }
    if (actor.type === "npc") {
      const nSys = getNpcSystem(actor);
      if (nSys.isTutor || nSys.isMerchant || nSys.isMedic) {
        const zSys = getZoneSystem(this.actor);
        const updates: Record<string, unknown> = {};
        if (nSys.isTutor) {
          updates["system.tutors"] = upsertZoneTutor(zSys.tutors, actor);
        }
        if (nSys.isMerchant) {
          updates["system.merchants"] = upsertZoneMerchant(zSys.merchants, actor);
        }
        if (nSys.isMedic) {
          updates["system.medics"] = upsertZoneMedic(zSys.medics, actor);
        }
        await this.actor.update(updates);
        await ensureNpcObserverOwnership(actor);
      } else {
        const next = upsertZoneNpc(getZoneSystem(this.actor).npcs, actor);
        await this.actor.update({ "system.npcs": next });
      }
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
    if (item.type !== "upgrade" || getUpgradeSystem(item).scope !== "zone") {
      ui.notifications.warn("Only Zone Upgrades can be added to a Zone sheet.");
      return null;
    }
    await this.actor.createEmbeddedDocuments("Item", [item.toObject()]);
    return item;
  }

  async _onSetZoneTrack(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const field = target.dataset.field as "heat" | "rep" | undefined;
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!field || !(field in ZONE_TRACK_MAX) || !clickedVal) return;
    const sys = getZoneSystem(this.actor);
    if (field === "heat") {
      const next = computeZoneHeatUpdate(sys.heat, clickedVal, sys.known);
      await this.actor.update({
        "system.heat": next.heat,
        ...(next.known !== sys.known ? { "system.known": next.known } : {}),
      });
      await recordSheetChange("crew", this.actor, `Heat: ${sys.heat} → ${next.heat}`, "system.heat", sys.heat, next.heat);
      if (next.known !== sys.known) {
        await recordSheetChange("crew", this.actor, `Known: No → Yes`, "system.known", false, true);
      }
      return;
    }
    const maxVal = ZONE_TRACK_MAX[field];
    const current = sys[field];
    const next = Math.max(0, Math.min(maxVal, clickedVal === current ? current - 1 : clickedVal));
    await this.disjunctusActor.updateLogged("crew", `Rep: ${current} → ${next}`, `system.${field}`, next);
  }

  async _onToggleZoneKnown(): Promise<void> {
    if (!this.isEditable) return;
    const current = getZoneSystem(this.actor).known;
    await this.disjunctusActor.updateLogged(
      "crew",
      `Known: ${current ? "Yes" : "No"} → ${!current ? "Yes" : "No"}`,
      "system.known",
      !current,
    );
  }

  async _onToggleZoneTutor(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid =
      target.dataset.tutorUuid ?? target.closest<HTMLElement>("[data-tutor-uuid]")?.dataset.tutorUuid;
    if (!uuid) return;
    const res = toggleZoneTutorUnlocked(getZoneSystem(this.actor).tutors, {
      uuid,
      id: uuid.split(".").pop() ?? uuid,
    });
    if (res.changed) {
      await this.actor.update({ "system.tutors": res.tutors });
      if (res.unlocked) {
        const doc = await fromUuid(uuid);
        if (doc && "items" in doc && doc.type === "npc") {
          await ensureNpcObserverOwnership(doc);
        }
      }
      const tutorName = game.actors.contents.find((a) => matchesActorRef(uuid, a))?.name ?? "Tutor";
      await recordLogNote("crew", this.actor, `Toggled Tutor: ${tutorName}`);
    }
  }

  async _onUnlinkZoneTutor(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid =
      target.dataset.tutorUuid ?? target.closest<HTMLElement>("[data-tutor-uuid]")?.dataset.tutorUuid;
    if (!uuid) return;
    const next = removeZoneTutor(getZoneSystem(this.actor).tutors, {
      uuid,
      id: uuid.split(".").pop() ?? uuid,
    });
    await this.actor.update({ "system.tutors": next });
  }

  async _onToggleZoneMerchant(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid =
      target.dataset.merchantUuid ??
      target.closest<HTMLElement>("[data-merchant-uuid]")?.dataset.merchantUuid;
    if (!uuid) return;
    const res = toggleZoneMerchantUnlocked(getZoneSystem(this.actor).merchants, {
      uuid,
      id: uuid.split(".").pop() ?? uuid,
    });
    if (res.changed) {
      await this.actor.update({ "system.merchants": res.merchants });
      if (res.unlocked) {
        const doc = await fromUuid(uuid);
        if (doc && "items" in doc && doc.type === "npc") {
          await ensureNpcObserverOwnership(doc);
        }
      }
      const merchName =
        game.actors.contents.find((a) => matchesActorRef(uuid, a))?.name ?? "Merchant";
      await recordLogNote("crew", this.actor, `Toggled Merchant: ${merchName}`);
    }
  }

  async _onUnlinkZoneMerchant(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid =
      target.dataset.merchantUuid ??
      target.closest<HTMLElement>("[data-merchant-uuid]")?.dataset.merchantUuid;
    if (!uuid) return;
    const next = removeZoneMerchant(getZoneSystem(this.actor).merchants, {
      uuid,
      id: uuid.split(".").pop() ?? uuid,
    });
    await this.actor.update({ "system.merchants": next });
  }

  async _onOpenMerchantShop(_event: Event, target: HTMLElement): Promise<void> {
    const uuid =
      target.dataset.merchantUuid ??
      target.closest<HTMLElement>("[data-merchant-uuid]")?.dataset.merchantUuid;
    if (!uuid) return;
    const doc = await fromUuid(uuid);
    if (doc && "items" in doc && doc.type === "npc") {
      await MerchantShopWindow.openForMerchant(doc);
    }
  }

  async _onToggleZoneMedic(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid =
      target.dataset.medicUuid ?? target.closest<HTMLElement>("[data-medic-uuid]")?.dataset.medicUuid;
    if (!uuid) return;
    const res = toggleZoneMedicUnlocked(getZoneSystem(this.actor).medics, {
      uuid,
      id: uuid.split(".").pop() ?? uuid,
    });
    if (res.changed) {
      await this.actor.update({ "system.medics": res.medics });
      if (res.unlocked) {
        const doc = await fromUuid(uuid);
        if (doc && "items" in doc && doc.type === "npc") {
          await ensureNpcObserverOwnership(doc);
        }
      }
      const medicName = game.actors.contents.find((a) => matchesActorRef(uuid, a))?.name ?? "Medic";
      await recordLogNote("crew", this.actor, `Toggled Medic: ${medicName}`);
    }
  }

  async _onUnlinkZoneMedic(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid =
      target.dataset.medicUuid ?? target.closest<HTMLElement>("[data-medic-uuid]")?.dataset.medicUuid;
    if (!uuid) return;
    const next = removeZoneMedic(getZoneSystem(this.actor).medics, {
      uuid,
      id: uuid.split(".").pop() ?? uuid,
    });
    await this.actor.update({ "system.medics": next });
  }

  async _onUnlinkFaction(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid = target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (!uuid) return;
    const ref = { uuid, id: uuid.split(".").pop() ?? uuid };
    const existing = getZoneSystem(this.actor).factions;
    await this.actor.update({
      "system.factions": existing.filter((u) => !matchesActorRef(u, ref)),
    });
  }

  async _onUnlinkNpc(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid = target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (!uuid) return;
    const ref = { uuid, id: uuid.split(".").pop() ?? uuid };
    const zSys = getZoneSystem(this.actor);
    const nextNpcs = removeZoneNpc(zSys.npcs, ref);
    const updates: Record<string, unknown> = { "system.npcs": nextNpcs };
    if (matchesActorRef(zSys.pointOfContactUuid, ref)) {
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

  async _onCreateZoneUpgrade(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const upgradeType = target.dataset.upgradeType || "general";
    const created = await this.actor.createEmbeddedDocuments("Item", [
      {
        name: "New Zone Upgrade",
        type: "upgrade",
        system: { scope: "zone", upgradeType, unlocked: false },
      },
    ]);
    created[0]?.sheet?.render(true);
  }

  async _onToggleEmbeddedUpgrade(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const itemId = target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    if (itemId) {
      await toggleEmbeddedUpgradeUnlocked(this.actor, itemId);
    }
  }

  async _onImproveEmbeddedUpgrade(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const itemId =
      target.dataset.itemId ?? target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    if (itemId) {
      await improveEmbeddedUpgrade(this.actor, itemId);
    }
  }

  async _onCreateZoneClock(): Promise<void> {
    const created = await createCategorizedClock("other", this.disjunctusActor);
    created?.sheet?.render(true);
  }

  async _onOpenEntanglements(): Promise<void> {
    if (!this.isEditable) return;
    const linkedCrew = game.actors.contents.find(
      (a) =>
        a.type === "crew" &&
        getCrewSystem(a).zones.some((zRef) => matchesActorRef(zRef, this.actor)),
    ) as DisjunctusActor | undefined;
    if (!linkedCrew) {
      ui.notifications.info("Link this Zone to a Crew to trigger Entanglements.");
      return;
    }
    await openEntanglementsForCrewZone(linkedCrew, this.disjunctusActor);
  }
}
