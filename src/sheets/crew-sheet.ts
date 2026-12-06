import {
  CREW_MAX_COIN,
  CREW_MAX_CRED,
  CREW_MAX_INFAMY,
  CREW_MAX_INFAMY_MOD,
  CREW_MIN_INFAMY_MOD,
  DEFAULT_CREW_XP_PER_LEVEL,
  FACTION_CATEGORY_LABELS,
  ZONE_MAX_HEAT,
  ZONE_MAX_REP,
  matchesActorRef,
  normalizeClockCategory,
  type Standing,
} from "../data/constants.js";
import { createCategorizedClock } from "../documents/clock.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { pushPendingEventToActor } from "../documents/events.js";
import {
  getClientCrossActorEditState,
  requestCohortStatusUpdate,
  requestToggleZoneMedic,
  requestToggleZoneMerchant,
  requestToggleZoneTutor,
  requestZoneStateUpdate,
  requestZoneUpgradeImprove,
  requestZoneUpgradeUnlocked,
  warnGmRequired,
} from "../documents/gm-queries.js";
import {
  linkZoneToCrew,
  removeSymmetricFactionRelation,
  setSymmetricFactionRelation,
  unlinkZoneFromCrew,
} from "../documents/relationships.js";
import { recordLogNote, recordSheetChange } from "../logging/change-log.js";
import { computeAdvancementXp, resolveCrewXpTriggers } from "../logic/downtime.js";
import { groupArmoryGear } from "../logic/gear.js";
import {
  clampRelationStatus,
  computeCrewInfamy,
  computeZoneHeatUpdate,
  formatRelationStatus,
  formatReputationPhrase,
  groupShipUpgradesByType,
  groupZoneUpgradesByType,
} from "../logic/relations.js";
import { transformCrewSubmitData } from "../logic/sheet-submit.js";
import { isDefaultDocumentImage } from "../logic/text.js";
import { getUnlockedEnhancements, type EnhancementEntry } from "../logic/upgrades.js";
import {
  getAbilitySystem,
  getCharacterSystem,
  getCrewSystem,
  getFactionSystem,
  getGearSystem,
  getNpcSystem,
  getUpgradeSystem,
  getZoneSystem,
} from "../types/system.js";
import { BaseDisjunctusActorSheet } from "./base-actor-sheet.js";
import {
  handleAddXpEvent,
  handleApplyXp,
  handleRemoveXpEvent,
  handleTrain,
} from "./character-downtime.js";
import { getStandingDisplay } from "./contact-sheet.js";
import { openGrantXpDialog } from "./downtime-dialogs.js";
import { openEntanglementsForCrewZone } from "./entanglements-dialog.js";
import { openEventBuilderDialog } from "./event-dialogs.js";
import { EventWindow } from "./event-window.js";
import { MerchantShopWindow } from "./merchant-shop.js";
import {
  buildSupplyZoneSnapshots,
  buildUpgradeView,
  enrichRichTextField,
  improveEmbeddedUpgrade,
  resolveLinkedClocks,
  resolveSupplyClockBundles,
  toggleEmbeddedUpgradeUnlocked,
  type LinkedClockView,
  type UpgradeView,
} from "./sheet-helpers.js";

const ZONE_TRACK_MAX: Record<"heat" | "rep", number> = {
  heat: ZONE_MAX_HEAT,
  rep: ZONE_MAX_REP,
};

interface CrewClockView extends LinkedClockView {
  readonly hideUnlink?: boolean;
  readonly fromPcName?: string;
}

interface CrewZoneTutorView {
  readonly uuid: string;
  readonly name: string;
  readonly slug: string;
  readonly unlocked: boolean;
}

interface CrewZoneMerchantView extends CrewZoneTutorView {
  readonly itemCount: number;
}

interface CrewZoneMedicView extends CrewZoneTutorView {
  readonly medicTier: number;
}

interface CrewZoneUpgradeGroupView {
  readonly key: string;
  readonly label: string;
  readonly items: readonly UpgradeView[];
}

interface CrewZoneView {
  readonly uuid: string;
  readonly name: string;
  readonly location: string;
  readonly isActiveZone: boolean;
  readonly isSelectedTab: boolean;
  readonly heat: number;
  readonly heatHigh: boolean;
  readonly known: boolean;
  readonly rep: number;
  readonly heatBoxes: ReadonlyArray<{ readonly value: number; readonly filled: boolean }>;
  readonly repBoxes: ReadonlyArray<{ readonly value: number; readonly filled: boolean }>;
  readonly pointOfContact: { readonly uuid: string; readonly name: string } | null;
  readonly pocOptions: ReadonlyArray<{ readonly value: string; readonly label: string; readonly selected: boolean }>;
  readonly upgradeGroups: readonly CrewZoneUpgradeGroupView[];
  readonly tutors: readonly CrewZoneTutorView[];
  readonly merchants: readonly CrewZoneMerchantView[];
  readonly medics: readonly CrewZoneMedicView[];
  readonly zoneGmOffline: boolean;
}

/**
 * Wide multi-tab sheet for Player Crew (`crew`) Actors managing Crew Abilities,
 * Ship & Coin/Cred, linked Zones, aggregated Supply & Project Clocks, Members/Cohorts/
 * Contacts/Factions Relations, and 16-XP Advancement.
 */
export class CrewSheet extends BaseDisjunctusActorSheet {
  #settingsOpen = false;
  #selectedZoneTabUuid = "";

