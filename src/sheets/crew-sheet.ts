import {
  CREW_MAX_COIN,
  CREW_MAX_CRED,
  DEFAULT_CREW_XP_PER_LEVEL,
  DEFAULT_CREW_XP_TRIGGERS,
  FACTION_CATEGORY_LABELS,
  ZONE_MAX_HEAT,
  ZONE_MAX_REP,
  ZONE_MAX_WANTED,
  matchesActorRef,
  normalizeClockCategory,
  normalizeFactionCategory,
  type Standing,
} from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { createCategorizedClock } from "../documents/clock.js";
import {
  getClientCrossActorEditState,
  requestCohortStatusUpdate,
  requestZoneStateUpdate,
  requestZoneUpgradePip,
  warnGmRequired,
} from "../documents/gm-queries.js";
import {
  linkZoneToCrew,
  removeSymmetricFactionRelation,
  setSymmetricFactionRelation,
  unlinkZoneFromCrew,
} from "../documents/relationships.js";
import { getWorldBooleanSetting } from "../logging/settings.js";
import { CLOCK_STYLE_CONFIG } from "../logic/clocks.js";
import { computeAdvancementXp } from "../logic/downtime.js";
import {
  clampRelationStatus,
  formatRelationStatus,
  formatReputationPhrase,
  groupShipUpgradesByType,
  partitionZoneUpgrades,
} from "../logic/relations.js";
import {
  handleAddXpEvent,
  handleApplyXp,
  handleRemoveXpEvent,
  handleTrain,
} from "./character-downtime.js";
import { getStandingDisplay } from "./contact-sheet.js";
import {
  bindAutoSizeInputs,
  bindGmOfflineSelectGuards,
  bindInlineClickEdits,
  bindInteractiveClockClicks,
  buildUpgradeView,
  deleteLinkedClockFromTarget,
  openLinkedClockFromTarget,
  resolveLinkedClocks,
  toggleEmbeddedUpgradePip,
  unlinkLinkedClockFromTarget,
  type LinkedClockView,
  type UpgradeView,
} from "./sheet-helpers.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

const ZONE_TRACK_MAX: Record<"heat" | "wanted" | "rep", number> = {
  heat: ZONE_MAX_HEAT,
  wanted: ZONE_MAX_WANTED,
  rep: ZONE_MAX_REP,
};

interface CrewClockView extends LinkedClockView {
  readonly isCrewOwned: boolean;
  readonly fromPcName?: string;
}

interface CrewZoneView {
  readonly uuid: string;
  readonly name: string;
  readonly location: string;
  readonly heat: number;
  readonly wanted: number;
  readonly rep: number;
  readonly heatBoxes: ReadonlyArray<{ readonly value: number; readonly filled: boolean }>;
  readonly wantedBoxes: ReadonlyArray<{ readonly value: number; readonly filled: boolean }>;
  readonly repBoxes: ReadonlyArray<{ readonly value: number; readonly filled: boolean }>;
  readonly pointOfContact: { readonly uuid: string; readonly name: string } | null;
  readonly pocOptions: ReadonlyArray<{ readonly value: string; readonly label: string; readonly selected: boolean }>;
  readonly unlockedUpgrades: readonly UpgradeView[];
  readonly lockedUpgrades: readonly UpgradeView[];
  readonly zoneGmOffline: boolean;
}

/**
 * Wide multi-tab sheet for Player Crew (`crew`) Actors managing Crew Abilities,
 * Ship & Coin/Cred, linked Zones, aggregated Supply & Project Clocks, Members/Cohorts/
 * Contacts/Factions Relations, and 16-XP Advancement.
 */
