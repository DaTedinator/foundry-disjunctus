import {
  ATTRIBUTE_ACTIONS,
  ATTRIBUTE_KEYS,
  DEFAULT_XP_PER_LEVEL,
  STANDARD_TRAUMA_CONDITIONS,
  SYSTEM_ID,
  matchesActorRef,
  normalizeAbilityCategory,
  normalizeClockCategory,
  type AttributeKey,
  type Standing,
} from "../data/constants.js";
import { createCategorizedClock, postSupplyClockTickPrompt } from "../documents/clock.js";
import { pushPendingEventToActor, triggerBreakTemptationEvent } from "../documents/events.js";
import { resolveAutoContactFolder } from "../documents/folders.js";
import { ensureNpcObserverOwnership } from "../documents/gm-queries.js";
import { openGenerateNpcDialog } from "../documents/npc-generator.js";
import { buildEnterTemptationPublicLog, recordSheetChange } from "../logging/change-log.js";
import {
  getWorldBooleanSetting,
  getWorldNumberSetting,
  getWorldStringSetting,
} from "../logging/settings.js";
import { resolveCharacterXpTriggers, willOverindulge } from "../logic/downtime.js";
import { getReXExplainerHtml } from "../logic/event-builders.js";
import { partitionCharacterGear } from "../logic/gear.js";
import { collectAvailableTutorUuids } from "../logic/relations.js";
import { computeCarriedLoad } from "../logic/rolls.js";
import { makeSupplyCarryKey } from "../logic/supply.js";
import { getActorSelectedTutorUuid } from "../logic/status-card-modes.js";
import { transformCharacterSubmitData } from "../logic/sheet-submit.js";
import { getUnlockedEnhancements } from "../logic/upgrades.js";
import { escapeHtml, isDefaultDocumentImage } from "../logic/text.js";
import { promptDarkSideCheck } from "../rolls/dark-side-check.js";
import { openRollDialog } from "../rolls/roll-dialog.js";
import { openUseTheForceDialog } from "../rolls/use-force-dialog.js";
import {
  getAbilitySystem,
  getCharacterSystem,
  getClassSystem,
  getCrewSystem,
  getGearSystem,
  getHeritageSystem,
  getNpcSystem,
  getSkillSystem,
  getZoneSystem,
} from "../types/system.js";
import { BaseDisjunctusActorSheet } from "./base-actor-sheet.js";
import {
  openAddArmorDialog,
  openAddHarmDialog,
  openAddTraumaDialog,
  openEditAttributeDialog,
  openEditHarmDialog,
  openTenetDialog,
} from "./character-dialogs.js";
import {
  handleAcquire,
  handleAddXpEvent,
  handleApplyXp,
  handleIndulgeVice,
  handleRecover,
  handleRemoveXpEvent,
  handleResetDowntime,
  handleTrain,
  handleWork,
  handleWorkForCoin,
  handleWorkOnProject,
} from "./character-downtime.js";
import { handleCharacterActorDrop, handleCharacterItemDrop } from "./character-drops.js";
import { getStandingDisplay } from "./contact-sheet.js";
import { openFlashbackDialog, openGrantXpDialog, openInvokeDialog } from "./downtime-dialogs.js";
import { openEventBuilderDialog } from "./event-dialogs.js";
import { EventWindow } from "./event-window.js";
import { MerchantShopWindow } from "./merchant-shop.js";
import {
  buildSupplyZoneSnapshots,
  enrichRichTextField,
  removeArrayEntry,
  resolveLinkedClocks,
  resolveSupplyClockBundles,
  updateArrayEntry,
} from "./sheet-helpers.js";

/**
 * Character sheet for Player Characters (`character` Actors).
 */
export class CharacterSheet extends BaseDisjunctusActorSheet {
  #selectedTutorSupplyClockUuid = "";