  static override DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    classes: ["crew"],
    position: { width: 1140, height: 790 },
    actions: {
      toggleSettings: CrewSheet.prototype._onToggleSettings,
      createCrewAbility: CrewSheet.prototype._onCreateCrewAbility,
      createShipUpgrade: CrewSheet.prototype._onCreateShipUpgrade,
      createArmoryGear: CrewSheet.prototype._onCreateArmoryGear,
      toggleEmbeddedUpgrade: CrewSheet.prototype._onToggleEmbeddedUpgrade,
      improveEmbeddedUpgrade: CrewSheet.prototype._onImproveEmbeddedUpgrade,
      toggleCoin: CrewSheet.prototype._onToggleCoin,
      toggleCred: CrewSheet.prototype._onToggleCred,
      selectZoneTab: CrewSheet.prototype._onSelectZoneTab,
      unlinkZone: CrewSheet.prototype._onUnlinkZone,
      setActiveZone: CrewSheet.prototype._onSetActiveZone,
      setZoneTrack: CrewSheet.prototype._onSetZoneTrack,
      openEntanglements: CrewSheet.prototype._onOpenEntanglements,
      toggleZoneKnown: CrewSheet.prototype._onToggleZoneKnown,
      toggleZoneUpgrade: CrewSheet.prototype._onToggleZoneUpgrade,
      improveZoneUpgrade: CrewSheet.prototype._onImproveZoneUpgrade,
      toggleZoneTutor: CrewSheet.prototype._onToggleZoneTutor,
      toggleZoneMerchant: CrewSheet.prototype._onToggleZoneMerchant,
      toggleZoneMedic: CrewSheet.prototype._onToggleZoneMedic,
      openMerchantShop: CrewSheet.prototype._onOpenMerchantShop,
      openZoneUpgrade: CrewSheet.prototype._onOpenZoneUpgrade,
      createLinkedClock: CrewSheet.prototype._onCreateLinkedClock,
      unlinkCrewMember: CrewSheet.prototype._onUnlinkCrewMember,
      setCohortHarm: CrewSheet.prototype._onSetCohortHarm,
      toggleCohortArmor: CrewSheet.prototype._onToggleCohortArmor,
      cycleContactStanding: CrewSheet.prototype._onCycleContactStanding,
      unlinkContact: CrewSheet.prototype._onUnlinkContact,
      adjustRelationStatus: CrewSheet.prototype._onAdjustRelationStatus,
      removeRelation: CrewSheet.prototype._onRemoveRelation,
      addXpEvent: CrewSheet.prototype._onAddXpEvent,
      removeXpEvent: CrewSheet.prototype._onRemoveXpEvent,
      applyXp: CrewSheet.prototype._onApplyXp,
      train: CrewSheet.prototype._onTrain,
      openPendingEvents: CrewSheet.prototype._onOpenPendingEvents,
      createAdHocEvent: CrewSheet.prototype._onCreateAdHocEvent,
      grantXp: CrewSheet.prototype._onGrantXp,
    },
  };

  static override TABS = {
    primary: {
      initial: "abilities",
      tabs: [
        { id: "abilities", label: "Abilities" },
        { id: "ship", label: "Ship" },
        { id: "zones", label: "Zones" },
        { id: "clocks", label: "Clocks" },
        { id: "relations", label: "Relations" },
        { id: "advancement", label: "Advancement" },
      ],
    },
  };

  static override PARTS = {
    header: {
      template: "systems/disjunctus/templates/crew/header.hbs",
    },
    tabs: {
      template: "systems/disjunctus/templates/partials/sheet-tabs.hbs",
    },
    abilities: {
      template: "systems/disjunctus/templates/crew/abilities.hbs",
      scrollable: [""],
    },
    ship: {
      template: "systems/disjunctus/templates/crew/ship.hbs",
      scrollable: [""],
    },
    zones: {
      template: "systems/disjunctus/templates/crew/zones.hbs",
      scrollable: [""],
    },
    clocks: {
      template: "systems/disjunctus/templates/crew/clocks.hbs",
      scrollable: [""],
    },
    relations: {
      template: "systems/disjunctus/templates/crew/relations.hbs",
      scrollable: [""],
    },
    advancement: {
      template: "systems/disjunctus/templates/crew/advancement.hbs",
      scrollable: [""],
    },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sys = getCrewSystem(this.actor);
    const reputation = sys.reputation;
    const reputationPhrase = formatReputationPhrase(reputation);
    const tier = sys.tier;
    const tierOptions = [0, 1, 2, 3, 4, 5].map((n) => ({
      value: n,
      label: `Tier ${n}`,
      selected: n === tier,
    }));

    const crewAbilities: Array<{
      readonly id: string;
      readonly name: string;
      readonly summary: string;
      readonly unlockedEnhancements: readonly EnhancementEntry[];
    }> = this.actor.items
      .filter((i) => i.type === "ability" && getAbilitySystem(i).crewAbility)
      .map((item) => {
        const abSys = getAbilitySystem(item);
        return {
          id: item.id,
          name: item.name,
          summary: abSys.summary,
          unlockedEnhancements: getUnlockedEnhancements(abSys.enhancements),
        };
      });

    const shipUpgradeViews = this.actor.items
      .filter((i) => i.type === "upgrade" && getUpgradeSystem(i).scope !== "zone")
      .map(buildUpgradeView);
    const shipUpgradeGroups = groupShipUpgradesByType(shipUpgradeViews);

    const armoryItems = this.actor.items
      .filter((i) => i.type === "gear")
      .map((item) => {
        const gSys = getGearSystem(item);
        return {
          id: item.id,
          name: item.name,
          load: gSys.load,
          fine: gSys.fine,
          summary: gSys.summary,
          itemTags: gSys.itemTags,
        };
      });
    const armoryGroups = groupArmoryGear(armoryItems);

    const { coin, cred, vault, bank } = sys;

    // Resolve Crew Member PCs from their canonical crewUuid link.
    const pcMembers = game.actors.filter(
      (a) => a.type === "character" && matchesActorRef(getCharacterSystem(a).crewUuid, this.actor),
    );
    const crewMembers = pcMembers.map((pc) => {
      const cls = pc.items.contents.find((i) => i.type === "class")?.name;
      const her = pc.items.contents.find((i) => i.type === "heritage")?.name;
      return {
        uuid: pc.uuid,
        name: pc.name,
        img: pc.img,
        hasCustomImage: !isDefaultDocumentImage(pc.img),
        playbookLabel: [cls, her].filter(Boolean).join(" / ") || "No Playbook",
        canEditPc: pc.isOwner,
      };
    });

    // Resolve linked Zones and their Track/Upgrade/Tutor/PoC controls.
    const linkedZones: CrewZoneView[] = [];
    for (const zUuid of sys.zones) {
      if (!zUuid.trim()) continue;
      const zoneDoc = await fromUuid(zUuid.trim());
      if (!zoneDoc || !("items" in zoneDoc) || zoneDoc.type !== "zone") continue;
      const zSys = getZoneSystem(zoneDoc);
      const { heat, known, rep } = zSys;

      const zoneNpcOptions: Array<{ value: string; label: string; selected: boolean }> = [];
      const pocUuid = zSys.pointOfContactUuid.trim();
      const pocDoc = pocUuid ? await fromUuid(pocUuid) : null;
      const pointOfContact =
        pocDoc && "items" in pocDoc && pocDoc.type === "npc"
          ? { uuid: pocDoc.uuid, name: pocDoc.name }
          : null;

      zoneNpcOptions.push({ value: "", label: "— None —", selected: !pointOfContact });
      for (const nEntry of zSys.npcs) {
        const npcDoc = await fromUuid(nEntry.actorUuid);
        if (!npcDoc || !("items" in npcDoc) || npcDoc.type !== "npc") continue;
        zoneNpcOptions.push({
          value: npcDoc.uuid,
          label: npcDoc.name,
          selected: pointOfContact
            ? matchesActorRef(npcDoc.uuid, {
                uuid: pointOfContact.uuid,
                id: pointOfContact.uuid.split(".").pop() ?? "",
              })
            : false,
        });
      }
      if (pointOfContact && !zoneNpcOptions.some((o) => o.selected)) {
        zoneNpcOptions.push({
          value: pointOfContact.uuid,
          label: pointOfContact.name,
          selected: true,
        });
      }

      const zUpgrades = zoneDoc.items
        .filter((i) => i.type === "upgrade" && getUpgradeSystem(i).scope === "zone")
        .map(buildUpgradeView);
      const upgradeGroups = groupZoneUpgradesByType(zUpgrades).filter((g) => g.items.length > 0);

      const tutors: CrewZoneTutorView[] = [];
      for (const tEntry of zSys.tutors) {
        const tutorDoc = await fromUuid(tEntry.actorUuid);
        if (!tutorDoc || !("items" in tutorDoc) || tutorDoc.type !== "npc") continue;
        tutors.push({
          uuid: tutorDoc.uuid,
          name: tutorDoc.name,
          slug: getNpcSystem(tutorDoc).slug,
          unlocked: tEntry.unlocked,
        });
      }

      const merchants: CrewZoneMerchantView[] = [];
      for (const mEntry of zSys.merchants) {
        const merchDoc = await fromUuid(mEntry.actorUuid);
        if (!merchDoc || !("items" in merchDoc) || merchDoc.type !== "npc") continue;
        merchants.push({
          uuid: merchDoc.uuid,
          name: merchDoc.name,
          slug: getNpcSystem(merchDoc).slug,
          unlocked: mEntry.unlocked,
          itemCount: merchDoc.items.contents.filter((i) => i.type === "gear").length,
        });
      }

      const medics: CrewZoneMedicView[] = [];
      for (const medEntry of zSys.medics) {
        const medicDoc = await fromUuid(medEntry.actorUuid);
        if (!medicDoc || !("items" in medicDoc) || medicDoc.type !== "npc") continue;
        const mSys = getNpcSystem(medicDoc);
        medics.push({
          uuid: medicDoc.uuid,
          name: medicDoc.name,
          slug: mSys.slug,
          unlocked: medEntry.unlocked,
          medicTier: mSys.medicTier,
        });
      }

      linkedZones.push({
        uuid: zoneDoc.uuid,
        name: zoneDoc.name,
        location: zSys.location,
        isActiveZone: matchesActorRef(sys.activeZoneUuid, zoneDoc),
        isSelectedTab: false,
        heat,
        heatHigh: heat >= 6,
        known,
        rep,
        heatBoxes: Array.from({ length: ZONE_MAX_HEAT }, (_, i) => ({
          value: i + 1,
          filled: i + 1 <= heat,
        })),
        repBoxes: Array.from({ length: ZONE_MAX_REP }, (_, i) => ({
          value: i + 1,
          filled: i + 1 <= rep,
        })),
        pointOfContact,
        pocOptions: zoneNpcOptions,
        upgradeGroups,
        tutors,
        merchants,
        medics,
        zoneGmOffline: getClientCrossActorEditState(zoneDoc) === "gm-offline",
      });
    }

    const knownZoneCount = linkedZones.filter((z) => z.known).length;
    const infamy = computeCrewInfamy(knownZoneCount, sys.infamyModifier);
    const infamyBoxes = Array.from({ length: CREW_MAX_INFAMY }, (_, i) => ({
      value: i + 1,
      filled: i + 1 <= infamy,
    }));
    const infamyModifierOptions: Array<{ value: number; label: string; selected: boolean }> = [];
    for (let m = CREW_MIN_INFAMY_MOD; m <= CREW_MAX_INFAMY_MOD; m++) {
      infamyModifierOptions.push({
        value: m,
        label: m > 0 ? `+${m}` : String(m),
        selected: m === sys.infamyModifier,
      });
    }
    const activeZoneMatch = linkedZones.find((z) => z.isActiveZone) ?? null;
    const selectedZoneTabUuid =
      linkedZones.find((z) => z.uuid === this.#selectedZoneTabUuid)?.uuid ??
      activeZoneMatch?.uuid ??
      linkedZones[0]?.uuid ??
      "";
    this.#selectedZoneTabUuid = selectedZoneTabUuid;
    const linkedZonesWithSelection: CrewZoneView[] = linkedZones.map((z) => ({
      ...z,
      isSelectedTab: z.uuid === selectedZoneTabUuid,
    }));
    const selectedZone = linkedZonesWithSelection.find((z) => z.isSelectedTab) ?? null;
    const isGM = game.user?.isGM === true;

    // Resolve Crew's own clocks + PC members' Supply clocks.
    const ownClocks = await resolveLinkedClocks(sys.clocks);
    const supplyClocks: CrewClockView[] = ownClocks.filter((c) => c.category === "supply");
    const projectClocks: CrewClockView[] = ownClocks.filter((c) => c.category === "project");
    const otherClocks: CrewClockView[] = ownClocks.filter(
      (c) => c.category !== "supply" && c.category !== "project",
    );

    for (const pc of pcMembers) {
      const pcClocks = await resolveLinkedClocks(getCharacterSystem(pc).clocks);
      for (const clk of pcClocks) {
        if (clk.category !== "supply") continue;
        if (supplyClocks.some((existing) => existing.uuid === clk.uuid)) continue;
        supplyClocks.push({
          ...clk,
          hideUnlink: true,
          fromPcName: pc.name,
        });
      }
    }

    // Partition sys.contacts into Cohorts (isCohort === true) and Contacts (isCohort !== true),
    // then append usable Supply Clock Cohorts from the Crew and its member PCs.
    const cohorts: Array<Record<string, unknown>> = [];
    const contacts: Array<Record<string, unknown>> = [];
    const cohortUuidSet = new Set<string>();
    const makeCohortRow = (
      npc: Actor,
      extra: { readonly isSupplyCohort: boolean; readonly supplyClockName?: string; readonly fromPcName?: string },
    ): Record<string, unknown> => {
      const npcSys = getNpcSystem(npc);
      const harm = npcSys.cohortHarm;
      return {
        uuid: npc.uuid,
        name: npc.name,
        img: npc.img,
        hasCustomImage: !isDefaultDocumentImage(npc.img),
        kindLabel: npcSys.cohortKind === "expert" ? "Expert" : "Gang",
        cohortType: npcSys.cohortType,
        harmBoxes: [1, 2].map((value) => ({ value, filled: value <= harm })),
        cohortArmor: npcSys.cohortArmor,
        cohortGmOffline: getClientCrossActorEditState(npc) === "gm-offline",
        ...extra,
      };
    };

    for (const entry of sys.contacts) {
      const npc = await fromUuid(entry.actorUuid);
      if (!npc || !("items" in npc) || npc.type !== "npc") continue;
      const npcSys = getNpcSystem(npc);
      if (npcSys.isCohort) {
        cohortUuidSet.add(npc.uuid);
        cohorts.push(makeCohortRow(npc, { isSupplyCohort: false }));
      } else {
        const { symbol, cssClass } = getStandingDisplay(entry.standing);
        contacts.push({
          uuid: npc.uuid,
          name: npc.name,
          img: npc.img,
          hasCustomImage: !isDefaultDocumentImage(npc.img),
          slug: npcSys.slug,
          standing: entry.standing,
          standingSymbol: symbol,
          standingClass: cssClass,
        });
      }
    }

    const zoneSnapshots = buildSupplyZoneSnapshots();
    const crewSupplyBundles = await resolveSupplyClockBundles(
      sys.clocks,
      sys.activeZoneUuid,
      zoneSnapshots,
    );
    const appendSupplyCohorts = (
      bundles: Awaited<ReturnType<typeof resolveSupplyClockBundles>>,
      fromPcName?: string,
    ): void => {
      for (const bundle of bundles) {
        for (const npcDoc of bundle.usableNpcs) {
          if (!getNpcSystem(npcDoc).isCohort || cohortUuidSet.has(npcDoc.uuid)) continue;
          cohortUuidSet.add(npcDoc.uuid);
          cohorts.push(
            makeCohortRow(npcDoc, {
              isSupplyCohort: true,
              supplyClockName: bundle.clock.name,
              ...(fromPcName ? { fromPcName } : {}),
            }),
          );
        }
      }
    };
    appendSupplyCohorts(crewSupplyBundles);
    for (const pc of pcMembers) {
      const pcBundles = await resolveSupplyClockBundles(
        getCharacterSystem(pc).clocks,
        sys.activeZoneUuid,
        zoneSnapshots,
      );
      appendSupplyCohorts(pcBundles, pc.name);
    }

    // Resolve symmetric Faction relations.
    const factionRelations: Array<Record<string, unknown>> = [];
    for (const rel of sys.relations) {
      const partner = await fromUuid(rel.actorUuid);
      if (!partner || !("items" in partner)) continue;
      if (partner.type !== "faction" && partner.type !== "crew") continue;
      const status = rel.status;
      const meta =
        partner.type === "faction"
          ? `Tier ${getFactionSystem(partner).tier} · ${FACTION_CATEGORY_LABELS[getFactionSystem(partner).category]}`
          : "Crew";
      factionRelations.push({
        uuid: partner.uuid,
        name: partner.name,
        img: partner.img,
        hasCustomImage: !isDefaultDocumentImage(partner.img),
        meta,
        status,
        statusLabel: formatRelationStatus(status),
        statusClass: status > 0 ? "status-pos" : status < 0 ? "status-neg" : "status-neutral",
        relationGmOffline: getClientCrossActorEditState(partner) === "gm-offline",
      });
    }

    const level = sys.levelUp.level;
    const xp = sys.levelUp.xp;
    const rawTriggers = resolveCrewXpTriggers(sys.levelUp.triggers);
    const triggers = rawTriggers.map((t, index) => ({
      index,
      label: t.label,
      events: t.events,
    }));
    const hasPendingXpEvents = computeAdvancementXp(triggers) > 0;
    const notesField = await enrichRichTextField(sys.notes, this.actor, this.isEditable);

    return {
      actor: this.actor,
      system: sys,
      notesField,
      tabs: this._prepareTabs("primary"),
      reputation,
      reputationPhrase,
      tierOptions,
      infamy,
      infamyMax: CREW_MAX_INFAMY,
      infamyBoxes,
      infamyModifier: sys.infamyModifier,
      infamyModifierOptions,
      activeZone: activeZoneMatch,
      isGM,
      settingsOpen: this.isEditable && isGM && this.#settingsOpen,
      crewAbilities,
      shipUpgradeGroups,
      armoryGroups,
      hasArmoryItems: armoryItems.length > 0,
      coin,
      cred,
      vault,
      bank,
      coinBoxes: Array.from({ length: CREW_MAX_COIN }, (_, i) => ({
        index: i,
        checked: i < coin,
      })),
      credBoxes: Array.from({ length: CREW_MAX_CRED }, (_, i) => ({
        index: i,
        checked: i < cred,
      })),
      linkedZones: linkedZonesWithSelection,
      selectedZone,
      zoneHeatMax: ZONE_MAX_HEAT,
      supplyClocks,
      projectClocks,
      otherClocks,
      crewMembers,
      cohorts,
      contacts,
      factionRelations,
      level,
      xp,
      xpPerLevel: DEFAULT_CREW_XP_PER_LEVEL,
      readyToLevel: xp >= DEFAULT_CREW_XP_PER_LEVEL,
      triggers,
      hasPendingXpEvents,
      pendingEventsCount: sys.pendingEvents.length,
      hasPendingEvents: sys.pendingEvents.length > 0,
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

    this.bindCommonEnhancements(this.element, {
      bindItemContextMenu: true,
      bindGmOfflineSelects: true,
      formatInlineDisplay: (raw, container) =>
        container.classList.contains("crew-reputation-edit") ? formatReputationPhrase(raw) : raw,
    });

    this.element.querySelectorAll<HTMLElement>("[data-zone-upgrade-id]").forEach((el) => {
      if (el.dataset.zoneUpgradeContextBound === "true") return;
      el.dataset.zoneUpgradeContextBound = "true";
      el.addEventListener("contextmenu", async (ev) => {
        ev.preventDefault();
        const zoneUuid = el.dataset.zoneUuid;
        const itemId = el.dataset.zoneUpgradeId;
        if (!zoneUuid || !itemId) return;
        const zoneDoc = await fromUuid(zoneUuid);
        if (zoneDoc && "items" in zoneDoc) {
          zoneDoc.items.get(itemId)?.sheet?.render(true);
        }
      });
    });

    if (!this.isEditable) return;

    this.element.querySelectorAll<HTMLSelectElement>(".zone-poc-select").forEach((select) => {
      if (select.dataset.pocBound === "true") return;
      select.dataset.pocBound = "true";
      select.addEventListener("change", async () => {
        if (select.classList.contains("gm-offline")) {
          warnGmRequired();
          void this.render({ parts: ["zones"] });
          return;
        }
        const zoneUuid = select.dataset.zoneUuid;
        if (!zoneUuid) return;
        const zoneDoc = await fromUuid(zoneUuid);
        if (zoneDoc && "items" in zoneDoc && zoneDoc.type === "zone") {
          await requestZoneStateUpdate(this.actor, zoneDoc, "pointOfContactUuid", select.value);
        }
      });
    });
  }

  override async _onDropActor(_event: DragEvent, actor: Actor): Promise<Actor | null> {
    if (!this.isEditable || actor.uuid === this.actor.uuid) return null;

    if (actor.type === "character") {
      if (actor.isOwner) {
        await actor.update({ "system.crewUuid": this.actor.uuid });
      }
      return actor;
    }
    if (actor.type === "npc") {
      await this.disjunctusActor.linkContact(actor.uuid);
      return actor;
    }
    if (actor.type === "faction") {
      await setSymmetricFactionRelation(this.actor, actor, 0);
      return actor;
    }
    if (actor.type === "zone") {
      await linkZoneToCrew(this.actor, actor.uuid);
      return actor;
    }
    if (actor.type === "clock") {
      await this.disjunctusActor.linkClock(actor.uuid);
      return actor;
    }
    return null;
  }

  override async _onDropItem(_event: DragEvent, item: Item): Promise<Item | null> {
    if (!this.isEditable) return null;
    if (item.parent?.id === this.actor.id) return null;

    if (item.type === "ability" && getAbilitySystem(item).crewAbility) {
      await this.actor.createEmbeddedDocuments("Item", [item.toObject()]);
      return item;
    }
    if (item.type === "upgrade" && getUpgradeSystem(item).scope !== "zone") {
      await this.actor.createEmbeddedDocuments("Item", [item.toObject()]);
      return item;
    }
    if (item.type === "gear") {
      const data = item.toObject() as Record<string, unknown>;
      const rawSys =
        typeof data.system === "object" && data.system !== null
          ? (data.system as Record<string, unknown>)
          : {};
      data.system = { ...rawSys, carried: false };
      await this.actor.createEmbeddedDocuments("Item", [data]);
      return item;
    }

    ui.notifications.warn("Only Crew Abilities, Ship Upgrades, and Gear can be added to a Crew sheet.");
    return null;
  }

  override _processFormData(
    event: SubmitEvent | Event | null,
    form: HTMLFormElement,
    formData: foundry.applications.ux.FormDataExtended,
  ): Record<string, unknown> {
    const submitData = super._processFormData(event, form, formData);
    return transformCrewSubmitData(submitData);
  }

  async _onToggleSettings(): Promise<void> {
    if (!this.isEditable || game.user?.isGM !== true) return;
    this.#settingsOpen = !this.#settingsOpen;
    await this.render();
  }

  async _onCreateCrewAbility(): Promise<void> {
    if (!this.isEditable) return;
    const created = await this.actor.createEmbeddedDocuments("Item", [
      {
        name: "New Crew Ability",
        type: "ability",
        system: { crewAbility: true, forcePower: false },
      },
    ]);
    created[0]?.sheet?.render(true);
  }

  async _onCreateShipUpgrade(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const upgradeType = target.dataset.upgradeType || "upgrade";
    const created = await this.actor.createEmbeddedDocuments("Item", [
      {
        name: "New Ship Upgrade",
        type: "upgrade",
        system: { scope: "ship", upgradeType, unlocked: false },
      },
    ]);
    created[0]?.sheet?.render(true);
  }

  async _onCreateArmoryGear(): Promise<void> {
    if (!this.isEditable) return;
    const created = await this.actor.createEmbeddedDocuments("Item", [
      {
        name: "New Armory Item",
        type: "gear",
        system: { load: 1, rarity: "common", carried: false, itemTags: [] },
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

  async _onToggleCoin(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const input = target as HTMLInputElement;
    const current = getCrewSystem(this.actor).coin;
    const next = Math.max(0, Math.min(CREW_MAX_COIN, input.checked ? current + 1 : current - 1));
    await this.disjunctusActor.updateLogged("crew", `Coin: ${current} → ${next}`, "system.coin", next);
  }

  async _onToggleCred(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const input = target as HTMLInputElement;
    const current = getCrewSystem(this.actor).cred;
    const next = Math.max(0, Math.min(CREW_MAX_CRED, input.checked ? current + 1 : current - 1));
    await this.disjunctusActor.updateLogged("crew", `Cred: ${current} → ${next}`, "system.cred", next);
  }

  async _onSelectZoneTab(_event: Event, target: HTMLElement): Promise<void> {
    const zoneUuid = target.dataset.zoneUuid ?? "";
    if (!zoneUuid || zoneUuid === this.#selectedZoneTabUuid) return;
    this.#selectedZoneTabUuid = zoneUuid;
    await this.render();
  }

  async _onUnlinkZone(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const zoneUuid = target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    if (zoneUuid) await unlinkZoneFromCrew(this.actor, zoneUuid);
  }

  async _onSetActiveZone(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const zoneUuid =
      target.dataset.zoneUuid ?? target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    if (!zoneUuid) return;
    const current = getCrewSystem(this.actor).activeZoneUuid;
    const isAlreadyActive = matchesActorRef(current, {
      uuid: zoneUuid,
      id: zoneUuid.split(".").pop() ?? zoneUuid,
    });
    const next = isAlreadyActive ? "" : zoneUuid;
    const zoneName =
      game.actors.contents.find((a) => a.type === "zone" && matchesActorRef(zoneUuid, a))?.name ??
      "Zone";
    await this.disjunctusActor.updateLogged(
      "crew",
      next ? `Active Zone: ${zoneName}` : `Cleared Active Zone (${zoneName})`,
      "system.activeZoneUuid",
      next,
    );
  }

  async _onOpenEntanglements(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const zoneUuid =
      target.dataset.zoneUuid ?? target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    if (!zoneUuid) return;
    const zoneDoc = await fromUuid(zoneUuid);
    if (!zoneDoc || !("items" in zoneDoc) || zoneDoc.type !== "zone") return;
    await openEntanglementsForCrewZone(this.disjunctusActor, zoneDoc as DisjunctusActor);
  }

  async _onSetZoneTrack(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const zoneUuid =
      target.dataset.zoneUuid ?? target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    const field = target.dataset.field as "heat" | "rep" | undefined;
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!zoneUuid || !field || !(field in ZONE_TRACK_MAX) || !clickedVal) return;
    const zoneDoc = await fromUuid(zoneUuid);
    if (!zoneDoc || !("items" in zoneDoc) || zoneDoc.type !== "zone") return;
    const zSys = getZoneSystem(zoneDoc);
    if (field === "heat") {
      const next = computeZoneHeatUpdate(zSys.heat, clickedVal, zSys.known);
      await requestZoneStateUpdate(this.actor, zoneDoc, "heat", next.heat);
      return;
    }
    const maxVal = ZONE_TRACK_MAX[field];
    const current = zSys[field];
    const next = clickedVal === current ? current - 1 : clickedVal;
    await requestZoneStateUpdate(this.actor, zoneDoc, field, Math.max(0, Math.min(maxVal, next)));
  }

  async _onToggleZoneKnown(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const zoneUuid =
      target.dataset.zoneUuid ?? target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    if (!zoneUuid) return;
    const zoneDoc = await fromUuid(zoneUuid);
    if (!zoneDoc || !("items" in zoneDoc) || zoneDoc.type !== "zone") return;
    const current = getZoneSystem(zoneDoc).known;
    await requestZoneStateUpdate(this.actor, zoneDoc, "known", !current);
  }

  async _onToggleZoneUpgrade(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const zoneUuid =
      target.dataset.zoneUuid ?? target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    const itemId =
      target.dataset.itemId ??
      target.closest<HTMLElement>("[data-zone-upgrade-id]")?.dataset.zoneUpgradeId;
    if (!zoneUuid || !itemId) return;
    const zoneDoc = await fromUuid(zoneUuid);
    if (zoneDoc && "items" in zoneDoc && zoneDoc.type === "zone") {
      await requestZoneUpgradeUnlocked(this.actor, zoneDoc, itemId);
    }
  }

  async _onImproveZoneUpgrade(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const zoneUuid =
      target.dataset.zoneUuid ?? target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    const itemId =
      target.dataset.itemId ??
      target.closest<HTMLElement>("[data-zone-upgrade-id]")?.dataset.zoneUpgradeId;
    if (!zoneUuid || !itemId) return;
    const zoneDoc = await fromUuid(zoneUuid);
    if (zoneDoc && "items" in zoneDoc && zoneDoc.type === "zone") {
      await requestZoneUpgradeImprove(this.actor, zoneDoc, itemId);
    }
  }

  async _onToggleZoneTutor(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const zoneUuid =
      target.dataset.zoneUuid ?? target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    const tutorUuid =
      target.dataset.tutorUuid ?? target.closest<HTMLElement>("[data-tutor-uuid]")?.dataset.tutorUuid;
    if (!zoneUuid || !tutorUuid) return;
    const zoneDoc = await fromUuid(zoneUuid);
    if (zoneDoc && "items" in zoneDoc && zoneDoc.type === "zone") {
      await requestToggleZoneTutor(this.actor, zoneDoc, tutorUuid);
    }
  }

  async _onToggleZoneMerchant(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const zoneUuid =
      target.dataset.zoneUuid ?? target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    const merchantUuid =
      target.dataset.merchantUuid ??
      target.closest<HTMLElement>("[data-merchant-uuid]")?.dataset.merchantUuid;
    if (!zoneUuid || !merchantUuid) return;
    const zoneDoc = await fromUuid(zoneUuid);
    if (zoneDoc && "items" in zoneDoc && zoneDoc.type === "zone") {
      await requestToggleZoneMerchant(this.actor, zoneDoc, merchantUuid);
    }
  }

  async _onToggleZoneMedic(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const zoneUuid =
      target.dataset.zoneUuid ?? target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    const medicUuid =
      target.dataset.medicUuid ?? target.closest<HTMLElement>("[data-medic-uuid]")?.dataset.medicUuid;
    if (!zoneUuid || !medicUuid) return;
    const zoneDoc = await fromUuid(zoneUuid);
    if (zoneDoc && "items" in zoneDoc && zoneDoc.type === "zone") {
      await requestToggleZoneMedic(this.actor, zoneDoc, medicUuid);
    }
  }

  async _onOpenMerchantShop(_event: Event, target: HTMLElement): Promise<void> {
    const merchantUuid =
      target.dataset.merchantUuid ??
      target.closest<HTMLElement>("[data-merchant-uuid]")?.dataset.merchantUuid;
    if (!merchantUuid) return;
    const doc = await fromUuid(merchantUuid);
    if (doc && "items" in doc && doc.type === "npc") {
      await MerchantShopWindow.openForMerchant(doc);
    }
  }

  async _onOpenZoneUpgrade(_event: Event, target: HTMLElement): Promise<void> {
    const zoneUuid =
      target.dataset.zoneUuid ?? target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    const itemId =
      target.dataset.itemId ??
      target.closest<HTMLElement>("[data-zone-upgrade-id]")?.dataset.zoneUpgradeId;
    if (!zoneUuid || !itemId) return;
    const zoneDoc = await fromUuid(zoneUuid);
    if (zoneDoc && "items" in zoneDoc) {
      zoneDoc.items.get(itemId)?.sheet?.render(true);
    }
  }

  async _onCreateLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const category = normalizeClockCategory(target.dataset.category ?? "project");
    const created = await createCategorizedClock(category, this.disjunctusActor);
    created?.sheet?.render(true);
  }

  async _onUnlinkCrewMember(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid = target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (!uuid) return;
    const pc = await fromUuid(uuid);
    if (pc && "items" in pc && pc.type === "character" && pc.isOwner) {
      await pc.update({ "system.crewUuid": "" });
    }
  }

  async _onSetCohortHarm(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const npcUuid =
      target.dataset.npcUuid ?? target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!npcUuid || !clickedVal) return;
    const npc = await fromUuid(npcUuid);
    if (!npc || !("items" in npc) || npc.type !== "npc") return;
    const current = getNpcSystem(npc).cohortHarm;
    const next = Math.max(0, Math.min(2, clickedVal === current ? current - 1 : clickedVal));
    const ok = await requestCohortStatusUpdate(this.actor, npc, {
      cohortHarm: next,
    });
    if (ok && next !== current) {
      await recordLogNote("crew", this.actor, `Cohort ${npc.name} Harm: ${current} → ${next}`);
    }
  }

  async _onToggleCohortArmor(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const npcUuid =
      target.dataset.npcUuid ?? target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (!npcUuid) return;
    const npc = await fromUuid(npcUuid);
    if (!npc || !("items" in npc) || npc.type !== "npc") return;
    const prevArmor = getNpcSystem(npc).cohortArmor;
    const ok = await requestCohortStatusUpdate(this.actor, npc, {
      cohortArmor: !prevArmor,
    });
    if (ok) {
      await recordLogNote(
        "crew",
        this.actor,
        `Cohort ${npc.name} Armor: ${prevArmor ? "Yes" : "No"} → ${!prevArmor ? "Yes" : "No"}`,
      );
    }
  }

  async _onCycleContactStanding(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid = target.closest<HTMLElement>("[data-contact-uuid]")?.dataset.contactUuid;
    const rawCurrent = Number(target.dataset.standing ?? 0);
    if (!uuid) return;
    const next: Standing = rawCurrent === 0 ? 1 : rawCurrent === 1 ? -1 : 0;
    await this.disjunctusActor.setContactStanding(uuid, next);
  }

  async _onUnlinkContact(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid =
      target.closest<HTMLElement>("[data-contact-uuid]")?.dataset.contactUuid ??
      target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (uuid) {
      await this.disjunctusActor.unlinkContact(uuid);
    }
  }

  async _onAdjustRelationStatus(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const uuid = target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    const delta = Number(target.dataset.delta ?? 0);
    if (!uuid || !delta) return;
    const current = Number(target.dataset.status ?? 0);
    const next = clampRelationStatus(current + delta);
    if (next === current) return;
    const partner = await fromUuid(uuid);
    if (partner && "items" in partner) {
      await setSymmetricFactionRelation(this.actor, partner, next);
      await recordLogNote(
        "crewFactionStatus",
        this.actor,
        `Status with ${partner.name}: ${formatRelationStatus(current)} → ${formatRelationStatus(next)}`,
      );
    }
  }

  async _onRemoveRelation(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const uuid = target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (uuid) {
      const partner = await fromUuid(uuid);
      await removeSymmetricFactionRelation(this.actor, uuid);
      await recordLogNote(
        "crewFactionStatus",
        this.actor,
        `Removed faction relation${partner?.name ? ` with ${partner.name}` : ""}`,
      );
    }
  }

  async _onAddXpEvent(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    await handleAddXpEvent(this.disjunctusActor, Number(target.dataset.index ?? -1));
  }

  async _onRemoveXpEvent(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    await handleRemoveXpEvent(
      this.disjunctusActor,
      Number(target.dataset.triggerIndex ?? -1),
      Number(target.dataset.eventIndex ?? -1),
    );
  }

  async _onApplyXp(): Promise<void> {
    if (!this.isEditable) return;
    await handleApplyXp(this.disjunctusActor);
  }

  async _onTrain(): Promise<void> {
    if (!this.isEditable) return;
    await handleTrain(this.disjunctusActor);
  }

  async _onOpenPendingEvents(): Promise<void> {
    await EventWindow.openForActor(this.disjunctusActor);
  }

  async _onCreateAdHocEvent(): Promise<void> {
    if (game.user?.isGM !== true) return;
    const blueprint = await openEventBuilderDialog({
      dialogTitle: `Create Event for ${this.actor.name}`,
      submitLabel: "Send Event",
      targetActor: this.disjunctusActor,
    });
    if (!blueprint) return;
    await pushPendingEventToActor(this.disjunctusActor, {
      ...blueprint,
      id: `adhoc-${Date.now()}-${foundry.utils.randomID()}`,
      kind: "ad-hoc",
      createdAt: Date.now(),
    });
    if (this.actor.isOwner) {
      await EventWindow.openForActor(this.disjunctusActor);
    }
  }

  async _onGrantXp(): Promise<void> {
    if (game.user?.isGM !== true) return;
    await openGrantXpDialog(this.disjunctusActor);
  }
}