export class CrewSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["disjunctus", "sheet", "crew"],
    position: { width: 860, height: 790 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      openActor: CrewSheet.prototype._onOpenActor,
      openItem: CrewSheet.prototype._onOpenItem,
      deleteItem: CrewSheet.prototype._onDeleteItem,
      createCrewAbility: CrewSheet.prototype._onCreateCrewAbility,
      createShipUpgrade: CrewSheet.prototype._onCreateShipUpgrade,
      setEmbeddedUpgradePip: CrewSheet.prototype._onSetEmbeddedUpgradePip,
      toggleCoin: CrewSheet.prototype._onToggleCoin,
      toggleCred: CrewSheet.prototype._onToggleCred,
      unlinkZone: CrewSheet.prototype._onUnlinkZone,
      setZoneTrack: CrewSheet.prototype._onSetZoneTrack,
      setZoneUpgradePip: CrewSheet.prototype._onSetZoneUpgradePip,
      openZoneUpgrade: CrewSheet.prototype._onOpenZoneUpgrade,
      createLinkedClock: CrewSheet.prototype._onCreateLinkedClock,
      openLinkedClock: CrewSheet.prototype._onOpenLinkedClock,
      unlinkClock: CrewSheet.prototype._onUnlinkClock,
      deleteLinkedClock: CrewSheet.prototype._onDeleteLinkedClock,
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
      template: "systems/disjunctus/templates/character/tabs.hbs",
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

  get crew(): DisjunctusActor {
    return this.actor as unknown as DisjunctusActor;
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sys = this.actor.system;
    const reputation = typeof sys.reputation === "string" ? sys.reputation : "";
    const reputationPhrase = formatReputationPhrase(reputation);
    const rawTier = Number(sys.tier ?? 0);
    const tier = Number.isFinite(rawTier) ? Math.max(0, Math.min(5, Math.trunc(rawTier))) : 0;
    const tierOptions = [0, 1, 2, 3, 4, 5].map((n) => ({
      value: n,
      label: `Tier ${n}`,
      selected: n === tier,
    }));

    const crewAbilities = this.actor.items
      .filter((i) => i.type === "ability" && i.system.crewAbility === true)
      .map((item) => ({
        id: item.id,
        name: item.name,
        summary: typeof item.system.summary === "string" ? item.system.summary : "",
      }));

    const shipUpgradeViews = this.actor.items
      .filter((i) => i.type === "upgrade" && i.system.scope !== "zone")
      .map(buildUpgradeView);
    const shipUpgradeGroups = groupShipUpgradesByType(shipUpgradeViews);

    const coin = Math.max(0, Math.min(CREW_MAX_COIN, Math.trunc(Number(sys.coin ?? 0) || 0)));
    const cred = Math.max(0, Math.min(CREW_MAX_CRED, Math.trunc(Number(sys.cred ?? 0) || 0)));
    const vault = Math.max(0, Math.trunc(Number(sys.vault ?? 0) || 0));
    const bank = Math.max(0, Math.trunc(Number(sys.bank ?? 0) || 0));

    // Resolve Crew Member PCs from their canonical crewUuid link.
    const pcMembers = game.actors.filter(
      (a) => a.type === "character" && matchesActorRef(a.system.crewUuid, this.actor),
    );
    const crewMembers = pcMembers.map((pc) => {
      const cls = pc.items.contents.find((i) => i.type === "class")?.name;
      const her = pc.items.contents.find((i) => i.type === "heritage")?.name;
      return {
        uuid: pc.uuid,
        name: pc.name,
        img: pc.img,
        playbookLabel: [cls, her].filter(Boolean).join(" / ") || "No Playbook",
        canEditPc: pc.isOwner,
      };
    });

    // Resolve linked Zones and their Track/Upgrade/PoC controls.
    const rawZoneUuids = Array.isArray(sys.zones)
      ? sys.zones.filter((u): u is string => typeof u === "string" && u.trim().length > 0)
      : [];
    const linkedZones: CrewZoneView[] = [];
    for (const zUuid of rawZoneUuids) {
      const zoneDoc = await fromUuid(zUuid.trim());
      if (!zoneDoc || !("items" in zoneDoc) || zoneDoc.type !== "zone") continue;
      const zSys = zoneDoc.system;
      const heat = Math.max(0, Math.min(ZONE_MAX_HEAT, Math.trunc(Number(zSys.heat ?? 0) || 0)));
      const wanted = Math.max(0, Math.min(ZONE_MAX_WANTED, Math.trunc(Number(zSys.wanted ?? 0) || 0)));
      const rep = Math.max(0, Math.min(ZONE_MAX_REP, Math.trunc(Number(zSys.rep ?? 0) || 0)));

      const zNpcs = Array.isArray(zSys.npcs)
        ? (zSys.npcs as Array<{ actorUuid?: unknown }>)
        : [];
      const zoneNpcOptions: Array<{ value: string; label: string; selected: boolean }> = [];
      const pocUuid =
        typeof zSys.pointOfContactUuid === "string" ? zSys.pointOfContactUuid.trim() : "";
      const pocDoc = pocUuid ? await fromUuid(pocUuid) : null;
      const pointOfContact =
        pocDoc && "items" in pocDoc && pocDoc.type === "npc"
          ? { uuid: pocDoc.uuid, name: pocDoc.name }
          : null;

      zoneNpcOptions.push({ value: "", label: "— None —", selected: !pointOfContact });
      for (const nEntry of zNpcs) {
        if (typeof nEntry.actorUuid !== "string" || !nEntry.actorUuid.trim()) continue;
        const npcDoc = await fromUuid(nEntry.actorUuid.trim());
        if (!npcDoc || !("items" in npcDoc) || npcDoc.type !== "npc") continue;
        zoneNpcOptions.push({
          value: npcDoc.uuid,
          label: npcDoc.name,
          selected: pointOfContact ? matchesActorRef(npcDoc.uuid, { uuid: pointOfContact.uuid, id: pointOfContact.uuid.split(".").pop() ?? "" }) : false,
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
        .filter((i) => i.type === "upgrade" && i.system.scope === "zone")
        .map(buildUpgradeView);
      const { unlocked: unlockedUpgrades, locked: lockedUpgrades } =
        partitionZoneUpgrades(zUpgrades);

      linkedZones.push({
        uuid: zoneDoc.uuid,
        name: zoneDoc.name,
        location: typeof zSys.location === "string" ? zSys.location : "",
        heat,
        wanted,
        rep,
        heatBoxes: Array.from({ length: ZONE_MAX_HEAT }, (_, i) => ({
          value: i + 1,
          filled: i + 1 <= heat,
        })),
        wantedBoxes: Array.from({ length: ZONE_MAX_WANTED }, (_, i) => ({
          value: i + 1,
          filled: i + 1 <= wanted,
        })),
        repBoxes: Array.from({ length: ZONE_MAX_REP }, (_, i) => ({
          value: i + 1,
          filled: i + 1 <= rep,
        })),
        pointOfContact,
        pocOptions: zoneNpcOptions,
        unlockedUpgrades,
        lockedUpgrades,
        zoneGmOffline: getClientCrossActorEditState(zoneDoc) === "gm-offline",
      });
    }

    // Resolve Crew's own clocks + PC members' Supply clocks.
    const ownClocks = await resolveLinkedClocks(sys.clocks);
    const supplyClocks: CrewClockView[] = ownClocks
      .filter((c) => c.category === "supply")
      .map((c) => ({ ...c, isCrewOwned: true }));
    const projectClocks: CrewClockView[] = ownClocks
      .filter((c) => c.category === "project")
      .map((c) => ({ ...c, isCrewOwned: true }));
    const otherClocks: CrewClockView[] = ownClocks
      .filter((c) => c.category !== "supply" && c.category !== "project")
      .map((c) => ({ ...c, isCrewOwned: true }));

    for (const pc of pcMembers) {
      const pcClocks = await resolveLinkedClocks(pc.system.clocks);
      for (const clk of pcClocks) {
        if (clk.category !== "supply") continue;
        if (supplyClocks.some((existing) => existing.uuid === clk.uuid)) continue;
        supplyClocks.push({
          ...clk,
          isCrewOwned: false,
          fromPcName: pc.name,
        });
      }
    }

    // Partition sys.contacts into Cohorts (isCohort === true) and Contacts (isCohort !== true).
    const rawContacts = Array.isArray(sys.contacts) ? sys.contacts : [];
    const cohorts: Array<Record<string, unknown>> = [];
    const contacts: Array<Record<string, unknown>> = [];
    for (const entry of rawContacts) {
      const rec =
        typeof entry === "string"
          ? { actorUuid: entry, standing: 0 }
          : typeof entry === "object" && entry !== null
            ? (entry as { actorUuid?: unknown; standing?: unknown })
            : null;
      if (!rec || typeof rec.actorUuid !== "string" || !rec.actorUuid.trim()) continue;
      const npc = await fromUuid(rec.actorUuid.trim());
      if (!npc || !("items" in npc) || npc.type !== "npc") continue;
      if (npc.system.isCohort === true) {
        const rawHarm = Number(npc.system.cohortHarm ?? 0);
        const harm = Number.isFinite(rawHarm) ? Math.max(0, Math.min(2, Math.trunc(rawHarm))) : 0;
        cohorts.push({
          uuid: npc.uuid,
          name: npc.name,
          img: npc.img,
          kindLabel: npc.system.cohortKind === "expert" ? "Expert" : "Gang",
          cohortType: typeof npc.system.cohortType === "string" ? npc.system.cohortType : "",
          harmBoxes: [1, 2].map((value) => ({ value, filled: value <= harm })),
          cohortArmor: npc.system.cohortArmor === true,
          cohortGmOffline: getClientCrossActorEditState(npc) === "gm-offline",
        });
      } else {
        const rawSt = Number(rec.standing ?? 0);
        const standing: Standing = rawSt === 1 ? 1 : rawSt === -1 ? -1 : 0;
        const { symbol, cssClass } = getStandingDisplay(standing);
        contacts.push({
          uuid: npc.uuid,
          name: npc.name,
          img: npc.img,
          slug: typeof npc.system.slug === "string" ? npc.system.slug : "",
          standing,
          standingSymbol: symbol,
          standingClass: cssClass,
        });
      }
    }

    // Resolve symmetric Faction relations.
    const rawRelations = Array.isArray(sys.relations)
      ? (sys.relations as Array<{ actorUuid?: unknown; status?: unknown }>)
      : [];
    const factionRelations: Array<Record<string, unknown>> = [];
    for (const rel of rawRelations) {
      if (typeof rel.actorUuid !== "string" || !rel.actorUuid.trim()) continue;
      const partner = await fromUuid(rel.actorUuid.trim());
      if (!partner || !("items" in partner)) continue;
      if (partner.type !== "faction" && partner.type !== "crew") continue;
      const status = clampRelationStatus(rel.status);
      const pTier = typeof partner.system.tier === "number" ? partner.system.tier : 1;
      const meta =
        partner.type === "faction"
          ? `Tier ${pTier} · ${FACTION_CATEGORY_LABELS[normalizeFactionCategory(partner.system.category)]}`
          : "Crew";
      factionRelations.push({
        uuid: partner.uuid,
        name: partner.name,
        img: partner.img,
        meta,
        status,
        statusLabel: formatRelationStatus(status),
        statusClass: status > 0 ? "status-pos" : status < 0 ? "status-neg" : "status-neutral",
        relationGmOffline: getClientCrossActorEditState(partner) === "gm-offline",
      });
    }

    const lvlObj = (sys.levelUp ?? {}) as {
      level?: number;
      xp?: number;
      triggers?: Array<{ label: string; events: string[] }>;
    };
    const level = typeof lvlObj.level === "number" ? lvlObj.level : 1;
    const xp = typeof lvlObj.xp === "number" ? lvlObj.xp : 0;
    const rawTriggers =
      Array.isArray(lvlObj.triggers) && lvlObj.triggers.length > 0
        ? lvlObj.triggers
        : DEFAULT_CREW_XP_TRIGGERS.map((label) => ({ label, events: [] as string[] }));
    const triggers = rawTriggers.map((t, index) => ({
      index,
      label: t.label,
      events: Array.isArray(t.events) ? t.events : [],
    }));
    const hasPendingXpEvents = computeAdvancementXp(triggers) > 0;

    const isGM = game.user?.isGM === true;

    return {
      actor: this.actor,
      system: sys,
      tabs: this._prepareTabs("primary"),
      reputation,
      reputationPhrase,
      tierOptions,
      crewAbilities,
      shipUpgradeGroups,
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
      linkedZones,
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
    bindInlineClickEdits(this.element, this.isEditable, (raw, container) =>
      container.classList.contains("crew-reputation-edit") ? formatReputationPhrase(raw) : raw,
    );

    this.element.querySelectorAll<HTMLElement>("[data-item-id]").forEach((el) => {
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        const itemId = el.dataset.itemId;
        if (itemId) this.actor.items.get(itemId)?.sheet?.render(true);
      });
    });

    this.element.querySelectorAll<HTMLElement>("[data-zone-upgrade-id]").forEach((el) => {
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

    bindInteractiveClockClicks(this.element);
    bindGmOfflineSelectGuards(this.element);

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

  override _onChangeForm(formConfig: unknown, event: Event): void {
    const target = event.target;
    if (target instanceof HTMLElement && !target.getAttribute("name")) {
      return;
    }
    super._onChangeForm(formConfig, event);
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
      await this.crew.linkContact(actor.uuid);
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
      await this.crew.linkClock(actor.uuid);
      return actor;
    }
    return null;
  }

  override async _onDropItem(_event: DragEvent, item: Item): Promise<Item | null> {
    if (!this.isEditable) return null;
    if (item.parent?.id === this.actor.id) return null;

    if (item.type === "ability" && item.system.crewAbility === true) {
      await this.actor.createEmbeddedDocuments("Item", [item.toObject()]);
      return item;
    }
    if (item.type === "upgrade" && item.system.scope !== "zone") {
      await this.actor.createEmbeddedDocuments("Item", [item.toObject()]);
      return item;
    }

    ui.notifications.warn("Only Crew Abilities and Ship Upgrades can be added to a Crew sheet.");
    return null;
  }

  async _onOpenActor(_event: Event, target: HTMLElement): Promise<void> {
    const uuid =
      target.dataset.uuid ??
      target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid ??
      target.closest<HTMLElement>("[data-contact-uuid]")?.dataset.contactUuid ??
      target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    if (!uuid) return;
    const doc = await fromUuid(uuid);
    doc?.sheet?.render(true);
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
        system: { scope: "ship", upgradeType, boxes: 1, filledBoxes: 0 },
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

  async _onToggleCoin(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const input = target as HTMLInputElement;
    const current = Math.max(
      0,
      Math.min(CREW_MAX_COIN, Math.trunc(Number(this.actor.system.coin ?? 0) || 0)),
    );
    const next = Math.max(0, Math.min(CREW_MAX_COIN, input.checked ? current + 1 : current - 1));
    await this.actor.update({ "system.coin": next });
  }

  async _onToggleCred(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const input = target as HTMLInputElement;
    const current = Math.max(
      0,
      Math.min(CREW_MAX_CRED, Math.trunc(Number(this.actor.system.cred ?? 0) || 0)),
    );
    const next = Math.max(0, Math.min(CREW_MAX_CRED, input.checked ? current + 1 : current - 1));
    await this.actor.update({ "system.cred": next });
  }

  async _onUnlinkZone(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const zoneUuid = target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    if (zoneUuid) await unlinkZoneFromCrew(this.actor, zoneUuid);
  }

  async _onSetZoneTrack(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    if (target.classList.contains("gm-offline")) {
      warnGmRequired();
      return;
    }
    const zoneUuid =
      target.dataset.zoneUuid ?? target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    const field = target.dataset.field as "heat" | "wanted" | "rep" | undefined;
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!zoneUuid || !field || !(field in ZONE_TRACK_MAX) || !clickedVal) return;
    const zoneDoc = await fromUuid(zoneUuid);
    if (!zoneDoc || !("items" in zoneDoc) || zoneDoc.type !== "zone") return;
    const maxVal = ZONE_TRACK_MAX[field];
    const current = Math.max(
      0,
      Math.min(maxVal, Math.trunc(Number(zoneDoc.system[field] ?? 0) || 0)),
    );
    const next = clickedVal === current ? current - 1 : clickedVal;
    await requestZoneStateUpdate(this.actor, zoneDoc, field, Math.max(0, Math.min(maxVal, next)));
  }

  async _onSetZoneUpgradePip(_event: Event, target: HTMLElement): Promise<void> {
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
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!zoneUuid || !itemId || !clickedVal) return;
    const zoneDoc = await fromUuid(zoneUuid);
    if (zoneDoc && "items" in zoneDoc && zoneDoc.type === "zone") {
      await requestZoneUpgradePip(this.actor, zoneDoc, itemId, clickedVal);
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
    const category = normalizeClockCategory(target.dataset.category ?? "project");
    const created = await createCategorizedClock(category, this.crew);
    created?.sheet?.render(true);
  }

  async _onOpenLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    await openLinkedClockFromTarget(target);
  }

  async _onUnlinkClock(_event: Event, target: HTMLElement): Promise<void> {
    await unlinkLinkedClockFromTarget(this.crew, target);
  }

  async _onDeleteLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    await deleteLinkedClockFromTarget(this.crew, target);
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
    const rawCurrent = Number(npc.system.cohortHarm ?? 0);
    const current = Number.isFinite(rawCurrent) ? Math.max(0, Math.min(2, Math.trunc(rawCurrent))) : 0;
    const next = clickedVal === current ? current - 1 : clickedVal;
    await requestCohortStatusUpdate(this.actor, npc, {
      cohortHarm: Math.max(0, Math.min(2, next)),
    });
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
    await requestCohortStatusUpdate(this.actor, npc, {
      cohortArmor: npc.system.cohortArmor !== true,
    });
  }

  async _onCycleContactStanding(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid = target.closest<HTMLElement>("[data-contact-uuid]")?.dataset.contactUuid;
    const rawCurrent = Number(target.dataset.standing ?? 0);
    if (!uuid) return;
    const next: Standing = rawCurrent === 0 ? 1 : rawCurrent === 1 ? -1 : 0;
    await this.crew.setContactStanding(uuid, next);
  }

  async _onUnlinkContact(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid =
      target.closest<HTMLElement>("[data-contact-uuid]")?.dataset.contactUuid ??
      target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid;
    if (uuid) {
      await this.crew.unlinkContact(uuid);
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
      await removeSymmetricFactionRelation(this.actor, uuid);
    }
  }

  async _onAddXpEvent(_event: Event, target: HTMLElement): Promise<void> {
    await handleAddXpEvent(this.crew, Number(target.dataset.index ?? -1));
  }

  async _onRemoveXpEvent(_event: Event, target: HTMLElement): Promise<void> {
    await handleRemoveXpEvent(
      this.crew,
      Number(target.dataset.triggerIndex ?? -1),
      Number(target.dataset.eventIndex ?? -1),
    );
  }

  async _onApplyXp(): Promise<void> {
    await handleApplyXp(this.crew);
  }

  async _onTrain(): Promise<void> {
    await handleTrain(this.crew);
  }
}