  static override DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    classes: ["character"],
    position: { width: 840, height: 790 },
    actions: {
      rollAction: CharacterSheet.prototype._onRollAction,
      rollAttribute: CharacterSheet.prototype._onRollAttribute,
      rollLifestyle: CharacterSheet.prototype._onRollLifestyle,
      rollFortune: CharacterSheet.prototype._onRollFortune,
      flashback: CharacterSheet.prototype._onFlashback,
      darkSideCheck: CharacterSheet.prototype._onDarkSideCheck,
      useTheForce: CharacterSheet.prototype._onUseTheForce,
      editAttribute: CharacterSheet.prototype._onEditAttribute,
      setPip: CharacterSheet.prototype._onSetPip,
      setForcePip: CharacterSheet.prototype._onSetForcePip,
      setStress: CharacterSheet.prototype._onSetStress,
      toggleCoin: CharacterSheet.prototype._onToggleCoin,
      setStash: CharacterSheet.prototype._onSetStash,
      addTraumaCondition: CharacterSheet.prototype._onAddTraumaCondition,
      invokeTrauma: CharacterSheet.prototype._onInvokeTrauma,
      addHarm: CharacterSheet.prototype._onAddHarm,
      invokeHarm: CharacterSheet.prototype._onInvokeHarm,
      setHealing: CharacterSheet.prototype._onSetHealing,
      toggleHarmTough: CharacterSheet.prototype._onToggleHarmTough,
      deleteHarm: CharacterSheet.prototype._onDeleteHarm,
      addArmor: CharacterSheet.prototype._onAddArmor,
      toggleArmor: CharacterSheet.prototype._onToggleArmor,
      deleteArmor: CharacterSheet.prototype._onDeleteArmor,
      selectLoad: CharacterSheet.prototype._onSelectLoad,
      clearLoad: CharacterSheet.prototype._onClearLoad,
      createGear: CharacterSheet.prototype._onCreateGear,
      toggleCarried: CharacterSheet.prototype._onToggleCarried,
      clearPlaybook: CharacterSheet.prototype._onClearPlaybook,
      openCrew: CharacterSheet.prototype._onOpenCrew,
      clearCrew: CharacterSheet.prototype._onClearCrew,
      createLinkedClock: CharacterSheet.prototype._onCreateLinkedClock,
      reTenet: CharacterSheet.prototype._onReTenet,
      editTenet: CharacterSheet.prototype._onEditTenet,
      createLinkedContact: CharacterSheet.prototype._onCreateLinkedContact,
      generateContact: CharacterSheet.prototype._onGenerateContact,
      cycleContactStanding: CharacterSheet.prototype._onCycleContactStanding,
      openContact: CharacterSheet.prototype._onOpenContact,
      unlinkContact: CharacterSheet.prototype._onUnlinkContact,
      indulgeVice: CharacterSheet.prototype._onIndulgeVice,
      addVicePurveyor: CharacterSheet.prototype._onAddVicePurveyor,
      unlinkVicePurveyor: CharacterSheet.prototype._onUnlinkVicePurveyor,
      toggleDowntimeSpendCoin: CharacterSheet.prototype._onToggleDowntimeSpendCoin,
      resetDowntime: CharacterSheet.prototype._onResetDowntime,
      acquire: CharacterSheet.prototype._onAcquire,
      work: CharacterSheet.prototype._onWork,
      workForCoin: CharacterSheet.prototype._onWorkForCoin,
      workOnProject: CharacterSheet.prototype._onWorkOnProject,
      recover: CharacterSheet.prototype._onRecover,
      selectTrainTutor: CharacterSheet.prototype._onSelectTrainTutor,
      train: CharacterSheet.prototype._onTrain,
      openSupplyMerchantShop: CharacterSheet.prototype._onOpenSupplyMerchantShop,
      openPendingEvents: CharacterSheet.prototype._onOpenPendingEvents,
      createAdHocEvent: CharacterSheet.prototype._onCreateAdHocEvent,
      grantXp: CharacterSheet.prototype._onGrantXp,
      addXpEvent: CharacterSheet.prototype._onAddXpEvent,
      removeXpEvent: CharacterSheet.prototype._onRemoveXpEvent,
      applyXp: CharacterSheet.prototype._onApplyXp,
    },
  };

  static override TABS = {
    primary: {
      initial: "main",
      tabs: [
        { id: "main", label: "Main" },
        { id: "abilities", label: "Abilities" },
        { id: "clocks", label: "Clocks" },
        { id: "details", label: "Details" },
        { id: "downtime", label: "Downtime" },
        { id: "settings", label: "Settings" },
      ],
    },
  };

  static override PARTS = {
    header: {
      template: "systems/disjunctus/templates/character/header.hbs",
    },
    tabs: {
      template: "systems/disjunctus/templates/partials/sheet-tabs.hbs",
    },
    main: {
      template: "systems/disjunctus/templates/character/main.hbs",
      scrollable: [""],
    },
    abilities: {
      template: "systems/disjunctus/templates/character/abilities.hbs",
      scrollable: [""],
    },
    clocks: {
      template: "systems/disjunctus/templates/character/clocks.hbs",
      scrollable: [""],
    },
    details: {
      template: "systems/disjunctus/templates/character/details.hbs",
      scrollable: [""],
    },
    downtime: {
      template: "systems/disjunctus/templates/character/downtime.hbs",
      scrollable: [""],
    },
    settings: {
      template: "systems/disjunctus/templates/character/settings.hbs",
      scrollable: [""],
    },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const actor = this.disjunctusActor;
    const sys = getCharacterSystem(actor);
    const derived = actor.derived;
    const forceSensitive = sys.forceSensitive;
    const caps = derived?.actionCaps ?? { maxNormalPips: 3, maxForcePips: 0, maxTotalPips: 3 };

    const attributes = ATTRIBUTE_KEYS.map((attrKey) => {
      const attrData = sys.attributes[attrKey];
      const bonus = attrData.bonus;
      const actions = ATTRIBUTE_ACTIONS[attrKey]
        .map((actionKey) => {
          const actionState = attrData.actions[actionKey];
          const pips = actionState?.pips ?? 0;
          const forcePips = actionState?.forcePips ?? 0;
          const visible = actionState?.visible === true || pips > 0 || forcePips > 0;
          return {
            key: actionKey,
            label: actionKey.charAt(0).toUpperCase() + actionKey.slice(1),
            pips,
            forcePips,
            visible,
            normalBoxes: Array.from({ length: caps.maxNormalPips }, (_, i) => ({
              value: i + 1,
              filled: i < pips,
            })),
            forceBoxes: Array.from({ length: caps.maxForcePips }, (_, i) => ({
              value: i + 1,
              filled: i < forcePips,
            })),
          };
        })
        .filter((a) => a.visible);

      return {
        key: attrKey,
        displayName: derived?.attributes[attrKey]?.displayName ?? attrKey,
        rating: derived?.attributes[attrKey]?.rating ?? 0,
        bonusRows: Array.from({ length: bonus }, (_, i) => i),
        actions,
      };
    });

    const stressVal = sys.stress.value;
    const stressMax = sys.stress.max;
    const stressBoxes = Array.from({ length: stressMax }, (_, i) => ({
      value: i + 1,
      filled: i < stressVal,
    }));

    const harmEntries = sys.harm.entries
      .map((entry, index) => ({ ...entry, index }))
      .sort((a, b) => b.level - a.level);
    const activeHarms = harmEntries.filter((h) => !h.toughedOut);
    const healingVal = sys.harm.healingValue;
    const healingTrack = [1, 2, 3, 4].map((value) => ({ value, filled: value <= healingVal }));

    const armorEntries = sys.armor.entries.map((entry, index) => ({
      ...entry,
      index,
    }));

    const selectedLoad = sys.load.selected;
    const discreetMax = sys.load.discreetMax;
    const conspicuousMax = sys.load.conspicuousMax;
    const maxLoad =
      selectedLoad === "discreet"
        ? discreetMax
        : selectedLoad === "conspicuous"
          ? conspicuousMax
          : null;

    const skillAndMinorPowers = actor.items
      .filter((i) => i.type === "skill")
      .map((item) => {
        const sSys = getSkillSystem(item);
        return {
          id: item.id,
          name: item.name,
          displayName: item.name,
          isForcePower: sSys.forceSkill,
          fine: sSys.fine,
          summary: sSys.summary,
        };
      });

    const rawCrewUuid = sys.crewUuid.trim();
    const crewDoc = rawCrewUuid ? await fromUuid(rawCrewUuid) : null;
    const resolvedCrew =
      crewDoc && "items" in crewDoc && crewDoc.type === "crew" ? crewDoc : null;

    interface CharacterGearView {
      readonly id: string;
      readonly armoryItemId: string;
      readonly crewUuid: string;
      readonly supplyItemId: string;
      readonly supplyClockUuid: string;
      readonly isPersonal: boolean;
      readonly isSupply: boolean;
      readonly name: string;
      readonly load: number;
      readonly carried: boolean;
      readonly fine: boolean;
      readonly isZeroLoad: boolean;
      readonly summary: string;
    }

    const personalGear: CharacterGearView[] = actor.items
      .filter((i) => i.type === "gear")
      .map((item) => {
        const gSys = getGearSystem(item);
        return {
          id: item.id,
          armoryItemId: "",
          crewUuid: "",
          supplyItemId: "",
          supplyClockUuid: "",
          isPersonal: true,
          isSupply: false,
          name: item.name,
          load: gSys.load,
          carried: gSys.carried,
          fine: gSys.fine,
          isZeroLoad: gSys.load === 0,
          summary: gSys.summary,
        };
      });

    const carriedArmorySet = new Set(sys.load.carriedArmoryIds);
    const armoryGearItems = resolvedCrew
      ? resolvedCrew.items.contents.filter((i) => i.type === "gear")
      : [];
    const armoryGear: CharacterGearView[] = resolvedCrew
      ? armoryGearItems.map((item) => {
          const gSys = getGearSystem(item);
          return {
            id: item.id,
            armoryItemId: item.id,
            crewUuid: resolvedCrew.uuid,
            supplyItemId: "",
            supplyClockUuid: "",
            isPersonal: false,
            isSupply: false,
            name: item.name,
            load: gSys.load,
            carried: carriedArmorySet.has(item.id),
            fine: gSys.fine,
            isZeroLoad: gSys.load === 0,
            summary: gSys.summary,
          };
        })
      : [];

    const activeZoneUuid =
      resolvedCrew ? getCrewSystem(resolvedCrew).activeZoneUuid.trim() : "";
    const supplyBundles = await resolveSupplyClockBundles(
      sys.clocks,
      activeZoneUuid,
      buildSupplyZoneSnapshots(),
    );
    const carriedSupplySet = new Set(sys.load.carriedSupplyKeys);
    const supplyLoadItems: Array<{
      readonly supplyKey: string;
      readonly type: string;
      readonly system: Record<string, unknown>;
    }> = [];
    const supplyGear: CharacterGearView[] = [];
    for (const bundle of supplyBundles) {
      for (const item of bundle.gearItems) {
        const gSys = getGearSystem(item);
        const supplyKey = makeSupplyCarryKey(bundle.clock.uuid, item.id);
        supplyLoadItems.push({ supplyKey, type: item.type, system: item.system });
        supplyGear.push({
          id: item.id,
          armoryItemId: "",
          crewUuid: "",
          supplyItemId: item.id,
          supplyClockUuid: bundle.clock.uuid,
          isPersonal: false,
          isSupply: true,
          name: item.name,
          load: gSys.load,
          carried: carriedSupplySet.has(supplyKey),
          fine: gSys.fine,
          isZeroLoad: gSys.load === 0,
          summary: gSys.summary,
        });
      }
    }

    const gearPartition = partitionCharacterGear(armoryGear, personalGear, supplyGear);
    const carriedLoad = computeCarriedLoad(
      actor.items.contents,
      armoryGearItems,
      sys.load.carriedArmoryIds,
      supplyLoadItems,
      sys.load.carriedSupplyKeys,
    );

    const currentConditions = [...sys.trauma.conditions];
    const traumaCount = currentConditions.length;
    const traumaMax = sys.trauma.max;
    const traumaBoxCount = Math.max(traumaMax, traumaCount);
    const traumaBoxes = Array.from({ length: traumaBoxCount }, (_, i) => ({
      value: i + 1,
      filled: i < traumaCount,
    }));
    const customConditions = currentConditions.filter((c) => !STANDARD_TRAUMA_CONDITIONS.includes(c));
    const traumaOptions = [...STANDARD_TRAUMA_CONDITIONS, ...customConditions].map((label) => ({
      label,
      active: currentConditions.includes(label),
    }));
    const headerCompact = harmEntries.length + traumaCount > 4;

    const linkedClocks = await resolveLinkedClocks(sys.clocks);
    const supplyClocks = linkedClocks.filter((c) => c.category === "supply");
    const projectClocks = linkedClocks.filter((c) => c.category === "project");
    const otherClocks = linkedClocks.filter((c) => c.category !== "supply" && c.category !== "project");

    const linkedContacts: Array<Record<string, unknown>> = [];
    for (const entry of sys.contacts) {
      const doc = await fromUuid(entry.actorUuid);
      if (doc?.type === "npc") {
        const { symbol, cssClass } = getStandingDisplay(entry.standing);
        linkedContacts.push({
          uuid: doc.uuid,
          name: doc.name,
          img: doc.img,
          hasCustomImage: !isDefaultDocumentImage(doc.img),
          slug: getNpcSystem(doc).slug,
          standing: entry.standing,
          standingSymbol: symbol,
          standingClass: cssClass,
        });
      }
    }

    const coin = sys.coin;
    const stash = sys.stash;
    const downtimeActionsTaken = sys.downtime.actionsTaken;
    const downtimeSpendCoin = sys.downtime.spendCoin;
    const linkedVicePurveyors: Array<{
      readonly uuid: string;
      readonly name: string;
      readonly slug: string;
      readonly vicePurveyorType: string;
    }> = [];
    for (const vpUuid of sys.vicePurveyors) {
      if (!vpUuid.trim()) continue;
      const vpDoc = await fromUuid(vpUuid.trim());
      if (!vpDoc || !("items" in vpDoc) || vpDoc.type !== "npc") continue;
      const vpSys = getNpcSystem(vpDoc);
      linkedVicePurveyors.push({
        uuid: vpDoc.uuid,
        name: vpDoc.name,
        slug: vpSys.slug,
        vicePurveyorType: vpSys.vicePurveyorType,
      });
    }

    const level = sys.levelUp.level;
    const xp = sys.levelUp.xp;
    const xpPerLevel = getWorldNumberSetting("xpPerLevel", DEFAULT_XP_PER_LEVEL);
    const embeddedClassItem = actor.items.contents.find((i) => i.type === "class");
    const classNatures = embeddedClassItem ? getClassSystem(embeddedClassItem).nature : [];
    const rawTriggers = resolveCharacterXpTriggers(sys.levelUp.triggers, classNatures);
    const triggers = rawTriggers.map((t, index) => ({
      index,
      number: index + 1,
      label: t.label,
      events: t.events,
    }));

    const isGM = game.user?.isGM === true;
    const gmClockTemplate = getWorldStringSetting("defaultClockFolder") || "@name/@clock.type";
    const gmContactTemplate = getWorldStringSetting("defaultContactFolder") || "@name Contacts";
    const linkedCrew = resolvedCrew ? { uuid: resolvedCrew.uuid, name: resolvedCrew.name } : null;

    // Collect unlocked Tutors from the Crew's Active Zone (or across all linked Zones),
    // plus usable Tutors and Merchants from linked Supply Clocks.
    const persistedTutorUuid = getActorSelectedTutorUuid(actor);
    let hasActiveZoneFilter = false;
    let activeZoneName = "";
    const availableTutors: Array<{
      readonly uuid: string;
      readonly name: string;
      readonly slug: string;
      readonly zoneName: string;
      readonly isSupply: boolean;
      readonly supplyClockUuid: string;
      readonly supplyClockName: string;
      readonly selected: boolean;
    }> = [];
    if (crewDoc && "items" in crewDoc && crewDoc.type === "crew") {
      const cSys = getCrewSystem(crewDoc);
      const resolvedZones: Array<{
        readonly uuid: string;
        readonly id: string;
        readonly name: string;
        readonly tutors: ReturnType<typeof getZoneSystem>["tutors"];
      }> = [];
      for (const zUuid of cSys.zones) {
        if (!zUuid.trim()) continue;
        const zDoc = await fromUuid(zUuid.trim());
        if (!zDoc || !("items" in zDoc) || zDoc.type !== "zone") continue;
        resolvedZones.push({
          uuid: zDoc.uuid,
          id: zDoc.id,
          name: zDoc.name,
          tutors: getZoneSystem(zDoc).tutors,
        });
      }
      const activeZoneMatch = cSys.activeZoneUuid.trim()
        ? resolvedZones.find(
            (z) =>
              z.uuid === cSys.activeZoneUuid.trim() ||
              cSys.activeZoneUuid.trim().endsWith(`.Actor.${z.id}`) ||
              cSys.activeZoneUuid.trim() === `Actor.${z.id}`,
          )
        : undefined;
      if (activeZoneMatch) {
        hasActiveZoneFilter = true;
        activeZoneName = activeZoneMatch.name;
      }

      const candidateTutors = collectAvailableTutorUuids(cSys.activeZoneUuid, resolvedZones);
      for (const cand of candidateTutors) {
        const tutorDoc = await fromUuid(cand.tutorUuid);
        if (!tutorDoc || !("items" in tutorDoc) || tutorDoc.type !== "npc") continue;
        availableTutors.push({
          uuid: tutorDoc.uuid,
          name: tutorDoc.name,
          slug: getNpcSystem(tutorDoc).slug,
          zoneName: cand.zoneName,
          isSupply: false,
          supplyClockUuid: "",
          supplyClockName: "",
          selected:
            persistedTutorUuid === tutorDoc.uuid && !this.#selectedTutorSupplyClockUuid,
        });
      }
    }

    const supplyMerchants: Array<{
      readonly uuid: string;
      readonly name: string;
      readonly slug: string;
      readonly supplyClockUuid: string;
      readonly supplyClockName: string;
    }> = [];
    for (const bundle of supplyBundles) {
      for (const npcDoc of bundle.usableNpcs) {
        const nSys = getNpcSystem(npcDoc);
        if (nSys.isTutor && !availableTutors.some((t) => t.uuid === npcDoc.uuid)) {
          availableTutors.push({
            uuid: npcDoc.uuid,
            name: npcDoc.name,
            slug: nSys.slug,
            zoneName: `Supply: ${bundle.clock.name}`,
            isSupply: true,
            supplyClockUuid: bundle.clock.uuid,
            supplyClockName: bundle.clock.name,
            selected: persistedTutorUuid === npcDoc.uuid,
          });
        }
        if (nSys.isMerchant && !supplyMerchants.some((m) => m.uuid === npcDoc.uuid)) {
          supplyMerchants.push({
            uuid: npcDoc.uuid,
            name: npcDoc.name,
            slug: nSys.slug,
            supplyClockUuid: bundle.clock.uuid,
            supplyClockName: bundle.clock.name,
          });
        }
      }
    }
    const effectiveSelectedTutorUuid = availableTutors.some((t) => t.uuid === persistedTutorUuid)
      ? persistedTutorUuid
      : "";
    if (!effectiveSelectedTutorUuid) {
      this.#selectedTutorSupplyClockUuid = "";
    }
    const [lookField, biographyField, notesField] = await Promise.all([
      enrichRichTextField(sys.look, actor, this.isEditable),
      enrichRichTextField(sys.biography, actor, this.isEditable),
      enrichRichTextField(sys.notes, actor, this.isEditable),
    ]);
    const embeddedHeritage = actor.items.contents.find((i) => i.type === "heritage") ?? null;
    const heritageRexExplainerHtml = embeddedHeritage
      ? getReXExplainerHtml(getHeritageSystem(embeddedHeritage).alignment)
      : "";

    return {
      actor,
      system: sys,
      lookField,
      biographyField,
      notesField,
      derived,
      forceSensitive,
      tabs: this._prepareTabs("primary"),
      attributes,
      stressValue: stressVal,
      willOverindulge: willOverindulge(stressVal, sys.tempted),
      stressMax,
      stressBoxes,
      traumaBoxes,
      traumaOptions,
      coin,
      stash,
      coinBoxes: Array.from({ length: 4 }, (_, i) => ({ index: i, checked: i < coin })),
      stashBoxes: Array.from({ length: 40 }, (_, i) => ({
        value: i + 1,
        checked: i + 1 <= stash,
        isLifestyleCol: (i + 1) % 10 === 0,
      })),
      harmEntries,
      activeHarms,
      hasHarms: harmEntries.length > 0,
      healingTrack,
      armorEntries,
      selectedLoad,
      isDiscreet: selectedLoad === "discreet",
      isConspicuous: selectedLoad === "conspicuous",
      discreetMax,
      conspicuousMax,
      maxLoad,
      carriedLoad,
      isOverLoad: maxLoad !== null && carriedLoad > maxLoad,
      namePlaceholder: sys.useAliasAsName ? "Alias" : "Character Name",
      headerCompact,
      skillAndMinorPowers,
      discreetGear: gearPartition.discreet,
      discreetArmoryGear: gearPartition.discreetArmory,
      discreetPersonalGear: gearPartition.discreetPersonal,
      discreetSupplyGear: gearPartition.discreetSupply,
      conspicuousGear: gearPartition.conspicuous,
      conspicuousArmoryGear: gearPartition.conspicuousArmory,
      conspicuousPersonalGear: gearPartition.conspicuousPersonal,
      conspicuousSupplyGear: gearPartition.conspicuousSupply,
      embeddedClass: actor.items.contents.find((i) => i.type === "class") ?? null,
      embeddedHeritage,
      heritageRexExplainerHtml,
      linkedCrew,
      availableTutors,
      supplyMerchants,
      hasActiveZoneFilter,
      activeZoneName,
      selectedTutorUuid: effectiveSelectedTutorUuid,
      soloTutorSelected: effectiveSelectedTutorUuid === "",
      abilities: actor.items
        .filter((i) => i.type === "ability")
        .map((item) => {
          const abSys = getAbilitySystem(item);
          return {
            id: item.id,
            name: item.name,
            isForcePower: abSys.forcePower,
            category: abSys.forcePower ? abSys.category.trim() : normalizeAbilityCategory(abSys.category),
            summary: abSys.summary,
            unlockedEnhancements: getUnlockedEnhancements(abSys.enhancements),
          };
        }),
      linkedClocks,
      supplyClocks,
      projectClocks,
      otherClocks,
      linkedContacts,
      downtimeActionsTaken,
      downtimeSpendCoin,
      linkedVicePurveyors,
      level,
      xp,
      xpPerLevel,
      readyToLevel: xp >= xpPerLevel,
      triggers,
      hasPendingXpEvents: triggers.some((t) => t.events.length > 0),
      isGM,
      canCreateContact: this.isEditable && (isGM || !getWorldBooleanSetting("restrictPlayerContacts")),
      pendingEventsCount: sys.pendingEvents.length,
      hasPendingEvents: sys.pendingEvents.length > 0,
      gmClockTemplate,
      gmContactTemplate,
      ...this.prepareClockStyleContext(),
      hasCustomImage: !isDefaultDocumentImage(actor.img),
      editable: this.isEditable,
      isUnlinkedToken: actor.isToken === true && actor.token?.actorLink === false,
    };
  }

  override async _onRender(
    context: Record<string, unknown>,
    options: Record<string, unknown>,
  ): Promise<void> {
    await super._onRender(context, options);

    this.bindCommonEnhancements(this.element, {
      bindItemContextMenu: true,
    });

    this.element.querySelectorAll<HTMLElement>("[data-armory-item-id]").forEach((el) => {
      if (el.dataset.armoryContextBound === "true") return;
      el.dataset.armoryContextBound = "true";
      el.addEventListener("contextmenu", async (ev) => {
        ev.preventDefault();
        const crewUuid = el.dataset.crewUuid;
        const armoryItemId = el.dataset.armoryItemId;
        if (!crewUuid || !armoryItemId) return;
        const crew = await fromUuid(crewUuid);
        if (crew && "items" in crew) {
          crew.items.get(armoryItemId)?.sheet?.render(true);
        }
      });
    });

    this.element.querySelectorAll<HTMLElement>("[data-supply-item-id]").forEach((el) => {
      if (el.dataset.supplyContextBound === "true") return;
      el.dataset.supplyContextBound = "true";
      el.addEventListener("contextmenu", async (ev) => {
        ev.preventDefault();
        const clockUuid = el.dataset.supplyClockUuid;
        const supplyItemId = el.dataset.supplyItemId;
        if (!clockUuid || !supplyItemId) return;
        const clockDoc = await fromUuid(clockUuid);
        if (clockDoc && "items" in clockDoc) {
          clockDoc.items.get(supplyItemId)?.sheet?.render(true);
        }
      });
    });

    if (!this.isEditable) return;

    this.element.querySelectorAll<HTMLElement>(".harm-row[data-harm-index]").forEach((el) => {
      if (el.dataset.harmContextBound === "true") return;
      el.dataset.harmContextBound = "true";
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        const idx = Number(el.dataset.harmIndex ?? -1);
        if (idx >= 0) void openEditHarmDialog(this.disjunctusActor, idx);
      });
    });
  }

  override _processFormData(
    event: Event | null,
    form: HTMLFormElement,
    formData: foundry.applications.ux.FormDataExtended,
  ): Record<string, unknown> {
    const expanded = super._processFormData(event, form, formData);
    return transformCharacterSubmitData(expanded, this.actor);
  }

  override async _processSubmitData(
    event: Event | null,
    form: HTMLFormElement,
    submitData: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): Promise<unknown> {
    const wasTempted = getCharacterSystem(this.actor).tempted;
    const rawSubmitSys =
      typeof submitData.system === "object" && submitData.system !== null
        ? (submitData.system as { tempted?: unknown })
        : undefined;
    const hasTempted = typeof rawSubmitSys?.tempted === "boolean";
    const nextTempted = hasTempted ? (rawSubmitSys.tempted as boolean) : wasTempted;

    const result = await super._processSubmitData(event, form, submitData, options);

    if (hasTempted && nextTempted !== wasTempted) {
      await recordSheetChange(
        "stress",
        this.actor,
        nextTempted ? "Tempted: No → Yes" : "Tempted: Yes → No",
        "system.tempted",
        wasTempted,
        nextTempted,
        undefined,
        nextTempted ? { publicLog: buildEnterTemptationPublicLog(this.actor) } : undefined,
      );
    }

    return result;
  }

  override async _onDropActor(event: DragEvent, actor: Actor): Promise<Actor | null> {
    if (!this.isEditable) return null;
    const targetEl = event.target instanceof HTMLElement ? event.target : null;
    if (actor.type === "npc" && targetEl?.closest(".dt-vice-block")) {
      const current = getCharacterSystem(this.actor).vicePurveyors;
      if (!current.some((u) => matchesActorRef(u, actor))) {
        await this.actor.update({ "system.vicePurveyors": [...current, actor.uuid] });
        if (game.user?.isGM === true) {
          await ensureNpcObserverOwnership(actor);
        }
      }
      return actor;
    }
    return handleCharacterActorDrop(this.disjunctusActor, actor);
  }

  override async _onDropItem(event: DragEvent, item: Item): Promise<Item | null> {
    if (!this.isEditable) return null;
    if (this.actor.uuid === item.parent?.uuid) {
      return super._onDropItem(event, item);
    }
    return handleCharacterItemDrop(this.disjunctusActor, item);
  }

  async _onRollAction(_event: Event, target: HTMLElement): Promise<void> {
    const attrKey = target.dataset.attribute as AttributeKey | undefined;
    const actionKey = target.dataset.actionKey;
    if (attrKey && actionKey) {
      await openRollDialog(this.disjunctusActor, "threat", `action:${attrKey}:${actionKey}`);
    }
  }

  async _onRollAttribute(_event: Event, target: HTMLElement): Promise<void> {
    const attrKey = target.dataset.attribute as AttributeKey | undefined;
    if (attrKey) await openRollDialog(this.disjunctusActor, "push", `attr:${attrKey}`);
  }

  async _onRollLifestyle(): Promise<void> {
    await openRollDialog(this.disjunctusActor, "threat", "lifestyle");
  }

  async _onRollFortune(): Promise<void> {
    await openRollDialog(this.disjunctusActor, "fortune", "attr:resolve");
  }

  async _onFlashback(): Promise<void> {
    await openFlashbackDialog(this.disjunctusActor);
  }

  async _onDarkSideCheck(): Promise<void> {
    await promptDarkSideCheck(this.disjunctusActor);
  }

  async _onUseTheForce(): Promise<void> {
    await openUseTheForceDialog(this.disjunctusActor);
  }

  async _onEditAttribute(_event: Event, target: HTMLElement): Promise<void> {
    const attrKey = target.dataset.attribute as AttributeKey | undefined;
    if (attrKey) await openEditAttributeDialog(this.disjunctusActor, attrKey);
  }

  async #setActionPipField(
    target: HTMLElement,
    field: "pips" | "forcePips",
    labelSuffix: string,
  ): Promise<void> {
    const attrKey = target.dataset.attribute as AttributeKey | undefined;
    const actionKey = target.dataset.actionKey;
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!attrKey || !actionKey || !clickedVal) return;

    const current =
      getCharacterSystem(this.actor).attributes[attrKey].actions[actionKey]?.[field] ?? 0;
    const next = clickedVal === 1 && current === 1 ? 0 : clickedVal;
    await this.disjunctusActor.updateLogged(
      "pips",
      `${actionKey} ${labelSuffix}: ${current} → ${next}`,
      `system.attributes.${attrKey}.actions.${actionKey}.${field}`,
      next,
    );
  }

  async _onSetPip(_event: Event, target: HTMLElement): Promise<void> {
    await this.#setActionPipField(target, "pips", "pips");
  }

  async _onSetForcePip(_event: Event, target: HTMLElement): Promise<void> {
    await this.#setActionPipField(target, "forcePips", "Force pips");
  }

  async _onSetStress(_event: Event, target: HTMLElement): Promise<void> {
    const clickedVal = Number(target.dataset.value ?? 0);
    const current = getCharacterSystem(this.actor).stress.value;
    const next = clickedVal === 1 && current === 1 ? 0 : clickedVal;
    await this.disjunctusActor.setStressValue(next);
  }

  async _onToggleCoin(_event: Event, target: HTMLElement): Promise<void> {
    const input = target as HTMLInputElement;
    const current = getCharacterSystem(this.actor).coin;
    const next = Math.max(0, Math.min(4, input.checked ? current + 1 : current - 1));
    await this.disjunctusActor.updateLogged("coinStash", `Coin: ${current} → ${next}`, "system.coin", next);
  }

  async _onSetStash(_event: Event, target: HTMLElement): Promise<void> {
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!clickedVal) return;
    const current = getCharacterSystem(this.actor).stash;
    const next = clickedVal <= current ? clickedVal - 1 : clickedVal;
    await this.disjunctusActor.updateLogged("coinStash", `Stash: ${current} → ${next}`, "system.stash", next);
  }

  async _onAddTraumaCondition(): Promise<void> {
    await openAddTraumaDialog(this.disjunctusActor);
  }

  async _onInvokeTrauma(_event: Event, target: HTMLElement): Promise<void> {
    const label = target.dataset.condition;
    if (label) await openInvokeDialog(this.disjunctusActor, "Trauma", label);
  }

  async _onAddHarm(): Promise<void> {
    await openAddHarmDialog(this.disjunctusActor);
  }

  async _onInvokeHarm(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    const entry = getCharacterSystem(this.actor).harm.entries[idx];
    if (entry) {
      await openInvokeDialog(this.disjunctusActor, "Harm", `L${entry.level} ${entry.label}`, {
        harmIndex: idx,
      });
    }
  }

  async _onSetHealing(_event: Event, target: HTMLElement): Promise<void> {
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!clickedVal) return;
    const current = getCharacterSystem(this.actor).harm.healingValue;
    const next = clickedVal === 1 && current === 1 ? 0 : clickedVal;
    await this.disjunctusActor.updateLogged(
      "harm",
      `Healing: ${current} → ${next}`,
      "system.harm.healingValue",
      next,
    );
  }

  async _onToggleHarmTough(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    const next = updateArrayEntry(getCharacterSystem(this.actor).harm.entries, idx, (e) => ({
      ...e,
      toughedOut: !e.toughedOut,
    }));
    if (next) await this.disjunctusActor.updateLogged("harm", "Toggled Harm Tough Out", "system.harm.entries", next);
  }

  async _onDeleteHarm(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    const current = getCharacterSystem(this.actor).harm.entries;
    const next = removeArrayEntry(current, idx);
    if (next) {
      await this.disjunctusActor.updateLogged(
        "harm",
        `Removed Harm: ${current[idx]?.label ?? ""}`,
        "system.harm.entries",
        next,
      );
    }
  }

  async _onAddArmor(): Promise<void> {
    await openAddArmorDialog(this.disjunctusActor);
  }

  async _onToggleArmor(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    const next = updateArrayEntry(getCharacterSystem(this.actor).armor.entries, idx, (e) => ({
      ...e,
      used: !e.used,
    }));
    if (next) await this.disjunctusActor.updateLogged("armor", "Toggled Armor", "system.armor.entries", next);
  }

  async _onDeleteArmor(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    const next = removeArrayEntry(getCharacterSystem(this.actor).armor.entries, idx);
    if (next) await this.disjunctusActor.updateLogged("armor", "Removed Armor", "system.armor.entries", next);
  }

  async _onSelectLoad(_event: Event, target: HTMLElement): Promise<void> {
    const choice = target.dataset.load as "discreet" | "conspicuous" | undefined;
    if (!choice) return;
    const selected = getCharacterSystem(this.actor).load.selected;
    const next = selected === choice ? "" : choice;
    await this.disjunctusActor.updateLogged("gear", `Load: ${next || "None"}`, "system.load.selected", next);
  }

  async _onClearLoad(): Promise<void> {
    if (!this.isEditable) return;
    const updates = this.actor.items
      .filter((i) => i.type === "gear" && getGearSystem(i).carried)
      .map((item) => ({ _id: item.id, "system.carried": false }));
    if (updates.length > 0) {
      await this.actor.updateEmbeddedDocuments("Item", updates);
    }
    if (getCharacterSystem(this.actor).load.carriedArmoryIds.length > 0) {
      await this.actor.update({ "system.load.carriedArmoryIds": [] });
    }
    await this.disjunctusActor.updateLogged("gear", "Cleared Load", "system.load.selected", "");
  }

  async _onCreateGear(_event: Event, target: HTMLElement): Promise<void> {
    const isSkill = target.dataset.skill === "true";
    if (isSkill) {
      const created = await this.actor.createEmbeddedDocuments("Item", [
        {
          name: "New Skill",
          type: "skill",
          system: {
            forceSkill: false,
            fine: false,
            rarity: "common",
            itemTags: [],
          },
        },
      ]);
      created[0]?.sheet?.render(true);
      return;
    }
    const loadVal = Number(target.dataset.load ?? 1);
    const label = loadVal >= 2 ? "New Heavy Item" : "New Light Item";
    const created = await this.actor.createEmbeddedDocuments("Item", [
      {
        name: label,
        type: "gear",
        system: {
          load: loadVal,
          rarity: "common",
          carried: false,
          itemTags: [],
        },
      },
    ]);
    created[0]?.sheet?.render(true);
  }

  async _onToggleCarried(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const armoryRow = target.closest<HTMLElement>("[data-armory-item-id]");
    const armoryItemId = armoryRow?.dataset.armoryItemId;
    if (armoryItemId) {
      const currentIds = getCharacterSystem(this.actor).load.carriedArmoryIds;
      const isCarried = currentIds.includes(armoryItemId);
      const nextIds = isCarried
        ? currentIds.filter((id) => id !== armoryItemId)
        : [...currentIds, armoryItemId];
      const crewUuid = armoryRow?.dataset.crewUuid || getCharacterSystem(this.actor).crewUuid;
      const crewDoc = crewUuid ? await fromUuid(crewUuid) : null;
      const armoryItemName =
        crewDoc && "items" in crewDoc
          ? (crewDoc.items.get(armoryItemId)?.name ?? "Armory Item")
          : "Armory Item";
      await this.disjunctusActor.updateLogged(
        "gear",
        `${isCarried ? "Stowed" : "Carried"} ${armoryItemName}`,
        "system.load.carriedArmoryIds",
        nextIds,
      );
      return;
    }

    const supplyRow = target.closest<HTMLElement>("[data-supply-item-id]");
    const supplyItemId = supplyRow?.dataset.supplyItemId;
    const supplyClockUuid = supplyRow?.dataset.supplyClockUuid;
    if (supplyItemId && supplyClockUuid) {
      const supplyKey = makeSupplyCarryKey(supplyClockUuid, supplyItemId);
      const currentKeys = getCharacterSystem(this.actor).load.carriedSupplyKeys;
      const isCarried = currentKeys.includes(supplyKey);
      const nextKeys = isCarried
        ? currentKeys.filter((k) => k !== supplyKey)
        : [...currentKeys, supplyKey];
      const clockDoc = await fromUuid(supplyClockUuid);
      const supplyItemName =
        clockDoc && "items" in clockDoc
          ? (clockDoc.items.get(supplyItemId)?.name ?? "Supply Item")
          : "Supply Item";
      await this.disjunctusActor.updateLogged(
        "gear",
        `${isCarried ? "Stowed" : "Carried"} ${supplyItemName}`,
        "system.load.carriedSupplyKeys",
        nextKeys,
      );
      if (!isCarried && clockDoc && "items" in clockDoc && clockDoc.type === "clock") {
        await postSupplyClockTickPrompt(clockDoc, this.actor, `Carried supply item: ${supplyItemName}`);
      }
      return;
    }

    const itemId = target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    const item = itemId ? this.actor.items.get(itemId) : undefined;
    if (!item) return;
    const next = !getGearSystem(item).carried;
    await this.disjunctusActor.updateLogged(
      "gear",
      `${next ? "Carried" : "Stowed"} ${item.name}`,
      "system.carried",
      next,
      item.id,
    );
  }

  async _onClearPlaybook(_event: Event, target: HTMLElement): Promise<void> {
    const itemType = target.dataset.type;
    if (!itemType) return;
    const ids = this.actor.items.filter((i) => i.type === itemType).map((i) => i.id);
    if (ids.length > 0) await this.actor.deleteEmbeddedDocuments("Item", ids);
  }

  async _onOpenCrew(): Promise<void> {
    const rawCrewUuid = getCharacterSystem(this.actor).crewUuid.trim();
    if (!rawCrewUuid) return;
    const doc = await fromUuid(rawCrewUuid);
    doc?.sheet?.render(true);
  }

  async _onClearCrew(): Promise<void> {
    if (!this.isEditable) return;
    await this.actor.update({ "system.crewUuid": "" });
  }

  async _onCreateLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const category = normalizeClockCategory(target.dataset.category ?? "project");
    const created = await createCategorizedClock(category, this.disjunctusActor);
    created?.sheet?.render(true);
  }

  async _onReTenet(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    if (idx >= 0) {
      await triggerBreakTemptationEvent(this.disjunctusActor, idx);
    }
  }

  async _onEditTenet(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    if (idx >= 0) {
      await openTenetDialog(this.disjunctusActor, idx, true);
      await this.render();
    }
  }

  async _onCreateLinkedContact(): Promise<void> {
    if (game.user?.isGM !== true && getWorldBooleanSetting("restrictPlayerContacts")) {
      ui.notifications.warn("Only the GM can create new Contacts.");
      return;
    }
    const folderId = await resolveAutoContactFolder(this.actor);
    const created = await Actor.create({
      name: "New Contact",
      type: "npc",
      ...(folderId ? { folder: folderId } : {}),
      system: {
        slug: "",
        species: "",
        factionName: "",
        factionUuid: "",
        description: "",
        contactTags: [],
        clocks: [],
        autoSortClocks: true,
        notes: "",
      },
    });
    if (created) {
      await this.disjunctusActor.linkContact(created.uuid);
      created.sheet?.render(true);
    }
  }

  async _onGenerateContact(): Promise<void> {
    if (!this.isEditable || game.user?.isGM !== true) return;
    await openGenerateNpcDialog({
      linkToCharacter: this.disjunctusActor,
      defaultIsContact: true,
    });
  }

  async _onCycleContactStanding(_event: Event, target: HTMLElement): Promise<void> {
    const uuid = target.closest<HTMLElement>("[data-contact-uuid]")?.dataset.contactUuid;
    const rawCurrent = Number(target.dataset.standing ?? 0);
    if (!uuid) return;
    const next: Standing = rawCurrent === 0 ? 1 : rawCurrent === 1 ? -1 : 0;
    await this.disjunctusActor.setContactStanding(uuid, next);
  }

  async _onOpenContact(_event: Event, target: HTMLElement): Promise<void> {
    const uuid = target.closest<HTMLElement>("[data-contact-uuid]")?.dataset.contactUuid;
    const doc = uuid ? await fromUuid(uuid) : null;
    doc?.sheet?.render(true);
  }

  async _onUnlinkContact(_event: Event, target: HTMLElement): Promise<void> {
    const uuid = target.closest<HTMLElement>("[data-contact-uuid]")?.dataset.contactUuid;
    if (uuid) {
      await this.disjunctusActor.unlinkContact(uuid);
    }
  }

  async _onIndulgeVice(): Promise<void> {
    if (!this.isEditable) return;
    await handleIndulgeVice(this.disjunctusActor);
  }

  async _onAddVicePurveyor(): Promise<void> {
    if (!this.isEditable) return;
    const current = getCharacterSystem(this.actor).vicePurveyors;
    const candidates = game.actors
      .filter((a) => a.type === "npc" && !current.some((u) => matchesActorRef(u, a)))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (candidates.length === 0) {
      ui.notifications.info("No available NPCs to link as a Vice Purveyor.");
      return;
    }
    const purveyors = candidates.filter((a) => getNpcSystem(a).isVicePurveyor);
    const others = candidates.filter((a) => !getNpcSystem(a).isVicePurveyor);
    const renderOption = (a: Actor): string => {
      const npcSys = getNpcSystem(a);
      const hint = npcSys.vicePurveyorType || npcSys.slug;
      const suffix = hint ? ` (${hint})` : "";
      return `<option value="${escapeHtml(a.uuid)}">${escapeHtml(a.name + suffix)}</option>`;
    };
    const optionsHtml = [
      purveyors.length > 0
        ? `<optgroup label="Vice Purveyors">${purveyors.map(renderOption).join("")}</optgroup>`
        : "",
      others.length > 0
        ? `<optgroup label="Other NPCs">${others.map(renderOption).join("")}</optgroup>`
        : "",
    ].join("");
    const selectedUuid = (await foundry.applications.api.DialogV2.wait({
      window: { title: `Add Vice Purveyor — ${this.actor.name}` },
      content: `<form class="disjunctus-roll-dialog"><div class="form-group"><label>Vice Purveyor</label><select name="purveyorUuid">${optionsHtml}</select></div></form>`,
      buttons: [
        {
          action: "add",
          label: "Link Purveyor",
          default: true,
          callback: (_ev, _btn, dialog) =>
            dialog.element.querySelector<HTMLSelectElement>('select[name="purveyorUuid"]')?.value ?? "",
        },
        { action: "cancel", label: "Cancel" },
      ],
      rejectClose: false,
    })) as string | null;
    if (!selectedUuid || selectedUuid === "cancel") return;
    const chosen = await fromUuid(selectedUuid);
    if (!chosen || !("items" in chosen) || chosen.type !== "npc") return;
    if (!current.some((u) => matchesActorRef(u, chosen))) {
      await this.actor.update({ "system.vicePurveyors": [...current, chosen.uuid] });
      if (game.user?.isGM === true) {
        await ensureNpcObserverOwnership(chosen);
      }
    }
  }

  async _onUnlinkVicePurveyor(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const uuid = target.dataset.uuid;
    if (!uuid) return;
    const next = getCharacterSystem(this.actor).vicePurveyors.filter(
      (u) => !matchesActorRef(u, { uuid, id: uuid.split(".").pop() ?? "" }),
    );
    await this.actor.update({ "system.vicePurveyors": next });
  }

  async _onToggleDowntimeSpendCoin(): Promise<void> {
    if (!this.isEditable) return;
    const current = getCharacterSystem(this.actor).downtime.spendCoin;
    await this.actor.update({ "system.downtime.spendCoin": !current });
  }

  async _onResetDowntime(): Promise<void> {
    if (!this.isEditable) return;
    await handleResetDowntime(this.disjunctusActor);
  }

  async _onAcquire(): Promise<void> {
    if (!this.isEditable) return;
    await handleAcquire(this.disjunctusActor);
  }

  async _onWork(): Promise<void> {
    if (!this.isEditable) return;
    await handleWork(this.disjunctusActor);
  }

  async _onWorkForCoin(): Promise<void> {
    if (!this.isEditable) return;
    await handleWorkForCoin(this.disjunctusActor);
  }

  async _onWorkOnProject(): Promise<void> {
    if (!this.isEditable) return;
    await handleWorkOnProject(this.disjunctusActor);
  }

  async _onRecover(): Promise<void> {
    if (!this.isEditable) return;
    await handleRecover(this.disjunctusActor);
  }

  async _onSelectTrainTutor(_event: Event, target: HTMLElement): Promise<void> {
    const nextUuid = (target.dataset.tutorUuid ?? "").trim();
    this.#selectedTutorSupplyClockUuid = target.dataset.supplyClockUuid ?? "";
    if (this.isEditable) {
      await this.actor.update({ [`flags.${SYSTEM_ID}.selectedTutorUuid`]: nextUuid });
    }
  }

  async _onTrain(): Promise<void> {
    if (!this.isEditable) return;
    const selectedUuid = getActorSelectedTutorUuid(this.actor);
    let tutorActor: Actor | null = null;
    if (selectedUuid) {
      const doc = await fromUuid(selectedUuid);
      if (doc && "items" in doc) {
        tutorActor = doc;
      }
    }
    let supplyClockActor: Actor | null = null;
    if (this.#selectedTutorSupplyClockUuid) {
      const cDoc = await fromUuid(this.#selectedTutorSupplyClockUuid);
      if (cDoc && "items" in cDoc && cDoc.type === "clock") {
        supplyClockActor = cDoc;
      }
    }
    await handleTrain(this.disjunctusActor, tutorActor, supplyClockActor);
  }

  async _onOpenSupplyMerchantShop(_event: Event, target: HTMLElement): Promise<void> {
    const merchantUuid = target.dataset.merchantUuid;
    const supplyClockUuid = target.dataset.supplyClockUuid;
    if (!merchantUuid) return;
    const doc = await fromUuid(merchantUuid);
    if (doc && "items" in doc && doc.type === "npc") {
      await MerchantShopWindow.openForMerchant(doc, {
        ...(supplyClockUuid ? { supplyClockUuid } : {}),
      });
    }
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
}
