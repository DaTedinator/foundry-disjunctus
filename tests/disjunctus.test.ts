import { mockState, type MockToken } from "./foundry-mocks.js";

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import esbuild from "esbuild";

import { CharacterData } from "../src/data/actor/character.js";
import { CrewData } from "../src/data/actor/crew.js";
import { FactionData } from "../src/data/actor/faction.js";
import { NpcData } from "../src/data/actor/npc.js";
import { ZoneData } from "../src/data/actor/zone.js";
import { ClockData } from "../src/data/clocks/clock.js";
import {
  DEFAULT_CREW_XP_TRIGGERS,
  isForceUnlockingItem,
  matchesActorRef,
  normalizeAbilityCategory,
  normalizeClockCategory,
} from "../src/data/constants.js";
import { ClassData } from "../src/data/item/class.js";
import { HeritageData } from "../src/data/item/heritage.js";
import { UpgradeData } from "../src/data/item/upgrade.js";
import type { DisjunctusActor } from "../src/documents/actor.js";
import {
  cleanupDeletedActorLinks,
  ensureLinkedActorTokens,
  handleGrantContactObserverQuery,
  pruneOrphanActorLinks,
} from "../src/documents/actor-links.js";
import { createCategorizedClock, resolveAutoClockFolder } from "../src/documents/clock.js";
import { applyEventOption, applyEventOptions, cleanupTriggeringClock } from "../src/documents/events.js";
import {
  ENSURE_AUTO_SORT_FOLDER_QUERY,
  findExistingFolderPath,
  resolveAutoContactFolder,
} from "../src/documents/folders.js";
import {
  TOGGLE_ZONE_MERCHANT_QUERY,
  TOGGLE_ZONE_TUTOR_QUERY,
  callerOwnsActor,
  dispatchGmQuery,
  getClientCrossActorEditState,
  handleAdvanceClockQuery,
  handleCreateClockQuery,
  handleDeletePublicLogQuery,
  handleEnsureAutoSortFolderQuery,
  handleGrantCrewAbilityQuery,
  handleGrantCrewMembersResourceQuery,
  handleSyncFactionRelationQuery,
  handleToggleZoneMedicQuery,
  handleToggleZoneMerchantQuery,
  handleToggleZoneTutorQuery,
  handleToggleZoneUpgradeQuery,
  handleUpdateCohortStatusQuery,
  handleUpdateZoneStateQuery,
  handleUpdateZoneUpgradeQuery,
  requestAdvanceClock,
  sendRollDialogToOwner,
  warnGmRequired,
} from "../src/documents/gm-queries.js";
import {
  removeSymmetricFactionRelation,
  setFactionParent,
  setSymmetricFactionRelation,
} from "../src/documents/relationships.js";
import {
  buildEnterTemptationPublicLog,
  handleDeleteChangeLogMessage,
  recordCompoundSheetChange,
  recordLogNote,
  recordSheetChange,
  wireChangeLogMessage,
} from "../src/logging/change-log.js";
import { coalescePatchOps, sameRecipientSet } from "../src/logic/change-log.js";
import { buildPublicLogHtml, getHarmLevelSeverityLabel } from "../src/logic/public-logs.js";
import {
  GM_REQUIRED_MESSAGE,
  getCrossActorEditState,
  mergeContactLinks,
  planDeletedActorCleanup,
  planWorldOrphanLinkPrune,
  shouldEnforceActorLink,
} from "../src/logic/actor-links.js";
import {
  computeAttributeRating,
  getActionCaps,
  getAttributeDisplayName,
  mapTraditionAttributes,
} from "../src/logic/attributes.js";
import {
  advanceClockValue,
  buildSubClocks,
  clampClockSegments,
  getTotalClockCapacity,
  toClockViewData,
} from "../src/logic/clocks.js";
import {
  applyRecoveryOutcome,
  computeAdjustedXp,
  computeAdvancementXp,
  computeCoinPayment,
  computeIndulgeVice,
  computeRecoveryPreview,
  computeWorkProjectTicks,
  formatCharacterNatureTrigger,
  pickRandomContactsByTags,
  resolveCharacterXpTriggers,
  resolveCrewXpTriggers,
  willOverindulge,
} from "../src/logic/downtime.js";
import {
  computeDarkCallsToYouUpdates,
  computeStormtrooperSeverity,
  formatEntanglementHtml,
  resolveEntanglementChoice,
} from "../src/logic/entanglements.js";
import {
  collectDocumentsInFolderTree,
  collectFolderTreeIds,
  resolveFolderSegments,
} from "../src/logic/folders.js";
import {
  classifyGearArmoryCategory,
  compareGearByLoadAndName,
  computeShopPurchase,
  getDefaultGearCost,
  groupArmoryGear,
  partitionCharacterGear,
  partitionShopItems,
  resolveGearCost,
} from "../src/logic/gear.js";
import {
  planNpcDescriptionMigration,
  planUniversalGearMigration,
} from "../src/logic/migrations.js";
import {
  clampRelationStatus,
  collectAvailableMedicUuids,
  collectAvailableTutorUuids,
  computeCrewInfamy,
  computeZoneHeatUpdate,
  formatRelationStatus,
  formatReputationPhrase,
  groupShipUpgradesByType,
  groupZoneUpgradesByType,
  removeFactionRelation,
  removeZoneMerchant,
  removeZoneNpc,
  removeZoneTutor,
  toggleZoneMedicUnlocked,
  toggleZoneMerchantUnlocked,
  toggleZoneTutorUnlocked,
  upsertFactionRelation,
  upsertZoneMedic,
  upsertZoneMerchant,
  upsertZoneNpc,
  upsertZoneTutor,
  wouldCreateParentCycle,
} from "../src/logic/relations.js";
import {
  advanceWorldClock,
  adjustSelectedClocks,
  postSupplyClockTickPrompt,
} from "../src/documents/clock.js";
import {
  cycleTokenDisplayMode,
  getDesiredTokenPatchForActor,
  syncAllActorTokens,
  toggleStatusCardTokens,
  toggleTokenStatusCard,
} from "../src/documents/tokens.js";
import {
  handleIndulgeVice,
  handleResetDowntime,
} from "../src/sheets/character-downtime.js";
import { consumeDowntimeAction } from "../src/sheets/downtime-dialogs.js";
import { buildVaultExportBundle } from "../src/import/vault-exporter.js";
import {
  DEEP_CUTS_OVERINDULGE_CHOICES,
  buildBreakTemptationEventBlueprint,
  buildClassSetupEventBlueprint,
  buildEnterTemptationEventBlueprint,
  buildFinalActualizationEventBlueprint,
  buildHeritageSetupEventBlueprint,
  buildOverindulgeEventBlueprint,
  buildTraumaEventBlueprint,
  buildUpgradeOptionsEventBlueprint,
  filterForcePipActionsForAttribute,
  getReXExplainerHtml,
  getTraditionActionVerb,
  isForcePipActionValidForReclaim,
} from "../src/logic/event-builders.js";
import {
  appendPendingEvent,
  describeEventReward,
  normalizeEventBlueprint,
  normalizePendingEvent,
  normalizePendingEvents,
  pickRandomCrewDecider,
  removePendingEvent,
  resolveClockCompletionRecipient,
  setEventDecider,
  shouldAutoOpenActorEvent,
} from "../src/logic/events.js";
import {
  BODY_FONT_OPTIONS,
  DEFAULT_FONT_SELECTION,
  FONT_PRESETS,
  LABEL_FONT_OPTIONS,
  TITLE_FONT_OPTIONS,
  buildFontStack,
  buildGoogleFontsStylesheetUrl,
  getActiveFontStacks,
  getAllCuratedFontFamilies,
  getFontSettingChoices,
  normalizeFontSelection,
  setActiveFontSelection,
} from "../src/logic/fonts.js";
import {
  RARITY_WEIGHTS,
  TUTOR_RARITY_WEIGHTS,
  buildEffectiveLevelUpState,
  generateCategoryDrawEvent,
  generateCrewLevelUpEvent,
  generateLevelUpEvent,
  getAccessedAbilityCategories,
  getAccessedForceDisciplines,
  isEligibleCrewDrawAbility,
  isEligibleNormalDrawAbility,
  type CrewLevelUpEngineInput,
  type LevelUpEngineInput,
} from "../src/logic/level-up.js";
import {
  buildLiveNpcPortraitPrompt,
  buildNpcActorCreateData,
  buildNpcPortraitPrompt,
  buildPortraitPromptFromActorSnapshot,
  createNpcGenerator,
  generateNpcSlug,
  getSpeciesFieldLabels,
  parseGeneratedNpcDescription,
  translateContactTagsToGeneratorOverrides,
} from "../src/logic/npc-generator/index.js";
import {
  classifyDieResult,
  collectActorWhisperRecipients,
  computeCarriedLoad,
  computeLifestyleRating,
  computeThreatDicePool,
  evaluatePushRoll,
  evaluateSingleThreatOutcome,
  findOwningPlayerIds,
  groupDieResults,
  normalizeRollDialogConfig,
  normalizeUseForceDialogConfig,
} from "../src/logic/rolls.js";
import {
  buildSupplyTickPromptHtml,
  isSupplyNpcUsableInActiveZone,
  makeSupplyCarryKey,
} from "../src/logic/supply.js";
import {
  transformCharacterSubmitData,
  transformClockSubmitData,
  transformCrewSubmitData,
  transformItemSubmitData,
} from "../src/logic/sheet-submit.js";
import { computeStressChange, evaluateDarkSideAct } from "../src/logic/stress.js";
import {
  capitalizeLabel,
  escapeHtml,
  isDefaultDocumentImage,
  isRichTextEmpty,
} from "../src/logic/text.js";
import {
  STATUS_CARD_DISPLAY_FONT,
  STATUS_CARD_HEIGHT,
  STATUS_CARD_THEME,
  STATUS_CARD_WIDTH,
  TOKEN_DISPLAY_NAME_ALWAYS,
  TOKEN_DISPLAY_NAME_NONE,
  TOKEN_DISPLAY_NAME_OWNER_HOVER,
  TOKEN_DISPOSITION_FRIENDLY,
  TOKEN_DISPOSITION_HOSTILE,
  TOKEN_DISPOSITION_NEUTRAL,
  buildCharacterCardSnapshot,
  buildCrewStatusCardSnapshot,
  buildFactionStatusCardSnapshot,
  buildNpcStatusCardSnapshot,
  buildStatusCardSnapshot,
  buildWedgePolygonPoints,
  buildZoneStatusCardSnapshot,
  computeActorTokenDisposition,
  computeCharacterCompactLayout,
  computeCharacterDowntimeLayout,
  computeCharacterFullLayout,
  computeClockTokenDimensions,
  computeClockTokenDisposition,
  computeClockTokenLayout,
  computeCrewStatusCardLayout,
  computeFactionStatusCardLayout,
  computeNpcStatusCardLayout,
  computeStatusCardLayout,
  computeZoneStatusCardLayout,
  formatClockUnderLabel,
  getActorSelectedTutorUuid,
  getDefaultStatusCardCreatePatch,
  getNextCycledTutorUuid,
  getStatusCardDimensions,
  getTokenCardMode,
  getTokenClockDisplayMode,
  isTokenStatusCard,
  resolveFactionCrewStatus,
  resolveNpcBestStanding,
  resolveStatusCardPortraitSrc,
  supportsStatusCard,
  toRomanNumeral,
} from "../src/logic/tokens.js";
import {
  getActiveUpgradeEffect,
  getActiveUpgradeImprovement,
  getActiveUpgradeLabel,
  getUnlockedEnhancements,
} from "../src/logic/upgrades.js";
import {
  mergeAbilityPlayState,
  mergeFactionPlayState,
  mergeNpcPlayState,
  mergeUpgradePlayState,
  mergeZonePlayState,
} from "../src/logic/vault-merge.js";
import { DisjunctusRollDialog } from "../src/rolls/roll-dialog.js";
import { UseTheForceDialog } from "../src/rolls/use-force-dialog.js";
import {
  BaseDisjunctusActorSheet,
  DISJUNCTUS_PARTIAL_TEMPLATES,
} from "../src/sheets/base-actor-sheet.js";
import { handleCharacterActorDrop, handleCharacterItemDrop, completeClassDropSetup } from "../src/sheets/character-drops.js";
import { CharacterSheet } from "../src/sheets/character-sheet.js";
import { ClockSheet } from "../src/sheets/clock-sheet.js";
import { ClocksSidebarTab } from "../src/sheets/clocks-tab.js";
import { collectPcStandings, ContactSheet } from "../src/sheets/contact-sheet.js";
import { CrewSheet } from "../src/sheets/crew-sheet.js";
import { shouldRefreshDirectoriesOnUpdate } from "../src/sheets/directory-meta.js";
import { openGrantXpDialog, openInvokeDialog, WorkDowntimeDialog } from "../src/sheets/downtime-dialogs.js";
import { EntanglementsDialog } from "../src/sheets/entanglements-dialog.js";
import { EventWindow } from "../src/sheets/event-window.js";
import { FactionSheet } from "../src/sheets/faction-sheet.js";
import { AbilitySheet } from "../src/sheets/items/ability-sheet.js";
import { ClassSheet } from "../src/sheets/items/class-sheet.js";
import { GearSheet } from "../src/sheets/items/gear-sheet.js";
import { HeritageSheet } from "../src/sheets/items/heritage-sheet.js";
import { MerchantShopWindow } from "../src/sheets/merchant-shop.js";
import { SkillSheet } from "../src/sheets/items/skill-sheet.js";
import { UpgradeSheet } from "../src/sheets/items/upgrade-sheet.js";
import {
  bindInlineClickEdits,
  enrichRichTextField,
  removeStringTag,
  toggleEmbeddedUpgradeUnlocked,
  type RichTextFieldView,
} from "../src/sheets/sheet-helpers.js";
import {
  consumePendingDirectoryContext,
  getPendingDirectoryContext,
  setPendingDirectoryContext,
} from "../src/sheets/tabbed-directory.js";
import {
  FACTIONS_SUBTABS,
  GEAR_SUBTABS,
  SIDEBAR_TAB_ORDER,
  TAB_ALLOWED_TYPES,
} from "../src/sheets/tabs-config.js";
import { ZoneSheet } from "../src/sheets/zone-sheet.js";
import {
  getAbilitySystem,
  getAdvancementSystem,
  getCharacterSystem,
  getClassSystem,
  getClockSystem,
  getCrewSystem,
  getDisjunctusChatFlags,
  getDisjunctusFolderFlags,
  getFactionSystem,
  getGearSystem,
  getHeritageSystem,
  getNpcSystem,
  getSkillSystem,
  getUpgradeSystem,
  getZoneSystem,
} from "../src/types/system.js";

test.beforeEach(() => {
  mockState.reset();
});

test("attributes: caps, ratings excluding force pips, display names, and tradition labels", () => {
  assert.deepEqual(getActionCaps(false, false), {
    maxNormalPips: 3,
    maxForcePips: 0,
    maxTotalPips: 3,
  });
  assert.deepEqual(getActionCaps(true, false), {
    maxNormalPips: 2,
    maxForcePips: 1,
    maxTotalPips: 3,
  });
  assert.deepEqual(getActionCaps(true, true), {
    maxNormalPips: 2,
    maxForcePips: 2,
    maxTotalPips: 4,
  });

  const rating = computeAttributeRating(
    {
      doctor: { pips: 2, forcePips: 1 },
      slice: { pips: 0, forcePips: 2 }, // Force pips only: must NOT count toward Attribute rating
      network: { pips: 1, forcePips: 0 },
    },
    1,
  );
  assert.equal(rating, 3);

  assert.equal(
    getAttributeDisplayName({
      key: "insight",
      traditionLabel: "Fear",
      labelMode: "heritage",
      customLabel: "",
      reclaimed: false,
    }),
    "Fear",
  );
  assert.equal(
    getAttributeDisplayName({
      key: "insight",
      traditionLabel: "Fear",
      labelMode: "heritage",
      customLabel: "Cunning",
      reclaimed: true,
    }),
    "Insight",
  );
  assert.equal(
    getAttributeDisplayName({
      key: "prowess",
      traditionLabel: "Anger",
      labelMode: "custom",
      customLabel: "  Might ",
      reclaimed: true,
    }),
    "Might",
  );

  assert.deepEqual(mapTraditionAttributes("light"), {
    insight: "Loss",
    prowess: "Memory",
    resolve: "Regret",
  });
});

test("stress & dark side act: reversal while tempted, temptation overflow, and actualized trauma", () => {
  const normal = computeStressChange({ value: 2, max: 6, tempted: false, actualized: false }, 2);
  assert.deepEqual(normal, {
    nextValue: 4,
    nextTempted: false,
    triggeredTemptation: false,
    triggeredTrauma: false,
  });

  // Positive Stress deltas clear Stress while Tempted
  const reversed = computeStressChange({ value: 5, max: 6, tempted: true, actualized: false }, 2);
  assert.deepEqual(reversed, {
    nextValue: 3,
    nextTempted: true,
    triggeredTemptation: false,
    triggeredTrauma: false,
  });

  const intoTemptation = computeStressChange(
    { value: 5, max: 6, tempted: false, actualized: false },
    2,
  );
  assert.deepEqual(intoTemptation, {
    nextValue: 6,
    nextTempted: true,
    triggeredTemptation: true,
    triggeredTrauma: false,
  });

  const actualizedTrauma = computeStressChange(
    { value: 7, max: 9, tempted: false, actualized: true },
    3,
  );
  assert.deepEqual(actualizedTrauma, {
    nextValue: 0,
    nextTempted: false,
    triggeredTemptation: false,
    triggeredTrauma: true,
  });

  assert.equal(evaluateDarkSideAct(2).kind, "none");
  assert.deepEqual(evaluateDarkSideAct(3), {
    kind: "minor",
    stressCost: 1,
    enterTemptation: false,
  });
  assert.deepEqual(evaluateDarkSideAct(4), {
    kind: "major",
    stressCost: 2,
    enterTemptation: false,
  });
  assert.deepEqual(evaluateDarkSideAct(5), {
    kind: "severe",
    stressCost: 0,
    enterTemptation: true,
  });
});

test("rolls: zero-dice 2d6kl, force exclusion, outcomes, push roll, load & lifestyle", () => {
  const zeroPool = computeThreatDicePool(0, 2, true, 0, 0);
  assert.equal(zeroPool.isZeroDice, true);
  assert.equal(zeroPool.formula, "2d6kl");

  const fullPool = computeThreatDicePool(2, 1, false, 1, 2);
  assert.equal(fullPool.totalDice, 6);
  assert.equal(fullPool.formula, "6d6kh");

  // Two 6s on 2d6kl cannot crit; min determines outcome
  assert.equal(evaluateSingleThreatOutcome([6, 6], false, true), "success");
  assert.equal(evaluateSingleThreatOutcome([6, 4], false, true), "partial");
  assert.equal(evaluateSingleThreatOutcome([6, 6], false, false), "critical");
  assert.equal(evaluateSingleThreatOutcome([5, 2], true, false), "failure");
  assert.deepEqual(evaluatePushRoll([4, 2], false), { outcome: "partial", stressCost: 1 });
  assert.deepEqual(evaluatePushRoll([3, 1], false), { outcome: "failure", stressCost: 2 });

  assert.equal(
    computeCarriedLoad([
      { type: "gear", system: { carried: true, load: 2 } },
      { type: "gear", system: { carried: false, load: 2 } },
      { type: "skill", system: { carried: true, load: 5 } },
    ]),
    2,
  );
  assert.equal(computeLifestyleRating(29), 2);
});

test("clocks: segment clamping, capacity, advancing, sub-clocks, and view model", () => {
  assert.equal(clampClockSegments(0), 1);
  assert.equal(clampClockSegments(24), 12);
  assert.equal(clampClockSegments(Number.NaN), 4);
  assert.equal(getTotalClockCapacity(8, 3), 24);
  assert.equal(advanceClockValue({ value: 11, max: 6, count: 2 }, 5), 12);

  const subs = buildSubClocks({ value: 5, max: 4, count: 2 });
  assert.equal(subs.length, 2);
  assert.equal(subs[0]?.filled, 4);
  assert.equal(subs[1]?.filled, 1);

  const view = toClockViewData({
    id: "c1",
    uuid: "Actor.c1",
    name: "Research",
    isOwner: true,
    system: { value: 3, max: 8, count: 1, type: "clock", category: "project" },
  } as unknown as Actor);
  assert.equal(view.category, "project");
  assert.equal(view.folderType, "Project");
  assert.equal(view.totalMax, 8);
});

test("downtime: coin/stash payments, indulge vice, work project, recovery, XP & contact tags", () => {
  assert.deepEqual(computeCoinPayment(1, 4, 2), {
    canAfford: true,
    nextCoin: 0,
    nextStash: 2,
    coinSpent: 1,
    stashSpent: 2,
  });
  assert.equal(computeCoinPayment(0, 1, 1).canAfford, false);

  assert.equal(willOverindulge(5, false), false);
  assert.equal(willOverindulge(6, false), true);
  assert.equal(willOverindulge(2, true), true);

  const indulge = computeIndulgeVice({
    stress: 4,
    tempted: true,
    coin: 1,
    stash: 2,
    spendCoinForAction: true,
  });
  assert.equal(indulge.canAfford, true);
  assert.equal(indulge.nextStress, 0);
  assert.equal(indulge.overindulged, true);

  assert.equal(computeWorkProjectTicks(2, -5), 0);
  assert.equal(computeWorkProjectTicks(2, 6), 6);

  const previewFill = computeRecoveryPreview(3, 2, 2);
  assert.deepEqual(previewFill, { willFill: true, nextHealing: 1, effectiveMedicTier: 3 });
  assert.equal(computeRecoveryPreview(3, 2, 0).effectiveMedicTier, 0);

  const outcome = applyRecoveryOutcome(
    [
      { level: 1, label: "Bruised", toughedOut: false },
      { level: 2, label: "Sprained Wrist", toughedOut: true },
      { level: 3, label: "Deep Burn", toughedOut: false },
    ],
    3,
    1,
    2,
    2,
    { 1: "Sore Wrist" },
  );
  assert.equal(outcome.removedByMedic, "Deep Burn");
  assert.deepEqual(outcome.healedLabels, ["Bruised"]);
  assert.deepEqual(outcome.nextHarms, [{ level: 1, label: "Sore Wrist", toughedOut: true }]);

  assert.equal(
    computeAdvancementXp([
      { label: "t1", events: ["a"] },
      { label: "t2", events: ["a", "b", "c"] },
      { label: "t3", events: [] },
    ]),
    3,
  );

  const picked = pickRandomContactsByTags(
    ["criminal", "missing", "tech"],
    [
      { uuid: "Actor.1", contactTags: ["Criminal"] },
      { uuid: "Actor.2", contactTags: ["criminal", "tech"] },
    ],
    new Set(["Actor.1"]),
    () => 0,
  );
  assert.deepEqual(picked, ["Actor.2"]);
});

test("folders, text, and constants helpers", () => {
  assert.deepEqual(
    resolveFolderSegments("@name/@clock.type/@clock.subtype/Extra", {
      name: "Kael",
      system: { alias: "Ghost" },
      clock: { type: "Mission", subtype: "Bad" },
    }),
    ["Kael", "Mission", "Bad"],
  );

  assert.equal(escapeHtml(`<script>"a"&'b'</script>`), "&lt;script&gt;&quot;a&quot;&amp;&#39;b&#39;&lt;/script&gt;");
  assert.equal(capitalizeLabel("insight"), "Insight");
  assert.equal(normalizeAbilityCategory("Stealth Abillities"), "Stealth");
  assert.equal(normalizeClockCategory("bad-value"), "other");
  assert.equal(isForceUnlockingItem({ type: "heritage" }), true);
  assert.equal(isForceUnlockingItem({ type: "ability", system: { forcePower: true } }), true);
  assert.equal(isForceUnlockingItem({ type: "skill", system: { forceSkill: true } }), true);
  assert.equal(isForceUnlockingItem({ type: "gear", system: { rarity: "universal" } }), false);
});

test("TypeDataModel migrateData guards partial updates cleanly", () => {
  const partialClock = ClockData.migrateData({ value: 2 });
  assert.equal("category" in partialClock, false);
  assert.equal(partialClock.value, 2);

  const fullClock = ClockData.migrateData({ value: 1, max: 20, category: "invalid" });
  assert.equal(fullClock.max, 12);
  assert.equal(fullClock.category, "other");

  const partialChar = CharacterData.migrateData({ levelUp: { xp: 5 } });
  const lvl = partialChar.levelUp as Record<string, unknown>;
  assert.equal("triggers" in lvl, false);
  assert.equal("level" in lvl, false);
  assert.equal(lvl.xp, 5);

  const partialClass = ClassData.migrateData({ kits: [{ name: "Renamed" }] });
  const kits = partialClass.kits as Array<Record<string, unknown>>;
  assert.equal("startingItems" in (kits[0] ?? {}), false);

  const migratedHer = HeritageData.migrateData({ startingItems: ["Medpac"] });
  assert.deepEqual(migratedHer.startingItems, [{ item: "Medpac", fine: false }]);
});

test("clocks: auto-folder applies only when creating on actor sheets with autoSortClocks enabled", async () => {
  mockState.settingsStore.set("disjunctus.defaultClockFolder", "@name/@clock.type");

  // Standalone sidebar clock -> NO auto folder
  assert.equal(await resolveAutoClockFolder("mission-bad"), null);

  // PC with autoSortClocks disabled -> NO auto folder
  const pcOff = {
    name: "Kael",
    system: { autoSortClocks: false },
  } as unknown as Actor;
  assert.equal(await resolveAutoClockFolder("project", pcOff), null);

  // PC with autoSortClocks enabled -> creates/resolves folder
  const linkedCalls: string[] = [];
  const pcOn = {
    name: "Kael",
    type: "character",
    system: { autoSortClocks: true },
    linkClock: async (uuid: string) => {
      linkedCalls.push(uuid);
    },
  } as unknown as DisjunctusActor;

  const projectClock = await createCategorizedClock("project", pcOn);
  assert.ok(projectClock);
  assert.equal(projectClock.system.max, 8);
  assert.equal(linkedCalls.length, 1);
  assert.ok(mockState.folderStore.some((f) => f.name === "Kael"));
  assert.ok(mockState.folderStore.some((f) => f.name === "Project"));

  // Sidebar Bad Mission clock -> 4 segments, no folder
  const sidebarClock = await createCategorizedClock("mission-bad");
  assert.ok(sidebarClock);
  assert.equal(sidebarClock.system.max, 4);
  assert.equal(mockState.actorCreatePayloads.at(-1)?.folder, undefined);
});

test("ClocksSidebarTab dragging works without .thumbnail image & prunes closed popouts", async () => {
  const actor = {
    id: "clk99",
    uuid: "Actor.clk99",
    name: "Doom",
    type: "clock",
    system: {},
    isOwner: true,
    toDragData: () => ({ type: "Actor", uuid: "Actor.clk99" }),
  };
  mockState.actorStore.push(actor);

  const tab = new ClocksSidebarTab();
  assert.equal(tab._canDragStart(".directory-item"), true);

  let transferred = "";
  const dragEvent = {
    currentTarget: { dataset: { entryId: "clk99" } },
    dataTransfer: {
      setData: (mime: string, payload: string) => {
        if (mime === "text/plain") transferred = payload;
      },
    },
  } as unknown as DragEvent;

  tab._onDragStart(dragEvent);
  assert.deepEqual(JSON.parse(transferred), { type: "Actor", uuid: "Actor.clk99" });

  // Register open and closed popout instances via _onRender, then verify refreshAll() skips/prunes closed
  const dummyEl = {
    querySelector: () => null,
    querySelectorAll: () => [],
  } as unknown as HTMLElement;

  let openRenders = 0;
  let closedRenders = 0;
  const openTab = new ClocksSidebarTab();
  (openTab as unknown as { element: HTMLElement; rendered: boolean }).element = dummyEl;
  (openTab as unknown as { rendered: boolean }).rendered = true;
  openTab._onRender({}, {});
  openTab.render = async () => {
    openRenders += 1;
    return openTab;
  };

  const closedTab = new ClocksSidebarTab();
  (closedTab as unknown as { element: HTMLElement; rendered: boolean }).element = dummyEl;
  (closedTab as unknown as { rendered: boolean }).rendered = false;
  closedTab._onRender({}, {});
  closedTab.render = async () => {
    closedRenders += 1;
    return closedTab;
  };

  ClocksSidebarTab.refreshAll();
  assert.equal(openRenders, 1);
  assert.equal(closedRenders, 0);
});

test("change log: deleting noteOnly log messages never prompts undo confirmation", async () => {
  await handleDeleteChangeLogMessage({
    id: "m1",
    content: "",
    flags: {
      disjunctus: {
        changeLog: {
          isChangeLog: true,
          authorId: "gm-1",
          entries: [
            {
              id: "n1",
              actorUuid: "Actor.pc1",
              actorName: "Kael",
              label: "Flashback",
              path: "",
              before: null,
              after: null,
              undone: false,
              noteOnly: true,
            },
          ],
        },
      },
    },
    update: async () => undefined,
    delete: async () => undefined,
  });
  assert.equal(mockState.confirmCalls.length, 0);
});

test("contacts: matchesActorRef & collectPcStandings resolve world and token UUIDs", () => {
  const worldNpc = { uuid: "Actor.npc1", id: "npc1" };
  const tokenNpc = { uuid: "Scene.sc1.Token.tk1.Actor.npc1", id: "npc1" };
  const otherNpc = { uuid: "Actor.npc2", id: "npc2" };

  assert.equal(matchesActorRef("Actor.npc1", worldNpc), true);
  assert.equal(matchesActorRef("Actor.npc1", tokenNpc), true);
  assert.equal(matchesActorRef("Scene.sc1.Token.tk1.Actor.npc1", worldNpc), true);
  assert.equal(matchesActorRef("Actor.npc2", worldNpc), false);
  assert.equal(matchesActorRef("", worldNpc), false);
  assert.equal(matchesActorRef(null, otherNpc), false);

  const pcs = [
    {
      uuid: "Actor.pc1",
      name: "Kael",
      img: "kael.png",
      system: { contacts: [{ actorUuid: "Actor.npc1", standing: 1 }] },
    },
    {
      uuid: "Actor.pc2",
      name: "Lyra",
      img: "lyra.png",
      system: { contacts: [{ actorUuid: "Scene.sc1.Token.tk9.Actor.npc1", standing: -1 }] },
    },
    {
      uuid: "Actor.pc3",
      name: "Dax",
      img: "dax.png",
      system: { contacts: [{ actorUuid: "Actor.npc2", standing: 0 }] },
    },
  ] as unknown as Actor[];

  const standings = collectPcStandings(tokenNpc, pcs);
  assert.deepEqual(standings, [
    {
      uuid: "Actor.pc1",
      name: "Kael",
      img: "kael.png",
      hasCustomImage: true,
      symbol: "\u25B2",
      cssClass: "standing-up",
    },
    {
      uuid: "Actor.pc2",
      name: "Lyra",
      img: "lyra.png",
      hasCustomImage: true,
      symbol: "\u25BC",
      cssClass: "standing-down",
    },
  ]);
});

test("actor links: shouldEnforceActorLink & mergeContactLinks merge safely and immutably", () => {
  assert.equal(shouldEnforceActorLink("character"), true);
  assert.equal(shouldEnforceActorLink("npc"), true);
  assert.equal(shouldEnforceActorLink("clock"), true);
  assert.equal(shouldEnforceActorLink("other"), false);

  const base = [
    { actorUuid: "Actor.npc1", standing: 0 },
    { actorUuid: "Actor.npc2", standing: -1 },
  ];
  const token = [
    { actorUuid: "Scene.sc1.Token.tk1.Actor.npc1", standing: 1 }, // Upgrades neutral base standing
    { actorUuid: "Actor.npc2", standing: 1 }, // Must NOT overwrite non-neutral base standing
    { actorUuid: "Actor.npc3", standing: 1 }, // Appended because missing from base
  ];

  const { merged, changed } = mergeContactLinks(base, token);
  assert.equal(changed, true);
  assert.deepEqual(merged, [
    { actorUuid: "Actor.npc1", standing: 1 },
    { actorUuid: "Actor.npc2", standing: -1 },
    { actorUuid: "Actor.npc3", standing: 1 },
  ]);
  // Verify original inputs were not mutated
  assert.equal(base[0]?.standing, 0);
  assert.equal(base.length, 2);

  // Repeating merge yields changed: false
  const secondPass = mergeContactLinks(merged, token);
  assert.equal(secondPass.changed, false);
  assert.deepEqual(secondPass.merged, merged);
});

test("ensureLinkedActorTokens migrates unlinked PC contacts, updates prototypeToken/tokens, and is idempotent", async () => {
  const basePc = {
    id: "pc1",
    uuid: "Actor.pc1",
    name: "Testy McGee",
    type: "character",
    prototypeToken: { actorLink: false },
    system: {
      contacts: [{ actorUuid: "Actor.npc1", standing: 0 }],
    },
    isOwner: true,
    update: async (data: Record<string, unknown>) => {
      if ("prototypeToken.actorLink" in data) {
        basePc.prototypeToken.actorLink = Boolean(data["prototypeToken.actorLink"]);
      }
      if ("system.contacts" in data) {
        basePc.system.contacts = data["system.contacts"] as Array<{ actorUuid: string; standing: number }>;
      }
      return basePc;
    },
  };

  const baseClock = {
    id: "clk1",
    uuid: "Actor.clk1",
    name: "Doom",
    type: "clock",
    prototypeToken: { actorLink: false },
    system: {},
    isOwner: true,
    update: async (data: Record<string, unknown>) => {
      if ("prototypeToken.actorLink" in data) {
        baseClock.prototypeToken.actorLink = Boolean(data["prototypeToken.actorLink"]);
      }
      return baseClock;
    },
  };

  mockState.actorStore.push(basePc, baseClock);

  const pcToken: MockToken = {
    id: "tok1",
    actorId: "pc1",
    actorLink: false,
    actor: {
      id: "pc1",
      uuid: "Scene.s1.Token.tok1.Actor.pc1",
      name: "Testy McGee",
      type: "character",
      system: {
        contacts: [
          { actorUuid: "Actor.npc1", standing: 1 },
          { actorUuid: "Actor.npc2", standing: -1 },
        ],
      },
    },
    update: async (data: Record<string, unknown>) => {
      if ("actorLink" in data) pcToken.actorLink = Boolean(data.actorLink);
      return pcToken;
    },
  };

  const clockToken: MockToken = {
    id: "tok2",
    actorId: "clk1",
    actorLink: true,
    actor: null,
    update: async (data: Record<string, unknown>) => {
      if ("actorLink" in data) clockToken.actorLink = Boolean(data.actorLink);
      return clockToken;
    },
  };

  mockState.sceneStore.push({
    id: "s1",
    tokens: { contents: [pcToken, clockToken] },
  });

  const migratedCount = await ensureLinkedActorTokens();
  assert.equal(migratedCount, 1);
  assert.equal(basePc.prototypeToken.actorLink, true);
  assert.equal(baseClock.prototypeToken.actorLink, true);
  assert.equal(pcToken.actorLink, true);
  assert.deepEqual(basePc.system.contacts, [
    { actorUuid: "Actor.npc1", standing: 1 },
    { actorUuid: "Actor.npc2", standing: -1 },
  ]);

  // Running a second time is idempotent
  const secondRun = await ensureLinkedActorTokens();
  assert.equal(secondRun, 0);
});

test("directory context: consumePendingDirectoryContext clears context after one consumption", () => {
  setPendingDirectoryContext({
    tabName: "theForce",
    subtabKey: "minorPowers",
    documentType: "Item",
    allowedTypes: ["skill", "ability"],
  });

  assert.equal(getPendingDirectoryContext()?.tabName, "theForce");
  const consumed = consumePendingDirectoryContext();
  assert.equal(consumed?.subtabKey, "minorPowers");
  assert.equal(consumePendingDirectoryContext(), null);
  assert.equal(getPendingDirectoryContext(), null);
});

test("queries: handleGrantContactObserverQuery grants default Observer for GM and rejects non-GM callers", async () => {
  const g = globalThis as Record<string, unknown>;
  const user = g.game as { user: { isActiveGM?: boolean; isGM: boolean } };
  const prevFromUuid = g.fromUuid;

  let updatedPayload: Record<string, unknown> | null = null;
  const mockNpc = {
    id: "npc1",
    uuid: "Actor.npc1",
    type: "npc",
    items: [],
    ownership: { default: 0 },
    update: async (data: Record<string, unknown>) => {
      updatedPayload = data;
      return mockNpc;
    },
  };

  try {
    g.fromUuid = async (uuid: string) => (uuid === "Actor.npc1" ? mockNpc : null);

    user.user.isActiveGM = false;
    assert.equal(await handleGrantContactObserverQuery({ uuid: "Actor.npc1" }), false);
    assert.equal(updatedPayload, null);

    user.user.isActiveGM = true;
    assert.equal(await handleGrantContactObserverQuery({ uuid: "Actor.npc1" }), true);
    assert.deepEqual(updatedPayload, { "ownership.default": 2 });
    assert.equal(await handleGrantContactObserverQuery({ uuid: "Actor.missing" }), false);
  } finally {
    g.fromUuid = prevFromUuid;
  }
});

test("sheet submit transforms: Character, Clock, and Item forms normalize safely & immutably", () => {
  // Character: editing name writes trueName or alias depending on useAliasAsName
  const charInput = { name: "Ghost", system: { useAliasAsName: true } };
  const charOut1 = transformCharacterSubmitData(charInput, {
    name: "Kael",
    system: { trueName: "Kael", alias: "", useAliasAsName: false, actualized: false, stress: { max: 6 } },
  });
  assert.equal((charOut1.system as Record<string, unknown>).alias, "Ghost");
  assert.equal("alias" in charInput.system, false);

  // Character: toggling useAliasAsName swaps display name and preserves original name into trueName
  const charOut2 = transformCharacterSubmitData(
    { name: "Kael", system: { useAliasAsName: true, alias: "Shadow" } },
    {
      name: "Kael",
      system: { trueName: "", alias: "Shadow", useAliasAsName: false, actualized: false, stress: { max: 6 } },
    },
  );
  assert.equal(charOut2.name, "Shadow");
  assert.equal((charOut2.system as Record<string, unknown>).trueName, "Kael");

  // Character: toggling useAliasAsName off restores trueName
  const charOut3 = transformCharacterSubmitData(
    { name: "Shadow", system: { useAliasAsName: false } },
    {
      name: "Shadow",
      system: { trueName: "Kael", alias: "Shadow", useAliasAsName: true, actualized: false, stress: { max: 6 } },
    },
  );
  assert.equal(charOut3.name, "Kael");

  // Character: toggling actualized adjusts stress.max (+3 / -3) and clears tempted
  const charActOn = transformCharacterSubmitData(
    { system: { actualized: true, tempted: true } },
    { name: "Kael", system: { actualized: false, stress: { max: 6 } } },
  );
  assert.deepEqual((charActOn.system as Record<string, unknown>).stress, { max: 9 });
  assert.equal((charActOn.system as Record<string, unknown>).tempted, false);

  const charActOff = transformCharacterSubmitData(
    { system: { actualized: false } },
    { name: "Kael", system: { actualized: true, stress: { max: 9 } } },
  );
  assert.deepEqual((charActOff.system as Record<string, unknown>).stress, { max: 6 });

  // Clock: clamps max to 1..12, normalizes count, and clamps value when shrinking
  const clockOut = transformClockSubmitData(
    { system: { max: 99, count: 9 } },
    { value: 20, max: 8, count: 4 },
  );
  assert.deepEqual(clockOut.system, { max: 12, count: 1, value: 12 });

  // Item: split nature0/nature1 -> system.nature, kitName -> system.kits[idx], gear load coercion, forcePower category switch
  const classOut = transformItemSubmitData(
    { nature0: " Bold ", nature1: " Daring ", kitName: "Sniper Kit" },
    {
      type: "class",
      system: {
        kits: [
          { name: "Old", actions: [{ action: "Hunt", pips: 2 }], startingItems: [] },
          { name: "Other", actions: [], startingItems: [] },
        ],
      },
    },
    0,
  );
  assert.equal("nature0" in classOut, false);
  assert.equal("nature1" in classOut, false);
  assert.equal("kitName" in classOut, false);
  assert.deepEqual((classOut.system as Record<string, unknown>).nature, ["Bold", "Daring"]);
  assert.equal(((classOut.system as Record<string, unknown>).kits as Array<{ name: string }>)[0]?.name, "Sniper Kit");
  assert.equal(((classOut.system as Record<string, unknown>).kits as Array<{ name: string }>)[1]?.name, "Other");

  const gearOut = transformItemSubmitData(
    { system: { load: "2" } },
    { type: "gear", system: { load: 1 } },
    null,
  );
  assert.equal((gearOut.system as Record<string, unknown>).load, 2);

  const abilityOut = transformItemSubmitData(
    { system: { forcePower: true, category: "Combat" } },
    { type: "ability", system: { forcePower: false, category: "Combat" } },
    null,
  );
  assert.equal((abilityOut.system as Record<string, unknown>).category, "Alter");
});

test("ClocksSidebarTab._canCreateEntry enforces restrictPlayerClocks for non-GMs", () => {
  const g = globalThis as Record<string, unknown>;
  const user = g.game as { user: { isGM: boolean } };
  const tab = new ClocksSidebarTab();

  mockState.settingsStore.set("disjunctus.restrictPlayerClocks", true);
  user.user.isGM = true;
  assert.equal(tab._canCreateEntry(), true);

  user.user.isGM = false;
  assert.equal(tab._canCreateEntry(), false);

  mockState.settingsStore.set("disjunctus.restrictPlayerClocks", false);
  assert.equal(tab._canCreateEntry(), true);
});

function collectHbsTemplates(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectHbsTemplates(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".hbs")) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

test("static assets: CSS bundles cleanly with 0 !important/hardcoded colors & all HBS templates are balanced", async () => {
  const stylesDir = "src/styles";
  const indexCss = fs.readFileSync(path.join(stylesDir, "index.css"), "utf8");
  const importedFiles = [...indexCss.matchAll(/@import\s+["']\.\/([^"']+\.css)["'];/g)].map(
    (m) => m[1] ?? "",
  );
  assert.ok(importedFiles.length >= 9, `Expected >= 9 CSS imports in index.css, found ${importedFiles.length}`);
  assert.equal(importedFiles[0], "tokens.css", "tokens.css must be imported first");

  const allCssFiles = fs
    .readdirSync(stylesDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".css"))
    .map((entry) => entry.name)
    .sort();
  const moduleCssFiles = allCssFiles.filter((name) => name !== "index.css");
  for (const imported of importedFiles) {
    assert.ok(fs.existsSync(path.join(stylesDir, imported)), `Missing imported stylesheet: ${imported}`);
  }
  assert.deepEqual([...importedFiles].sort(), moduleCssFiles, "Every stylesheet module must be imported in index.css");

  const hexRe = /#[0-9a-fA-F]{3,8}\b/g;
  const colorFnRe = /\b(rgba?|hsla?|oklch|lab)\(/g;

  for (const fileName of allCssFiles) {
    const filePath = path.join(stylesDir, fileName);
    const src = fs.readFileSync(filePath, "utf8");
    assert.equal(src.match(/!important/g), null, `${filePath} must not contain !important`);

    if (fileName === "tokens.css") {
      const lines = src.split("\n");
      const darkIdx = lines.findIndex((l) => l.includes(".theme-dark {"));
      const endDarkIdx = lines.findIndex((l, idx) => idx > darkIdx && l.trim() === "}");
      assert.ok(darkIdx >= 0 && endDarkIdx > darkIdx, "tokens.css must define .theme-dark block");
      const belowDark = lines.slice(endDarkIdx + 1).join("\n");
      assert.equal(belowDark.match(hexRe), null, "tokens.css: no hardcoded hex colors below .theme-dark");
      assert.equal(belowDark.match(colorFnRe), null, "tokens.css: no hardcoded color functions below .theme-dark");
    } else {
      assert.equal(src.match(hexRe), null, `${filePath} must not contain hardcoded hex colors`);
      assert.equal(src.match(colorFnRe), null, `${filePath} must not contain hardcoded color functions`);
    }
  }

  const cssBuild = await esbuild.build({
    entryPoints: ["src/styles/index.css"],
    bundle: true,
    write: false,
  });
  assert.equal(cssBuild.warnings.length, 0, "Bundled CSS should emit 0 esbuild warnings");
  const bundledCss = cssBuild.outputFiles[0]?.text ?? "";
  assert.ok(bundledCss.length > 0, "Bundled CSS must not be empty");
  assert.equal(bundledCss.match(/!important/g), null, "Bundled CSS must not contain !important");

  const bundledLines = bundledCss.split("\n");
  const darkIdx = bundledLines.findIndex((l) => l.includes(".theme-dark {"));
  const endDarkIdx = bundledLines.findIndex((l, idx) => idx > darkIdx && l.trim() === "}");
  assert.ok(darkIdx >= 0 && endDarkIdx > darkIdx, "Bundled CSS must contain .theme-dark block");
  const belowDark = bundledLines.slice(endDarkIdx + 1).join("\n");
  assert.equal(belowDark.match(hexRe), null, "Bundled CSS: no hardcoded hex colors below .theme-dark");
  assert.equal(belowDark.match(colorFnRe), null, "Bundled CSS: no hardcoded color functions below .theme-dark");

  if (fs.existsSync("disjunctus/styles/disjunctus.css")) {
    assert.equal(
      fs.readFileSync("disjunctus/styles/disjunctus.css", "utf8"),
      bundledCss,
      "On-disk disjunctus/styles/disjunctus.css must match src/styles/index.css bundle",
    );
  }

  const templateFiles = collectHbsTemplates("disjunctus/templates");
  assert.ok(templateFiles.length >= 15, `Expected at least 15 templates, found ${templateFiles.length}`);

  for (const file of templateFiles) {
    const src = fs.readFileSync(file, "utf8");
    const opens: string[] = [];
    const tagRe = /\{\{(#|\s*\/)([a-zA-Z0-9_-]+)/g;
    let match: RegExpExecArray | null;
    while ((match = tagRe.exec(src))) {
      const kind = (match[1] ?? "").trim();
      const name = match[2] ?? "";
      if (kind === "#") opens.push(name);
      else if (kind === "/") {
        const expected = opens.pop();
        assert.equal(name, expected, `${file}: mismatched closing tag ${name} (expected ${expected})`);
      }
    }
    assert.deepEqual(opens, [], `${file}: unclosed tags remaining`);
  }
});

test("architecture: CharacterSheet multi-part PARTS & TABS, per-type Item sheets, and removeStringTag", async () => {
  assert.deepEqual(Object.keys(CharacterSheet.PARTS), [
    "header",
    "tabs",
    "main",
    "abilities",
    "clocks",
    "details",
    "downtime",
    "settings",
  ]);
  assert.equal(CharacterSheet.TABS.primary.initial, "main");
  assert.deepEqual(
    CharacterSheet.TABS.primary.tabs.map((t) => t.id),
    ["main", "abilities", "clocks", "details", "downtime", "settings"],
  );

  assert.equal(GearSheet.PARTS.sheet?.template, "systems/disjunctus/templates/items/gear-sheet.hbs");
  assert.equal(SkillSheet.PARTS.sheet?.template, "systems/disjunctus/templates/items/skill-sheet.hbs");
  assert.equal(AbilitySheet.PARTS.sheet?.template, "systems/disjunctus/templates/items/ability-sheet.hbs");
  assert.equal(HeritageSheet.PARTS.sheet?.template, "systems/disjunctus/templates/items/heritage-sheet.hbs");
  assert.equal(ClassSheet.PARTS.sheet?.template, "systems/disjunctus/templates/items/class-sheet.hbs");

  const abilityStandard = new AbilitySheet({
    document: { id: "a1", name: "Ambush", type: "ability", system: { forcePower: false } },
  });
  const abilityForce = new AbilitySheet({
    document: { id: "a2", name: "Push", type: "ability", system: { forcePower: true } },
  });
  assert.equal(abilityStandard.title, "Ability: Ambush");
  assert.equal(abilityForce.title, "Force Power: Push");

  const skillStandard = new SkillSheet({
    document: { id: "s1", name: "Swordplay", type: "skill", system: { forceSkill: false } },
  });
  const skillForce = new SkillSheet({
    document: { id: "s2", name: "Telepathy", type: "skill", system: { forceSkill: true } },
  });
  assert.equal(skillStandard.title, "Skill: Swordplay");
  assert.equal(skillForce.title, "Force Skill: Telepathy");

  // removeStringTag updates target field immutably without mutating original array
  const originalTags = ["stealth", "weapon", "heavy"];
  let updatedTags: string[] | null = null;
  const mockItem = {
    system: { itemTags: originalTags },
    update: async (data: Record<string, unknown>) => {
      updatedTags = data["system.itemTags"] as string[];
      return mockItem;
    },
  };
  await removeStringTag(mockItem, "itemTags", 1);
  assert.deepEqual(updatedTags, ["stealth", "heavy"]);
  assert.deepEqual(originalTags, ["stealth", "weapon", "heavy"]);
});

test("rolls: classifyDieResult and groupDieResults handle normal & desperate dice and omit empty headings", () => {
  assert.equal(classifyDieResult(6, false), "success");
  assert.equal(classifyDieResult(4, false), "partial");
  assert.equal(classifyDieResult(3, false), "failure");

  assert.equal(classifyDieResult(6, true), "success");
  assert.equal(classifyDieResult(5, true), "failure");
  assert.equal(classifyDieResult(4, true), "failure");
  assert.equal(classifyDieResult(1, true), "failure");

  assert.deepEqual(groupDieResults([2, 6, 4, 6, 1, 5], false), [
    { tier: "success", heading: "Success", dice: [6, 6] },
    { tier: "partial", heading: "Mixed", dice: [5, 4] },
    { tier: "failure", heading: "Failure", dice: [2, 1] },
  ]);

  assert.deepEqual(groupDieResults([4, 6, 5, 2], true), [
    { tier: "success", heading: "Success", dice: [6] },
    { tier: "failure", heading: "Failure", dice: [5, 4, 2] },
  ]);

  assert.deepEqual(groupDieResults([6], false), [
    { tier: "success", heading: "Success", dice: [6] },
  ]);
});

test("upgrades logic: getActiveUpgradeImprovement, getActiveUpgradeEffect, getActiveUpgradeLabel, and getUnlockedEnhancements", () => {
  const options = [
    { label: "Hyperdrive", effect: "<p>+1d engagement</p>" },
    { label: "Blank", effect: "   " },
  ];
  assert.equal(
    getActiveUpgradeEffect({ summary: "<p>Base</p>", options, selectedOption: -1 }),
    "<p>Base</p>",
  );
  assert.equal(
    getActiveUpgradeEffect({ summary: "<p>Base</p>", options, selectedOption: 0 }),
    "<p>+1d engagement</p>",
  );
  assert.equal(
    getActiveUpgradeEffect({ summary: "<p>Base</p>", options, selectedOption: 1 }),
    "<p>Base</p>",
  );
  assert.equal(
    getActiveUpgradeEffect({ summary: "<p>Base</p>", options, selectedOption: 9 }),
    "<p>Base</p>",
  );

  // Highest unlocked improvement tier overrides base options & base summary
  const improvements = [
    {
      unlocked: true,
      selectedOption: 0,
      options: [{ label: "Tier 1A", effect: "<p>T1 Effect</p>" }],
    },
    {
      unlocked: false,
      selectedOption: 0,
      options: [{ label: "Tier 2Locked", effect: "<p>Should Not Apply</p>" }],
    },
  ];
  assert.deepEqual(getActiveUpgradeImprovement(improvements), {
    tierIndex: 0,
    label: "Tier 1A",
    effect: "<p>T1 Effect</p>",
  });
  assert.equal(
    getActiveUpgradeEffect({ summary: "<p>Base</p>", options, selectedOption: 0, improvements }),
    "<p>T1 Effect</p>",
  );
  assert.equal(
    getActiveUpgradeLabel({ options, selectedOption: 0, improvements }),
    "Tier 1A",
  );
  assert.equal(
    getActiveUpgradeLabel({ options, selectedOption: 0, improvements: [] }),
    "Hyperdrive",
  );

  const enh = getUnlockedEnhancements([
    { label: "Drydock", effect: "-2 coin", unlocked: true },
    { label: "Lookout Net", effect: "Sensors", unlocked: false },
  ]);
  assert.deepEqual(enh, [{ label: "Drydock", effect: "-2 coin", unlocked: true }]);
});

test("sheet submit transforms: abilityScope, enhancements, upgrade improvements, and Crew infamyModifier", () => {
  const crewAbOut = transformItemSubmitData(
    {
      abilityScope: "crew",
      enhancement_unlocked_0: true,
      enhancement_label_0: "Overcharge",
      enhancement_effect_0: "+1d",
    },
    { type: "ability", system: { forcePower: false, crewAbility: false, category: "Combat", enhancements: [] } },
    null,
  );
  assert.equal("abilityScope" in crewAbOut, false);
  assert.equal("enhancement_label_0" in crewAbOut, false);
  assert.equal((crewAbOut.system as Record<string, unknown>).crewAbility, true);
  assert.equal((crewAbOut.system as Record<string, unknown>).forcePower, false);
  assert.deepEqual((crewAbOut.system as Record<string, unknown>).enhancements, [
    { label: "Overcharge", effect: "+1d", unlocked: true },
  ]);

  const forceAbOut = transformItemSubmitData(
    { abilityScope: "force", system: { category: "Combat" } },
    { type: "ability", system: { forcePower: false, crewAbility: false, category: "Combat" } },
    null,
  );
  assert.equal((forceAbOut.system as Record<string, unknown>).forcePower, true);
  assert.equal((forceAbOut.system as Record<string, unknown>).crewAbility, false);
  assert.equal((forceAbOut.system as Record<string, unknown>).category, "Alter");

  const originalOpts = [{ label: "Old", effect: "E1" }];
  const upgOut = transformItemSubmitData(
    {
      selectedOption: "4",
      option_label_0: "Updated",
      option_effect_0: "E2",
      option_label_1: "Second",
      option_effect_1: "E3",
      improvement_unlocked_0: true,
      improvement_selected_0: "1",
      improvement_opt_label_0_0: "Choice A",
      improvement_opt_effect_0_0: "Eff A",
      improvement_opt_label_0_1: "Choice B",
      improvement_opt_effect_0_1: "Eff B",
      enhancement_unlocked_0: true,
      enhancement_label_0: "Drydock",
      enhancement_effect_0: "-2 coin",
      system: { scope: "zone", upgradeType: "weapon", unlocked: true },
    },
    { type: "upgrade", system: { unlocked: false, options: originalOpts, selectedOption: -1 } },
    null,
  );
  assert.equal("selectedOption" in upgOut, false);
  assert.equal("option_label_0" in upgOut, false);
  assert.equal("option_effect_1" in upgOut, false);
  assert.equal("improvement_unlocked_0" in upgOut, false);
  assert.equal("enhancement_label_0" in upgOut, false);
  const upgSys = upgOut.system as Record<string, unknown>;
  assert.equal(upgSys.scope, "zone");
  assert.equal(upgSys.upgradeType, "general");
  assert.equal(upgSys.unlocked, true);
  assert.equal(upgSys.selectedOption, 1);
  assert.deepEqual(upgSys.options, [
    { label: "Updated", effect: "E2" },
    { label: "Second", effect: "E3" },
  ]);
  assert.deepEqual(upgSys.improvements, [
    {
      unlocked: true,
      selectedOption: 1,
      options: [
        { label: "Choice A", effect: "Eff A" },
        { label: "Choice B", effect: "Eff B" },
      ],
    },
  ]);
  assert.deepEqual(upgSys.enhancements, [{ label: "Drydock", effect: "-2 coin", unlocked: true }]);
  assert.deepEqual(originalOpts, [{ label: "Old", effect: "E1" }]);

  assert.equal(
    (transformCrewSubmitData({ system: { infamyModifier: 9 } }).system as Record<string, unknown>)
      .infamyModifier,
    4,
  );
  assert.equal(
    (transformCrewSubmitData({ system: { infamyModifier: -9 } }).system as Record<string, unknown>)
      .infamyModifier,
    -4,
  );
});

test("actor links, drop guards, new TypeDataModels migrateData, UpgradeSheet/AbilitySheet, and tabs", async () => {
  assert.equal(shouldEnforceActorLink("faction"), true);
  assert.equal(shouldEnforceActorLink("crew"), true);
  assert.equal(shouldEnforceActorLink("zone"), true);

  // Partial update safety + clamping across new/updated TypeDataModels
  const npcPartial = NpcData.migrateData({ slug: "Info Broker" });
  assert.deepEqual(npcPartial, { slug: "Info Broker" });
  assert.equal(NpcData.migrateData({ cohortHarm: 5 }).cohortHarm, 2);

  const facPartial = FactionData.migrateData({ slug: "Bounty Guild" });
  assert.deepEqual(facPartial, { slug: "Bounty Guild" });
  const facFull = FactionData.migrateData({
    tier: 9,
    category: "ISB",
    relations: [{ actorUuid: "Actor.f2", status: -9 }],
  });
  assert.equal(facFull.tier, 5);
  assert.equal(facFull.category, "isb");
  assert.equal((facFull.relations as Array<{ status: number }>)[0]?.status, -3);

  const zonePartial = ZoneData.migrateData({ slug: "Outer Rim" });
  assert.deepEqual(zonePartial, { slug: "Outer Rim" });
  assert.deepEqual(ZoneData.migrateData({ heat: 12, known: true, rep: 9 }), {
    heat: 8,
    known: true,
    rep: 6,
  });

  const crewPartial = CrewData.migrateData({ shipName: "Mynock" });
  assert.deepEqual(crewPartial, { shipName: "Mynock" });
  assert.equal("levelUp" in crewPartial, false);
  const crewLvl = CrewData.migrateData({ coin: 9, cred: -2, infamyModifier: 9, levelUp: { triggers: [] } });
  assert.equal(crewLvl.coin, 4);
  assert.equal(crewLvl.cred, 0);
  assert.equal(crewLvl.infamyModifier, 4);
  assert.equal((crewLvl.levelUp as { triggers: unknown[] }).triggers.length, DEFAULT_CREW_XP_TRIGGERS.length);

  const upgPartial = UpgradeData.migrateData({ fine: true });
  assert.deepEqual(upgPartial, { fine: true });
  assert.deepEqual(
    UpgradeData.migrateData({ scope: "zone", upgradeType: "upgrade", unlocked: true, selectedOption: -4 }),
    {
      scope: "zone",
      upgradeType: "general",
      unlocked: true,
      selectedOption: -1,
    },
  );

  // AbilitySheet Crew Ability title & UpgradeSheet title/template
  const crewAbSheet = new AbilitySheet({
    document: { id: "ca1", name: "Stuffed Packs", type: "ability", system: { crewAbility: true } },
  });
  assert.equal(crewAbSheet.title, "Crew Ability: Stuffed Packs");

  assert.equal(UpgradeSheet.PARTS.sheet?.template, "systems/disjunctus/templates/items/upgrade-sheet.hbs");
  const shipUpgSheet = new UpgradeSheet({
    document: { id: "u1", name: "Fine Hyperdrive", type: "upgrade", system: { scope: "ship" } },
  });
  const zoneUpgSheet = new UpgradeSheet({
    document: { id: "u2", name: "Brekk Hideout", type: "upgrade", system: { scope: "zone" } },
  });
  assert.equal(shipUpgSheet.title, "Ship Upgrade: Fine Hyperdrive");
  assert.equal(zoneUpgSheet.title, "Zone Upgrade: Brekk Hideout");

  // Drop guard rejects upgrades & crew abilities on PC sheet
  const dummyPc = { id: "pc1", uuid: "Actor.pc1", name: "Kael", type: "character", system: {} } as unknown as DisjunctusActor;
  assert.equal(
    await handleCharacterItemDrop(dummyPc, { id: "u1", name: "Up", type: "upgrade", system: {} } as unknown as Item),
    null,
  );
  assert.equal(
    await handleCharacterItemDrop(
      dummyPc,
      { id: "ca1", name: "Stuffed Packs", type: "ability", system: { crewAbility: true } } as unknown as Item,
    ),
    null,
  );

  // Sidebar tab order and allowed types
  assert.equal(SIDEBAR_TAB_ORDER.includes("actors"), false);
  assert.equal(SIDEBAR_TAB_ORDER.includes("items"), false);
  const factionsIdx = SIDEBAR_TAB_ORDER.indexOf("factions");
  const zonesIdx = SIDEBAR_TAB_ORDER.indexOf("zones");
  const theForceIdx = SIDEBAR_TAB_ORDER.indexOf("theForce");
  const upgradesIdx = SIDEBAR_TAB_ORDER.indexOf("upgrades");
  assert.ok(factionsIdx >= 0 && zonesIdx === factionsIdx + 1);
  assert.ok(theForceIdx >= 0 && upgradesIdx === theForceIdx + 1);
  assert.deepEqual(TAB_ALLOWED_TYPES.factions, ["faction", "crew"]);
  assert.deepEqual(TAB_ALLOWED_TYPES.zones, ["zone"]);
  assert.deepEqual(TAB_ALLOWED_TYPES.upgrades, ["upgrade"]);
});

test("relations logic: status clamp/format, upsert/remove, parent cycles, reputation phrase, and upgrade grouping", () => {
  assert.equal(clampRelationStatus(9), 3);
  assert.equal(clampRelationStatus(-7), -3);
  assert.equal(clampRelationStatus("bad"), 0);
  assert.equal(formatRelationStatus(2), "+2");
  assert.equal(formatRelationStatus(0), "0");
  assert.equal(formatRelationStatus(-3), "-3");

  const initialRels = [{ actorUuid: "Actor.f1", status: 1 }];
  const noop = upsertFactionRelation(initialRels, { uuid: "Actor.f1", id: "f1" }, 1);
  assert.equal(noop.changed, false);

  const added = upsertFactionRelation(initialRels, { uuid: "Actor.f2", id: "f2" }, -2);
  assert.equal(added.changed, true);
  assert.deepEqual(added.relations, [
    { actorUuid: "Actor.f1", status: 1 },
    { actorUuid: "Actor.f2", status: -2 },
  ]);
  assert.deepEqual(initialRels, [{ actorUuid: "Actor.f1", status: 1 }]);

  const removed = removeFactionRelation(added.relations, { uuid: "Actor.f1", id: "f1" });
  assert.equal(removed.changed, true);
  assert.deepEqual(removed.relations, [{ actorUuid: "Actor.f2", status: -2 }]);

  // Cycle detection: self, 2-node, 3-node, and valid non-cyclic parent
  const lookup = new Map<string, string>([
    ["Actor.f2", "Actor.f1"],
    ["Actor.f3", "Actor.f2"],
  ]);
  assert.equal(wouldCreateParentCycle("Actor.f1", "Actor.f1", lookup), true);
  assert.equal(wouldCreateParentCycle("Actor.f1", "Actor.f2", lookup), true);
  assert.equal(wouldCreateParentCycle("Actor.f1", "Actor.f3", lookup), true);
  assert.equal(wouldCreateParentCycle("Actor.f4", "Actor.f3", lookup), false);

  // Reputation phrases
  assert.equal(formatReputationPhrase("Strange"), "A Strange Crew");
  assert.equal(formatReputationPhrase("elite"), "An elite Crew");
  assert.equal(formatReputationPhrase("   "), "A ... Crew");

  // Zone NPCs
  const npcs1 = upsertZoneNpc([], { uuid: "Actor.n1", id: "n1" }, "Fixer");
  assert.deepEqual(npcs1, [{ actorUuid: "Actor.n1", role: "Fixer" }]);
  const npcs2 = upsertZoneNpc(npcs1, { uuid: "Actor.n1", id: "n1" });
  assert.deepEqual(npcs2, [{ actorUuid: "Actor.n1", role: "Fixer" }]);
  const npcs3 = upsertZoneNpc(npcs2, { uuid: "Actor.n1", id: "n1" }, "Boss");
  assert.deepEqual(npcs3, [{ actorUuid: "Actor.n1", role: "Boss" }]);
  assert.deepEqual(removeZoneNpc(npcs3, { uuid: "Actor.n1", id: "n1" }), []);

  // Ship upgrade grouping & Zone upgrade partitioning
  const grouped = groupShipUpgradesByType([
    { name: "Laser", upgradeType: "weapon" },
    { name: "Cloak", upgradeType: "system" },
    { name: "Unknown", upgradeType: "weird" },
  ]);
  assert.deepEqual(
    grouped.map((g) => ({ key: g.key, names: g.items.map((i) => i.name) })),
    [
      { key: "upgrade", names: ["Unknown"] },
      { key: "system", names: ["Cloak"] },
      { key: "weapon", names: ["Laser"] },
      { key: "room", names: [] },
    ],
  );
});

test("Milestones 3-5: ZoneData/CrewData migrateData, sheet PARTS/TABS, PC crew drop, and symmetric relations", async () => {
  // Partial updates + legacy string contacts normalization
  assert.deepEqual(ZoneData.migrateData({ location: "Mid Rim" }), { location: "Mid Rim" });
  const migratedCrew = CrewData.migrateData({
    contacts: ["Actor.npc1", { actorUuid: "Actor.npc2", standing: 1 }],
  });
  assert.deepEqual(migratedCrew.contacts, [
    { actorUuid: "Actor.npc1", standing: 0 },
    { actorUuid: "Actor.npc2", standing: 1 },
  ]);
  assert.equal("levelUp" in migratedCrew, false);

  // Sheet PARTS & TABS structures
  assert.deepEqual(Object.keys(FactionSheet.PARTS), ["header", "tabs", "details", "relations"]);
  assert.deepEqual(FactionSheet.TABS.primary.tabs.map((t) => t.id), ["details", "relations"]);

  assert.deepEqual(Object.keys(ZoneSheet.PARTS), ["header", "tabs", "details", "connections"]);
  assert.deepEqual(ZoneSheet.TABS.primary.tabs.map((t) => t.id), ["details", "connections"]);

  assert.deepEqual(Object.keys(CrewSheet.PARTS), [
    "header",
    "tabs",
    "abilities",
    "ship",
    "zones",
    "clocks",
    "relations",
    "advancement",
  ]);
  assert.deepEqual(CrewSheet.TABS.primary.tabs.map((t) => t.id), [
    "abilities",
    "ship",
    "zones",
    "clocks",
    "relations",
    "advancement",
  ]);

  // PC sheet dropping a Crew updates system.crewUuid
  let pcUpdated: Record<string, unknown> | null = null;
  const mockPc = {
    id: "pc1",
    uuid: "Actor.pc1",
    name: "Kael",
    type: "character",
    system: { crewUuid: "" },
    update: async (data: Record<string, unknown>) => {
      pcUpdated = data;
      return mockPc;
    },
  } as unknown as DisjunctusActor;
  const mockCrewDoc = {
    id: "crew1",
    uuid: "Actor.crew1",
    name: "The Disjoined",
    type: "crew",
    system: { relations: [] as unknown[] },
  } as unknown as Actor;
  const droppedCrew = await handleCharacterActorDrop(mockPc, mockCrewDoc);
  assert.equal(droppedCrew, mockCrewDoc);
  assert.deepEqual(pcUpdated, { "system.crewUuid": "Actor.crew1" });

  // Symmetric Faction relations & Faction Parent cycle prevention
  const fac1 = {
    id: "f1",
    uuid: "Actor.f1",
    name: "Crimson Dawn",
    type: "faction",
    items: [],
    isOwner: true,
    system: { parentUuid: "", relations: [] as Array<{ actorUuid: string; status: number }> },
    update: async (data: Record<string, unknown>) => {
      if ("system.relations" in data) fac1.system.relations = data["system.relations"] as Array<{ actorUuid: string; status: number }>;
      if ("system.parentUuid" in data) fac1.system.parentUuid = String(data["system.parentUuid"] ?? "");
      return fac1;
    },
  };
  const fac2 = {
    id: "f2",
    uuid: "Actor.f2",
    name: "Pyke Syndicate",
    type: "faction",
    items: [],
    isOwner: true,
    system: { parentUuid: "Actor.f1", relations: [] as Array<{ actorUuid: string; status: number }> },
    update: async (data: Record<string, unknown>) => {
      if ("system.relations" in data) fac2.system.relations = data["system.relations"] as Array<{ actorUuid: string; status: number }>;
      if ("system.parentUuid" in data) fac2.system.parentUuid = String(data["system.parentUuid"] ?? "");
      return fac2;
    },
  };
  mockState.actorStore.push(fac1, fac2);

  const g = globalThis as Record<string, unknown>;
  const prevFromUuid = g.fromUuid;
  g.fromUuid = async (uuid: string) =>
    uuid === "Actor.f1" ? fac1 : uuid === "Actor.f2" ? fac2 : null;
  try {
    await setSymmetricFactionRelation(fac1 as unknown as Actor, fac2 as unknown as Actor, 2);
    assert.deepEqual(fac1.system.relations, [{ actorUuid: "Actor.f2", status: 2 }]);
    assert.deepEqual(fac2.system.relations, [{ actorUuid: "Actor.f1", status: 2 }]);

    await removeSymmetricFactionRelation(fac1 as unknown as Actor, "Actor.f2");
    assert.deepEqual(fac1.system.relations, []);
    assert.deepEqual(fac2.system.relations, []);

    // fac2.parentUuid === "Actor.f1", so setting fac1's parent to fac2 must be rejected
    const cycleBlocked = await setFactionParent(fac1 as unknown as Actor, fac2 as unknown as Actor);
    assert.equal(cycleBlocked, false);
    assert.equal(fac1.system.parentUuid, "");
  } finally {
    g.fromUuid = prevFromUuid;
  }
});

test("lang/en.json defines non-empty labels for every system.json Actor and Item type", () => {
  const systemJson = JSON.parse(
    fs.readFileSync(path.resolve("disjunctus/system.json"), "utf8"),
  ) as {
    documentTypes: { Actor: Record<string, unknown>; Item: Record<string, unknown> };
  };
  const enJson = JSON.parse(
    fs.readFileSync(path.resolve("disjunctus/lang/en.json"), "utf8"),
  ) as {
    TYPES: { Actor: Record<string, string>; Item: Record<string, string> };
  };

  assert.deepEqual(
    Object.keys(enJson.TYPES.Actor).sort(),
    Object.keys(systemJson.documentTypes.Actor).sort(),
  );
  assert.deepEqual(
    Object.keys(enJson.TYPES.Item).sort(),
    Object.keys(systemJson.documentTypes.Item).sort(),
  );
  for (const label of [...Object.values(enJson.TYPES.Actor), ...Object.values(enJson.TYPES.Item)]) {
    assert.equal(typeof label, "string");
    assert.ok(label.trim().length > 0);
  }
});

test("shouldRefreshDirectoriesOnUpdate ignores non-metadata document churn", () => {
  const pc = {
    id: "pc1",
    documentName: "Actor",
    type: "character",
    items: new Map(),
  } as unknown as Actor;
  const faction = {
    id: "fac1",
    documentName: "Actor",
    type: "faction",
    items: new Map(),
  } as unknown as Actor;
  const clockActor = {
    id: "clk1",
    documentName: "Actor",
    type: "clock",
    items: new Map(),
  } as unknown as Actor;
  const worldGear = {
    id: "g1",
    documentName: "Item",
    type: "gear",
    parent: null,
  } as unknown as Item;
  const embeddedClass = {
    id: "cls1",
    documentName: "Item",
    type: "class",
    parent: { documentName: "Actor" },
  } as unknown as Item;
  const embeddedGear = {
    id: "g2",
    documentName: "Item",
    type: "gear",
    parent: { documentName: "Actor" },
  } as unknown as Item;

  assert.equal(shouldRefreshDirectoriesOnUpdate(pc, { name: "Kael Voss" }), true);
  assert.equal(shouldRefreshDirectoriesOnUpdate(faction, { system: { tier: 3 } }), true);
  assert.equal(shouldRefreshDirectoriesOnUpdate(faction, { "system.category": "isb" }), true);
  assert.equal(shouldRefreshDirectoriesOnUpdate(pc, { system: { stress: 4 } }), false);
  assert.equal(shouldRefreshDirectoriesOnUpdate(pc, { "system.notes": "Updated" }), false);
  assert.equal(shouldRefreshDirectoriesOnUpdate(clockActor, { name: "Renamed Clock" }), false);

  assert.equal(shouldRefreshDirectoriesOnUpdate(worldGear, { system: { rarity: 2 } }), true);
  assert.equal(shouldRefreshDirectoriesOnUpdate(worldGear, { system: { summary: "Fine" } }), false);

  assert.equal(shouldRefreshDirectoriesOnUpdate(embeddedClass, { name: "Pilot" }), true);
  assert.equal(shouldRefreshDirectoriesOnUpdate(embeddedGear, { system: { carried: true } }), false);
});

test("cross-actor edit state and client GM query routing behave accurately", async () => {
  assert.equal(getCrossActorEditState(true, false, false), "direct");
  assert.equal(getCrossActorEditState(false, true, true), "gm-query");
  assert.equal(getCrossActorEditState(false, false, true), "gm-offline");
  assert.equal(getCrossActorEditState(false, true, false), "gm-offline");

  const g = globalThis as unknown as {
    game: {
      user: {
        id: string;
        isGM: boolean;
        isActiveGM?: boolean;
        hasPermission?: (perm: string) => boolean;
      };
      users: {
        activeGM: { id: string; query: (name: string, payload: unknown) => Promise<unknown> } | null;
      };
    };
  };

  const ownedTarget = { isOwner: true };
  const unownedTarget = { isOwner: false };
  const unownedClock = {
    id: "clk1",
    uuid: "Actor.clk1",
    name: "Clock",
    type: "clock",
    isOwner: false,
    system: { segments: 4, value: 0 },
  } as unknown as Actor;

  assert.equal(getClientCrossActorEditState(ownedTarget), "direct");
  assert.equal(getClientCrossActorEditState(unownedTarget), "gm-offline");

  warnGmRequired();
  assert.deepEqual(mockState.warnMessages, [GM_REQUIRED_MESSAGE]);
  mockState.warnMessages.length = 0;

  // Offline dispatch warns user and does not throw
  const offlineRes = await requestAdvanceClock(unownedClock, 1);
  assert.equal(offlineRes, false);
  assert.deepEqual(mockState.warnMessages, [GM_REQUIRED_MESSAGE]);
  mockState.warnMessages.length = 0;

  // Active GM online + QUERY_USER permission -> gm-query + sends payload
  const sent: Array<{ name: string; payload: unknown }> = [];
  g.game.users.activeGM = {
    id: "gm-1",
    query: async (name, payload) => {
      sent.push({ name, payload });
      return true;
    },
  };
  g.game.user.hasPermission = (perm) => perm === "QUERY_USER";
  assert.equal(getClientCrossActorEditState(unownedTarget), "gm-query");

  const onlineRes = await dispatchGmQuery<boolean>("disjunctus.testQuery", { ok: true });
  assert.equal(onlineRes, true);
  assert.deepEqual(sent, [{ name: "disjunctus.testQuery", payload: { ok: true } }]);

  // Lacking QUERY_USER permission falls back to gm-offline
  g.game.user.hasPermission = () => false;
  assert.equal(getClientCrossActorEditState(unownedTarget), "gm-offline");
  const deniedRes = await dispatchGmQuery<boolean>("disjunctus.testQuery", { ok: true });
  assert.equal(deniedRes, null);
  assert.deepEqual(mockState.warnMessages, [GM_REQUIRED_MESSAGE]);
});

test("GM cross-actor query handlers validate activeGM, caller ownership, links, and bounds", async () => {
  const g = globalThis as unknown as {
    fromUuid: (uuid: string) => Promise<unknown>;
    game: {
      user: { id: string; isGM: boolean; isActiveGM?: boolean };
      actors: { contents: Actor[] };
    };
  };
  const prevFromUuid = g.fromUuid;

  const setNested = (sys: Record<string, unknown>, data: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(data)) {
      if (k.startsWith("system.")) sys[k.slice("system.".length)] = v;
    }
  };

  const makeActor = (opts: {
    id: string;
    name: string;
    type: Actor["type"];
    system: Record<string, unknown>;
    ownership?: Record<string, number>;
    items?: Array<{ id: string; type: string; system: Record<string, unknown> }>;
  }) => {
    const itemMap = new Map<string, { id: string; type: string; system: Record<string, unknown>; update: (d: Record<string, unknown>) => Promise<void> }>();
    for (const rawItem of opts.items ?? []) {
      const item = {
        ...rawItem,
        update: async (d: Record<string, unknown>) => {
          setNested(item.system, d);
        },
      };
      itemMap.set(item.id, item);
    }
    const actor = {
      id: opts.id,
      uuid: `Actor.${opts.id}`,
      name: opts.name,
      type: opts.type,
      system: opts.system,
      ownership: opts.ownership ?? { default: 0 },
      isOwner: true,
      items: {
        get: (id: string) => itemMap.get(id),
      },
      update: async (data: Record<string, unknown>) => {
        setNested(actor.system, data);
        return actor;
      },
    };
    return actor;
  };

  const playerCaller = { id: "player-1", isGM: false };
  const otherPlayer = { id: "player-2", isGM: false };

  const crew = makeActor({
    id: "crew1",
    name: "The Disjoined",
    type: "crew",
    ownership: { "player-1": 3, default: 2 },
    system: {
      relations: [],
      contacts: [{ actorUuid: "Actor.cohort1", standing: 0 }],
      zones: ["Actor.zone1"],
      clocks: ["Actor.clk1"],
    },
  });
  const faction = makeActor({
    id: "fac1",
    name: "Syndicate",
    type: "faction",
    ownership: { default: 2 },
    system: { relations: [] },
  });
  const cohort = makeActor({
    id: "cohort1",
    name: "Dockers",
    type: "npc",
    ownership: { default: 2 },
    system: { isCohort: true, cohortHarm: 0, cohortArmor: false },
  });
  const unlinkedCohort = makeActor({
    id: "cohort2",
    name: "Outsiders",
    type: "npc",
    ownership: { default: 2 },
    system: { isCohort: true, cohortHarm: 0, cohortArmor: false },
  });
  const pocNpc = makeActor({
    id: "npc1",
    name: "Reena",
    type: "npc",
    ownership: { default: 2 },
    system: {},
  });
  const zone = makeActor({
    id: "zone1",
    name: "Nar Shaddaa",
    type: "zone",
    ownership: { default: 2 },
    system: {
      heat: 1,
      known: false,
      rep: 2,
      pointOfContactUuid: "",
      tutors: [{ actorUuid: "Actor.npc1", unlocked: false }],
    },
    items: [
      { id: "upZone", type: "upgrade", system: { scope: "zone", unlocked: false } },
      { id: "upShip", type: "upgrade", system: { scope: "ship", unlocked: false } },
    ],
  });
  const unlinkedZone = makeActor({
    id: "zone2",
    name: "Corellia",
    type: "zone",
    ownership: { default: 2 },
    system: { heat: 0, known: false, rep: 0, pointOfContactUuid: "", tutors: [] },
    items: [{ id: "upZ2", type: "upgrade", system: { scope: "zone", unlocked: false } }],
  });
  const linkedClock = makeActor({
    id: "clk1",
    name: "Project",
    type: "clock",
    ownership: { default: 2 },
    system: { segments: 4, value: 1 },
  });
  const unlinkedClock = makeActor({
    id: "clk2",
    name: "Secret",
    type: "clock",
    ownership: { default: 2 },
    system: { segments: 4, value: 0 },
  });

  // callerOwnsActor checks
  assert.equal(callerOwnsActor(crew as unknown as Actor, undefined), false);
  assert.equal(callerOwnsActor(crew as unknown as Actor, playerCaller), true);
  assert.equal(callerOwnsActor(crew as unknown as Actor, otherPlayer), false);
  assert.equal(callerOwnsActor(faction as unknown as Actor, { id: "gm-1", isGM: true }), true);

  const byUuid = new Map<string, unknown>(
    [crew, faction, cohort, unlinkedCohort, pocNpc, zone, unlinkedZone, linkedClock, unlinkedClock].map(
      (doc) => [doc.uuid, doc],
    ),
  );
  const prevContents = [...g.game.actors.contents];

  try {
    g.fromUuid = async (uuid: string) => byUuid.get(uuid) ?? null;
    g.game.actors.contents.push(crew as unknown as Actor);

    // Non-active-GM must reject all handlers
    g.game.user.isActiveGM = false;
    assert.equal(
      await handleSyncFactionRelationQuery(
        { sourceUuid: "Actor.crew1", targetUuid: "Actor.fac1", status: 2 },
        { user: playerCaller },
      ),
      false,
    );
    g.game.user.isActiveGM = true;

    // 1. Sync faction relation: unauthorized user rejected, authorized clamps & updates symmetrically
    assert.equal(
      await handleSyncFactionRelationQuery(
        { sourceUuid: "Actor.crew1", targetUuid: "Actor.fac1", status: 2 },
        { user: otherPlayer },
      ),
      false,
    );
    assert.equal(
      await handleSyncFactionRelationQuery(
        { sourceUuid: "Actor.crew1", targetUuid: "Actor.fac1", status: 99 },
        { user: playerCaller },
      ),
      true,
    );
    assert.deepEqual(crew.system.relations, [{ actorUuid: "Actor.fac1", status: 3 }]);
    assert.deepEqual(faction.system.relations, [{ actorUuid: "Actor.crew1", status: 3 }]);
    assert.equal(
      await handleSyncFactionRelationQuery(
        { sourceUuid: "Actor.crew1", targetUuid: "Actor.fac1", status: null },
        { user: playerCaller },
      ),
      true,
    );
    assert.deepEqual(crew.system.relations, []);
    assert.deepEqual(faction.system.relations, []);

    // 2. Cohort status: unlinked rejected, linked clamps harm & toggles armor
    assert.equal(
      await handleUpdateCohortStatusQuery(
        { crewUuid: "Actor.crew1", npcUuid: "Actor.cohort2", cohortHarm: 1 },
        { user: playerCaller },
      ),
      false,
    );
    assert.equal(
      await handleUpdateCohortStatusQuery(
        { crewUuid: "Actor.crew1", npcUuid: "Actor.cohort1", cohortHarm: 5, cohortArmor: true },
        { user: playerCaller },
      ),
      true,
    );
    assert.equal(cohort.system.cohortHarm, 2);
    assert.equal(cohort.system.cohortArmor, true);

    // 3. Zone state: unlinked rejected, Heat=8 auto-flips known, manual known toggles
    assert.equal(
      await handleUpdateZoneStateQuery(
        { crewUuid: "Actor.crew1", zoneUuid: "Actor.zone2", field: "heat", value: 2 },
        { user: playerCaller },
      ),
      false,
    );
    assert.equal(
      await handleUpdateZoneStateQuery(
        { crewUuid: "Actor.crew1", zoneUuid: "Actor.zone1", field: "heat", value: 20 },
        { user: playerCaller },
      ),
      true,
    );
    assert.equal(zone.system.heat, 8);
    assert.equal(zone.system.known, true);
    assert.equal(
      await handleUpdateZoneStateQuery(
        { crewUuid: "Actor.crew1", zoneUuid: "Actor.zone1", field: "known", value: false },
        { user: playerCaller },
      ),
      true,
    );
    assert.equal(zone.system.known, false);
    assert.equal(zone.system.heat, 8);
    assert.equal(
      await handleUpdateZoneStateQuery(
        {
          crewUuid: "Actor.crew1",
          zoneUuid: "Actor.zone1",
          field: "pointOfContactUuid",
          value: "Actor.fac1",
        },
        { user: playerCaller },
      ),
      false,
    );
    assert.equal(
      await handleUpdateZoneStateQuery(
        {
          crewUuid: "Actor.crew1",
          zoneUuid: "Actor.zone1",
          field: "pointOfContactUuid",
          value: "Actor.npc1",
        },
        { user: playerCaller },
      ),
      true,
    );
    assert.equal(zone.system.pointOfContactUuid, "Actor.npc1");

    // 4. Zone upgrade & tutor unlock: ship scope / unauthorized rejected; linked toggles boolean unlocked
    assert.equal(
      await handleToggleZoneUpgradeQuery(
        { crewUuid: "Actor.crew1", zoneUuid: "Actor.zone1", itemId: "upShip" },
        { user: playerCaller },
      ),
      false,
    );
    assert.equal(
      await handleToggleZoneUpgradeQuery(
        { crewUuid: "Actor.crew1", zoneUuid: "Actor.zone1", itemId: "upZone" },
        { user: playerCaller },
      ),
      true,
    );
    assert.equal(zone.items.get("upZone")?.system.unlocked, true);

    assert.equal(
      await handleToggleZoneTutorQuery(
        { crewUuid: "Actor.crew1", zoneUuid: "Actor.zone1", tutorUuid: "Actor.npc1" },
        { user: otherPlayer },
      ),
      false,
    );
    assert.equal(
      await handleToggleZoneTutorQuery(
        { crewUuid: "Actor.crew1", zoneUuid: "Actor.zone1", tutorUuid: "Actor.npc1" },
        { user: playerCaller },
      ),
      true,
    );
    assert.deepEqual(zone.system.tutors, [{ actorUuid: "Actor.npc1", unlocked: true }]);
    assert.ok(TOGGLE_ZONE_TUTOR_QUERY.endsWith("toggleZoneTutor"));

    // 5. Clock advance: linked through caller-owned Crew works, unlinked rejected
    assert.equal(
      await handleAdvanceClockQuery({ clockUuid: "Actor.clk2", delta: 1 }, { user: playerCaller }),
      false,
    );
    assert.equal(
      await handleAdvanceClockQuery({ clockUuid: "Actor.clk1", delta: 1 }, { user: otherPlayer }),
      false,
    );
    assert.equal(
      await handleAdvanceClockQuery({ clockUuid: "Actor.clk1", delta: 2 }, { user: playerCaller }),
      true,
    );
    assert.equal(linkedClock.system.value, 3);
  } finally {
    g.fromUuid = prevFromUuid;
    g.game.actors.contents.length = 0;
    g.game.actors.contents.push(...prevContents);
  }
});

test("non-GM auto-sort folder creation reuses existing paths and delegates missing folders via GM query", async () => {
  mockState.settingsStore.set("disjunctus.defaultClockFolder", "@name/@clock.type");
  mockState.settingsStore.set("disjunctus.defaultContactFolder", "@name Contacts");

  const g = globalThis as unknown as {
    fromUuid: (uuid: string) => Promise<unknown>;
    game: {
      user: { id: string; isGM: boolean; isActiveGM?: boolean };
      users: {
        activeGM: { id: string; query: (name: string, payload: unknown) => Promise<unknown> } | null;
      };
    };
  };
  const prevFromUuid = g.fromUuid;

  const playerUser = { id: "player-1", isGM: false };
  const otherUser = { id: "player-2", isGM: false };
  const pc = {
    id: "pc-folder",
    uuid: "Actor.pc-folder",
    name: "Kael",
    type: "character",
    ownership: { "player-1": 3 },
    items: new Map(),
    system: { autoSortClocks: true, autoSortContacts: true },
  } as unknown as Actor;
  const pcOff = {
    id: "pc-off",
    uuid: "Actor.pc-off",
    name: "Nyx",
    type: "character",
    ownership: { "player-1": 3 },
    items: new Map(),
    system: { autoSortClocks: false, autoSortContacts: false },
  } as unknown as Actor;

  // Non-GM player with missing folders and offline GM -> warns and falls back to null (unsorted)
  g.game.user.id = "player-1";
  g.game.user.isGM = false;
  g.game.user.isActiveGM = false;
  g.game.users.activeGM = null;

  assert.equal(findExistingFolderPath(["Kael", "Project"], "Actor"), null);
  assert.equal(await resolveAutoClockFolder("project", pc), null);
  assert.equal(mockState.folderCreatePayloads.length, 0);
  assert.equal(mockState.warnMessages.length, 1);
  mockState.warnMessages.length = 0;

  // Non-GM player with missing folders and activeGM online -> delegates via query
  const queriesSent: Array<{ name: string; payload: unknown }> = [];
  g.game.users.activeGM = {
    id: "gm-1",
    query: async (name, payload) => {
      queriesSent.push({ name, payload });
      return "fld-delegated";
    },
  };
  assert.equal(await resolveAutoClockFolder("project", pc), "fld-delegated");
  assert.equal(await resolveAutoContactFolder(pc), "fld-delegated");
  assert.deepEqual(queriesSent, [
    {
      name: ENSURE_AUTO_SORT_FOLDER_QUERY,
      payload: { ownerUuid: "Actor.pc-folder", kind: "clock", category: "project" },
    },
    {
      name: ENSURE_AUTO_SORT_FOLDER_QUERY,
      payload: { ownerUuid: "Actor.pc-folder", kind: "contact" },
    },
  ]);

  // If the folder already exists locally, non-GM resolves it directly without querying or creating
  const rootFolder = {
    id: "fld-kael",
    name: "Kael",
    type: "Actor" as const,
    folder: null,
    flags: {},
  };
  const projectFolder = {
    id: "fld-proj",
    name: "Project",
    type: "Actor" as const,
    folder: { id: "fld-kael" },
    flags: {},
  };
  mockState.folderStore.push(rootFolder, projectFolder);
  queriesSent.length = 0;

  assert.equal(findExistingFolderPath(["Kael", "Project"], "Actor"), "fld-proj");
  assert.equal(await resolveAutoClockFolder("project", pc), "fld-proj");
  assert.equal(queriesSent.length, 0);

  // Server-side GM query handler checks activeGM, ownership, autoSort flags, and creates nested folders
  try {
    g.fromUuid = async (uuid: string) => {
      if (uuid === "Actor.pc-folder") return pc;
      if (uuid === "Actor.pc-off") return pcOff;
      return null;
    };

    // Non-active-GM rejected
    assert.equal(
      await handleEnsureAutoSortFolderQuery(
        { ownerUuid: "Actor.pc-folder", kind: "clock", category: "supply" },
        { user: playerUser },
      ),
      null,
    );

    g.game.user.id = "gm-1";
    g.game.user.isGM = true;
    g.game.user.isActiveGM = true;

    // Non-owner or autoSort disabled rejected
    assert.equal(
      await handleEnsureAutoSortFolderQuery(
        { ownerUuid: "Actor.pc-folder", kind: "clock", category: "supply" },
        { user: otherUser },
      ),
      null,
    );
    assert.equal(
      await handleEnsureAutoSortFolderQuery(
        { ownerUuid: "Actor.pc-off", kind: "clock", category: "supply" },
        { user: playerUser },
      ),
      null,
    );

    // Authorized clock & contact requests create missing folders as active GM
    const supplyFolderId = await handleEnsureAutoSortFolderQuery(
      { ownerUuid: "Actor.pc-folder", kind: "clock", category: "supply" },
      { user: playerUser },
    );
    const contactFolderId = await handleEnsureAutoSortFolderQuery(
      { ownerUuid: "Actor.pc-folder", kind: "contact" },
      { user: playerUser },
    );
    assert.ok(supplyFolderId);
    assert.ok(contactFolderId);
    assert.ok(mockState.folderStore.some((f) => f.id === supplyFolderId && f.name === "Supply"));
    assert.ok(
      mockState.folderStore.some((f) => f.id === contactFolderId && f.name === "Kael Contacts"),
    );
  } finally {
    g.fromUuid = prevFromUuid;
  }
});

test("src/types/system.ts boundary accessors normalize defaults, bounds, and partial docs safely", () => {
  // Partial/empty Actor accessors preserve canonical semantic invariants
  const emptyChar = getCharacterSystem({});
  assert.equal(emptyChar.autoSortClocks, false);
  assert.equal(emptyChar.autoSortContacts, false);
  assert.equal(emptyChar.stress.max, 6);
  assert.equal(emptyChar.trauma.max, 4);
  assert.equal(emptyChar.load.discreetMax, 4);
  assert.equal(emptyChar.load.conspicuousMax, 6);
  assert.equal(emptyChar.levelUp.level, 1);
  assert.deepEqual(emptyChar.levelUp.triggers, []);
  assert.equal(emptyChar.attributes.insight.actions.slice?.pips, 0);
  assert.equal(emptyChar.attributes.prowess.actions.pilot?.visible, false);
  assert.equal(emptyChar.attributes.resolve.actions.rush?.forcePips, 0);

  const populatedChar = getCharacterSystem({
    system: {
      forceSensitive: true,
      attributes: {
        insight: { labelMode: "custom", customLabel: "Sharp", bonus: 5, actions: { slice: { pips: 4, forcePips: 3, visible: true } } },
      },
      harm: { entries: [{ level: 9, label: "Burn", toughedOut: true }], healingValue: 7 },
      contacts: ["Actor.c1", { actorUuid: "Actor.c2", standing: 1 }, { actorUuid: "" }],
      levelUp: { level: 3, xp: 10, pendingDraws: 1, triggers: [{ label: "T1", events: ["Ev1"] }] },
    },
  });
  assert.equal(populatedChar.attributes.insight.bonus, 2);
  assert.equal(populatedChar.attributes.insight.actions.slice?.pips, 3);
  assert.equal(populatedChar.attributes.insight.actions.slice?.forcePips, 2);
  assert.equal(populatedChar.harm.entries[0]?.level, 4);
  assert.equal(populatedChar.harm.healingValue, 4);
  assert.deepEqual(populatedChar.contacts, [
    { actorUuid: "Actor.c1", standing: 0 },
    { actorUuid: "Actor.c2", standing: 1 },
  ]);
  assert.equal(getAdvancementSystem({ system: { levelUp: { level: 0, xp: -4 } } }).level, 1);
  assert.equal(getAdvancementSystem({ system: { levelUp: { level: 0, xp: -4 } } }).xp, 0);

  // NPC, Clock, Faction, Zone, Crew defaults & clamps
  const emptyNpc = getNpcSystem({});
  assert.equal(emptyNpc.isContact, true);
  assert.equal(emptyNpc.showClocks, true);
  assert.equal(emptyNpc.isCohort, false);
  assert.equal(emptyNpc.cohortKind, "gang");
  assert.equal(getNpcSystem({ system: { isContact: false, cohortKind: "expert", cohortHarm: 5 } }).cohortHarm, 2);

  const clk = getClockSystem({ system: { value: -2, max: 99, count: 9, type: "track", category: "BAD" } });
  assert.deepEqual(clk, {
    description: "",
    value: 0,
    max: 12,
    count: 4,
    type: "track",
    category: "other",
    completionEvent: null,
    completionTriggered: false,
    deleteOnComplete: false,
    supplyNpcs: [],
  });

  const fac = getFactionSystem({ system: { tier: 0, category: "ISB", relations: [{ actorUuid: "Actor.c1", status: -8 }] } });
  assert.equal(fac.tier, 1);
  assert.equal(fac.category, "isb");
  assert.deepEqual(fac.relations, [{ actorUuid: "Actor.c1", status: -3 }]);

  const zone = getZoneSystem({
    system: {
      heat: 99,
      known: true,
      rep: -5,
      npcs: [{ actorUuid: "Actor.n1", role: "Boss" }],
      tutors: [{ actorUuid: "Actor.t1", unlocked: true }],
    },
  });
  assert.equal(zone.heat, 8);
  assert.equal(zone.known, true);
  assert.equal(zone.rep, 0);
  assert.deepEqual(zone.npcs, [{ actorUuid: "Actor.n1", role: "Boss" }]);
  assert.deepEqual(zone.tutors, [{ actorUuid: "Actor.t1", unlocked: true }]);

  const crew = getCrewSystem({
    system: { infamyModifier: 9, coin: 12, cred: -1, vault: 5, bank: 3, contacts: ["Actor.n1"] },
  });
  assert.equal(crew.infamyModifier, 4);
  assert.equal(crew.coin, 4);
  assert.equal(crew.cred, 0);
  assert.equal(crew.vault, 5);
  assert.deepEqual(crew.contacts, [{ actorUuid: "Actor.n1", standing: 0 }]);

  // All 6 Item accessors
  const cls = getClassSystem({
    system: {
      startingItems: ["Blaster", { item: "Knife", fine: true }],
      kits: [{ name: "Kit 1", actions: [{ action: "pilot", pips: 9 }], startingItems: ["Medpac"] }],
    },
  });
  assert.deepEqual(cls.startingItems, [
    { item: "Blaster", fine: false },
    { item: "Knife", fine: true },
  ]);
  assert.equal(cls.kits[0]?.actions[0]?.pips, 3);
  assert.deepEqual(cls.kits[0]?.startingItems, [{ item: "Medpac", fine: false }]);

  const her = getHeritageSystem({ system: { alignment: "invalid", tenets: [{ original: "O", current: "C", status: "rejected" }] } });
  assert.equal(her.alignment, "gray");
  assert.equal(her.tenets[0]?.status, "rejected");

  const ab = getAbilitySystem({ system: { rarity: "unknown", forcePower: true } });
  assert.equal(ab.rarity, "common");
  assert.equal(ab.forcePower, true);

  assert.equal(getGearSystem({}).load, 0);
  assert.equal(getGearSystem({ system: { load: 2, carried: true } }).load, 2);
  assert.equal(getSkillSystem({ system: { forceSkill: true, fine: true } }).forceSkill, true);

  const upg = getUpgradeSystem({
    system: {
      scope: "zone",
      upgradeType: "base",
      unlocked: true,
      options: [{ label: "Opt", effect: "Eff" }],
      selectedOption: 4,
      enhancements: [{ label: "Drydock", effect: "-2 coin", unlocked: true }],
    },
  });
  assert.equal(upg.scope, "zone");
  assert.equal(upg.upgradeType, "base");
  assert.equal(upg.unlocked, true);
  assert.equal(upg.selectedOption, -1);
  assert.deepEqual(upg.enhancements, [{ label: "Drydock", effect: "-2 coin", unlocked: true }]);

  const upgInvalidType = getUpgradeSystem({
    system: { scope: "zone", upgradeType: "weapon", unlocked: false },
  });
  assert.equal(upgInvalidType.upgradeType, "general");
  assert.equal(upgInvalidType.unlocked, false);

  // Flags accessors
  assert.deepEqual(getDisjunctusChatFlags({ flags: { disjunctus: { desperateXpClaimed: true } } }), {
    desperateXpClaimed: true,
  });
  assert.deepEqual(getDisjunctusFolderFlags({ flags: { disjunctus: { tab: "clocks", subtab: "all" } } }), {
    tab: "clocks",
    subtab: "all",
  });
});

test("Phase 4: shared Handlebars partials & BaseDisjunctusActorSheet hierarchy", () => {
  // Verify every registered partial path maps to a real file under disjunctus/templates/partials/
  const registeredDiskPaths = Object.values(DISJUNCTUS_PARTIAL_TEMPLATES)
    .map((p) => {
      assert.ok(
        p.startsWith("systems/disjunctus/templates/partials/") && p.endsWith(".hbs"),
        `Unexpected partial path: ${p}`,
      );
      const diskPath = p.replace(/^systems\//, "");
      assert.ok(fs.existsSync(diskPath), `Registered partial missing on disk: ${diskPath}`);
      return diskPath;
    })
    .sort();
  assert.deepEqual(registeredDiskPaths, collectHbsTemplates("disjunctus/templates/partials"));
  assert.equal(fs.existsSync("disjunctus/templates/character/tabs.hbs"), false);

  // Verify every {{> partialName}} call across all templates is registered in DISJUNCTUS_PARTIAL_TEMPLATES
  const partialCallRe = /\{\{>\s*["']?([a-zA-Z0-9_-]+)["']?/g;
  for (const file of collectHbsTemplates("disjunctus/templates")) {
    const src = fs.readFileSync(file, "utf8");
    let match: RegExpExecArray | null;
    while ((match = partialCallRe.exec(src))) {
      const name = match[1] ?? "";
      assert.ok(
        Object.hasOwn(DISJUNCTUS_PARTIAL_TEMPLATES, name),
        `${file}: unregistered partial invocation {{> ${name}}}`,
      );
    }
  }

  // Verify all interactive Actor sheets inherit from BaseDisjunctusActorSheet
  for (const SheetCls of [CharacterSheet, ContactSheet, FactionSheet, ZoneSheet, CrewSheet]) {
    assert.ok(
      SheetCls.prototype instanceof BaseDisjunctusActorSheet,
      `${SheetCls.name} must inherit from BaseDisjunctusActorSheet`,
    );
  }

  // Verify BaseDisjunctusActorSheet shared actions
  const baseActions = Object.keys(BaseDisjunctusActorSheet.DEFAULT_OPTIONS.actions ?? {});
  for (const action of [
    "openActor",
    "openItem",
    "deleteItem",
    "openLinkedClock",
    "unlinkClock",
    "deleteLinkedClock",
  ]) {
    assert.ok(baseActions.includes(action), `BaseDisjunctusActorSheet missing action: ${action}`);
  }

  // Verify all 4 tabbed Actor sheets use the shared sheet-tabs partial
  for (const TabbedSheetCls of [CharacterSheet, FactionSheet, ZoneSheet, CrewSheet]) {
    assert.equal(
      TabbedSheetCls.PARTS.tabs.template,
      "systems/disjunctus/templates/partials/sheet-tabs.hbs",
      `${TabbedSheetCls.name} must use shared sheet-tabs partial`,
    );
  }
});

test("Phase 6: manifest, module registration, and partial loading wiring parity", () => {
  const systemJson = JSON.parse(
    fs.readFileSync(path.resolve("disjunctus/system.json"), "utf8"),
  ) as {
    esmodules: string[];
    styles: string[];
    languages: Array<{ lang: string; path: string }>;
    documentTypes: { Actor: Record<string, unknown>; Item: Record<string, unknown> };
  };

  for (const esm of systemJson.esmodules) {
    assert.ok(fs.existsSync(path.join("disjunctus", esm)), `Missing system esmodule: ${esm}`);
  }
  for (const css of systemJson.styles) {
    assert.ok(fs.existsSync(path.join("disjunctus", css)), `Missing system style: ${css}`);
  }
  for (const lang of systemJson.languages) {
    const langPath = path.join("disjunctus", lang.path);
    assert.ok(fs.existsSync(langPath), `Missing language file: ${langPath}`);
    assert.doesNotThrow(() => JSON.parse(fs.readFileSync(langPath, "utf8")));
  }

  const moduleSrc = fs.readFileSync("src/module.ts", "utf8");
  assert.ok(
    moduleSrc.includes("loadTemplates(DISJUNCTUS_PARTIAL_TEMPLATES)"),
    "src/module.ts must load DISJUNCTUS_PARTIAL_TEMPLATES",
  );

  const actorModelMatch = moduleSrc.match(
    /Object\.assign\(CONFIG\.Actor\.dataModels,\s*\{([\s\S]*?)\}\);/,
  );
  assert.ok(actorModelMatch?.[1], "Missing CONFIG.Actor.dataModels registration in src/module.ts");
  const registeredActorModels = [...actorModelMatch[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map(
    (m) => m[1] ?? "",
  );
  assert.deepEqual(
    registeredActorModels.sort(),
    Object.keys(systemJson.documentTypes.Actor).sort(),
    "CONFIG.Actor.dataModels keys must match system.json Actor types",
  );

  const itemModelMatch = moduleSrc.match(
    /Object\.assign\(CONFIG\.Item\.dataModels,\s*\{([\s\S]*?)\}\);/,
  );
  assert.ok(itemModelMatch?.[1], "Missing CONFIG.Item.dataModels registration in src/module.ts");
  const registeredItemModels = [...itemModelMatch[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map(
    (m) => m[1] ?? "",
  );
  assert.deepEqual(
    registeredItemModels.sort(),
    Object.keys(systemJson.documentTypes.Item).sort(),
    "CONFIG.Item.dataModels keys must match system.json Item types",
  );

  const collectRegisteredSheetTypes = (kind: "Actors" | "Items"): string[] => {
    const out: string[] = [];
    const re = new RegExp(`${kind}\\.registerSheet\\([\\s\\S]*?types:\\s*\\[([^\\]]+)\\]`, "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(moduleSrc))) {
      for (const tm of (m[1] ?? "").matchAll(/["']([^"']+)["']/g)) {
        out.push(tm[1] ?? "");
      }
    }
    return out.sort();
  };

  assert.deepEqual(
    collectRegisteredSheetTypes("Actors"),
    Object.keys(systemJson.documentTypes.Actor).sort(),
    "Actors.registerSheet types must match system.json Actor types",
  );
  assert.deepEqual(
    collectRegisteredSheetTypes("Items"),
    Object.keys(systemJson.documentTypes.Item).sort(),
    "Items.registerSheet types must match system.json Item types",
  );
});

test("Phase 6: template PARTS coverage, data-action <-> sheet action wiring, and chat button handlers", () => {
  const sheetClasses = [
    CharacterSheet,
    ContactSheet,
    ClockSheet,
    FactionSheet,
    ZoneSheet,
    CrewSheet,
    EventWindow,
    MerchantShopWindow,
    AbilitySheet,
    ClassSheet,
    GearSheet,
    HeritageSheet,
    SkillSheet,
    UpgradeSheet,
    DisjunctusRollDialog,
    UseTheForceDialog,
    WorkDowntimeDialog,
    EntanglementsDialog,
  ];

  const collectInheritedActions = (cls: unknown): Set<string> => {
    const actions = new Set<string>();
    let cur: unknown = cls;
    while (cur && typeof cur === "function") {
      const opts = (cur as { DEFAULT_OPTIONS?: { actions?: Record<string, unknown> } }).DEFAULT_OPTIONS;
      if (opts?.actions) {
        for (const key of Object.keys(opts.actions)) actions.add(key);
      }
      cur = Object.getPrototypeOf(cur);
    }
    return actions;
  };

  const upgradeCardSrc = fs.readFileSync("disjunctus/templates/partials/upgrade-card.hbs", "utf8");
  const zoneStartMarker = "{{#if zoneUuid}}";
  const zoneStartIdx = upgradeCardSrc.indexOf(zoneStartMarker);
  assert.ok(zoneStartIdx >= 0, "upgrade-card.hbs must define {{#if zoneUuid}}");
  const branchTokenRe = /\{\{(#if\b|else(?=\s*\}\})|\/if\b)/g;
  branchTokenRe.lastIndex = zoneStartIdx + zoneStartMarker.length;
  let ifDepth = 1;
  let topElseIdx = -1;
  let topElseEnd = -1;
  let topEndIdx = -1;
  let tokMatch: RegExpExecArray | null;
  while ((tokMatch = branchTokenRe.exec(upgradeCardSrc))) {
    const tok = tokMatch[1] ?? "";
    if (tok === "#if") {
      ifDepth++;
    } else if (tok === "else" && ifDepth === 1) {
      topElseIdx = tokMatch.index;
      topElseEnd = tokMatch.index + "{{else}}".length;
    } else if (tok === "/if") {
      ifDepth--;
      if (ifDepth === 0) {
        topEndIdx = tokMatch.index;
        break;
      }
    }
  }
  assert.ok(topElseIdx > zoneStartIdx && topEndIdx > topElseEnd, "upgrade-card.hbs must preserve top-level zoneUuid branches");
  const upgradeZoneBranch = upgradeCardSrc.slice(zoneStartIdx + zoneStartMarker.length, topElseIdx);
  const upgradeEmbeddedBranch = upgradeCardSrc.slice(topElseEnd, topEndIdx);

  const collectActionsFromSrc = (src: string, visited: Set<string>): Set<string> => {
    const actions = new Set<string>();
    for (const m of src.matchAll(/data-action="([^"]+)"/g)) {
      if (m[1]) actions.add(m[1]);
    }
    for (const m of src.matchAll(/\{\{>\s*["']?([a-zA-Z0-9_-]+)["']?([\s\S]*?)\}\}/g)) {
      const partialName = m[1] ?? "";
      const args = m[2] ?? "";
      if (partialName === "disjunctus-upgrade-card") {
        const branchSrc = /\bzoneUuid\s*=/.test(args) ? upgradeZoneBranch : upgradeEmbeddedBranch;
        for (const bm of branchSrc.matchAll(/data-action="([^"]+)"/g)) {
          if (bm[1]) actions.add(bm[1]);
        }
        continue;
      }
      const tplPath = DISJUNCTUS_PARTIAL_TEMPLATES[partialName as keyof typeof DISJUNCTUS_PARTIAL_TEMPLATES];
      assert.ok(tplPath, `Unknown partial referenced: ${partialName}`);
      const diskPath = path.normalize(tplPath.replace(/^systems\//, ""));
      if (visited.has(diskPath)) continue;
      visited.add(diskPath);
      const partialSrc = fs.readFileSync(diskPath, "utf8");
      for (const act of collectActionsFromSrc(partialSrc, visited)) {
        actions.add(act);
      }
    }
    return actions;
  };

  const builtinActions = new Set(["editImage", "tab"]);
  const referencedTemplates = new Set<string>();

  for (const SheetCls of sheetClasses) {
    const parts = (SheetCls as { PARTS?: Record<string, { template?: string }> }).PARTS ?? {};
    const templates = Object.values(parts).map((p) => p.template ?? "");
    assert.ok(templates.length >= 1, `${SheetCls.name} must define PARTS templates`);

    const declaredActions = collectInheritedActions(SheetCls);
    const visitedPartials = new Set<string>();

    for (const tpl of templates) {
      assert.ok(
        tpl.startsWith("systems/disjunctus/templates/"),
        `${SheetCls.name}: unexpected template path ${tpl}`,
      );
      const diskPath = path.normalize(tpl.replace(/^systems\//, ""));
      assert.ok(fs.existsSync(diskPath), `${SheetCls.name}: missing template ${diskPath}`);
      referencedTemplates.add(diskPath);

      const usedActions = collectActionsFromSrc(fs.readFileSync(diskPath, "utf8"), visitedPartials);
      for (const action of usedActions) {
        if (builtinActions.has(action)) continue;
        assert.ok(
          declaredActions.has(action),
          `${SheetCls.name} (${diskPath}) references unregistered data-action="${action}"`,
        );
      }
    }
  }

  const nonPartialTemplates = collectHbsTemplates("disjunctus/templates")
    .map((p) => path.normalize(p))
    .filter((p) => !p.startsWith(path.normalize("disjunctus/templates/partials/")));
  for (const tplPath of nonPartialTemplates) {
    assert.ok(
      referencedTemplates.has(tplPath),
      `Orphan non-partial template not referenced by any sheet PARTS: ${tplPath}`,
    );
  }

  // Verify every chat card data-action emitted in roll-dialog.ts has a listener in module.ts
  const rollDialogSrc = fs.readFileSync("src/rolls/roll-dialog.ts", "utf8");
  const moduleSrc = fs.readFileSync("src/module.ts", "utf8");
  const chatActions = [...rollDialogSrc.matchAll(/data-action="([^"]+)"/g)].map((m) => m[1] ?? "");
  assert.deepEqual([...chatActions].sort(), [
    "apply-push-stress",
    "exit-temptation-trauma",
    "grant-crit-edge",
    "grant-desperate-xp",
  ]);
  for (const action of chatActions) {
    assert.ok(
      moduleSrc.includes(`[data-action="${action}"]`),
      `src/module.ts missing chat card click handler for data-action="${action}"`,
    );
  }
});

function makeMockItems<T extends { id?: string }>(
  items: T[],
): T[] & { contents: T[]; get: (id: string) => T | undefined } {
  return Object.assign([...items], {
    contents: items,
    get: (id: string) => items.find((i) => i.id === id),
  });
}

test("Phase 6: FactionSheet._prepareContext resolves hierarchy, members, relations, clocks, and GM-offline state", async () => {
  const g = globalThis as unknown as {
    fromUuid: (uuid: string) => Promise<unknown>;
    game: {
      user: { id: string; isGM: boolean; isActiveGM?: boolean; hasPermission?: (p: string) => boolean };
      users: { activeGM: unknown };
    };
  };
  const prevFromUuid = g.fromUuid;

  const parentFac = { id: "pfac", uuid: "Actor.pfac", name: "Galactic Empire", type: "faction", img: "pfac.png", items: makeMockItems([]), system: {}, isOwner: false };
  const fac1 = {
    id: "fac1",
    uuid: "Actor.fac1",
    name: "Corellian Syndicate",
    type: "faction",
    img: "fac1.png",
    isOwner: true,
    items: makeMockItems([]),
    system: {
      tier: 3,
      category: "criminal",
      slug: "Smugglers",
      parentUuid: "Actor.pfac",
      relations: [{ actorUuid: "Actor.crew1", status: -2 }],
      clocks: ["Actor.clk1"],
    },
  };
  const childFac = {
    id: "cfac",
    uuid: "Actor.cfac",
    name: "Dockside Ring",
    type: "faction",
    img: "cfac.png",
    isOwner: false,
    items: makeMockItems([]),
    system: { tier: 1, parentUuid: "Actor.fac1" },
  };
  const memberNpc = {
    id: "npc1",
    uuid: "Actor.npc1",
    name: "Voss",
    type: "npc",
    img: "npc1.png",
    isOwner: true,
    items: makeMockItems([]),
    system: { slug: "Bruiser", factionUuid: "Actor.fac1", factionRole: "Enforcer" },
  };
  const partnerCrew = {
    id: "crew1",
    uuid: "Actor.crew1",
    name: "Wayfarers",
    type: "crew",
    img: "crew1.png",
    isOwner: false,
    items: makeMockItems([]),
    system: {},
  };
  const clk1 = {
    id: "clk1",
    uuid: "Actor.clk1",
    name: "Expansion",
    type: "clock",
    isOwner: false,
    items: makeMockItems([]),
    system: { category: "faction", segments: 6, value: 2 },
  };

  mockState.actorStore.push(parentFac, fac1, childFac, memberNpc, partnerCrew, clk1);
  g.fromUuid = async (uuid: string) => mockState.actorStore.find((a) => a.uuid === uuid) ?? null;
  g.game.user.isGM = false;
  g.game.user.isActiveGM = false;
  g.game.users.activeGM = null;

  try {
    const sheet = new FactionSheet({ document: fac1 });
    const ctxOffline = await sheet._prepareContext({});

    assert.equal((ctxOffline.tabs as { details?: { active?: boolean } }).details?.active, true);
    const catOpts = ctxOffline.categoryOptions as Array<{ value: string; selected: boolean }>;
    assert.equal(catOpts.find((o) => o.selected)?.value, "criminal");
    const tierOpts = ctxOffline.tierOptions as Array<{ value: number; selected: boolean }>;
    assert.equal(tierOpts.find((o) => o.selected)?.value, 3);
    assert.equal((ctxOffline.parentFaction as { uuid: string } | null)?.uuid, "Actor.pfac");

    const children = ctxOffline.childFactions as Array<{ uuid: string; canEditChild: boolean }>;
    assert.deepEqual(children.map((c) => ({ uuid: c.uuid, canEditChild: c.canEditChild })), [
      { uuid: "Actor.cfac", canEditChild: false },
    ]);

    const members = ctxOffline.members as Array<{ uuid: string; factionRole: string; canEditNpc: boolean }>;
    assert.deepEqual(members.map((m) => ({ uuid: m.uuid, factionRole: m.factionRole, canEditNpc: m.canEditNpc })), [
      { uuid: "Actor.npc1", factionRole: "Enforcer", canEditNpc: true },
    ]);

    const relsOffline = ctxOffline.relations as Array<{ statusLabel: string; statusClass: string; relationGmOffline: boolean }>;
    assert.equal(relsOffline.length, 1);
    assert.equal(relsOffline[0]?.statusLabel, "-2");
    assert.equal(relsOffline[0]?.statusClass, "status-neg");
    assert.equal(relsOffline[0]?.relationGmOffline, true);

    const clocksOffline = ctxOffline.linkedClocks as Array<{ uuid: string; gmOffline?: boolean }>;
    assert.equal(clocksOffline.length, 1);
    assert.equal(clocksOffline[0]?.gmOffline, true);
    assert.equal(ctxOffline.editable, true);

    // GM connects with QUERY_USER capability -> cross-actor controls leave gm-offline state
    g.game.users.activeGM = { id: "gm-1" };
    g.game.user.hasPermission = (perm: string) => perm === "QUERY_USER";
    const ctxOnline = await sheet._prepareContext({});
    assert.equal((ctxOnline.relations as Array<{ relationGmOffline: boolean }>)[0]?.relationGmOffline, false);
    assert.equal((ctxOnline.linkedClocks as Array<{ gmOffline?: boolean }>)[0]?.gmOffline, false);
  } finally {
    g.fromUuid = prevFromUuid;
  }
});

test("Phase 6: ZoneSheet._prepareContext builds tracks, PoC fallback, upgrade partitioning, and connections", async () => {
  const g = globalThis as unknown as {
    fromUuid: (uuid: string) => Promise<unknown>;
  };
  const prevFromUuid = g.fromUuid;

  const npcInZone = {
    id: "n1",
    uuid: "Actor.n1",
    name: "Mako",
    type: "npc",
    img: "n1.png",
    isOwner: false,
    items: makeMockItems([]),
    system: { slug: "Fixer" },
  };
  const npcPocFallback = {
    id: "n2",
    uuid: "Actor.n2",
    name: "Sera",
    type: "npc",
    img: "n2.png",
    isOwner: false,
    items: makeMockItems([]),
    system: { slug: "Broker" },
  };
  const fac1 = {
    id: "f1",
    uuid: "Actor.f1",
    name: "Sun Syndicate",
    type: "faction",
    img: "f1.png",
    isOwner: false,
    items: makeMockItems([]),
    system: { tier: 4, category: "criminal" },
  };
  const clk1 = {
    id: "c1",
    uuid: "Actor.c1",
    name: "Lockdown",
    type: "clock",
    isOwner: true,
    items: makeMockItems([]),
    system: { category: "mission-bad", segments: 4, value: 1 },
  };
  const crew1 = {
    id: "crew1",
    uuid: "Actor.crew1",
    name: "Starlight Runners",
    type: "crew",
    img: "crew1.png",
    isOwner: true,
    items: makeMockItems([]),
    system: { shipName: "Kestrel", zones: ["Actor.z1"] },
  };
  const zone1 = {
    id: "z1",
    uuid: "Actor.z1",
    name: "Lower Wards",
    type: "zone",
    isOwner: true,
    items: makeMockItems([
      { id: "u1", name: "Safe House", type: "upgrade", system: { scope: "zone", upgradeType: "base", unlocked: true } },
      { id: "u2", name: "Black Market", type: "upgrade", system: { scope: "zone", upgradeType: "general", unlocked: false } },
      { id: "u3", name: "Laser Turret", type: "upgrade", system: { scope: "ship", unlocked: true } },
    ]),
    system: {
      heat: 5,
      known: true,
      rep: 4,
      npcs: [{ actorUuid: "Actor.n1", role: "Fixer" }],
      tutors: [{ actorUuid: "Actor.n1", unlocked: true }],
      pointOfContactUuid: "Actor.n2",
      factions: ["Actor.f1"],
      clocks: ["Actor.c1"],
    },
  };

  mockState.actorStore.push(npcInZone, npcPocFallback, fac1, clk1, crew1, zone1);
  g.fromUuid = async (uuid: string) => mockState.actorStore.find((a) => a.uuid === uuid) ?? null;

  try {
    const sheet = new ZoneSheet({ document: zone1 });
    const ctx = await sheet._prepareContext({});

    const heatBoxes = ctx.heatBoxes as Array<{ filled: boolean }>;
    const repBoxes = ctx.repBoxes as Array<{ filled: boolean }>;
    assert.equal(heatBoxes.length, 8);
    assert.equal(heatBoxes.filter((b) => b.filled).length, 5);
    assert.equal(ctx.known, true);
    assert.equal(repBoxes.length, 6);
    assert.equal(repBoxes.filter((b) => b.filled).length, 4);

    assert.equal((ctx.pointOfContact as { uuid: string } | null)?.uuid, "Actor.n2");
    const pocOptions = ctx.pocOptions as Array<{ value: string; selected: boolean }>;
    assert.deepEqual(pocOptions.map((o) => o.value), ["", "Actor.n1", "Actor.n2"]);
    assert.equal(pocOptions.find((o) => o.value === "Actor.n2")?.selected, true);

    const zoneGroups = ctx.zoneUpgradeGroups as Array<{ key: string; items: unknown[] }>;
    assert.equal(zoneGroups.length, 3);
    assert.equal(zoneGroups.find((g) => g.key === "base")?.items.length, 1);
    assert.equal(zoneGroups.find((g) => g.key === "general")?.items.length, 1);
    assert.deepEqual(
      (ctx.zoneTutors as Array<{ uuid: string; unlocked: boolean }>).map((t) => ({
        uuid: t.uuid,
        unlocked: t.unlocked,
      })),
      [{ uuid: "Actor.n1", unlocked: true }],
    );
    const linkedFactions = ctx.linkedFactions as Array<{ meta: string }>;
    assert.equal(linkedFactions.length, 1);
    assert.ok(linkedFactions[0]?.meta.includes("Tier 4"));
    assert.equal((ctx.linkedCrews as unknown[]).length, 1);
    assert.equal((ctx.linkedClocks as unknown[]).length, 1);
  } finally {
    g.fromUuid = prevFromUuid;
  }
});

test("Phase 6: CrewSheet._prepareContext aggregates Ship upgrades, Zones, PC Supply clocks, Cohorts/Contacts, Relations, and XP", async () => {
  const g = globalThis as unknown as {
    fromUuid: (uuid: string) => Promise<unknown>;
    game: {
      user: { id: string; isGM: boolean; isActiveGM?: boolean; hasPermission?: (p: string) => boolean };
      users: { activeGM: unknown };
    };
  };
  const prevFromUuid = g.fromUuid;

  const clkSup = {
    id: "cSup",
    uuid: "Actor.cSup",
    name: "Rations",
    type: "clock",
    isOwner: true,
    items: makeMockItems([]),
    system: { category: "supply", segments: 4, value: 1 },
  };
  const clkProj = {
    id: "cProj",
    uuid: "Actor.cProj",
    name: "Transponder",
    type: "clock",
    isOwner: true,
    items: makeMockItems([]),
    system: { category: "project", segments: 6, value: 3 },
  };
  const clkPcSup = {
    id: "cPcSup",
    uuid: "Actor.cPcSup",
    name: "Stimpacks",
    type: "clock",
    isOwner: true,
    items: makeMockItems([]),
    system: { category: "supply", segments: 4, value: 2 },
  };
  const clkPcProj = {
    id: "cPcProj",
    uuid: "Actor.cPcProj",
    name: "Mod Rifle",
    type: "clock",
    isOwner: true,
    items: makeMockItems([]),
    system: { category: "project", segments: 6, value: 0 },
  };
  const pc1 = {
    id: "pc1",
    uuid: "Actor.pc1",
    name: "Kael",
    type: "character",
    img: "pc1.png",
    isOwner: true,
    items: makeMockItems([
      { id: "cls1", name: "Smuggler", type: "class", system: {} },
      { id: "her1", name: "Corellian", type: "heritage", system: {} },
    ]),
    system: {
      crewUuid: "Actor.crew1",
      clocks: ["Actor.cSup", "Actor.cPcSup", "Actor.cPcProj"],
    },
  };
  const zone1 = {
    id: "z1",
    uuid: "Actor.z1",
    name: "Ord Mantell",
    type: "zone",
    isOwner: false,
    items: makeMockItems([
      { id: "zu1", name: "Fuel Cache", type: "upgrade", system: { scope: "zone", upgradeType: "general", unlocked: true } },
    ]),
    system: { location: "Mid Rim", heat: 2, known: true, rep: 3, npcs: [], tutors: [], pointOfContactUuid: "" },
  };
  const coh1 = {
    id: "coh1",
    uuid: "Actor.coh1",
    name: "R4-T8",
    type: "npc",
    img: "coh1.png",
    isOwner: false,
    items: makeMockItems([]),
    system: { isCohort: true, cohortKind: "expert", cohortType: "Slicer", cohortHarm: 1, cohortArmor: true },
  };
  const con1 = {
    id: "con1",
    uuid: "Actor.con1",
    name: "Juno",
    type: "npc",
    img: "con1.png",
    isOwner: false,
    items: makeMockItems([]),
    system: { isCohort: false, slug: "Broker" },
  };
  const fac1 = {
    id: "f1",
    uuid: "Actor.f1",
    name: "ISB",
    type: "faction",
    img: "f1.png",
    isOwner: false,
    items: makeMockItems([]),
    system: { tier: 3, category: "isb" },
  };
  const crew1 = {
    id: "crew1",
    uuid: "Actor.crew1",
    name: "Kestrel Crew",
    type: "crew",
    isOwner: true,
    items: makeMockItems([
      { id: "ca1", name: "Stuffed Packs", type: "ability", system: { crewAbility: true, summary: "Extra load" } },
      { id: "ca2", name: "Lone Wolf", type: "ability", system: { crewAbility: false, summary: "PC only" } },
      { id: "su1", name: "Quad Cannon", type: "upgrade", system: { scope: "ship", upgradeType: "weapon", unlocked: true } },
      { id: "su2", name: "Medbay", type: "upgrade", system: { scope: "ship", upgradeType: "room", unlocked: false } },
    ]),
    system: {
      reputation: "Elite",
      tier: 2,
      infamyModifier: 1,
      activeZoneUuid: "Actor.z1",
      coin: 3,
      cred: 1,
      vault: 4,
      bank: 2,
      zones: ["Actor.z1"],
      clocks: ["Actor.cSup", "Actor.cProj"],
      contacts: [
        { actorUuid: "Actor.coh1", standing: 0 },
        { actorUuid: "Actor.con1", standing: 1 },
      ],
      relations: [{ actorUuid: "Actor.f1", status: 2 }],
      levelUp: { level: 1, xp: 16, triggers: [] },
    },
  };

  mockState.actorStore.push(clkSup, clkProj, clkPcSup, clkPcProj, pc1, zone1, coh1, con1, fac1, crew1);
  g.fromUuid = async (uuid: string) => mockState.actorStore.find((a) => a.uuid === uuid) ?? null;
  g.game.user.isGM = false;
  g.game.user.isActiveGM = false;
  g.game.users.activeGM = null;

  try {
    const sheet = new CrewSheet({ document: crew1 });
    const ctxOffline = await sheet._prepareContext({});

    assert.equal(ctxOffline.reputationPhrase, "An Elite Crew");
    assert.equal(ctxOffline.infamy, 2);
    assert.equal((ctxOffline.infamyBoxes as Array<{ filled: boolean }>).filter((b) => b.filled).length, 2);
    assert.equal((ctxOffline.activeZone as { uuid: string } | null)?.uuid, "Actor.z1");
    const coinBoxes = ctxOffline.coinBoxes as Array<{ checked: boolean }>;
    const credBoxes = ctxOffline.credBoxes as Array<{ checked: boolean }>;
    assert.equal(coinBoxes.length, 4);
    assert.equal(coinBoxes.filter((b) => b.checked).length, 3);
    assert.equal(credBoxes.length, 4);
    assert.equal(credBoxes.filter((b) => b.checked).length, 1);

    assert.equal((ctxOffline.crewAbilities as unknown[]).length, 1);
    const shipGroups = ctxOffline.shipUpgradeGroups as Array<{ key: string; items: unknown[] }>;
    assert.equal(shipGroups.find((grp) => grp.key === "weapon")?.items.length, 1);
    assert.equal(shipGroups.find((grp) => grp.key === "room")?.items.length, 1);

    const zones = ctxOffline.linkedZones as Array<{
      zoneGmOffline: boolean;
      upgradeGroups: Array<{ items: unknown[] }>;
    }>;
    assert.equal(zones.length, 1);
    assert.equal(zones[0]?.zoneGmOffline, true);
    assert.equal(zones[0]?.upgradeGroups[0]?.items.length, 1);

    const supplyClocks = ctxOffline.supplyClocks as Array<{ uuid: string; hideUnlink?: boolean; fromPcName?: string }>;
    assert.equal(supplyClocks.length, 2);
    assert.equal(supplyClocks.find((c) => c.uuid === "Actor.cSup")?.hideUnlink, undefined);
    const pcSupply = supplyClocks.find((c) => c.uuid === "Actor.cPcSup");
    assert.equal(pcSupply?.hideUnlink, true);
    assert.equal(pcSupply?.fromPcName, "Kael");
    assert.equal((ctxOffline.projectClocks as unknown[]).length, 1);

    const crewMembers = ctxOffline.crewMembers as Array<{ playbookLabel: string }>;
    assert.equal(crewMembers.length, 1);
    assert.equal(crewMembers[0]?.playbookLabel, "Smuggler / Corellian");

    const cohorts = ctxOffline.cohorts as Array<{
      kindLabel: string;
      cohortGmOffline: boolean;
      harmBoxes: Array<{ filled: boolean }>;
    }>;
    assert.equal(cohorts.length, 1);
    assert.equal(cohorts[0]?.kindLabel, "Expert");
    assert.equal(cohorts[0]?.cohortGmOffline, true);
    assert.equal(cohorts[0]?.harmBoxes.filter((b) => b.filled).length, 1);

    const contacts = ctxOffline.contacts as Array<{ standingSymbol: string }>;
    assert.equal(contacts.length, 1);
    assert.equal(contacts[0]?.standingSymbol, "▲");

    const relations = ctxOffline.factionRelations as Array<{ statusLabel: string; relationGmOffline: boolean }>;
    assert.equal(relations.length, 1);
    assert.equal(relations[0]?.statusLabel, "+2");
    assert.equal(relations[0]?.relationGmOffline, true);

    assert.equal(ctxOffline.readyToLevel, true);
    assert.equal((ctxOffline.triggers as unknown[]).length, 4);

    // GM online with QUERY_USER -> cross-actor controls leave gm-offline state
    g.game.users.activeGM = { id: "gm-1" };
    g.game.user.hasPermission = (perm: string) => perm === "QUERY_USER";
    const ctxOnline = await sheet._prepareContext({});
    assert.equal((ctxOnline.linkedZones as Array<{ zoneGmOffline: boolean }>)[0]?.zoneGmOffline, false);
    assert.equal((ctxOnline.cohorts as Array<{ cohortGmOffline: boolean }>)[0]?.cohortGmOffline, false);
    assert.equal(
      (ctxOnline.factionRelations as Array<{ relationGmOffline: boolean }>)[0]?.relationGmOffline,
      false,
    );
  } finally {
    g.fromUuid = prevFromUuid;
  }
});

test("Phase 6: UpgradeSheet and AbilitySheet _prepareContext variants", async () => {
  // UpgradeSheet: Ship Upgrade with selected option overriding base effect
  const shipSheetSel = new UpgradeSheet({
    document: {
      id: "u1",
      name: "Cannons",
      type: "upgrade",
      isOwner: true,
      system: {
        scope: "ship",
        upgradeType: "weapon",
        unlocked: true,
        summary: "Base",
        options: [{ label: "Ion", effect: "Disable" }],
        selectedOption: 0,
      },
    },
  });
  const ctxShipSel = await shipSheetSel._prepareContext({});
  assert.equal(shipSheetSel.prettyType, "Ship Upgrade");
  assert.equal(ctxShipSel.isShip, true);
  assert.equal(ctxShipSel.isZone, false);
  assert.equal(ctxShipSel.unlocked, true);
  assert.equal(ctxShipSel.noneSelected, false);
  assert.equal(ctxShipSel.activeEffect, "Disable");

  // UpgradeSheet: selectedOption -1 falls back to base summary
  const shipSheetBase = new UpgradeSheet({
    document: {
      id: "u2",
      name: "Cannons",
      type: "upgrade",
      isOwner: true,
      system: {
        scope: "ship",
        upgradeType: "weapon",
        unlocked: true,
        summary: "Base",
        options: [{ label: "Ion", effect: "Disable" }],
        selectedOption: -1,
      },
    },
  });
  const ctxShipBase = await shipSheetBase._prepareContext({});
  assert.equal(ctxShipBase.noneSelected, true);
  assert.equal(ctxShipBase.activeEffect, "Base");

  // UpgradeSheet: Zone Upgrade
  const zoneSheet = new UpgradeSheet({
    document: {
      id: "u3",
      name: "Safehouse",
      type: "upgrade",
      isOwner: true,
      system: { scope: "zone", upgradeType: "base", unlocked: false },
    },
  });
  const ctxZone = await zoneSheet._prepareContext({});
  assert.equal(zoneSheet.prettyType, "Zone Upgrade");
  assert.equal(ctxZone.isShip, false);
  assert.equal(ctxZone.isZone, true);
  assert.equal(ctxZone.unlocked, false);
  assert.deepEqual(
    (ctxZone.upgradeTypeOptions as Array<{ value: string }>).map((o) => o.value),
    ["base", "vehicle", "general"],
  );

  // AbilitySheet: Character Ability
  const charAbSheet = new AbilitySheet({
    document: {
      id: "ab1",
      name: "Cutthroat",
      type: "ability",
      isOwner: true,
      system: { crewAbility: false, forcePower: false },
    },
  });
  const ctxCharAb = await charAbSheet._prepareContext({});
  assert.equal(charAbSheet.prettyType, "Ability");
  assert.equal(ctxCharAb.isCrewAbility, false);
  assert.equal(ctxCharAb.isForcePower, false);
  assert.equal(
    (ctxCharAb.abilityScopeOptions as Array<{ value: string; selected: boolean }>).find((o) => o.selected)?.value,
    "character",
  );

  // AbilitySheet: Force Power with custom category fallback
  const forceAbSheet = new AbilitySheet({
    document: {
      id: "ab2",
      name: "Mind Trick",
      type: "ability",
      isOwner: true,
      system: { crewAbility: false, forcePower: true, category: "Custom Tradition" },
    },
  });
  const ctxForceAb = await forceAbSheet._prepareContext({});
  assert.equal(forceAbSheet.prettyType, "Force Power");
  assert.equal(ctxForceAb.isForcePower, true);
  assert.equal(
    (ctxForceAb.abilityScopeOptions as Array<{ value: string; selected: boolean }>).find((o) => o.selected)?.value,
    "force",
  );
  assert.equal(
    (ctxForceAb.categoryOptions as Array<{ value: string; selected: boolean }>).find((o) => o.selected)?.value,
    "Custom Tradition",
  );

  // AbilitySheet: Crew Ability takes precedence over forcePower: true
  const crewAbSheet = new AbilitySheet({
    document: {
      id: "ab3",
      name: "Syndicate Ties",
      type: "ability",
      isOwner: true,
      system: { crewAbility: true, forcePower: true },
    },
  });
  const ctxCrewAb = await crewAbSheet._prepareContext({});
  assert.equal(crewAbSheet.prettyType, "Crew Ability");
  assert.equal(ctxCrewAb.isCrewAbility, true);
  assert.equal(ctxCrewAb.isForcePower, false);
  assert.equal(
    (ctxCrewAb.abilityScopeOptions as Array<{ value: string; selected: boolean }>).find((o) => o.selected)?.value,
    "crew",
  );
});

test("Phase 7: isRichTextEmpty and enrichRichTextField normalize empty HTML and filter secrets", async () => {
  for (const empty of ["", "   ", null, undefined, "<p></p>", "<p><br></p>", "<p>&nbsp;</p>", "<p>\u00a0</p>"]) {
    assert.equal(isRichTextEmpty(empty), true, `Expected empty rich text for ${String(empty)}`);
  }
  for (const populated of ["<p>Visible</p>", '<p><img src="a.png"></p>', "<hr>", "<svg></svg>"]) {
    assert.equal(isRichTextEmpty(populated), false, `Expected non-empty rich text for ${populated}`);
  }

  const dummyActor = { id: "a1", uuid: "Actor.a1", type: "npc" } as unknown as Actor;
  const mixed = '<p>Public</p><section class="secret"><p>GM only</p></section>';
  const ownerView = await enrichRichTextField(mixed, dummyActor, true);
  assert.equal(ownerView.raw, mixed);
  assert.equal(ownerView.hasContent, true);
  assert.ok(ownerView.enriched.includes("GM only"));

  const observerView = await enrichRichTextField(mixed, dummyActor, false);
  assert.equal(observerView.hasContent, true);
  assert.equal(observerView.enriched.includes("GM only"), false);
  assert.ok(observerView.enriched.includes("Public"));

  const secretOnly = '<section class="secret"><p>Hidden</p></section>';
  const secretOwner = await enrichRichTextField(secretOnly, dummyActor, true);
  assert.equal(secretOwner.hasContent, true);
  const secretObserver = await enrichRichTextField(secretOnly, dummyActor, false);
  assert.equal(secretObserver.hasContent, false);
  assert.equal(secretObserver.enriched, "");

  const emptyPara = await enrichRichTextField("<p></p>", dummyActor, true);
  assert.equal(emptyPara.raw, "<p></p>");
  assert.equal(emptyPara.hasContent, false);
  assert.equal(emptyPara.enriched, "");
});

test("Phase 7: Observer sheets hide edit-only state, enrich rich text safely, and templates use rich-text partial", async () => {
  // Static check: no raw <prose-mirror tags outside rich-text.hbs partial
  for (const file of collectHbsTemplates("disjunctus/templates")) {
    const normalized = path.normalize(file);
    const hasProseMirror = fs.readFileSync(normalized, "utf8").includes("<prose-mirror");
    if (normalized === path.normalize("disjunctus/templates/partials/rich-text.hbs")) {
      assert.equal(hasProseMirror, true);
    } else {
      assert.equal(hasProseMirror, false, `${normalized} must use {{> disjunctus-rich-text}} instead of raw <prose-mirror>`);
    }
  }

  const g = globalThis as unknown as {
    fromUuid: (uuid: string) => Promise<unknown>;
    game: { user: { id: string; isGM: boolean; isActiveGM?: boolean } };
  };
  const prevFromUuid = g.fromUuid;
  g.game.user.isGM = false;
  g.game.user.isActiveGM = false;

  const npc = {
    id: "npcObs",
    uuid: "Actor.npcObs",
    name: "Korr",
    type: "npc",
    img: "npc.png",
    isOwner: false,
    items: makeMockItems([]),
    system: {
      description: '<section class="secret"><p>Secret backstory</p></section>',
      notes: '<p>Known contact</p><section class="secret"><p>Trap</p></section>',
      clocks: [],
    },
  };
  const clk = {
    id: "clkObs",
    uuid: "Actor.clkObs",
    name: "Alert",
    type: "clock",
    isOwner: false,
    items: makeMockItems([]),
    system: {
      category: "mission-bad",
      max: 4,
      count: 1,
      value: 1,
      description: '<p>Public clock</p><section class="secret"><p>Hidden</p></section>',
    },
  };
  const fac = {
    id: "facObs",
    uuid: "Actor.facObs",
    name: "Syndicate",
    type: "faction",
    img: "fac.png",
    isOwner: false,
    items: makeMockItems([]),
    system: {
      description: "<p>Faction desc</p>",
      notes: '<section class="secret"><p>GM notes</p></section>',
      relations: [],
      clocks: [],
    },
  };
  const ownedChildFac = {
    id: "cfacOwned",
    uuid: "Actor.cfacOwned",
    name: "Subgang",
    type: "faction",
    img: "cfac.png",
    isOwner: true,
    items: makeMockItems([]),
    system: { parentUuid: "Actor.facObs", tier: 1 },
  };
  const zone = {
    id: "zoneObs",
    uuid: "Actor.zoneObs",
    name: "Spire",
    type: "zone",
    isOwner: false,
    items: makeMockItems([]),
    system: { description: "<p>High spire</p>", notes: "<p></p>", npcs: [], factions: [], clocks: [] },
  };
  const crew = {
    id: "crewObs",
    uuid: "Actor.crewObs",
    name: "Rebels",
    type: "crew",
    isOwner: false,
    items: makeMockItems([]),
    system: { notes: '<p>Shared log</p><section class="secret"><p>GM</p></section>', zones: [], clocks: [], contacts: [], relations: [] },
  };

  mockState.actorStore.push(npc, clk, fac, ownedChildFac, zone, crew);
  g.fromUuid = async (uuid: string) => mockState.actorStore.find((a) => a.uuid === uuid) ?? null;

  try {
    const contactSheet = new ContactSheet({ document: npc });
    await contactSheet._onToggleSettings();
    const npcCtx = await contactSheet._prepareContext({});
    assert.equal(npcCtx.editable, false);
    assert.equal(npcCtx.canCreateClock, false);
    assert.equal(npcCtx.settingsOpen, false);
    assert.equal((npcCtx.descriptionField as RichTextFieldView).hasContent, false);
    assert.equal((npcCtx.descriptionField as RichTextFieldView).enriched, "");
    assert.equal((npcCtx.notesField as RichTextFieldView).hasContent, true);
    assert.equal((npcCtx.notesField as RichTextFieldView).enriched.includes("Trap"), false);

    const clockSheet = new ClockSheet({ document: clk });
    const clkCtx = await clockSheet._prepareContext({});
    assert.equal(clkCtx.editable, false);
    assert.equal(clkCtx.setupOpen, false);
    assert.equal((clkCtx.descriptionField as RichTextFieldView).hasContent, true);
    assert.equal((clkCtx.descriptionField as RichTextFieldView).enriched.includes("Hidden"), false);

    const factionSheet = new FactionSheet({ document: fac });
    const facCtx = await factionSheet._prepareContext({});
    assert.equal(facCtx.editable, false);
    assert.equal(facCtx.canCreateClock, false);
    assert.equal((facCtx.notesField as RichTextFieldView).hasContent, false);
    assert.equal((facCtx.childFactions as Array<{ canEditChild: boolean }>)[0]?.canEditChild, false);

    const zoneSheet = new ZoneSheet({ document: zone });
    const zoneCtx = await zoneSheet._prepareContext({});
    assert.equal(zoneCtx.editable, false);
    assert.equal(zoneCtx.canCreateClock, false);
    assert.equal((zoneCtx.descriptionField as RichTextFieldView).hasContent, true);
    assert.equal((zoneCtx.notesField as RichTextFieldView).hasContent, false);

    const crewSheet = new CrewSheet({ document: crew });
    const crewCtx = await crewSheet._prepareContext({});
    assert.equal(crewCtx.editable, false);
    assert.equal(crewCtx.canCreateClock, false);
    assert.equal((crewCtx.notesField as RichTextFieldView).hasContent, true);
    assert.equal((crewCtx.notesField as RichTextFieldView).enriched.includes("GM"), false);

    const upgSheet = new UpgradeSheet({
      document: {
        id: "uObs",
        name: "Hull",
        type: "upgrade",
        isOwner: false,
        system: {
          scope: "ship",
          summary: "<p>Armor</p>",
          description: '<section class="secret"><p>Secret spec</p></section>',
        },
      },
    });
    const upgCtx = await upgSheet._prepareContext({});
    assert.equal(upgCtx.editable, false);
    assert.equal((upgCtx.summaryField as RichTextFieldView).hasContent, true);
    assert.equal((upgCtx.descriptionField as RichTextFieldView).hasContent, false);

    const abSheet = new AbilitySheet({
      document: {
        id: "abObs",
        name: "Push",
        type: "ability",
        isOwner: false,
        system: {
          summary: "<p>Telekinesis</p>",
          longDesc: '<p>Full text</p><section class="secret"><p>Secret tip</p></section>',
        },
      },
    });
    const abCtx = await abSheet._prepareContext({});
    assert.equal(abCtx.editable, false);
    assert.equal((abCtx.summaryField as RichTextFieldView).hasContent, true);
    assert.equal((abCtx.longDescField as RichTextFieldView).enriched.includes("Secret tip"), false);
  } finally {
    g.fromUuid = prevFromUuid;
  }
});

test("Inline click-edit: nature0/nature1 transforms, ClassSheet nature context, ContactSheet factionUuid & partial registration", async () => {
  assert.equal(
    DISJUNCTUS_PARTIAL_TEMPLATES["disjunctus-inline-edit"],
    "systems/disjunctus/templates/partials/inline-edit.hbs",
  );

  // transformItemSubmitData handles nature0/nature1 cleanly
  const classDoc = { type: "class", system: { nature: ["Bold", "Reckless"] } };
  const bothPayload = transformItemSubmitData(
    { name: "Ace", nature0: " Calm ", nature1: " Focused " },
    classDoc,
    null,
  );
  assert.equal("nature0" in bothPayload, false);
  assert.equal("nature1" in bothPayload, false);
  assert.deepEqual((bothPayload.system as { nature: string[] }).nature, ["Calm", "Focused"]);

  const partialSecond = transformItemSubmitData({ nature1: "Sharp" }, classDoc, null);
  assert.deepEqual((partialSecond.system as { nature: string[] }).nature, ["Bold", "Sharp"]);

  const clearOne = transformItemSubmitData({ nature0: "   " }, classDoc, null);
  assert.deepEqual((clearOne.system as { nature: string[] }).nature, ["Reckless"]);

  const clearBoth = transformItemSubmitData({ nature0: "", nature1: " " }, classDoc, null);
  assert.deepEqual((clearBoth.system as { nature: string[] }).nature, []);

  // ClassSheet._prepareContext exposes natureFirst, natureSecond, and hasAnyNature cleanly
  const clsNone = new ClassSheet({
    document: { id: "c0", name: "Blank", type: "class", isOwner: true, system: { nature: [] } },
  });
  const ctxNone = await clsNone._prepareContext({});
  assert.equal(ctxNone.natureFirst, "");
  assert.equal(ctxNone.natureSecond, "");
  assert.equal(ctxNone.hasAnyNature, false);

  const clsOne = new ClassSheet({
    document: { id: "c1", name: "Solo", type: "class", isOwner: true, system: { nature: ["Steady"] } },
  });
  const ctxOne = await clsOne._prepareContext({});
  assert.equal(ctxOne.natureFirst, "Steady");
  assert.equal(ctxOne.natureSecond, "");
  assert.equal(ctxOne.hasAnyNature, true);

  const clsTwo = new ClassSheet({
    document: {
      id: "c2",
      name: "Pair",
      type: "class",
      isOwner: true,
      system: { nature: ["Clever", "Resourceful"] },
    },
  });
  const ctxTwo = await clsTwo._prepareContext({});
  assert.equal(ctxTwo.natureFirst, "Clever");
  assert.equal(ctxTwo.natureSecond, "Resourceful");
  assert.equal(ctxTwo.hasAnyNature, true);

  // ContactSheet._prepareContext returns factionUuid when linked and "" when unlinked
  const g = globalThis as unknown as { fromUuid: (uuid: string) => Promise<unknown> };
  const prevFromUuid = g.fromUuid;
  const linkedFaction = { id: "facL", uuid: "Actor.facL", name: "Black Sun", type: "faction", system: {} };
  mockState.actorStore.push(linkedFaction);
  g.fromUuid = async (uuid: string) => mockState.actorStore.find((a) => a.uuid === uuid) ?? null;

  try {
    const unlinkedNpc = new ContactSheet({
      document: {
        id: "npcU",
        uuid: "Actor.npcU",
        name: "Tarn",
        type: "npc",
        isOwner: true,
        items: makeMockItems([]),
        system: { factionUuid: "", factionName: "Independent" },
      },
    });
    const ctxUnlinked = await unlinkedNpc._prepareContext({});
    assert.equal(ctxUnlinked.factionLocked, false);
    assert.equal(ctxUnlinked.factionUuid, "");
    assert.equal(ctxUnlinked.factionName, "Independent");

    const linkedNpc = new ContactSheet({
      document: {
        id: "npcL",
        uuid: "Actor.npcL",
        name: "Sola",
        type: "npc",
        isOwner: true,
        items: makeMockItems([]),
        system: { factionUuid: "Actor.facL", factionName: "Old Name" },
      },
    });
    const ctxLinked = await linkedNpc._prepareContext({});
    assert.equal(ctxLinked.factionLocked, true);
    assert.equal(ctxLinked.factionUuid, "Actor.facL");
    assert.equal(ctxLinked.factionName, "Black Sun");
  } finally {
    g.fromUuid = prevFromUuid;
  }
});

test("Milestone A: Infamy, Heat->Known auto-flip, Tutors, Vault merge, Trauma uncap & Character Train Tutor picker", async () => {
  // 1. Infamy calculation & clamping
  assert.equal(computeCrewInfamy(2, 0), 2);
  assert.equal(computeCrewInfamy(2, 5), 4);
  assert.equal(computeCrewInfamy(1, -4), 0);
  assert.equal(computeCrewInfamy(3, -1), 2);

  // 2. Heat=8 auto-flips Known and keeps Heat=8; manual Known stays when Heat drops
  assert.deepEqual(computeZoneHeatUpdate(7, 8, false), { heat: 8, known: true });
  assert.deepEqual(computeZoneHeatUpdate(8, 8, true), { heat: 7, known: true });
  assert.deepEqual(computeZoneHeatUpdate(3, 3, false), { heat: 2, known: false });

  // 3. Zone tutors CRUD & activeZone filtering
  const tRef = { uuid: "Actor.t1", id: "t1" };
  const tutorsAdded = upsertZoneTutor([], tRef, false);
  assert.deepEqual(tutorsAdded, [{ actorUuid: "Actor.t1", unlocked: false }]);
  assert.deepEqual(upsertZoneTutor(tutorsAdded, tRef, true), [
    { actorUuid: "Actor.t1", unlocked: false },
  ]);
  const toggled = toggleZoneTutorUnlocked(tutorsAdded, tRef);
  assert.equal(toggled.changed, true);
  assert.equal(toggled.unlocked, true);
  assert.deepEqual(removeZoneTutor(toggled.tutors, tRef), []);

  // Zone upgrade grouping & unlock-first sort
  const zGroups = groupZoneUpgradesByType([
    { name: "Black Market", upgradeType: "general", unlocked: false },
    { name: "Supply Caches", upgradeType: "general", unlocked: true },
    { name: "Orbital Base", upgradeType: "base", unlocked: true },
  ]);
  assert.equal(zGroups[0]?.key, "base");
  assert.equal(zGroups[1]?.items[0]?.name, "Supply Caches");

  // collectAvailableTutorUuids respects activeZoneUuid with all-zones fallback
  const zoneInputs = [
    {
      uuid: "Actor.zA",
      id: "zA",
      name: "Dellalt",
      tutors: [
        { actorUuid: "Actor.tA", unlocked: true },
        { actorUuid: "Actor.tLocked", unlocked: false },
      ],
    },
    {
      uuid: "Actor.zB",
      id: "zB",
      name: "Raxus",
      tutors: [{ actorUuid: "Actor.tB", unlocked: true }],
    },
  ];
  assert.deepEqual(collectAvailableTutorUuids("Actor.zA", zoneInputs), [
    { tutorUuid: "Actor.tA", zoneName: "Dellalt" },
  ]);
  assert.deepEqual(collectAvailableTutorUuids("", zoneInputs), [
    { tutorUuid: "Actor.tA", zoneName: "Dellalt" },
    { tutorUuid: "Actor.tB", zoneName: "Raxus" },
  ]);

  // 4. Non-destructive Vault merges
  const mergedAb = mergeAbilityPlayState(
    { enhancements: [{ label: "Effortless Awareness", effect: "Old", unlocked: true }, { label: "Custom", effect: "Mine", unlocked: true }] },
    { enhancements: [{ label: "Effortless Awareness", effect: "Updated text", unlocked: false }] },
  );
  assert.deepEqual(mergedAb.enhancements, [
    { label: "Effortless Awareness", effect: "Updated text", unlocked: true },
    { label: "Custom", effect: "Mine", unlocked: true },
  ]);

  const mergedUpg = mergeUpgradePlayState(
    getUpgradeSystem({
      system: {
        unlocked: true,
        options: [{ label: "Opt1", effect: "OldEff1" }],
        selectedOption: 0,
        improvements: [{ unlocked: true, selectedOption: 1, options: [{ label: "A", effect: "E" }, { label: "B", effect: "F" }] }],
        enhancements: [{ label: "Drydock", effect: "old", unlocked: true }],
      },
    }),
    {
      unlocked: false,
      selectedOption: -1,
      options: [{ label: "Opt1", effect: "Eff1" }],
      improvements: [{ unlocked: false, selectedOption: -1, options: [{ label: "A", effect: "New A" }, { label: "B", effect: "New B" }] }],
      enhancements: [{ label: "Drydock", effect: "New Drydock", unlocked: false }],
    },
  );
  assert.equal(mergedUpg.unlocked, true);
  assert.equal(mergedUpg.selectedOption, 0);
  assert.equal((mergedUpg.improvements as Array<{ unlocked: boolean }>)[0]?.unlocked, true);
  assert.equal((mergedUpg.enhancements as Array<{ unlocked: boolean; effect: string }>)[0]?.unlocked, true);
  assert.equal((mergedUpg.enhancements as Array<{ effect: string }>)[0]?.effect, "New Drydock");

  const mergedZone = mergeZonePlayState(
    getZoneSystem({
      system: {
        heat: 6,
        known: true,
        rep: 4,
        notes: "<p>Live Notes</p>",
        clocks: ["Actor.c1"],
        tutors: [{ actorUuid: "Actor.t1", unlocked: true }, { actorUuid: "Actor.tCustom", unlocked: false }],
      },
    }),
    { heat: 0, known: false, rep: 0, notes: "", clocks: [], description: "<p>Vault Desc</p>" },
    ["Actor.t1", "Actor.t2"],
  );
  assert.equal(mergedZone.heat, 6);
  assert.equal(mergedZone.known, true);
  assert.equal(mergedZone.notes, "<p>Live Notes</p>");
  assert.equal(mergedZone.description, "<p>Vault Desc</p>");
  assert.deepEqual(mergedZone.tutors, [
    { actorUuid: "Actor.t1", unlocked: true },
    { actorUuid: "Actor.t2", unlocked: false },
    { actorUuid: "Actor.tCustom", unlocked: false },
  ]);

  const mergedNpc = mergeNpcPlayState(
    getNpcSystem({ system: { isContact: false, notes: "<p>Keep</p>", clocks: ["Actor.c2"], contactTags: ["vip"] } }),
    { isContact: false, notes: "", clocks: [], slug: "New Slug", contactTags: [] },
  );
  assert.equal(mergedNpc.notes, "<p>Keep</p>");
  assert.deepEqual(mergedNpc.contactTags, ["vip"]);
  assert.equal(mergedNpc.slug, "New Slug");

  const mergedFac = mergeFactionPlayState(
    getFactionSystem({ system: { relations: [{ actorUuid: "Actor.c1", status: 2 }], notes: "<p>FNotes</p>" } }),
    { tier: 4, category: "criminal", relations: [], notes: "", description: "<p>Vault F</p>" },
  );
  assert.equal(mergedFac.notes, "<p>FNotes</p>");
  assert.deepEqual(mergedFac.relations, [{ actorUuid: "Actor.c1", status: 2 }]);
  assert.equal(mergedFac.description, "<p>Vault F</p>");

  // 5. CharacterSheet: uncapped Trauma (>4 conditions -> >4 boxes), Ability enhancements, and Train Tutor picker
  const g = globalThis as unknown as { fromUuid: (uuid: string) => Promise<unknown> };
  const prevFromUuid = g.fromUuid;

  const tutorDellalt = {
    id: "tDel",
    uuid: "Actor.tDel",
    name: "Sassakawan",
    type: "npc",
    img: "npc.png",
    isOwner: true,
    items: makeMockItems([]),
    system: { isTutor: true, slug: "Jedi Hermit", tutorAbilities: [] },
  };
  const tutorRaxus = {
    id: "tRax",
    uuid: "Actor.tRax",
    name: "Young Lirio",
    type: "npc",
    img: "npc.png",
    isOwner: true,
    items: makeMockItems([]),
    system: { isTutor: true, slug: "Street Runner", tutorAbilities: [] },
  };
  const zDellalt = {
    id: "zDel",
    uuid: "Actor.zDel",
    name: "Dellalt",
    type: "zone",
    isOwner: true,
    items: makeMockItems([]),
    system: { tutors: [{ actorUuid: "Actor.tDel", unlocked: true }] },
  };
  const zRaxus = {
    id: "zRax",
    uuid: "Actor.zRax",
    name: "Raxus",
    type: "zone",
    isOwner: true,
    items: makeMockItems([]),
    system: { tutors: [{ actorUuid: "Actor.tRax", unlocked: true }] },
  };
  const crewWithActive = {
    id: "crewT",
    uuid: "Actor.crewT",
    name: "Starhoppers",
    type: "crew",
    isOwner: true,
    items: makeMockItems([]),
    system: { zones: ["Actor.zDel", "Actor.zRax"], activeZoneUuid: "Actor.zDel" },
  };
  const pcTest = {
    id: "pcT",
    uuid: "Actor.pcT",
    name: "Korr",
    type: "character",
    isOwner: true,
    derived: null,
    items: makeMockItems([
      {
        id: "abEnh",
        name: "Slippery",
        type: "ability",
        system: {
          category: "Stealth",
          summary: "<p>Base</p>",
          enhancements: [
            { label: "They're Just Gone", effect: "Vanish anytime", unlocked: true },
            { label: "Locked", effect: "Hidden", unlocked: false },
          ],
        },
      },
    ]),
    system: {
      crewUuid: "Actor.crewT",
      trauma: { max: 4, conditions: ["Cold", "Haunted", "Obsessed", "Paranoid", "Soft", "Vicious"] },
      stress: { value: 0, max: 6 },
      harm: { entries: [], healingValue: 0 },
      armor: { entries: [] },
      load: { selected: "", discreetMax: 4, conspicuousMax: 6 },
      attributes: {
        insight: { labelMode: "standard", customLabel: "", bonus: 0, actions: {} },
        prowess: { labelMode: "standard", customLabel: "", bonus: 0, actions: {} },
        resolve: { labelMode: "standard", customLabel: "", bonus: 0, actions: {} },
      },
      downtime: { actionsTaken: 0, spendCoin: false },
      levelUp: { level: 1, xp: 16, pendingDraws: 0, triggers: [] },
    },
  };
  const abItemWorld = {
    id: "abWorld1",
    uuid: "Item.abWorld1",
    name: "Martial Artist",
    type: "ability",
    system: { forcePower: false },
  };

  mockState.actorStore.push(tutorDellalt, tutorRaxus, zDellalt, zRaxus, crewWithActive, pcTest);
  g.fromUuid = async (uuid: string) =>
    mockState.actorStore.find((a) => a.uuid === uuid) ??
    (uuid === abItemWorld.uuid ? abItemWorld : null);

  try {
    const charSheet = new CharacterSheet({ document: pcTest });
    const ctxActive = await charSheet._prepareContext({});
    assert.equal((ctxActive.traumaBoxes as Array<{ filled: boolean }>).length, 6);
    assert.equal((ctxActive.traumaBoxes as Array<{ filled: boolean }>).filter((b) => b.filled).length, 6);

    const charAbs = ctxActive.abilities as Array<{ unlockedEnhancements: Array<{ label: string }> }>;
    assert.deepEqual(
      charAbs[0]?.unlockedEnhancements.map((e) => e.label),
      ["They're Just Gone"],
    );

    assert.equal(ctxActive.hasActiveZoneFilter, true);
    assert.deepEqual(
      (ctxActive.availableTutors as Array<{ name: string }>).map((t) => t.name),
      ["Sassakawan"],
    );

    // Clear activeZoneUuid -> falls back to all unlocked Crew Zone tutors
    crewWithActive.system.activeZoneUuid = "";
    const ctxFallback = await charSheet._prepareContext({});
    assert.equal(ctxFallback.hasActiveZoneFilter, false);
    assert.deepEqual(
      (ctxFallback.availableTutors as Array<{ name: string }>).map((t) => t.name),
      ["Sassakawan", "Young Lirio"],
    );

    // 6. ContactSheet resolves Tutor abilities cleanly
    (tutorDellalt.system as { tutorAbilities: string[] }).tutorAbilities = ["Item.abWorld1"];
    const tutorSheet = new ContactSheet({ document: tutorDellalt });
    const ctxTutor = await tutorSheet._prepareContext({});
    assert.equal(ctxTutor.isTutor, true);
    assert.deepEqual(
      (ctxTutor.tutorAbilities as Array<{ name: string }>).map((a) => a.name),
      ["Martial Artist"],
    );
  } finally {
    g.fromUuid = prevFromUuid;
  }
});

test("Phase 1 legacy cleanup & inline HTML click-to-edit rows", () => {
  const charSys = getCharacterSystem({
    system: {
      trauma: { value: 3, max: 4, conditions: ["Cold"] },
      attributes: {
        insight: { bonus: 1, pushBonus: 2, actions: { study: { pips: 1, visible: true } } },
      },
    },
  });
  assert.equal("value" in (charSys.trauma as unknown as Record<string, unknown>), false);
  assert.deepEqual(charSys.trauma.conditions, ["Cold"]);
  assert.equal("pushBonus" in (charSys.attributes.insight as unknown as Record<string, unknown>), false);
  assert.equal(charSys.attributes.insight.bonus, 1);

  const abTpl = fs.readFileSync("disjunctus/templates/items/ability-sheet.hbs", "utf8");
  const upgTpl = fs.readFileSync("disjunctus/templates/items/upgrade-sheet.hbs", "utf8");
  assert.equal(abTpl.includes("inline-html-row") && abTpl.includes("inline-html-editor"), true);
  assert.equal(upgTpl.includes("inline-html-row") && upgTpl.includes("inline-html-editor"), true);
  assert.equal(abTpl.includes("abilityType") || abTpl.includes("subcategory"), false);
  assert.equal(upgTpl.includes("effectsField"), false);
});

test("Milestone B: pure event logic, recipients, and crew decider", () => {
  const bp = normalizeEventBlueprint({
    title: "Project Done",
    description: "Choose a reward",
    options: [
      { id: "", title: "Gain XP", description: "", rewards: [{ kind: "addXp", amount: 6 }] },
      { id: "opt-custom", title: "Note", description: "", rewards: [{ kind: "customText", text: "Add 2 ticks" }] },
    ],
  });
  assert.ok(bp);
  assert.equal(bp.options.length, 2);
  assert.equal(bp.options[0]?.id, "opt-1");
  assert.equal(normalizeEventBlueprint({}), null);

  const queue0 = normalizePendingEvents([
    { id: "ev1", kind: "clock-complete", createdAt: 10, title: "Ev1", description: "", options: [{ id: "o1", title: "O1", description: "", rewards: [] }] },
    { id: "", title: "Bad" },
  ]);
  assert.equal(queue0.length, 1);

  const queue1 = appendPendingEvent(queue0, {
    id: "ev2",
    kind: "ad-hoc",
    createdAt: 20,
    title: "Crew Ev",
    description: "",
    options: [],
  });
  assert.equal(queue1.length, 2);
  // Deduplicates by ID
  assert.equal(appendPendingEvent(queue1, queue1[1]!).length, 2);

  const withDecider = setEventDecider(queue1, "ev2", { actorUuid: "Actor.pc1", name: "Kaelen" });
  assert.equal(withDecider[1]?.deciderActorUuid, "Actor.pc1");
  assert.equal(withDecider[1]?.deciderName, "Kaelen");

  const afterRemove = removePendingEvent(withDecider, "ev1");
  assert.deepEqual(afterRemove.map((e) => e.id), ["ev2"]);

  // Clock completion recipient rules
  assert.deepEqual(
    resolveClockCompletionRecipient({ linkedOwners: [], triggeringUserId: "u1" }),
    { target: "gm" },
  );
  assert.deepEqual(
    resolveClockCompletionRecipient({
      linkedOwners: [{ actorUuid: "Actor.pc1", actorType: "character", ownerUserIds: ["u1"] }],
      triggeringUserId: "gm-1",
    }),
    { target: "actor", actorUuid: "Actor.pc1" },
  );
  assert.deepEqual(
    resolveClockCompletionRecipient({
      linkedOwners: [
        { actorUuid: "Actor.pc1", actorType: "character", ownerUserIds: ["u1"] },
        { actorUuid: "Actor.pc2", actorType: "character", ownerUserIds: ["u2"] },
      ],
      triggeringUserId: "u2",
    }),
    { target: "actor", actorUuid: "Actor.pc2" },
  );
  // Multiple owners + GM/ambiguous trigger -> GM inbox
  assert.deepEqual(
    resolveClockCompletionRecipient({
      linkedOwners: [
        { actorUuid: "Actor.pc1", actorType: "character", ownerUserIds: ["u1"] },
        { actorUuid: "Actor.pc2", actorType: "character", ownerUserIds: ["u2"] },
      ],
      triggeringUserId: "gm-1",
    }),
    { target: "gm" },
  );

  // Crew random decider
  const picked = pickRandomCrewDecider(
    [
      { actorUuid: "Actor.pc1", name: "Kaelen" },
      { actorUuid: "Actor.pc2", name: "Sera" },
    ],
    () => 0.75,
  );
  assert.deepEqual(picked, { actorUuid: "Actor.pc2", name: "Sera" });
  assert.equal(pickRandomCrewDecider([]), null);
});

test("Milestone B: level-up draw rules, weighting, action rating, tutors, and category draws", () => {
  assert.deepEqual(RARITY_WEIGHTS, { common: 6, uncommon: 4, rare: 2, mythic: 1 });
  assert.equal(TUTOR_RARITY_WEIGHTS.unique, 4);
  assert.equal(TUTOR_RARITY_WEIGHTS.special, 4);

  assert.equal(isEligibleNormalDrawAbility({ crewAbility: false, category: "Heritage", rarity: "common" }), false);
  assert.equal(isEligibleNormalDrawAbility({ crewAbility: false, category: "General", rarity: "unique" }), false);
  assert.equal(isEligibleNormalDrawAbility({ crewAbility: false, category: "General", rarity: "special" }), false);
  assert.equal(isEligibleNormalDrawAbility({ crewAbility: true, category: "General", rarity: "common" }), false);
  assert.equal(isEligibleNormalDrawAbility({ crewAbility: false, category: "Lightsaber Form", rarity: "rare" }), true);

  const ownedSample: LevelUpEngineInput["ownedItems"] = [
    {
      id: "ab1",
      uuid: "Item.ab1",
      type: "ability",
      name: "Form II: Makashi",
      category: "Lightsaber Form",
      rarity: "uncommon",
      forcePower: false,
      crewAbility: false,
      forceSkill: false,
      enhancements: [{ label: "Parry", effect: "+1d defense", unlocked: false }],
    },
    {
      id: "abHer",
      uuid: "Item.abHer",
      type: "ability",
      name: "Bloodline",
      category: "Heritage",
      rarity: "common",
      forcePower: false,
      crewAbility: false,
      forceSkill: false,
      enhancements: [],
    },
    {
      id: "fp1",
      uuid: "Item.fp1",
      type: "ability",
      name: "Telekinesis",
      category: "Alter",
      rarity: "common",
      forcePower: true,
      crewAbility: false,
      forceSkill: false,
      enhancements: [{ label: "Wave", effect: "Area", unlocked: false }],
    },
    {
      id: "fpOther",
      uuid: "Item.fpOther",
      type: "ability",
      name: "Holocron Lore",
      category: "Other",
      rarity: "common",
      forcePower: true,
      crewAbility: false,
      forceSkill: false,
      enhancements: [],
    },
  ];

  const accessedCats = getAccessedAbilityCategories(ownedSample);
  assert.equal(accessedCats.includes("General"), true);
  assert.equal(accessedCats.includes("Lightsaber Form"), true);
  assert.equal(accessedCats.includes("Heritage"), false);
  assert.deepEqual(getAccessedForceDisciplines(ownedSample), ["Alter"]);

  // Non-Force-sensitive PC with empty pools triggers graceful fallback without throwing
  const nonForceAttrs = getCharacterSystem({
    system: {
      forceSensitive: false,
      attributes: {
        insight: {
          bonus: 0,
          actions: {
            doctor: { pips: 1, visible: true },
            investigate: { pips: 1, visible: true },
            network: { pips: 1, visible: true },
            repair: { pips: 0, visible: true },
            slice: { pips: 0, visible: false },
          },
        },
        prowess: {
          bonus: 1,
          actions: {
            hunt: { pips: 0, forcePips: 1, visible: true },
            pilot: { pips: 0, visible: true },
            prowl: { pips: 0, visible: false },
          },
        },
        resolve: {
          bonus: 0,
          actions: {
            clash: { pips: 2, visible: true },
            conceal: { pips: 2, visible: true },
            persuade: { pips: 2, visible: true },
            provoke: { pips: 2, visible: true },
            rush: { pips: 2, visible: true },
          },
        },
      },
    },
  }).attributes;

  const baseInput: LevelUpEngineInput = {
    actorName: "Rook",
    forceSensitive: false,
    attributes: nonForceAttrs,
    ownedItems: ownedSample,
    contacts: [{ actorUuid: "Actor.npc1", name: "Dex", standing: 0 }],
    catalogAbilities: [
      {
        id: "c1",
        uuid: "Item.c1",
        name: "Iron Will",
        category: "General",
        rarity: "common",
        forcePower: false,
        crewAbility: false,
        summary: "Resist well",
        enhancements: [],
      },
      {
        id: "c2",
        uuid: "Item.c2",
        name: "Secret Heritage",
        category: "Heritage",
        rarity: "common",
        forcePower: false,
        crewAbility: false,
        summary: "Never drawn",
        enhancements: [],
      },
      {
        id: "c3",
        uuid: "Item.c3",
        name: "Unique Masterstroke",
        category: "Lightsaber Form",
        rarity: "unique",
        forcePower: false,
        crewAbility: false,
        summary: "Tutor only",
        enhancements: [],
      },
      {
        id: "fp2",
        uuid: "Item.fp2",
        name: "Mind Trick",
        category: "Alter",
        rarity: "rare",
        forcePower: true,
        crewAbility: false,
        summary: "Influence",
        enhancements: [],
      },
    ],
    catalogSkills: [
      { id: "sk1", uuid: "Item.sk1", name: "Starship Mechanic", forceSkill: false, summary: "" },
      { id: "sk2", uuid: "Item.sk2", name: "Force Attunement", forceSkill: true, summary: "" },
    ],
    tutor: {
      name: "Ekholam",
      abilityRefs: ["Item.c3", "Item.ab1"],
    },
  };

  // Run multiple seeds on non-Force-sensitive PC with Tutor
  for (let s = 0; s < 12; s += 1) {
    let seed = (s + 1) * 0.071;
    const rng = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    const ev = generateLevelUpEvent(baseInput, { id: `ev-${s}`, now: 100, rng });
    assert.equal(ev.kind, "level-up");
    assert.ok(ev.options.length >= 3);
    // Never draws Heritage or Force Powers for non-Force-sensitive PC
    for (const opt of ev.options) {
      for (const rew of opt.rewards) {
        if (rew.kind === "addAbility") {
          assert.notEqual(rew.itemName, "Secret Heritage");
          assert.equal(rew.forcePower, false);
        }
        if (rew.kind === "addSkill") {
          assert.equal(rew.forceSkill, false);
        }
        // Insight rating 3 -> +1 bonus is legal; Prowess has 0 normal pips (even though hunt has forcePips: 1!) so Prowess cannot gain attribute bonus #5
        if (rew.kind === "addAttributeBonus") {
          assert.equal(rew.attribute, "insight");
        }
      }
    }
  }

  // Test Tutor Hands & [Ability] Mastery selectable card when Tutor has no unowned abilities
  const tutorEnhOnlyInput: LevelUpEngineInput = {
    ...baseInput,
    tutor: { name: "Master Vex", abilityRefs: ["Item.ab1"], actions: ["doctor", "slice"] },
  };
  const evTutorEnh = generateLevelUpEvent(tutorEnhOnlyInput, { id: "tutor-enh", rng: () => 0.99 });
  assert.equal(evTutorEnh.title, "Training with Master Vex");
  assert.equal(evTutorEnh.options.length, 4);
  assert.ok(
    evTutorEnh.options.some((o) =>
      o.rewards.some((r) => r.kind === "chooseAbilityEnhancement" && r.itemName === "Form II: Makashi"),
    ),
  );
  assert.ok(
    evTutorEnh.options.some((o) =>
      o.rewards.some((r) => r.kind === "addActionPip" || r.kind === "revealAction"),
    ),
  );

  // Test generateCategoryDrawEvent (4-clock Easy LTP study)
  const catEvent = generateCategoryDrawEvent(
    baseInput,
    { category: "General", forcePower: false, count: 3 },
    { id: "cat-1", title: "General Study" },
  );
  assert.equal(catEvent.options.length, 1);
  assert.equal(catEvent.options[0]?.title, "Iron Will");
});

test("Milestone B: ClockSheet GM-only completionEvent, EventWindow context, and advanceWorldClock completion trigger", async () => {
  mockState.reset();
  const g = globalThis as Record<string, unknown>;
  const gmUser = { id: "gm-1", isGM: true, isActiveGM: true };
  const playerUser = { id: "player-1", isGM: false, isActiveGM: false };
  const prevUsers = (g.game as { users?: unknown }).users;

  try {
    const bp = normalizeEventBlueprint({
      title: "Vault Unlocked",
      description: "Reap the reward",
      options: [
        { id: "opt-1", title: "Claim +2 Coin", description: "", rewards: [{ kind: "addCoin", amount: 2 }] },
      ],
    });
    const clockDoc = {
      id: "clk-evt",
      uuid: "Actor.clk-evt",
      name: "Vault Clock",
      type: "clock",
      isOwner: true,
      system: {
        value: 3,
        max: 4,
        count: 1,
        type: "clock",
        category: "project",
        description: "",
        completionEvent: bp,
        completionTriggered: false,
      },
      async update(payload: Record<string, unknown>) {
        if ("system.value" in payload) this.system.value = Number(payload["system.value"]);
        if ("system.completionTriggered" in payload) {
          this.system.completionTriggered = payload["system.completionTriggered"] === true;
        }
        return this;
      },
    };

    // ClockSheet exposes completionEvent ONLY to GM
    (g.game as { user: unknown }).user = gmUser;
    const gmClockSheet = new ClockSheet({ document: clockDoc });
    const gmCtx = await gmClockSheet._prepareContext({});
    assert.equal(gmCtx.isGM, true);
    assert.equal(gmCtx.hasCompletionEvent, true);
    assert.equal(gmCtx.completionEventTitle, "Vault Unlocked");

    (g.game as { user: unknown }).user = playerUser;
    const playerClockSheet = new ClockSheet({ document: clockDoc });
    const playerCtx = await playerClockSheet._prepareContext({});
    assert.equal(playerCtx.isGM, false);
    assert.equal("hasCompletionEvent" in playerCtx, false);
    assert.equal("completionEventTitle" in playerCtx, false);

    // Completing clock dispatches completion event once to single linked PC & rewinding re-arms
    const pcActor = {
      id: "pc-ev",
      uuid: "Actor.pc-ev",
      name: "Aria",
      type: "character",
      isOwner: true,
      ownership: { "player-1": 3 },
      items: { contents: [], get: () => undefined },
      system: {
        clocks: ["Actor.clk-evt"],
        pendingEvents: [] as unknown[],
      },
      async update(payload: Record<string, unknown>) {
        if ("system.pendingEvents" in payload) {
          this.system.pendingEvents = payload["system.pendingEvents"] as unknown[];
        }
        return this;
      },
    };
    mockState.actorStore.push(pcActor, clockDoc);
    (g.game as { user: unknown; users: unknown }).user = gmUser;
    (g.game as { users: unknown }).users = { activeGM: gmUser, contents: [gmUser, playerUser] };

    await advanceWorldClock(clockDoc as unknown as Actor, 1, "gm-1");
    assert.equal(clockDoc.system.value, 4);
    assert.equal(clockDoc.system.completionTriggered, true);
    assert.equal(pcActor.system.pendingEvents.length, 1);

    // EventWindow single-grant presentation context
    const win = new EventWindow({ target: pcActor as unknown as never });
    const evCtx = await win._prepareContext({});
    assert.equal(evCtx.hasEvents, true);
    assert.equal(evCtx.isSingleGrant, true);
    assert.equal((evCtx.options as Array<{ title: string }>)[0]?.title, "Claim +2 Coin");

    // Rewinding below max resets completionTriggered so it can fire again
    await advanceWorldClock(clockDoc as unknown as Actor, -1, "gm-1");
    assert.equal(clockDoc.system.value, 3);
    assert.equal(clockDoc.system.completionTriggered, false);
  } finally {
    (g.game as { users: unknown }).users = prevUsers;
  }
});

test("GM-only Award XP: computeAdjustedXp, template guards, and non-GM dialog guard", async () => {
  mockState.reset();
  assert.equal(computeAdjustedXp(5, 3), 8);
  assert.equal(computeAdjustedXp(2, -5), 0);
  assert.equal(computeAdjustedXp(4, Number.NaN), 4);

  const g = globalThis as Record<string, unknown>;
  const gmUser = { id: "gm-1", isGM: true, isActiveGM: true };
  const playerUser = { id: "player-1", isGM: false, isActiveGM: false };
  const api = (g.foundry as { applications: { api: { DialogV2: { wait: (...args: unknown[]) => Promise<unknown> } } } }).applications.api;
  const origWait = api.DialogV2.wait;
  let dialogCalled = 0;
  let updateCalled = 0;

  try {
    const ownedPc = {
      id: "pc-xp",
      uuid: "Actor.pc-xp",
      name: "Vex",
      type: "character",
      isOwner: true,
      items: { contents: [], filter: () => [] },
      system: {
        levelUp: { level: 1, xp: 3, pendingDraws: 0, triggers: [] },
        attributes: {},
      },
      async update() {
        updateCalled += 1;
        return this;
      },
    };

    // Non-GM owner cannot trigger openGrantXpDialog and sees isGM: false
    (g.game as { user: unknown }).user = playerUser;
    api.DialogV2.wait = async () => {
      dialogCalled += 1;
      return { delta: 5, reason: "" };
    };
    await openGrantXpDialog(ownedPc as unknown as never);
    assert.equal(dialogCalled, 0);
    assert.equal(updateCalled, 0);

    const playerCharSheet = new CharacterSheet({ document: ownedPc });
    const playerCtx = await playerCharSheet._prepareContext({});
    assert.equal(playerCtx.isGM, false);

    (g.game as { user: unknown }).user = gmUser;
    const gmCharSheet = new CharacterSheet({ document: ownedPc });
    const gmCtx = await gmCharSheet._prepareContext({});
    assert.equal(gmCtx.isGM, true);

    await openGrantXpDialog(ownedPc as unknown as never);
    assert.equal(dialogCalled, 1);
    assert.equal(updateCalled, 1);

    // Templates wrap grantXp inside {{#if isGM}}
    for (const relPath of [
      "disjunctus/templates/character/header.hbs",
      "disjunctus/templates/character/downtime.hbs",
      "disjunctus/templates/crew/advancement.hbs",
    ]) {
      const tpl = fs.readFileSync(relPath, "utf8");
      const idx = tpl.indexOf('data-action="grantXp"');
      assert.ok(idx >= 0, `${relPath} must render grantXp action`);
      const before = tpl.slice(0, idx);
      assert.ok(before.includes("{{#if isGM}}"), `${relPath} must guard grantXp inside {{#if isGM}}`);
    }
  } finally {
    api.DialogV2.wait = origWait;
  }
});

test("TODO fixes: Tutor embedded UUID matching, Bonus cap 1, Project draw invalidation, HTML summaries, Crew Ability routing, and Clock deletion", async () => {
  mockState.reset();
  const g = globalThis as Record<string, unknown>;
  const prevFromUuid = g.fromUuid;

  try {
    // 1. Action Draw #5 must NOT grant +1 bonus if attribute already has bonus >= 1
    // 2. Tutor enhancement matches embedded owned ability UUID (Actor.pc1.Item.abc) against Tutor world Item UUID (Item.makashi)
    // 3. Pending Project clock invalidates drawing the same ability / enhancement again
    const attrs = getCharacterSystem({
      system: {
        attributes: {
          insight: {
            bonus: 1,
            actions: {
              doctor: { pips: 1, visible: true },
              investigate: { pips: 1, visible: true },
              network: { pips: 1, visible: true },
              repair: { pips: 0, visible: false },
              slice: { pips: 0, visible: false },
            },
          },
          prowess: {
            bonus: 0,
            actions: {
              hunt: { pips: 1, visible: true },
              pilot: { pips: 1, visible: true },
              prowl: { pips: 1, visible: true },
              skirmish: { pips: 0, visible: true },
              wreck: { pips: 0, visible: false },
            },
          },
          resolve: {
            bonus: 0,
            actions: {
              clash: { pips: 2, visible: true },
              conceal: { pips: 2, visible: true },
              persuade: { pips: 2, visible: true },
              provoke: { pips: 2, visible: true },
              rush: { pips: 2, visible: true },
            },
          },
        },
      },
    }).attributes;

    const input: LevelUpEngineInput = {
      actorName: "Sera",
      forceSensitive: false,
      attributes: attrs,
      ownedItems: [
        {
          id: "embMakashi",
          uuid: "Actor.sera.Item.embMakashi",
          type: "ability",
          name: "Form II: Makashi",
          category: "Lightsaber Form",
          rarity: "uncommon",
          forcePower: false,
          crewAbility: false,
          forceSkill: false,
          enhancements: [{ label: "Riposte", effect: "<p>+1d counter</p>", unlocked: false }],
        },
      ],
      contacts: [],
      catalogAbilities: [
        {
          id: "makashiWorld",
          uuid: "Item.makashiWorld",
          name: "Form II: Makashi",
          category: "Lightsaber Form",
          rarity: "uncommon",
          forcePower: false,
          crewAbility: false,
          summary: "<p>Dueling precision</p>",
          enhancements: [{ label: "Riposte", effect: "<p>+1d counter</p>", unlocked: false }],
        },
        {
          id: "ironWill",
          uuid: "Item.ironWill",
          name: "Iron Will",
          category: "General",
          rarity: "common",
          forcePower: false,
          crewAbility: false,
          summary: "<p>Resilient focus.</p>",
          enhancements: [],
        },
        {
          id: "rareArt",
          uuid: "Item.rareArt",
          name: "Rare Form",
          category: "Lightsaber Form",
          rarity: "rare",
          forcePower: false,
          crewAbility: false,
          summary: "<p>Strike <strong>decisively</strong>.</p>",
          enhancements: [],
        },
      ],
      catalogSkills: [],
      tutor: {
        name: "Krell",
        // Tutor only stores world Item UUID, NOT embedded Actor item UUID
        abilityRefs: ["Item.makashiWorld"],
      },
      pendingProjectRewards: [
        {
          kind: "addAbility",
          itemUuid: "Item.rareArt",
          itemName: "Rare Form",
          rarity: "rare",
          category: "Lightsaber Form",
          forcePower: false,
        },
      ],
    };

    const effective = buildEffectiveLevelUpState(input);
    assert.equal(effective.usedKeys.has("ab:rare form"), true);

    const lvlEv = generateLevelUpEvent(input, { id: "lvl-todo", rng: () => 0.99 });
    // Tutor matched embedded "Form II: Makashi" -> Riposte via world UUID Item.makashiWorld on a Tutor Hand card!
    assert.ok(
      lvlEv.options.some((o) =>
        o.rewards.some(
          (r) =>
            r.kind === "chooseAbilityEnhancement" &&
            r.candidates.some((c) => c.label === "Riposte"),
        ),
      ),
    );
    // Test Action Draw #5 without Tutor (normal hands) -> only prowess (bonus: 0, rating 3, <=4 actions), never insight (bonus: 1)
    const noTutorLvlEv = generateLevelUpEvent({ ...input, tutor: null }, { id: "lvl-no-tutor", rng: () => 0.99 });
    for (const opt of noTutorLvlEv.options) {
      for (const rew of opt.rewards) {
        if (rew.kind === "addAttributeBonus") {
          assert.equal(rew.attribute, "prowess");
        }
        if (rew.kind === "addAbility") {
          assert.notEqual(rew.itemName, "Rare Form");
        }
      }
    }

    // 4. EventWindow renders legacy bonusGrants as leading alwaysSelected card and HTML descriptions cleanly
    const pcWithHtmlEv = {
      id: "pc-html",
      uuid: "Actor.pc-html",
      name: "Sera",
      type: "character",
      isOwner: true,
      items: { contents: [], get: () => undefined },
      system: {
        pendingEvents: [
          {
            id: "ev-html",
            kind: "level-up",
            createdAt: 100,
            title: "Level Up",
            description: "<p>Intro <em>HTML</em></p>",
            bonusGrants: [
              {
                kind: "unlockEnhancement",
                itemName: "Form II: Makashi",
                enhancementIndex: 0,
                enhancementLabel: "Riposte",
                enhancementEffect: "<p>+1d counter</p>",
              },
            ],
            options: [
              {
                id: "opt-1",
                title: "Rare Form",
                subtitle: "Lightsaber Form • Rare",
                description: "<p>Learn <strong>Rare Form</strong></p>",
                bonusItems: ["+4 Stash"],
                rewards: [
                  {
                    kind: "startProject",
                    clockName: "Master Rare Form",
                    max: 8,
                    completionEvent: {
                      title: "Mastered",
                      description: "Done",
                      deleteSourceClock: true,
                      options: [{ id: "g1", title: "Rare Form", description: "", rewards: [] }],
                    },
                  },
                  { kind: "addStash", amount: 4 },
                ],
              },
            ],
          },
        ],
      },
    };
    const winHtml = new EventWindow({ target: pcWithHtmlEv as unknown as never });
    const ctxHtml = await winHtml._prepareContext({});
    assert.equal(ctxHtml.activeEventDescriptionHtml, "<p>Intro <em>HTML</em></p>");
    const alwaysCard = (ctxHtml.options as Array<{ alwaysSelected: boolean; descriptionHtml: string }>)[0];
    assert.equal(alwaysCard?.alwaysSelected, true);
    assert.ok(alwaysCard?.descriptionHtml.includes("<p>+1d counter</p>"));
    const optView = (ctxHtml.options as Array<{ descriptionHtml: string; bonusItems: string[] }>)[1];
    assert.equal(optView?.descriptionHtml, "<p>Learn <strong>Rare Form</strong></p>");
    assert.deepEqual(optView?.bonusItems, ["+4 Stash"]);

    // 5. Crew Ability routing + deleteSourceClock on applyEventOption
    const crewEmbeddedCreates: unknown[] = [];
    const pcEmbeddedCreates: unknown[] = [];
    let clockDeleted = false;

    const crewDoc = {
      id: "crew-r",
      uuid: "Actor.crew-r",
      name: "Mynock Crew",
      type: "crew",
      isOwner: true,
      items: { contents: [], get: () => undefined },
      system: { pendingEvents: [] },
      async createEmbeddedDocuments(_t: string, docs: unknown[]) {
        crewEmbeddedCreates.push(...docs);
        return docs;
      },
      async update() {
        return this;
      },
    };
    const triggerClock = {
      id: "clk-del",
      uuid: "Actor.clk-del",
      name: "Training Clock",
      type: "clock",
      isOwner: true,
      items: { contents: [], get: () => undefined },
      system: { value: 4, max: 4, count: 1, category: "project", type: "clock" },
      async delete() {
        clockDeleted = true;
        return this;
      },
    };
    const pcWithCrew = {
      id: "pc-r",
      uuid: "Actor.pc-r",
      name: "Sera",
      type: "character",
      isOwner: true,
      items: { contents: [], get: () => undefined },
      system: {
        crewUuid: "Actor.crew-r",
        clocks: ["Actor.clk-del"],
        levelUp: { level: 1, xp: 0, pendingDraws: 0, triggers: [] },
        pendingEvents: [
          {
            id: "ev-crew-ab",
            kind: "clock-complete",
            createdAt: 100,
            title: "Crew Reward",
            description: "Gain crew ability",
            sourceClockUuid: "Actor.clk-del",
            deleteSourceClock: true,
            options: [
              {
                id: "opt-crew",
                title: "Patron Ties",
                description: "",
                rewards: [
                  {
                    kind: "addAbility",
                    itemUuid: "",
                    itemName: "Patron Ties",
                    rarity: "common",
                    category: "General",
                    forcePower: false,
                    crewAbility: true,
                  },
                ],
              },
            ],
          },
        ],
      },
      async createEmbeddedDocuments(_t: string, docs: unknown[]) {
        pcEmbeddedCreates.push(...docs);
        return docs;
      },
      async update(payload: Record<string, unknown>) {
        if ("system.pendingEvents" in payload) {
          this.system.pendingEvents = payload["system.pendingEvents"] as never[];
        }
        if ("system.clocks" in payload) {
          this.system.clocks = payload["system.clocks"] as string[];
        }
        return this;
      },
    };

    mockState.actorStore.push(crewDoc, triggerClock, pcWithCrew);
    g.fromUuid = async (uuid: string) =>
      mockState.actorStore.find((a) => a.uuid === uuid) ?? null;

    // Missing Crew aborts cleanly without consuming the event!
    pcWithCrew.system.crewUuid = "";
    const failedCrewApply = await applyEventOption(pcWithCrew as unknown as never, "ev-crew-ab", "opt-crew");
    assert.equal(failedCrewApply, false);
    assert.equal(pcWithCrew.system.pendingEvents.length, 1);
    assert.equal(clockDeleted, false);

    // Linked Crew receives the Crew Ability and deletes triggering clock
    pcWithCrew.system.crewUuid = "Actor.crew-r";
    const okCrewApply = await applyEventOption(pcWithCrew as unknown as never, "ev-crew-ab", "opt-crew");
    assert.equal(okCrewApply, true);
    assert.equal(pcEmbeddedCreates.length, 0);
    assert.equal(crewEmbeddedCreates.length, 1);
    assert.equal(pcWithCrew.system.pendingEvents.length, 0);
    assert.deepEqual(pcWithCrew.system.clocks, []);
    assert.equal(clockDeleted, true);
  } finally {
    g.fromUuid = prevFromUuid;
  }
});

test("EventWindow upgrades (A) & core game event flows (B): builders, inputs, chaining, Trauma, ReX->Actualize, Overindulge, Upgrade Options, and Class/Heritage setup", async () => {
  mockState.reset();
  const g = globalThis as Record<string, unknown>;
  const prevFromUuid = g.fromUuid;

  try {
    // 1. Pure event builders produce expected tones, layouts, dismissible flags, & inputs
    const traumaBp = buildTraumaEventBlueprint({
      actorName: "Rook",
      existingConditions: ["Cold"],
      reason: "Maxed Stress",
      exitTemptation: true,
    });
    assert.equal(traumaBp.tone, "consequence");
    assert.equal(traumaBp.layout, "form");
    assert.equal(traumaBp.dismissible, false);
    assert.equal(traumaBp.options[0]?.inputs?.[0]?.kind, "combobox");

    const temptBp = buildEnterTemptationEventBlueprint("Rook");
    assert.equal(temptBp.tone, "warning");
    assert.equal(temptBp.options[0]?.rewards[0]?.kind, "noop");

    const breakBp = buildBreakTemptationEventBlueprint({
      actorName: "Rook",
      heritageItemId: "her1",
      alignment: "light",
      tenets: [
        { original: "Protect", current: "Protect", status: "intact" },
        { original: "Mercy", current: "Mercy", status: "reinterpreted" },
        { original: "Truth", current: "Truth", status: "reinterpreted" },
      ],
      unreclaimedAttributes: [{ key: "insight", displayName: "Loss" }],
      forcePipActions: [{ value: "insight::doctor", label: "Doctor (Loss, 0/1)" }],
      existingTraumas: ["Cold"],
    });
    assert.equal(breakBp.options.length, 2); // 1 intact Tenet + Take Trauma Instead
    assert.equal(breakBp.options[1]?.tone, "danger");

    const overBp = buildOverindulgeEventBlueprint({ actorName: "Rook", currentStress: 5, wasTempted: true });
    assert.equal(overBp.layout, "compact");
    assert.equal(overBp.dismissible, false);
    assert.equal(overBp.options.some((o) => o.tone === "muted" && o.rewards[0]?.kind === "noop"), true);

    const upgBp = buildUpgradeOptionsEventBlueprint({
      targetActorUuid: "Actor.crew1",
      upgradeItemId: "upg1",
      upgradeName: "Forward Weapons",
      options: [
        { label: "Ion Cannons", effect: "<p>Disable shields</p>" },
        { label: "Torpedo Tubes", effect: "<p>Heavy hull hit</p>" },
      ],
    });
    assert.equal(upgBp.options.length, 2);
    assert.equal(upgBp.options[0]?.rewards[0]?.kind, "selectUpgradeOption");

    const clsBp = buildClassSetupEventBlueprint({
      classItemUuid: "Item.cls1",
      classItemName: "Smuggler",
      kits: [{ name: "Pilot Kit", actions: [{ action: "pilot", pips: 2 }], startingItems: [{ item: "Flight Suit", fine: false }] }],
      abilityChoices: [{ ref: "Item.ab1", name: "Corellian Luck", summary: "<p>Lucky roll</p>" }],
    });
    assert.equal(clsBp.options[0]?.inputs?.[0]?.kind, "select");

    const herBp = buildHeritageSetupEventBlueprint({
      heritageItemUuid: "Item.her1",
      heritageItemName: "Jedi Order",
      alignment: "light",
      powerChoices: [
        { ref: "Item.p1", name: "Push", summary: "<p>Telekinesis</p>" },
        { ref: "Item.p2", name: "Sense", summary: "<p>Awareness</p>" },
      ],
    });
    assert.equal(herBp.options.length, 3); // 2 powers + No Starting Power muted card

    // Verify Final Actualization helper directly as well
    const actPreview = buildFinalActualizationEventBlueprint({
      actorName: "Rook",
      heritageName: "Jedi Order",
      heritageItemId: "her1",
      fulfilmentAbilityRef: "Item.fulfil1",
      fulfilmentAbilityName: "One With The Force",
      fulfilmentAbilitySummary: "<p>Transcend limits.</p>",
    });
    assert.equal(actPreview.dismissible, false);
    assert.equal(actPreview.options[0]?.rewards[0]?.kind, "actualize");

    // 2. EventWindow._prepareContext converts legacy chooseFirstActionPip -> generic select input & respects dismissible: false
    const pcDoc = {
      id: "pc-evu",
      uuid: "Actor.pc-evu",
      name: "Rook",
      type: "character",
      isOwner: true,
      items: { contents: [], get: () => undefined },
      system: {
        pendingEvents: [
          {
            ...traumaBp,
            id: "ev-trauma",
            kind: "ad-hoc",
            createdAt: 10,
          },
          {
            id: "ev-legacy",
            kind: "level-up",
            createdAt: 20,
            title: "Legacy Choice",
            description: "",
            options: [
              {
                id: "opt-leg",
                title: "New Insight Action",
                description: "",
                rewards: [
                  {
                    kind: "chooseFirstActionPip",
                    attribute: "insight",
                    attributeLabel: "Insight",
                    candidates: [{ action: "study", label: "Study" }],
                  },
                ],
              },
            ],
          },
        ],
      },
    };
    const playerUser = { id: "u1", isGM: false, isActiveGM: false };
    (g.game as { user: unknown }).user = playerUser;
    const winMandatory = new EventWindow({ target: pcDoc as unknown as never, selectedEventId: "ev-trauma" });
    const ctxMand = await winMandatory._prepareContext({});
    assert.equal(ctxMand.toneClass, "event-tone-consequence");
    assert.equal(ctxMand.layoutClass, "event-layout-form");
    assert.equal(ctxMand.canDismiss, false); // Hidden from non-GM player when dismissible: false
    assert.equal((ctxMand.options as Array<{ inputs: Array<{ isCombobox: boolean }> }>)[0]?.inputs[0]?.isCombobox, true);

    const winLegacy = new EventWindow({ target: pcDoc as unknown as never, selectedEventId: "ev-legacy" });
    const ctxLeg = await winLegacy._prepareContext({});
    assert.equal((ctxLeg.options as Array<{ inputs: Array<{ isSelect: boolean; name: string }> }>)[0]?.inputs[0]?.isSelect, true);
    assert.equal((ctxLeg.options as Array<{ inputs: Array<{ isSelect: boolean; name: string }> }>)[0]?.inputs[0]?.name, "actionKey");

    // 3. applyEventOption: ReX 3rd Tenet -> updates Tenet, reclaims Attribute, +1 Force pip, AND chains Final Actualization -> confirms Actualization
    const herEmbedded = {
      id: "her1",
      name: "Jedi Order",
      type: "heritage",
      system: {
        alignment: "light",
        fulfilmentAbility: "Item.fulfil1",
        tenets: [
          { original: "Protect", current: "Protect", status: "intact" },
          { original: "Mercy", current: "Mercy", status: "reinterpreted" },
          { original: "Truth", current: "Truth", status: "reinterpreted" },
        ],
      },
      async update(payload: Record<string, unknown>) {
        if ("system.tenets" in payload) {
          this.system.tenets = payload["system.tenets"] as typeof this.system.tenets;
        }
        return this;
      },
    };
    const fulfilWorldItem = {
      id: "fulfil1",
      uuid: "Item.fulfil1",
      name: "One With The Force",
      type: "ability",
      system: { summary: "<p>Transcend limits.</p>" },
      toObject() {
        return { name: this.name, type: this.type, system: { ...this.system } };
      },
    };
    const embeddedCreates: unknown[] = [];
    const pcRex = {
      id: "pc-rex",
      uuid: "Actor.pc-rex",
      name: "Rook",
      type: "character",
      isOwner: true,
      items: {
        contents: [herEmbedded],
        get: (id: string) => (id === "her1" ? herEmbedded : undefined),
      },
      derived: {
        actionCaps: { maxNormalPips: 2, maxForcePips: 1, maxTotalPips: 3 },
      },
      system: {
        forceSensitive: true,
        tempted: true,
        actualized: false,
        stress: { value: 6, max: 6 },
        trauma: { max: 4, conditions: [] as string[] },
        attributes: {
          insight: { labelMode: "heritage", reclaimed: false, bonus: 0, actions: { doctor: { pips: 1, forcePips: 0, visible: true } } },
          prowess: { labelMode: "heritage", reclaimed: false, bonus: 0, actions: {} },
          resolve: { labelMode: "heritage", reclaimed: false, bonus: 0, actions: {} },
        },
        levelUp: { level: 1, xp: 0, pendingDraws: 0, triggers: [] },
        pendingEvents: [
          {
            ...breakBp,
            id: "ev-rex",
            kind: "ad-hoc",
            createdAt: 100,
          },
        ],
      },
      async update(payload: Record<string, unknown>) {
        if ("system.tempted" in payload) this.system.tempted = payload["system.tempted"] as boolean;
        if ("system.actualized" in payload) this.system.actualized = payload["system.actualized"] as boolean;
        if ("system.stress.value" in payload) this.system.stress.value = payload["system.stress.value"] as number;
        if ("system.attributes.insight.reclaimed" in payload) {
          this.system.attributes.insight.reclaimed = payload["system.attributes.insight.reclaimed"] as boolean;
        }
        if ("system.attributes.insight.actions.doctor.forcePips" in payload) {
          this.system.attributes.insight.actions.doctor.forcePips = payload["system.attributes.insight.actions.doctor.forcePips"] as number;
        }
        if ("system.pendingEvents" in payload) {
          this.system.pendingEvents = payload["system.pendingEvents"] as never[];
        }
        return this;
      },
      async createEmbeddedDocuments(_t: string, docs: unknown[]) {
        embeddedCreates.push(...docs);
        return docs;
      },
    };
    (g.game as { items: { contents: unknown[] } }).items.contents = [fulfilWorldItem];
    g.fromUuid = async (uuid: string) =>
      uuid === "Item.fulfil1" ? (fulfilWorldItem as unknown as Item) : null;

    const rexOk = await applyEventOption(pcRex as unknown as never, "ev-rex", "rex-tenet-0", {
      tenetText: "Protect through wisdom",
      reclaimAttr: "insight",
      forcePipAction: "insight::doctor",
    });
    assert.equal(rexOk, true);
    assert.equal(herEmbedded.system.tenets[0]?.status, "reinterpreted");
    assert.equal(herEmbedded.system.tenets[0]?.current, "Protect through wisdom");
    assert.equal(pcRex.system.tempted, false);
    assert.equal(pcRex.system.stress.value, 0);
    assert.equal(pcRex.system.attributes.insight.reclaimed, true);
    assert.equal(pcRex.system.attributes.insight.actions.doctor.forcePips, 1);
    // Chained Final Actualization Event should now sit at index 0!
    assert.equal(pcRex.system.pendingEvents.length, 1);
    assert.equal((pcRex.system.pendingEvents[0] as { title: string }).title, "Full Actualization");

    const actId = (pcRex.system.pendingEvents[0] as { id: string }).id;
    const actOk = await applyEventOption(pcRex as unknown as never, actId, "actualize-confirm");
    assert.equal(actOk, true);
    assert.equal(pcRex.system.actualized, true);
    assert.equal(embeddedCreates.length, 1);
    assert.equal((embeddedCreates[0] as { name: string }).name, "One With The Force");

    // 4. toggleEmbeddedUpgradeUnlocked triggers Upgrade Options event on Crew when options >= 2
    const shipUpgItem = {
      id: "shipUpg1",
      name: "Forward Weapons",
      type: "upgrade",
      system: {
        unlocked: false,
        selectedOption: -1,
        options: [
          { label: "Laser Cannons", effect: "<p>Fast fire</p>" },
          { label: "Concussion Missiles", effect: "<p>Blast</p>" },
        ],
      },
      async update(payload: Record<string, unknown>) {
        if ("system.unlocked" in payload) this.system.unlocked = payload["system.unlocked"] as boolean;
        return this;
      },
    };
    const crewForUpg = {
      id: "crew-upg",
      uuid: "Actor.crew-upg",
      name: "Mynock",
      type: "crew",
      isOwner: true,
      items: {
        contents: [shipUpgItem],
        get: (id: string) => (id === "shipUpg1" ? shipUpgItem : undefined),
      },
      system: {
        zones: [],
        pendingEvents: [] as Array<{ id: string; title: string }>,
      },
      async update(payload: Record<string, unknown>) {
        if ("system.pendingEvents" in payload) {
          this.system.pendingEvents = payload["system.pendingEvents"] as Array<{ id: string; title: string }>;
        }
        return this;
      },
    };
    await toggleEmbeddedUpgradeUnlocked(crewForUpg as unknown as Actor, "shipUpg1");
    assert.equal(shipUpgItem.system.unlocked, true);
    assert.equal(crewForUpg.system.pendingEvents.length, 1);
    assert.equal(crewForUpg.system.pendingEvents[0]?.title, "Configure Forward Weapons");

    // 5. Header templates include .pending-events-banner wired to openPendingEvents
    const charHeaderTpl = fs.readFileSync("disjunctus/templates/character/header.hbs", "utf8");
    const crewHeaderTpl = fs.readFileSync("disjunctus/templates/crew/header.hbs", "utf8");
    assert.ok(charHeaderTpl.includes("pending-events-banner") && charHeaderTpl.includes('data-action="openPendingEvents"'));
    assert.ok(crewHeaderTpl.includes("pending-events-banner") && crewHeaderTpl.includes('data-action="openPendingEvents"'));
  } finally {
    g.fromUuid = prevFromUuid;
    (g.game as { items: { contents: unknown[] } }).items.contents = [];
  }
});

test("Wave 1: Spend Coin toggle, Crew Zone subtabs, hidden default portraits, and recursive folder drops", async () => {
  mockState.reset();

  // 1. isDefaultDocumentImage helper
  assert.equal(isDefaultDocumentImage(""), true);
  assert.equal(isDefaultDocumentImage(null), true);
  assert.equal(isDefaultDocumentImage("icons/svg/mystery-man.svg"), true);
  assert.equal(isDefaultDocumentImage("icons/svg/item-bag.svg"), true);
  assert.equal(isDefaultDocumentImage("worlds/sw/portraits/pc.webp"), false);

  // 2. Recursive folder traversal (with cycle protection)
  const fA = { id: "fA", folder: null };
  const fB = { id: "fB", folder: fA };
  const fC = { id: "fC", folder: fB };
  const fCycle = { id: "fCycle", folder: fC };
  const folders = [fA, fB, fC, fCycle];
  assert.deepEqual(collectFolderTreeIds("fA", folders), ["fA", "fB", "fC", "fCycle"]);
  assert.deepEqual(
    collectFolderTreeIds("fX", [
      { id: "fX", folder: { id: "fY" } },
      { id: "fY", folder: { id: "fX" } },
    ]),
    ["fX", "fY"],
  );

  const docs = [
    { id: "d3", folder: fC },
    { id: "d1", folder: fA },
    { id: "dOther", folder: null },
    { id: "d2", folder: fB },
  ];
  assert.deepEqual(
    collectDocumentsInFolderTree("fA", folders, docs).map((d) => d.id),
    ["d1", "d2", "d3"],
  );

  // 3. Downtime Spend Coin toggle action on CharacterSheet
  const pcForToggle = {
    id: "pc-coin-toggle",
    uuid: "Actor.pc-coin-toggle",
    name: "Korr",
    type: "character",
    img: "icons/svg/mystery-man.svg",
    isOwner: true,
    items: makeMockItems([]),
    system: {
      downtime: { actionsTaken: 1, spendCoin: false },
    },
    async update(payload: Record<string, unknown>) {
      if ("system.downtime.spendCoin" in payload) {
        this.system.downtime.spendCoin = payload["system.downtime.spendCoin"] as boolean;
      }
      return this;
    },
  };
  const charSheet = new CharacterSheet({ document: pcForToggle });
  await charSheet._onToggleDowntimeSpendCoin();
  assert.equal(pcForToggle.system.downtime.spendCoin, true);
  await charSheet._onToggleDowntimeSpendCoin();
  assert.equal(pcForToggle.system.downtime.spendCoin, false);

  // 4. Crew Zone subtabs default selection + Heat readout
  const g = globalThis as Record<string, unknown>;
  const prevFromUuid = g.fromUuid;
  try {
    const z1 = {
      id: "z1",
      uuid: "Actor.z1",
      name: "Coruscant Underlevels",
      type: "zone",
      img: "icons/svg/planet.svg",
      isOwner: true,
      items: makeMockItems([]),
      system: { location: "Coruscant", heat: 5, known: true, rep: 2, pointOfContactUuid: "", tutors: [], linkedNpcs: [], linkedFactions: [], clocks: [], notes: "" },
    };
    const z2 = {
      id: "z2",
      uuid: "Actor.z2",
      name: "Nar Shaddaa Docks",
      type: "zone",
      img: "icons/svg/planet.svg",
      isOwner: true,
      items: makeMockItems([]),
      system: { location: "Hutt Space", heat: 2, known: false, rep: 0, pointOfContactUuid: "", tutors: [], linkedNpcs: [], linkedFactions: [], clocks: [], notes: "" },
    };
    g.fromUuid = async (uuid: string) => (uuid === "Actor.z1" ? z1 : uuid === "Actor.z2" ? z2 : null);

    const crewDoc = {
      id: "crew-subtabs",
      uuid: "Actor.crew-subtabs",
      name: "Stardust",
      type: "crew",
      img: "icons/svg/mystery-man.svg",
      isOwner: true,
      items: makeMockItems([]),
      system: {
        reputation: "Sharp",
        tier: 1,
        infamyModifier: 0,
        activeZoneUuid: "Actor.z2",
        zones: ["Actor.z1", "Actor.z2"],
        coin: 0,
        cred: 0,
        vault: 0,
        bank: 0,
        clocks: [],
        contacts: [],
        relations: [],
        levelUp: { level: 0, xp: 0, pendingDraws: 0, triggers: [] },
        pendingEvents: [],
        notes: "",
      },
    };
    const crewSheet = new CrewSheet({ document: crewDoc });
    const ctx1 = await crewSheet._prepareContext({});
    assert.equal(ctx1.hasCustomImage, false);
    assert.equal((ctx1.selectedZone as { uuid: string }).uuid, "Actor.z2");
    assert.equal((ctx1.linkedZones as Array<{ heat: number }>)[0]?.heat, 5);
    assert.equal((ctx1.linkedZones as Array<{ known: boolean }>)[0]?.known, true);

    await crewSheet._onSelectZoneTab(new Event("click"), { dataset: { zoneUuid: "Actor.z1" } } as unknown as HTMLElement);
    const ctx2 = await crewSheet._prepareContext({});
    assert.equal((ctx2.selectedZone as { uuid: string }).uuid, "Actor.z1");
  } finally {
    g.fromUuid = prevFromUuid;
  }
});

test("Wave 2: Multi-select EventWindow, alwaysSelected Bonus Card, modified Draws, and Tutor Actions/Hands", async () => {
  mockState.reset();
  const g = globalThis as Record<string, unknown>;
  const prevCreate = g.ChatMessage;

  try {
    const chatPosts: string[] = [];
    g.ChatMessage = {
      create: async (payload: { content: string }) => {
        chatPosts.push(payload.content);
        return payload;
      },
    };

    // 1. Multi-select EventWindow (pickCount: 2) + alwaysSelected first card
    const multiBp = normalizeEventBlueprint({
      title: "Boons & Bargains",
      description: "Choose 2 boons",
      pickCount: 2,
      options: [
        { id: "o1", title: "+2 XP", description: "", rewards: [{ kind: "addXp", amount: 2 }] },
        {
          id: "o-bonus",
          title: "Not Done Learning",
          alwaysSelected: true,
          description: "+4 XP automatic",
          rewards: [{ kind: "addXp", amount: 4 }],
        },
        { id: "o2", title: "+3 Stash", description: "", rewards: [{ kind: "addStash", amount: 3 }] },
        { id: "o3", title: "+1 Coin", description: "", rewards: [{ kind: "addCoin", amount: 1 }] },
      ],
    });
    assert.ok(multiBp && multiBp.pickCount === 2);

    const pcMulti = {
      id: "pc-multi",
      uuid: "Actor.pc-multi",
      name: "Jax",
      type: "character",
      isOwner: true,
      items: makeMockItems([]),
      system: {
        coin: 0,
        stash: 0,
        levelUp: { level: 1, xp: 0, pendingDraws: 0, triggers: [] },
        pendingEvents: [
          {
            ...multiBp,
            id: "ev-m1",
            kind: "ad-hoc",
            createdAt: 100,
          },
        ],
      },
      async update(payload: Record<string, unknown>) {
        if ("system.levelUp.xp" in payload) this.system.levelUp.xp = Number(payload["system.levelUp.xp"]);
        if ("system.stash" in payload) this.system.stash = Number(payload["system.stash"]);
        if ("system.coin" in payload) this.system.coin = Number(payload["system.coin"]);
        if ("system.pendingEvents" in payload) {
          this.system.pendingEvents = payload["system.pendingEvents"] as unknown[];
        }
        return this;
      },
    };

    const winMulti = new EventWindow({ target: pcMulti as unknown as never });
    const winCtx = await winMulti._prepareContext({});
    assert.equal(winCtx.isMultiSelect, true);
    assert.equal(winCtx.effectivePickCount, 2);
    // alwaysSelected card sorted first!
    assert.equal((winCtx.options as Array<{ id: string; alwaysSelected: boolean }>)[0]?.id, "o-bonus");
    assert.equal((winCtx.options as Array<{ id: string; alwaysSelected: boolean }>)[0]?.alwaysSelected, true);

    // Rejects wrong pickCount (only 1 selected when 2 required)
    const rejected = await applyEventOptions(pcMulti as unknown as never, "ev-m1", [{ optionId: "o1" }]);
    assert.equal(rejected, false);
    assert.equal(pcMulti.system.levelUp.xp, 0);

    // Accepts 2 selections + automatically includes alwaysSelected o-bonus (+4 XP + 2 XP = 6 XP, +3 Stash)
    const okMulti = await applyEventOptions(pcMulti as unknown as never, "ev-m1", [
      { optionId: "o1" },
      { optionId: "o2" },
    ]);
    assert.equal(okMulti, true);
    assert.equal(pcMulti.system.levelUp.xp, 6);
    assert.equal(pcMulti.system.stash, 3);
    assert.equal(pcMulti.system.coin, 0);
    assert.equal(pcMulti.system.pendingEvents.length, 0);

    // 2. Modified Draws: New Understanding requires total attribute pips <= 4; Incredible [Attr] requires <= 4 actions; Initial [Category] Studies draws unaccessed
    const attrsCapCheck = getCharacterSystem({
      system: {
        attributes: {
          insight: {
            bonus: 1,
            actions: {
              doctor: { pips: 1, visible: true },
              investigate: { pips: 1, visible: true },
              network: { pips: 1, visible: true },
              repair: { pips: 1, visible: true },
              slice: { pips: 0, visible: false }, // 4 actions + 1 bonus = 5 total attribute pips (> 4) -> ineligible for New Understanding!
            },
          },
          prowess: {
            bonus: 0,
            actions: {
              hunt: { pips: 1, visible: true },
              pilot: { pips: 1, visible: true },
              prowl: { pips: 1, visible: true },
              skirmish: { pips: 0, visible: true },
              wreck: { pips: 0, visible: true }, // 5 actions on sheet -> ineligible for Incredible Prowess even at rating 3!
            },
          },
          resolve: {
            bonus: 0,
            actions: {
              clash: { pips: 2, visible: true },
              conceal: { pips: 0, visible: true },
              persuade: { pips: 2, visible: true },
              provoke: { pips: 2, visible: true },
              rush: { pips: 0, visible: false }, // 3 rating, 4 visible actions -> eligible for Incredible Resolve AND New Understanding!
            },
          },
        },
      },
    }).attributes;

    const modInput: LevelUpEngineInput = {
      actorName: "Tala",
      forceSensitive: true,
      attributes: attrsCapCheck,
      ownedItems: [
        {
          id: "own-fp1",
          uuid: "Item.own-fp1",
          type: "ability",
          name: "Sense Danger",
          category: "Sense",
          rarity: "common",
          forcePower: true,
          crewAbility: false,
          forceSkill: false,
          enhancements: [],
        },
      ],
      contacts: [],
      catalogAbilities: [
        {
          id: "ab-tech",
          uuid: "Item.ab-tech",
          name: "Quick Bypass",
          category: "Tech",
          rarity: "common",
          forcePower: false,
          crewAbility: false,
          summary: "Fast slicing",
          enhancements: [],
        },
        {
          id: "fp-alt",
          uuid: "Item.fp-alt",
          name: "Telekinesis",
          category: "Alter",
          rarity: "common",
          forcePower: true,
          crewAbility: false,
          summary: "Move objects",
          enhancements: [],
        },
      ],
      catalogSkills: [],
      tutor: null,
    };

    const seenTitles = new Set<string>();
    const seenSubtitles = new Set<string>();
    const rarityLabelRe = /\b(Common|Uncommon|Unusual|Rare|Mythic|Universal|Unique|Special)\b/i;
    for (let i = 0; i < 40; i += 1) {
      let s = (i + 1) * 0.023;
      const rng = () => {
        s = (s * 9301 + 49297) % 233280;
        return s / 233280;
      };
      const ev = generateLevelUpEvent(modInput, { id: `m-${i}`, rng });
      for (const opt of ev.options) {
        seenTitles.add(opt.title);
        if (opt.subtitle) seenSubtitles.add(opt.subtitle);
        assert.equal(rarityLabelRe.test(opt.title), false, `Title should not show rarity: ${opt.title}`);
        assert.equal(rarityLabelRe.test(opt.subtitle ?? ""), false, `Subtitle should not show rarity: ${opt.subtitle}`);
        for (const rew of opt.rewards) {
          if (rew.kind === "addAttributeBonus") {
            // Prowess has 5 visible actions so only Resolve (<= 4 visible actions, rating 3) can draw Incredible!
            assert.equal(rew.attribute, "resolve");
          }
          if (rew.kind === "revealAction" && opt.subtitle === "New Understanding") {
            // Insight has 5 total pips (> 4); Resolve has 3 total pips (<= 4) and 1 off-sheet action (rush)
            assert.equal(rew.attribute, "resolve");
          }
        }
      }
    }
    assert.ok(seenSubtitles.has("Initial Tech Studies") || seenSubtitles.has("Tech Ability") || seenSubtitles.has("Initial Tech Ability"));
    assert.ok(seenTitles.has("Tech Hack") || seenTitles.has("Draw 3 Tech abilities, pick 1"));

    // 3. NpcData schema & Tutor Mastery "__new__" flagging + Tutor Actions
    const tutorData = NpcData.migrateData({
      isTutor: true,
      tutorAbilities: ["Item.ab1"],
      tutorActions: ["doctor", "slice"],
    });
    assert.deepEqual(tutorData.tutorActions, ["doctor", "slice"]);
    const mergedNpc = mergeNpcPlayState(
      getNpcSystem({ system: { isTutor: true, tutorActions: ["doctor"] } }),
      { isTutor: true, tutorActions: ["doctor", "investigate"] },
    );
    assert.deepEqual(mergedNpc.tutorActions, ["doctor", "investigate"]);

    // Tutor Mastery card + applying "__new__" creates a "New Enhancement" ("Effect TBD") placeholder & posts GM chat notice
    const updatedEnhancements: Array<{ label: string; effect: string; unlocked: boolean }> = [];
    const ownedAb = {
      id: "abOwn1",
      name: "Blade Work",
      type: "ability",
      system: {
        category: "Combat",
        rarity: "common",
        forcePower: false,
        crewAbility: false,
        summary: "",
        enhancements: [{ label: "Riposte", effect: "+1d", unlocked: false }],
      },
      async update(payload: Record<string, unknown>) {
        const list = payload["system.enhancements"] as Array<{ label: string; effect: string; unlocked: boolean }>;
        if (Array.isArray(list)) {
          this.system.enhancements = list;
          updatedEnhancements.splice(0, updatedEnhancements.length, ...list);
        }
        return this;
      },
    };
    const pcMastery = {
      id: "pc-mastery",
      uuid: "Actor.pc-mastery",
      name: "Dax",
      type: "character",
      isOwner: true,
      items: makeMockItems([ownedAb]),
      system: {
        levelUp: { level: 2, xp: 0, pendingDraws: 1, triggers: [] },
        pendingEvents: [
          {
            id: "ev-mast",
            kind: "level-up",
            createdAt: 100,
            title: "Training with Master",
            description: "Pick one",
            options: [
              {
                id: "m-1",
                title: "Blade Work Mastery",
                description: "Choose enhancement",
                rewards: [
                  {
                    kind: "chooseAbilityEnhancement",
                    itemId: "abOwn1",
                    itemName: "Blade Work",
                    inputName: "enhancementChoice",
                    candidates: [{ enhancementIndex: 0, label: "Riposte", effect: "+1d" }],
                    allowCustomNew: true,
                  },
                  { kind: "addXp", amount: 6 },
                ],
              },
            ],
          },
        ],
      },
      async update(payload: Record<string, unknown>) {
        if ("system.levelUp.xp" in payload) this.system.levelUp.xp = Number(payload["system.levelUp.xp"]);
        if ("system.levelUp.pendingDraws" in payload) {
          this.system.levelUp.pendingDraws = Number(payload["system.levelUp.pendingDraws"]);
        }
        if ("system.pendingEvents" in payload) {
          this.system.pendingEvents = payload["system.pendingEvents"] as unknown[];
        }
        return this;
      },
    };
    const appliedNew = await applyEventOption(pcMastery as unknown as never, "ev-mast", "m-1", {
      enhancementChoice: "__new__",
    });
    assert.equal(appliedNew, true);
    assert.equal(pcMastery.system.levelUp.xp, 6);
    assert.equal(pcMastery.system.levelUp.pendingDraws, 0);
    assert.equal(updatedEnhancements.length, 2);
    assert.deepEqual(updatedEnhancements[1], {
      label: "New Enhancement",
      effect: "<p>Effect TBD</p>",
      unlocked: true,
    });
    assert.ok(chatPosts.some((msg) => msg.includes("Custom Enhancement Requested") && msg.includes("Blade Work")));
  } finally {
    g.ChatMessage = prevCreate;
  }
});

test("Wave 3: Integrated NPC generator, contact tag translation, portrait prompt builder, and Class drop contact generation", async () => {
  mockState.reset();
  const g = globalThis as Record<string, unknown>;
  const prevFetch = g.fetch;
  const prevActorCreate = (g.Actor as { create: unknown }).create;

  try {
    // 1. Load real generator data via node fs loader
    const gen = createNpcGenerator({
      basePath: "disjunctus/data/npc_generator",
      loader: async (relPath: string) => {
        const full = path.join("disjunctus/data/npc_generator", relPath);
        return JSON.parse(fs.readFileSync(full, "utf8"));
      },
    });

    const npcA = await gen.generateCharacter({ seed: "sw-test-42", species: "twilek", tags: ["imperial", "techie"] });
    const npcB = await gen.generateCharacter({ seed: "sw-test-42", species: "twilek", tags: ["imperial", "techie"] });
    assert.deepEqual(npcA, npcB);
    assert.equal(npcA.identity.species, "Twi'lek");
    assert.ok(npcA.name.first.length >= 2);
    assert.ok(npcA.identity.homeworld.length >= 2);

    // 2. Contact tag translation handles "droid", "core", and "outer_rim"
    const droidTr = translateContactTagsToGeneratorOverrides(["droid", "core"]);
    assert.equal(droidTr.overrides.species, "droid");
    assert.deepEqual(droidTr.overrides.tags, ["core_world"]);
    assert.equal(droidTr.overrides.supplementCanonicalTag, true);
    assert.deepEqual(droidTr.actorTags, ["droid", "core"]);

    const droidNpc = await gen.generateCharacter({ ...droidTr.overrides, seed: "sw-droid-7" });
    assert.equal(droidNpc.identity.species, "Droid");
    assert.equal(droidNpc.name.title, null);
    assert.ok(droidNpc.identity.tags.some((t) => t !== "core_world"));

    // 3. Portrait prompt & Actor payload creation
    const prompt = buildNpcPortraitPrompt(npcA);
    assert.ok(prompt.includes("Full-body standing character concept illustration"));
    assert.ok(prompt.includes("Twi'lek"));
    assert.ok(prompt.includes("lekku"));
    assert.ok(prompt.includes("light neutral gray background"));
    assert.equal(prompt.includes("ref_images"), false);

    const manualPrompt = buildPortraitPromptFromActorSnapshot({
      name: "Vorn",
      species: "Trandoshan",
      slug: "Bounty Hunter",
      tags: ["bounty_hunter"],
      descriptionText: "<p>Scarred scale hide</p>",
    });
    assert.ok(manualPrompt.includes("Trandoshan") && manualPrompt.includes("light neutral gray background"));

    const actorData = buildNpcActorCreateData(npcA, { isContact: true, grantObserver: true, extraTags: ["core"] });
    assert.equal(actorData.name, npcA.name.full);
    assert.equal(actorData.type, "npc");
    const npcSys = actorData.system as Record<string, unknown>;
    assert.equal(npcSys.description, "");
    assert.equal(npcSys.gender, npcA.identity.gender);
    assert.equal(npcSys.skinColor, npcA.appearance.skinOrCovering.color);
    assert.equal(npcSys.featureLabel, "Lekku");
    assert.ok(typeof npcSys.featureDesc === "string" && npcSys.featureDesc.length > 0);
    assert.ok((npcSys.contactTags as string[]).includes("core"));
    const livePrompt = buildLiveNpcPortraitPrompt({
      name: String(actorData.name),
      species: String(npcSys.species),
      slug: String(npcSys.slug),
      gender: String(npcSys.gender),
      homeworld: String(npcSys.homeworld),
      height: String(npcSys.height),
      skinLabel: String(npcSys.skinLabel),
      skinColor: String(npcSys.skinColor),
      featureLabel: String(npcSys.featureLabel),
      featureDesc: String(npcSys.featureDesc),
      eyeColor: String(npcSys.eyeColor),
      firstLook: String(npcSys.firstLook),
      demeanor: String(npcSys.demeanor),
      tags: npcSys.contactTags as string[],
    });
    assert.ok(livePrompt.includes("Twi'lek") && livePrompt.includes("lekku"));

    // 4. completeClassDropSetup generates fresh NPCs via system generator & links them onto PC
    g.fetch = async (url: string) => {
      const prefix = "systems/disjunctus/data/npc_generator/";
      const rel = url.startsWith(prefix) ? decodeURIComponent(url.slice(prefix.length)) : url;
      const full = path.join("disjunctus/data/npc_generator", rel);
      const raw = fs.readFileSync(full, "utf8");
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        json: async () => JSON.parse(raw),
      };
    };

    const createdNpcs: Array<Record<string, unknown>> = [];
    (g.Actor as { create: unknown }).create = async (payload: Record<string, unknown>) => {
      const idx = createdNpcs.length + 1;
      const created = {
        ...payload,
        id: `gen-npc-${idx}`,
        uuid: `Actor.gen-npc-${idx}`,
        sheet: { render: () => {} },
      };
      createdNpcs.push(created);
      return created;
    };

    const linkedContacts: string[] = [];
    const pcForClass = {
      id: "pc-class-gen",
      uuid: "Actor.pc-class-gen",
      name: "Bex",
      type: "character",
      isOwner: true,
      folder: null,
      items: makeMockItems([]),
      system: {
        forceSensitive: false,
        autoSortContacts: false,
        contacts: [] as Array<{ actorUuid: string; standing: number }>,
        attributes: getCharacterSystem({ system: {} }).attributes,
      },
      async update() {
        return this;
      },
      async createEmbeddedDocuments(_t: string, docs: unknown[]) {
        return docs;
      },
      async linkContact(uuid: string) {
        linkedContacts.push(uuid);
      },
    };
    const classItem = {
      id: "cls-scout",
      uuid: "Item.cls-scout",
      name: "Scout",
      type: "class",
      system: {
        actions: [],
        startingAbilities: [],
        startingItems: [],
        contactTags: ["outer_rim", "droid"],
        kits: [],
      },
      toObject() {
        return { name: this.name, type: this.type, system: { ...this.system } };
      },
    };

    await completeClassDropSetup(pcForClass as unknown as never, classItem as unknown as Item, null, null);
    assert.equal(createdNpcs.length, 2);
    assert.deepEqual(linkedContacts, ["Actor.gen-npc-1", "Actor.gen-npc-2"]);
    assert.ok(String((createdNpcs[0]!.system as { skinColor?: string }).skinColor ?? "").length > 0);
    assert.equal((createdNpcs[1]!.system as { species: string }).species, "Droid");

    // 5. GM-only guards on templates & directory button config
    const detailsTpl = fs.readFileSync("disjunctus/templates/character/details.hbs", "utf8");
    const genIdx = detailsTpl.indexOf('data-action="generateContact"');
    assert.ok(genIdx > 0 && detailsTpl.slice(0, genIdx).includes("isGM"));

    const contactTpl = fs.readFileSync("disjunctus/templates/contact-sheet.hbs", "utf8");
    assert.ok(
      contactTpl.includes('name="system.featureDesc"') &&
        contactTpl.includes('data-action="copyPortraitPrompt"'),
    );
  } finally {
    g.fetch = prevFetch;
    (g.Actor as { create: unknown }).create = prevActorCreate;
  }
});

test("TODO fixes batch: NPC slugs, Crew level-ups, Overindulge clearTempted, Actualize +3 Stress, Clock deleteOnComplete & Class Setup bold fine items", async () => {
  // 1. ClockData schema & migration for deleteOnComplete
  const migratedClk = ClockData.migrateData({
    completionEvent: { title: "Done", deleteSourceClock: true, options: [] },
  });
  assert.equal(migratedClk.deleteOnComplete, true);
  assert.equal(getClockSystem({ system: { deleteOnComplete: true } }).deleteOnComplete, true);

  // 2. NPC Generator builds lowercase Disjunctus indefinite-article slugs
  const gen = createNpcGenerator({
    basePath: "disjunctus/data/npc_generator",
    loader: async (relPath: string) =>
      JSON.parse(fs.readFileSync(path.join("disjunctus/data/npc_generator", relPath), "utf8")),
  });
  const npc = await gen.generateCharacter({ seed: "slug-test-7", species: "twilek", tags: ["criminal"] });
  assert.ok(/^(a|an) [a-z]/i.test(npc.identity.slug), `Expected 'a/an ...' slug, got: ${npc.identity.slug}`);
  const createPayload = buildNpcActorCreateData(npc, { isContact: true });
  assert.equal((createPayload.system as { slug: string }).slug, npc.identity.slug);

  const deterministicSlug = generateNpcSlug(
    {
      species: "Human",
      isDroid: true,
      homeworld: "Corellia",
      profession: "Analyst",
      descriptors: ["scarred"],
      demeanor: ["nervous"],
    },
    {
      seed: "det",
      next: () => 0.1,
      float: () => 0,
      int: (min) => min,
      chance: () => true,
      pick: (arr) => arr[0] ?? null,
      bellCurveInt: (min) => min,
      pickWeightedKey: () => null,
      pickWeighted: (arr) => arr[0] ?? null,
      pickUniqueWeighted: (arr) => [...arr.slice(0, 1)],
    },
  );
  assert.equal(deterministicSlug, "a nervous Corellia analyst droid");

  const vowelSlug = generateNpcSlug(
    {
      species: "Human",
      isDroid: false,
      homeworld: "Corellia",
      profession: "Smuggler",
      descriptors: [],
      demeanor: ["intense"],
    },
    {
      seed: "vow",
      next: () => 0.1,
      float: () => 0,
      int: (min) => min,
      chance: () => true,
      pick: (arr) => arr[0] ?? null,
      bellCurveInt: (min) => min,
      pickWeightedKey: () => null,
      pickWeighted: (arr) => arr[0] ?? null,
      pickUniqueWeighted: (arr) => [...arr.slice(0, 1)],
    },
  );
  assert.ok(vowelSlug.startsWith("an intense "), `Expected 'an intense ...', got: ${vowelSlug}`);

  // 3. [Category] Studies typo fix ("abilities", never "abilitys") & excludes General
  const abInput: LevelUpEngineInput = {
    actorUuid: "Actor.pc-ab",
    actorName: "Sora",
    forceSensitive: false,
    actualized: false,
    attributes: getCharacterSystem({ system: {} }).attributes,
    ownedItems: [
      {
        id: "own-gen",
        uuid: "Item.own-gen",
        type: "ability",
        name: "General Grit",
        category: "General",
        rarity: "common",
        forcePower: false,
        crewAbility: false,
        forceSkill: false,
        enhancements: [],
      },
    ],
    contacts: [],
    catalogAbilities: [
      {
        id: "cat-gen-1",
        uuid: "Item.cat-gen-1",
        name: "Another General",
        category: "General",
        rarity: "common",
        forcePower: false,
        crewAbility: false,
        summary: "",
        enhancements: [],
      },
      {
        id: "cat-com-1",
        uuid: "Item.cat-com-1",
        name: "Deadeye",
        category: "Combat",
        rarity: "common",
        forcePower: false,
        crewAbility: false,
        summary: "",
        enhancements: [],
      },
    ],
    catalogSkills: [],
    tutor: {
      uuid: "Actor.tut-1",
      name: "Vex",
      abilityRefs: ["Item.cat-com-1"],
      actionKeys: [],
    },
  };
  for (let i = 0; i < 20; i += 1) {
    let s = (i + 1) * 0.037;
    const rng = () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };
    const ev = generateLevelUpEvent({ ...abInput, tutor: null }, { id: `ab-${i}`, rng });
    for (const opt of ev.options) {
      assert.equal(opt.title.includes("General Studies"), false);
      assert.equal(opt.subtitle?.includes("General Studies") ?? false, false);
      assert.equal(opt.subtitle?.includes("abilitys") ?? false, false);
      assert.equal(opt.description.includes("abilitys"), false);
    }
  }
  const tutorEv = generateLevelUpEvent(abInput, { id: "tut-cat", rng: () => 0.01 });
  assert.ok(tutorEv.options.some((o) => o.title === "Deadeye" && o.subtitle === "Combat Lessons"));
  for (const o of tutorEv.options) {
    assert.equal(/\b(Common|Uncommon|Unusual|Rare|Mythic)\b/i.test(o.title), false);
    assert.equal(/\b(Common|Uncommon|Unusual|Rare|Mythic)\b/i.test(o.subtitle ?? ""), false);
  }

  const catDrawEv = generateCategoryDrawEvent(
    { ...abInput, tutor: null },
    { category: "Combat", forcePower: false, count: 1 },
    { id: "cat-draw-rarity", rng: () => 0.1 },
  );
  assert.equal(catDrawEv.options[0]?.title, "Deadeye");
  assert.equal(catDrawEv.options[0]?.subtitle, "Combat");

  // 4. Crew Level-Up Engine: Common hands + Mythic 3-Goody hand
  const crewInput: CrewLevelUpEngineInput = {
    crewUuid: "Actor.crew-lvl",
    crewName: "Nebula Hawks",
    ownedCrewAbilityNames: [],
    catalogCrewAbilities: [
      {
        id: "ca-1",
        uuid: "Item.ca-1",
        name: "Synchronized Fire",
        category: "Crew",
        rarity: "common",
        forcePower: false,
        crewAbility: true,
        summary: "Coordinated salvoes",
        enhancements: [],
      },
      {
        id: "ca-2",
        uuid: "Item.ca-2",
        name: "Smuggler's Instinct",
        category: "Crew",
        rarity: "rare",
        forcePower: false,
        crewAbility: true,
        summary: "Always an exit",
        enhancements: [],
      },
    ],
    lockedZoneUpgrades: [
      { zoneUuid: "Actor.z1", zoneName: "Nar Shaddaa", itemId: "zu1", itemName: "Safe House", summary: "Hidden bolt-hole" },
      { zoneUuid: "Actor.z2", zoneName: "Ord Mantell", itemId: "zu2", itemName: "Chop Shop", summary: "Ship repairs" },
    ],
  };

  assert.equal(isEligibleCrewDrawAbility({ crewAbility: true, rarity: "common" }), true);
  assert.equal(isEligibleCrewDrawAbility({ crewAbility: false, rarity: "common" }), false);
  assert.equal(isEligibleCrewDrawAbility({ crewAbility: true, rarity: "unique" }), false);

  let sawCommonCrewWithAuto = false;
  let sawCrewAbilityOption = false;
  for (let i = 0; i < 12; i += 1) {
    let calls = 0;
    const rng = () => ((calls++ === 0 ? i / 14 : (calls * 0.37) % 1));
    const ev = generateCrewLevelUpEvent(crewInput, { id: `clvl-${i}`, rng });
    assert.equal(ev.title, "Crew Level Up");
    assert.equal(ev.options.length, 3);
    const alwaysCount = ev.options.filter((o) => o.alwaysSelected).length;
    if (alwaysCount === 1) sawCommonCrewWithAuto = true;
    if (ev.options.some((o) => o.rewards.some((r) => r.kind === "addAbility" && r.crewAbility))) {
      sawCrewAbilityOption = true;
    }
  }
  assert.ok(sawCommonCrewWithAuto, "Crew common hands should have 1 alwaysSelected + 2 selectable");
  assert.ok(sawCrewAbilityOption, "Crew level-up should offer Crew Abilities when eligible abilities exist");

  const abilityOnlyCrewEv = generateCrewLevelUpEvent(
    { ...crewInput, lockedZoneUpgrades: [] },
    { id: "clvl-ab-only", rng: () => 0.05 },
  );
  assert.ok(
    abilityOnlyCrewEv.options.some((o) => o.rewards.some((r) => r.kind === "addAbility" && r.crewAbility)),
    "Crew with no locked zone upgrades should still draw Crew Ability hands",
  );
  const crewAbilityCard = abilityOnlyCrewEv.options.find((o) =>
    o.rewards.some((r) => r.kind === "addAbility" && r.crewAbility),
  );
  assert.ok(crewAbilityCard);
  assert.equal(crewAbilityCard.subtitle, "Ability");
  assert.equal(crewAbilityCard.badge, "Crew Ability");
  assert.equal(/\b(Common|Uncommon|Unusual|Rare|Mythic)\b/i.test(crewAbilityCard.title), false);
  assert.equal(/\b(Common|Uncommon|Unusual|Rare|Mythic)\b/i.test(crewAbilityCard.subtitle ?? ""), false);

  const mythicCrewEv = generateCrewLevelUpEvent(crewInput, {
    id: "clvl-mythic",
    rng: () => 0.99,
  });
  assert.equal(mythicCrewEv.options.length, 3);
  assert.equal(
    mythicCrewEv.options.every((o) => o.alwaysSelected === true),
    true,
    "Crew mythic hand should have 3 alwaysSelected Goody draws",
  );

  // 5. Overindulge clearTempted + ClassSetup bold fine items + Final Actualization +3 max Stress
  const overTempted = buildOverindulgeEventBlueprint({ actorName: "Kael", currentStress: 6, wasTempted: true });
  assert.equal(overTempted.gmOnly, true);
  assert.equal(overTempted.options[0]?.id, "random");
  const overCard = overTempted.options.find((o) => o.id === "loose-lips");
  assert.ok(overCard?.rewards.some((r) => r.kind === "clearTempted"));
  const skipCard = overTempted.options.find((o) => o.id === "skip-overindulge");
  assert.equal(skipCard?.rewards.some((r) => r.kind === "clearTempted"), false);

  const clsSetup = buildClassSetupEventBlueprint({
    classItemUuid: "Item.cls",
    classItemName: "Scoundrel",
    itemNamesByRef: { "Compendium.disjunctus.gear.Item.blaster1": "Heavy Blaster" },
    kits: [
      {
        name: "Brawler",
        actions: [{ action: "wreck", pips: 2 }],
        startingItems: [{ item: "Compendium.disjunctus.gear.Item.blaster1", fine: true }],
      },
    ],
    abilityChoices: [],
  });
  assert.ok(clsSetup.options[0]?.description.includes("<strong>Heavy Blaster</strong>"));
  assert.equal(clsSetup.options[0]?.description.includes("Fine Heavy Blaster"), false);
  assert.equal(clsSetup.options[0]?.description.includes("Compendium."), false);

  const pcAct = {
    id: "pc-act",
    uuid: "Actor.pc-act",
    name: "Kael",
    type: "character",
    isOwner: true,
    items: makeMockItems([]),
    system: {
      stress: { value: 3, max: 6 },
      tempted: true,
      actualized: false,
      levelUp: { level: 1, xp: 0, pendingDraws: 0, triggers: [] },
      pendingEvents: [
        {
          id: "ev-act",
          kind: "ad-hoc",
          createdAt: 100,
          title: "Final Actualization",
          description: "Ascend",
          options: [
            {
              id: "act-1",
              title: "Actualize",
              description: "Ascend",
              rewards: [{ kind: "actualize" }],
            },
          ],
        },
      ],
    },
    async update(payload: Record<string, unknown>) {
      if ("system.actualized" in payload) this.system.actualized = Boolean(payload["system.actualized"]);
      if ("system.tempted" in payload) this.system.tempted = Boolean(payload["system.tempted"]);
      if ("system.stress.max" in payload) this.system.stress.max = Number(payload["system.stress.max"]);
      if ("system.pendingEvents" in payload) this.system.pendingEvents = payload["system.pendingEvents"] as unknown[];
      return this;
    },
  };
  await applyEventOption(pcAct as unknown as never, "ev-act", "act-1");
  assert.equal(pcAct.system.actualized, true);
  assert.equal(pcAct.system.tempted, false);
  assert.equal(pcAct.system.stress.max, 9);
});

test("v0.1.2 features: addGear events, Observer tabs, fixed XP triggers, and Entanglements", async () => {
  // 1. addGear event normalization, summary, and application (normal & fine)
  const bp = normalizeEventBlueprint({
    title: "Loot Crate",
    description: "Pick gear",
    options: [
      {
        id: "g1",
        title: "Blaster Pistol",
        description: "Reliable sidearm",
        rewards: [
          {
            kind: "addGear",
            itemUuid: "Item.gear-1",
            itemName: "Blaster Pistol",
            fine: true,
            summary: "2 load sidearm",
          },
        ],
      },
    ],
  });
  const gearRew = bp?.options[0]?.rewards[0];
  assert.equal(gearRew?.kind, "addGear");
  assert.equal(
    describeEventReward(gearRew!),
    "Gain Gear: Blaster Pistol (Fine)",
  );

  const createdItems: unknown[] = [];
  const pcGear = {
    id: "pc-gear",
    uuid: "Actor.pc-gear",
    name: "Kael",
    type: "character",
    isOwner: true,
    items: makeMockItems([]),
    system: {
      levelUp: { level: 1, xp: 0, pendingDraws: 0, triggers: [] },
      pendingEvents: [
        {
          id: "ev-gear",
          kind: "ad-hoc",
          createdAt: 100,
          title: "Loot",
          description: "Pick",
          options: bp!.options,
        },
      ],
    },
    async update(payload: Record<string, unknown>) {
      if ("system.pendingEvents" in payload) {
        this.system.pendingEvents = payload["system.pendingEvents"] as unknown[];
      }
      return this;
    },
    async createEmbeddedDocuments(_type: string, docs: unknown[]) {
      createdItems.push(...docs);
      return docs;
    },
  };
  const gearOutcome = await applyEventOption(pcGear as unknown as never, "ev-gear", "g1");
  assert.equal(gearOutcome, true);
  assert.equal(createdItems.length, 1);
  assert.deepEqual((createdItems[0] as { system?: { fine?: boolean } }).system?.fine, true);

  // 2. Observer tabs use <a> links instead of <button> so DocumentSheetV2 never disables them
  const tabsTpl = fs.readFileSync("disjunctus/templates/partials/sheet-tabs.hbs", "utf8");
  assert.ok(tabsTpl.includes('<a role="tab"'), "sheet-tabs.hbs should render <a role=\"tab\">");
  assert.equal(tabsTpl.includes("<button"), false, "sheet-tabs.hbs must not use <button> elements");

  const crewZonesTpl = fs.readFileSync("disjunctus/templates/crew/zones.hbs", "utf8");
  assert.ok(crewZonesTpl.includes('<a\n          role="tab"') || crewZonesTpl.includes('role="tab"'));
  assert.equal(/<button[^>]*data-action="selectZoneTab"/.test(crewZonesTpl), false);

  // 3. Character & Crew XP Triggers
  assert.equal(formatCharacterNatureTrigger(["deception", "mayhem"]), "You embodied deception or mayhem");
  assert.equal(formatCharacterNatureTrigger(["understanding"]), "You embodied understanding");
  assert.equal(formatCharacterNatureTrigger([]), "You embodied [nature 1] or [nature 2]");

  const charTriggers = resolveCharacterXpTriggers(
    [{ label: "Old stale label", events: ["Tricked the Moff"] }, { label: "Old 2", events: [] }],
    ["deception", "mayhem"],
  );
  assert.deepEqual(
    charTriggers.map((t) => t.label),
    [
      "You embodied deception or mayhem",
      "You expressed your beliefs, heritage, or background",
      "You struggled because of your ambitions or vice",
    ],
  );
  assert.deepEqual(charTriggers[0]?.events, ["Tricked the Moff"]);

  const crewTriggers = resolveCrewXpTriggers([
    { label: "Execute a successful mission.", events: ["Kessel run"] },
  ]);
  assert.deepEqual(
    crewTriggers.map((t) => t.label),
    [
      "You executed a successful mission",
      "You contended with challenges above your current station",
      "You bolstered your crew's reputation, or developed a new one",
      "You expressed the goals, drives, inner conflict, or nature of the crew",
    ],
  );
  assert.deepEqual(crewTriggers[0]?.events, ["Kessel run"]);

  // 4. Entanglements pure rules, secrecy clause, & Dark Calls to You updates
  assert.equal(computeStormtrooperSeverity(2, 5), 2);
  assert.equal(computeStormtrooperSeverity(2, 8), 3);
  assert.equal(computeStormtrooperSeverity(4, 8), 5);
  assert.equal(computeStormtrooperSeverity(5, 8), 5);

  const exactPicked = resolveEntanglementChoice({ category: "authorities", entanglementId: "flipped" });
  // Mismatched entanglementId falls back to random within chosen category
  assert.equal(exactPicked.category, "authorities");
  const stormPicked = resolveEntanglementChoice({
    category: "authorities",
    entanglementId: "stormtroopers",
  });
  assert.equal(stormPicked.name, "Stormtroopers");
  const stormHtml = formatEntanglementHtml({
    entanglement: stormPicked,
    crewInfamy: 2,
    zoneHeat: 8,
    hasActualizedMember: false,
  });
  assert.ok(stormHtml.includes("Severity 3"));
  assert.ok(stormHtml.includes('<li class="entanglement-tier--active"><strong>3.</strong>'));

  const darkCalls = resolveEntanglementChoice({ category: "force", entanglementId: "dark-calls" });
  const hiddenHtml = formatEntanglementHtml({
    entanglement: darkCalls,
    crewInfamy: 1,
    zoneHeat: 6,
    hasActualizedMember: false,
  });
  assert.equal(hiddenHtml.includes("Fully Actualized"), false);
  const revealedHtml = formatEntanglementHtml({
    entanglement: darkCalls,
    crewInfamy: 1,
    zoneHeat: 6,
    hasActualizedMember: true,
  });
  assert.ok(revealedHtml.includes("Fully Actualized characters instead set their stress to <strong>6</strong>"));

  const updates = computeDarkCallsToYouUpdates([
    { uuid: "Actor.a", name: "Fresh", stress: 2, maxStress: 6, tempted: false, actualized: false },
    { uuid: "Actor.b", name: "TemptedOne", stress: 5, maxStress: 6, tempted: true, actualized: false },
    { uuid: "Actor.c", name: "MasterLow", stress: 3, maxStress: 9, tempted: false, actualized: true },
    { uuid: "Actor.d", name: "MasterHigh", stress: 8, maxStress: 9, tempted: false, actualized: true },
  ]);
  assert.deepEqual(
    updates.map((u) => ({ name: u.name, s: u.nextStress, t: u.nextTempted })),
    [
      { name: "Fresh", s: 6, t: true },
      { name: "TemptedOne", s: 1, t: true },
      { name: "MasterLow", s: 6, t: false },
      { name: "MasterHigh", s: 8, t: false },
    ],
  );
});

test("tokens: clock dimensions & vector layout, relation-based dispositions, syncAllActorTokens, and adjustSelectedClocks", async () => {
  // 1. Clock grid dimensions (4 clocks = 2x2)
  assert.deepEqual(computeClockTokenDimensions("clock", 1), { width: 1, height: 1 });
  assert.deepEqual(computeClockTokenDimensions("clock", 2), { width: 2, height: 1 });
  assert.deepEqual(computeClockTokenDimensions("clock", 3), { width: 2, height: 2 });
  assert.deepEqual(computeClockTokenDimensions("clock", 4), { width: 2, height: 2 });
  assert.deepEqual(computeClockTokenDimensions("track", 1), { width: 2, height: 1 });
  assert.deepEqual(computeClockTokenDimensions("track", 4), { width: 2, height: 2 });

  // 2. Clock canvas vector geometry & wedge polygon generation
  const fourClockLayout = computeClockTokenLayout(200, 200, {
    value: 9,
    max: 4,
    count: 4,
    type: "clock",
    category: "mission-bad",
  });
  assert.equal(fourClockLayout.kind, "clock");
  if (fourClockLayout.kind === "clock") {
    assert.equal(fourClockLayout.circles.length, 4);
    assert.deepEqual(
      fourClockLayout.circles.map((c) => c.filled),
      [4, 4, 1, 0],
    );
  }
  const trackLayout = computeClockTokenLayout(200, 200, {
    value: 5,
    max: 4,
    count: 3,
    type: "track",
    category: "project",
  });
  assert.equal(trackLayout.kind, "track");
  if (trackLayout.kind === "track") {
    assert.equal(trackLayout.rows.length, 3);
    assert.equal(trackLayout.rows[0]?.filter((s) => s.filled).length, 4);
    assert.equal(trackLayout.rows[1]?.filter((s) => s.filled).length, 1);
    assert.equal(trackLayout.rows[2]?.filter((s) => s.filled).length, 0);
  }
  const wedgePts = buildWedgePolygonPoints(50, 50, 40, 0, 4);
  assert.equal(wedgePts[0], 50);
  assert.equal(wedgePts[1], 50);
  assert.ok(wedgePts.length >= 12);

  // 3. Clock dispositions by category
  assert.equal(computeClockTokenDisposition("mission-good"), TOKEN_DISPOSITION_FRIENDLY);
  assert.equal(computeClockTokenDisposition("project"), TOKEN_DISPOSITION_FRIENDLY);
  assert.equal(computeClockTokenDisposition("supply"), TOKEN_DISPOSITION_FRIENDLY);
  assert.equal(computeClockTokenDisposition("mission-bad"), TOKEN_DISPOSITION_HOSTILE);
  assert.equal(computeClockTokenDisposition("mission-other"), TOKEN_DISPOSITION_NEUTRAL);
  assert.equal(computeClockTokenDisposition("faction"), TOKEN_DISPOSITION_NEUTRAL);
  assert.equal(computeClockTokenDisposition("npc"), TOKEN_DISPOSITION_NEUTRAL);
  assert.equal(computeClockTokenDisposition("other"), TOKEN_DISPOSITION_NEUTRAL);

  // 4. Actor dispositions: PCs, Contacts (+/-1), Factions (+/-3), Faction members, & precedence
  const world = {
    characters: [
      {
        id: "pc1",
        uuid: "Actor.pc1",
        type: "character",
        contacts: [
          { actorUuid: "Actor.npcGood", standing: 1 as const },
          { actorUuid: "Actor.npcBad", standing: -1 as const },
          { actorUuid: "Actor.npcMixed", standing: 1 as const },
          { actorUuid: "Actor.npcOverride", standing: 1 as const },
        ],
      },
      {
        id: "pc2",
        uuid: "Actor.pc2",
        type: "character",
        contacts: [{ actorUuid: "Actor.npcMixed", standing: -1 as const }],
      },
    ],
    crews: [
      {
        id: "crew1",
        uuid: "Actor.crew1",
        type: "crew",
        relations: [
          { actorUuid: "Actor.facAllied", status: 3 },
          { actorUuid: "Actor.facWar", status: -3 },
          { actorUuid: "Actor.facWarm", status: 2 },
        ],
      },
    ],
    factions: [
      { id: "facAllied", uuid: "Actor.facAllied", type: "faction", relations: [] },
      { id: "facWar", uuid: "Actor.facWar", type: "faction", relations: [] },
      { id: "facWarm", uuid: "Actor.facWarm", type: "faction", relations: [] },
    ],
  };

  assert.equal(computeActorTokenDisposition(world.characters[0]!, world), TOKEN_DISPOSITION_FRIENDLY);
  assert.equal(computeActorTokenDisposition(world.crews[0]!, world), TOKEN_DISPOSITION_NEUTRAL);
  assert.equal(computeActorTokenDisposition(world.factions[0]!, world), TOKEN_DISPOSITION_FRIENDLY);
  assert.equal(computeActorTokenDisposition(world.factions[1]!, world), TOKEN_DISPOSITION_HOSTILE);
  assert.equal(computeActorTokenDisposition(world.factions[2]!, world), TOKEN_DISPOSITION_NEUTRAL);
  assert.equal(
    computeActorTokenDisposition({ id: "npcGood", uuid: "Actor.npcGood", type: "npc" }, world),
    TOKEN_DISPOSITION_FRIENDLY,
  );
  assert.equal(
    computeActorTokenDisposition({ id: "npcBad", uuid: "Actor.npcBad", type: "npc" }, world),
    TOKEN_DISPOSITION_HOSTILE,
  );
  assert.equal(
    computeActorTokenDisposition({ id: "npcMixed", uuid: "Actor.npcMixed", type: "npc" }, world),
    TOKEN_DISPOSITION_NEUTRAL,
  );
  assert.equal(
    computeActorTokenDisposition(
      { id: "npcFacAlly", uuid: "Actor.npcFacAlly", type: "npc", factionUuid: "Actor.facAllied" },
      world,
    ),
    TOKEN_DISPOSITION_FRIENDLY,
  );
  assert.equal(
    computeActorTokenDisposition(
      { id: "npcFacHostile", uuid: "Actor.npcFacHostile", type: "npc", factionUuid: "Actor.facWar" },
      world,
    ),
    TOKEN_DISPOSITION_HOSTILE,
  );
  // Direct PC contact standing overrides Faction hostility
  assert.equal(
    computeActorTokenDisposition(
      { id: "npcOverride", uuid: "Actor.npcOverride", type: "npc", factionUuid: "Actor.facWar" },
      world,
    ),
    TOKEN_DISPOSITION_FRIENDLY,
  );

  // 5. syncAllActorTokens updates prototypeToken & scene tokens and is idempotent
  const makeSyncActor = (
    id: string,
    type: string,
    system: Record<string, unknown>,
    proto: Record<string, unknown>,
  ) => {
    const doc = {
      id,
      uuid: `Actor.${id}`,
      name: id,
      type,
      system,
      prototypeToken: { ...proto },
      updateCalls: 0,
      async update(payload: Record<string, unknown>) {
        doc.updateCalls += 1;
        for (const [k, v] of Object.entries(payload)) {
          if (k.startsWith("prototypeToken.")) {
            doc.prototypeToken[k.slice("prototypeToken.".length)] = v;
          } else if (k === "system.value") {
            doc.system.value = v;
          }
        }
        return doc;
      },
    };
    return doc;
  };

  const clk4 = makeSyncActor(
    "clk4",
    "clock",
    { value: 2, max: 4, count: 4, type: "clock", category: "mission-bad", completionTriggered: false, completionEvent: null },
    { actorLink: false, displayName: 0, width: 1, height: 1, disposition: 0 },
  );
  const npcAlly = makeSyncActor(
    "npcSyncAlly",
    "npc",
    { factionUuid: "Actor.facAllied" },
    { actorLink: false, disposition: 0 },
  );
  const facSync = makeSyncActor(
    "facAllied",
    "faction",
    { relations: [] },
    { disposition: 0 },
  );
  const crewSync = makeSyncActor(
    "crewSync",
    "crew",
    { relations: [{ actorUuid: "Actor.facAllied", status: 3 }] },
    { disposition: 0 },
  );
  const clkTok = {
    id: "tok-clk",
    actorId: "clk4",
    actorLink: false,
    displayName: 0,
    width: 1,
    height: 1,
    disposition: 0,
    updateCalls: 0,
    async update(payload: Record<string, unknown>) {
      clkTok.updateCalls += 1;
      Object.assign(clkTok, payload);
      return clkTok;
    },
  };
  mockState.actorStore.push(clk4, npcAlly, facSync, crewSync);
  mockState.sceneStore.push({ id: "sc-tok", tokens: { contents: [clkTok as never] } });

  const firstPassUpdates = await syncAllActorTokens();
  assert.equal(firstPassUpdates, 5); // clk4 proto, clkTok scene token, npcAlly proto, facSync proto, crewSync proto (actorLink)
  assert.equal(clk4.prototypeToken.name, "clk4");
  assert.equal(clk4.prototypeToken.width, 2);
  assert.equal(clk4.prototypeToken.height, 2);
  assert.equal(clk4.prototypeToken.displayName, TOKEN_DISPLAY_NAME_NONE);
  assert.equal(clk4.prototypeToken.disposition, TOKEN_DISPOSITION_HOSTILE);
  assert.equal(clkTok.name, "clk4");
  assert.equal(clkTok.width, 2);
  assert.equal(clkTok.height, 2);
  assert.equal(clkTok.actorLink, true);
  assert.equal(clkTok.displayName, TOKEN_DISPLAY_NAME_NONE);
  assert.equal(clkTok.disposition, TOKEN_DISPOSITION_HOSTILE);
  assert.equal(npcAlly.prototypeToken.disposition, TOKEN_DISPOSITION_FRIENDLY);
  assert.equal(facSync.prototypeToken.disposition, TOKEN_DISPOSITION_FRIENDLY);

  const secondPassUpdates = await syncAllActorTokens();
  assert.equal(secondPassUpdates, 0);

  // Renaming a linked clock propagates immediately to prototypeToken.name & placed token.name
  clk4.name = "Imperial Patrol";
  const renameUpdates = await syncAllActorTokens();
  assert.equal(renameUpdates, 2);
  assert.equal(clk4.prototypeToken.name, "Imperial Patrol");
  assert.equal(clkTok.name, "Imperial Patrol");

  // 6. adjustSelectedClocks macro helper increments & decrements unique selected clock tokens
  const g = globalThis as { canvas?: unknown };
  const prevCanvas = g.canvas;
  try {
    g.canvas = { tokens: { controlled: [] } };
    const zeroCount = await adjustSelectedClocks(1);
    assert.equal(zeroCount, 0);
    assert.ok(mockState.warnMessages.some((m) => m.includes("Select one or more Clock tokens")));

    g.canvas = {
      tokens: {
        controlled: [
          { actor: clk4 },
          { actor: clk4 }, // duplicate selection of same world Clock only ticks once
          { actor: npcAlly }, // non-clock token ignored
        ],
      },
    };
    const incCount = await adjustSelectedClocks(1);
    assert.equal(incCount, 1);
    assert.equal(clk4.system.value, 3);

    const decCount = await adjustSelectedClocks(-2);
    assert.equal(decCount, 1);
    assert.equal(clk4.system.value, 1);

    // 7. PC Status Card logic: SVG omission, layout expansion, harm tallies, & HUD/macro toggles
    assert.equal(resolveStatusCardPortraitSrc("icons/svg/mystery-man.svg", "icons/svg/cowled.svg"), null);
    assert.equal(resolveStatusCardPortraitSrc("worlds/custom/avatar.svg?v=1", ""), null);
    assert.equal(
      resolveStatusCardPortraitSrc("icons/svg/mystery-man.svg", "worlds/custom/kael.webp"),
      "worlds/custom/kael.webp",
    );
    assert.equal(
      resolveStatusCardPortraitSrc("worlds/custom/kael-token.png", "worlds/custom/kael.webp"),
      "worlds/custom/kael-token.png",
    );

    const snapNoPortrait = buildStatusCardSnapshot(
      {
        name: "Kael",
        img: "icons/svg/mystery-man.svg",
        system: {
          stress: { value: 4, max: 6 },
          tempted: true,
          actualized: false,
          trauma: { conditions: ["Haunted"], max: 4 },
          harm: {
            entries: [
              { level: 2, toughedOut: false },
              { level: 1, toughedOut: false },
              { level: 1, toughedOut: false },
              { level: 3, toughedOut: true }, // toughed-out harm is excluded
            ],
          },
        },
      },
      "icons/svg/mystery-man.svg",
    );
    assert.equal(snapNoPortrait.portraitSrc, null);
    assert.deepEqual(snapNoPortrait.harmCounts, { l1: 2, l2: 1, l3: 0, l4: 0 });

    const snapWithPortrait = buildStatusCardSnapshot(
      {
        name: "Mara",
        img: "worlds/custom/mara.webp",
        system: {
          stress: { value: 7, max: 9 },
          tempted: false,
          actualized: true,
          trauma: { conditions: ["Cold", "Obsessed"], max: 4 },
          harm: { entries: [] },
        },
      },
      null,
    );
    assert.equal(snapWithPortrait.portraitSrc, "worlds/custom/mara.webp");

    const layoutNoImg = computeStatusCardLayout(600, 100, snapNoPortrait);
    const layoutWithImg = computeStatusCardLayout(600, 100, snapWithPortrait);
    const layoutSmall = computeStatusCardLayout(300, 50, snapWithPortrait);
    assert.equal(STATUS_CARD_WIDTH, 6);
    assert.equal(STATUS_CARD_HEIGHT, 1);
    assert.ok(STATUS_CARD_DISPLAY_FONT.includes("Bruno Ace SC"));
    assert.equal(STATUS_CARD_THEME.text, 0xdef4f8);
    assert.equal(STATUS_CARD_THEME.textMuted, 0xa8d8e6);
    assert.equal(layoutNoImg.portraitRect, null);
    assert.ok(layoutWithImg.portraitRect !== null);
    assert.ok(
      (layoutWithImg.portraitRect?.size ?? 0) >= 85,
      "Portrait occupies the bulk of the left side of a 600×100 card",
    );
    assert.ok(
      (layoutSmall.portraitRect?.size ?? 0) >= 42,
      "Portrait occupies the bulk of the left side of a smaller 300×50 card",
    );
    assert.ok(layoutWithImg.nameFontSize >= 32);
    assert.ok(layoutSmall.nameFontSize >= 16);
    assert.ok(layoutWithImg.stressRow.labelFontSize >= 20);
    assert.ok(layoutSmall.stressRow.labelFontSize >= 10);
    assert.equal(layoutWithImg.stressRow.labelY, layoutWithImg.traumaRow.labelY);
    assert.ok(layoutWithImg.traumaRow.labelX > layoutWithImg.stressRow.labelX);
    assert.ok(layoutWithImg.stressRow.labelY > layoutWithImg.nameY);
    assert.equal(layoutWithImg.harmRow.labelY, layoutWithImg.nameY);
    assert.ok(layoutWithImg.harmRow.labelX > layoutWithImg.nameX);
    assert.ok(
      layoutNoImg.nameX < layoutWithImg.nameX,
      "Without a portrait, the top title shifts left to use full card width",
    );
    assert.ok(
      layoutNoImg.stressRow.labelX < layoutWithImg.stressRow.labelX,
      "Without a portrait, rows expand left to use full card width",
    );
    assert.equal(layoutNoImg.stressRow.boxes.length, 6);
    assert.equal(layoutNoImg.stressRow.boxes.filter((b) => b.filled).length, 4);
    assert.ok(
      (layoutNoImg.stressRow.boxes[0]?.height ?? 0) > (layoutNoImg.stressRow.boxes[0]?.width ?? 0),
      "Stress pips use sheet-style tall vertical proportions",
    );
    assert.equal(layoutNoImg.stressRow.filledColor, STATUS_CARD_THEME.force);
    assert.equal(layoutNoImg.stressRow.unfilledFillColor, STATUS_CARD_THEME.bg);
    assert.equal(layoutNoImg.stressRow.unfilledBorderColor, STATUS_CARD_THEME.stress);
    assert.equal(layoutNoImg.stressRow.unfilledGlow, true);

    assert.equal(layoutWithImg.stressRow.boxes.length, 9);
    assert.equal(layoutWithImg.stressRow.filledColor, STATUS_CARD_THEME.stress);
    assert.equal(layoutWithImg.stressRow.unfilledGlow, false);

    assert.equal(layoutWithImg.traumaRow.boxes.filter((b) => b.filled).length, 2);
    assert.ok(
      (layoutWithImg.traumaRow.boxes[0]?.height ?? 0) > (layoutWithImg.traumaRow.boxes[0]?.width ?? 0),
      "Trauma pips use sheet-style tall vertical proportions",
    );
    assert.equal(layoutWithImg.traumaRow.filledColor, STATUS_CARD_THEME.stress);
    assert.equal(layoutWithImg.traumaRow.unfilledFillColor, STATUS_CARD_THEME.bg);
    assert.equal(layoutWithImg.traumaRow.unfilledBorderColor, STATUS_CARD_THEME.stress);

    assert.equal(layoutNoImg.harmRow.isEmpty, false);
    assert.equal(layoutNoImg.harmRow.groups[0]?.label, "L2");
    assert.equal(layoutNoImg.harmRow.groups[0]?.labelColor, STATUS_CARD_THEME.stress);
    assert.equal(layoutNoImg.harmRow.groups[0]?.tallyColor, STATUS_CARD_THEME.accent);
    assert.equal(layoutNoImg.harmRow.groups[0]?.tallies.length, 1);
    assert.equal(layoutNoImg.harmRow.groups[1]?.label, "L1");
    assert.equal(layoutNoImg.harmRow.groups[1]?.labelColor, STATUS_CARD_THEME.stress);
    assert.equal(layoutNoImg.harmRow.groups[1]?.tallyColor, STATUS_CARD_THEME.textMuted);
    assert.equal(layoutNoImg.harmRow.groups[1]?.tallies.length, 2);
    assert.equal(layoutWithImg.harmRow.isEmpty, true);

    const pcTokDoc = {
      id: "tok-pc-card",
      actorId: "pc-card",
      actorLink: false,
      displayName: TOKEN_DISPLAY_NAME_OWNER_HOVER,
      width: 1,
      height: 1,
      disposition: 0,
      flags: {} as Record<string, unknown>,
      async update(payload: Record<string, unknown>) {
        for (const [k, v] of Object.entries(payload)) {
          if (k.startsWith("flags.disjunctus.")) {
            const key = k.slice("flags.disjunctus.".length);
            const cur = (pcTokDoc.flags.disjunctus as Record<string, unknown> | undefined) ?? {};
            pcTokDoc.flags.disjunctus = { ...cur, [key]: v };
          } else {
            (pcTokDoc as Record<string, unknown>)[k] = v;
          }
        }
        return pcTokDoc as never;
      },
    };
    const enabledState = await toggleTokenStatusCard(pcTokDoc as never);
    assert.equal(enabledState, true);
    assert.equal(isTokenStatusCard(pcTokDoc), true);
    assert.equal(pcTokDoc.width, 6);
    assert.equal(pcTokDoc.height, 2);
    assert.equal(pcTokDoc.displayName, TOKEN_DISPLAY_NAME_NONE);
    assert.equal(pcTokDoc.disposition, TOKEN_DISPOSITION_FRIENDLY);

    g.canvas = {
      tokens: {
        controlled: [
          { actor: { id: "pc-card", type: "character" }, document: pcTokDoc },
          { actor: clk4, document: { id: "tok-clk" } },
        ],
      },
    };
    const toggledCount = await toggleStatusCardTokens();
    assert.equal(toggledCount, 1);
    assert.equal(isTokenStatusCard(pcTokDoc), false);
    assert.equal(pcTokDoc.width, 1);
    assert.equal(pcTokDoc.height, 1);
    assert.equal(pcTokDoc.displayName, TOKEN_DISPLAY_NAME_OWNER_HOVER);

    // 8. Multi-type Status Cards (NPC, Faction, Zone) & default-on placement patches
    assert.equal(supportsStatusCard("character"), true);
    assert.equal(supportsStatusCard("npc"), true);
    assert.equal(supportsStatusCard("crew"), true);
    assert.equal(supportsStatusCard("faction"), true);
    assert.equal(supportsStatusCard("zone"), true);
    assert.equal(supportsStatusCard("clock"), false);

    assert.deepEqual(getDefaultStatusCardCreatePatch("npc", undefined, true), {
      "prototypeToken.flags.disjunctus.statusCard": true,
      "prototypeToken.flags.disjunctus.cardMode": "default",
      "prototypeToken.width": 5,
      "prototypeToken.height": 1,
      "prototypeToken.displayName": TOKEN_DISPLAY_NAME_NONE,
    });
    assert.deepEqual(getDefaultStatusCardCreatePatch("zone", {}, false), {
      "flags.disjunctus.statusCard": true,
      "flags.disjunctus.cardMode": "default",
      width: 5,
      height: 1,
      displayName: TOKEN_DISPLAY_NAME_NONE,
    });
    assert.equal(getDefaultStatusCardCreatePatch("npc", { disjunctus: { statusCard: true } }, false), null);
    assert.equal(getDefaultStatusCardCreatePatch("npc", { disjunctus: { statusCard: false } }, false), null);
    assert.equal(getDefaultStatusCardCreatePatch("clock", undefined, false), null);

    // NPC best standing out of all PCs and Crews
    assert.equal(
      resolveNpcBestStanding({ id: "n1", uuid: "Actor.n1" }, [
        [{ actorUuid: "Actor.other", standing: 1 }],
      ]),
      0,
    );
    assert.equal(
      resolveNpcBestStanding({ id: "n1", uuid: "Actor.n1" }, [
        [{ actorUuid: "Actor.n1", standing: -1 }],
        [{ actorUuid: "Actor.n1", standing: 1 }],
      ]),
      1,
    );
    assert.equal(
      resolveNpcBestStanding({ id: "n1", uuid: "Actor.n1" }, [
        [{ actorUuid: "Actor.n1", standing: -1 }],
        [{ actorUuid: "Actor.n1", standing: 0 }],
      ]),
      0,
    );
    assert.equal(
      resolveNpcBestStanding({ id: "n1", uuid: "Actor.n1" }, [
        [{ actorUuid: "Actor.n1", standing: -1 }],
      ]),
      -1,
    );

    const cardWorld = {
      characters: [
        { id: "c1", uuid: "Actor.c1", contacts: [{ actorUuid: "Actor.nReg", standing: -1 as const }] },
        { id: "c2", uuid: "Actor.c2", contacts: [{ actorUuid: "Actor.nReg", standing: 1 as const }] },
      ],
      crews: [
        {
          id: "cr1",
          uuid: "Actor.cr1",
          contacts: [
            { actorUuid: "Actor.nBad", standing: -1 as const },
            { actorUuid: "Actor.nCoh", standing: 0 as const },
          ],
          relations: [{ actorUuid: "Actor.fCard", status: 2 }],
        },
      ],
      factions: [
        { id: "fCard", uuid: "Actor.fCard", name: "Crimson Dawn" },
        { id: "fParent", uuid: "Actor.fParent", name: "Black Sun Syndicate" },
      ],
    };

    const npcRegularSnap = buildNpcStatusCardSnapshot(
      {
        id: "nReg",
        uuid: "Actor.nReg",
        name: "Serra",
        img: "worlds/custom/serra.webp",
        system: {
          factionUuid: "Actor.fCard",
          factionRole: "Enforcer",
          species: "Togruta",
          slug: "Smuggler's Fixer",
          isCohort: false,
        },
      },
      cardWorld,
    );
    assert.equal(npcRegularSnap.standing, 1);
    assert.equal(npcRegularSnap.factionName, "Crimson Dawn");
    const npcRegularLayout = computeNpcStatusCardLayout(600, 100, npcRegularSnap);
    assert.ok(npcRegularLayout.portraitRect !== null);
    assert.equal(npcRegularLayout.standingTriangle?.color, STATUS_CARD_THEME.good);
    assert.ok(npcRegularLayout.nameX > npcRegularLayout.portraitRect!.x + npcRegularLayout.portraitRect!.size + 10);
    assert.equal(npcRegularLayout.topRightText?.text, "Crimson Dawn (Enforcer)");
    assert.equal(npcRegularLayout.subtitleText?.text, "Togruta  •  Smuggler's Fixer");
    assert.equal(npcRegularLayout.cohortHarmRow, null);

    const npcCohortSnap = buildNpcStatusCardSnapshot(
      {
        id: "nCoh",
        uuid: "Actor.nCoh",
        name: "R4-T8",
        img: "worlds/custom/r4.webp",
        system: {
          factionUuid: "Actor.fCard",
          factionRole: "",
          species: "Astromech",
          slug: "",
          isCohort: true,
          cohortHarm: 1,
          cohortArmor: true,
        },
      },
      cardWorld,
    );
    assert.equal(npcCohortSnap.standing, 0);
    const npcCohortLayout = computeNpcStatusCardLayout(600, 100, npcCohortSnap);
    assert.equal(npcCohortLayout.standingTriangle, null);
    assert.equal(npcCohortLayout.topRightText, null);
    assert.equal(npcCohortLayout.cohortHarmRow?.boxes.length, 2);
    assert.equal(npcCohortLayout.cohortHarmRow?.boxes.filter((b) => b.filled).length, 1);
    assert.equal(npcCohortLayout.cohortArmorRow?.boxes.length, 1);
    assert.equal(npcCohortLayout.cohortArmorRow?.boxes[0]?.filled, true);
    assert.equal(npcCohortLayout.subtitleText?.text, "Crimson Dawn  •  Astromech");

    const npcSparseSnap = buildNpcStatusCardSnapshot(
      {
        id: "nBad",
        uuid: "Actor.nBad",
        name: "Bounty Hunter",
        img: "icons/svg/mystery-man.svg",
        system: { factionName: "", factionRole: "", species: "", slug: "", isCohort: false },
      },
      cardWorld,
    );
    const npcSparseLayout = computeNpcStatusCardLayout(600, 100, npcSparseSnap);
    assert.equal(npcSparseLayout.portraitRect, null);
    assert.equal(npcSparseLayout.standingTriangle?.color, STATUS_CARD_THEME.stress);
    assert.equal(npcSparseLayout.topRightText, null);
    assert.equal(npcSparseLayout.subtitleText, null);
    assert.equal(npcSparseLayout.nameY, 50, "Name centers vertically when NPC has no subtitle");

    // Faction card layout & empty field omission
    assert.equal(resolveFactionCrewStatus({ id: "fCard", uuid: "Actor.fCard" }, [], cardWorld.crews), 2);
    const facSnap = buildFactionStatusCardSnapshot(
      {
        id: "fCard",
        uuid: "Actor.fCard",
        name: "Crimson Dawn",
        img: "icons/svg/combat.svg",
        system: {
          tier: 4,
          category: "criminal",
          parentUuid: "Actor.fParent",
          slug: "Syndicate",
          relations: [],
        },
      },
      cardWorld,
    );
    const facLayout = computeFactionStatusCardLayout(600, 100, facSnap);
    assert.equal(facLayout.portraitRect, null);
    assert.equal(facLayout.tierText.text, "TIER IV");
    assert.equal(facLayout.statusText?.text, "+2");
    assert.equal(facLayout.statusText?.color, STATUS_CARD_THEME.good);
    assert.equal(facLayout.subtitleText?.text, "Criminal  •  Black Sun Syndicate  •  Syndicate");

    const facEmptySnap = buildFactionStatusCardSnapshot(
      {
        id: "fPlain",
        uuid: "Actor.fPlain",
        name: "Miners Guild",
        system: { tier: 1, category: "other", parentUuid: "", slug: "", relations: [] },
      },
      cardWorld,
    );
    const facEmptyLayout = computeFactionStatusCardLayout(600, 100, facEmptySnap);
    assert.equal(facEmptyLayout.statusText, null);
    assert.equal(facEmptyLayout.subtitleText, null);
    assert.equal(facEmptyLayout.nameY, 50, "Faction Name centers cleanly when no subtitle exists");

    // Zone card layout
    const zoneSnap = buildZoneStatusCardSnapshot({
      name: "Ord Mantell",
      img: "worlds/custom/ord.webp",
      system: { location: "Mid Rim", slug: "Scrapyards", heat: 5, known: true, rep: 3 },
    });
    const zoneLayout = computeZoneStatusCardLayout(600, 100, zoneSnap);
    assert.ok(zoneLayout.portraitRect !== null);
    assert.equal(zoneLayout.knownText?.text, "KNOWN");
    assert.equal(zoneLayout.metaText?.text, "Mid Rim  •  Scrapyards");
    assert.equal(zoneLayout.heatRow.boxes.length, 8);
    assert.equal(zoneLayout.heatRow.boxes.filter((b) => b.filled).length, 5);
    assert.equal(zoneLayout.heatRow.filledColor, STATUS_CARD_THEME.stress);
    assert.equal(zoneLayout.repRow.boxes.length, 6);
    assert.equal(zoneLayout.repRow.boxes.filter((b) => b.filled).length, 3);
    assert.equal(zoneLayout.repRow.filledColor, STATUS_CARD_THEME.good);

    // Toggling an NPC token preserves relation-based Hostile disposition rather than forcing Friendly
    const hostileFac = makeSyncActor("facEnemy", "faction", { relations: [{ actorUuid: "Actor.crewSync", status: -3 }] }, {});
    const hostileNpc = makeSyncActor("npcEnemy", "npc", { factionUuid: "Actor.facEnemy" }, {});
    mockState.actorStore.push(hostileFac, hostileNpc);
    const hostileNpcTok = {
      id: "tok-npc-enemy",
      actorId: "npcEnemy",
      actor: hostileNpc as unknown as Actor,
      actorLink: false,
      displayName: TOKEN_DISPLAY_NAME_OWNER_HOVER,
      width: 1,
      height: 1,
      disposition: 0,
      flags: {} as Record<string, unknown>,
      async update(payload: Record<string, unknown>) {
        for (const [k, v] of Object.entries(payload)) {
          if (k.startsWith("flags.disjunctus.")) {
            const key = k.slice("flags.disjunctus.".length);
            const cur = (hostileNpcTok.flags.disjunctus as Record<string, unknown> | undefined) ?? {};
            hostileNpcTok.flags.disjunctus = { ...cur, [key]: v };
          } else {
            (hostileNpcTok as Record<string, unknown>)[k] = v;
          }
        }
        return hostileNpcTok as never;
      },
    };
    await toggleTokenStatusCard(hostileNpcTok as never);
    assert.equal(isTokenStatusCard(hostileNpcTok), true);
    assert.equal(hostileNpcTok.width, 5);
    assert.equal(hostileNpcTok.disposition, TOKEN_DISPOSITION_HOSTILE);
  } finally {
    g.canvas = prevCanvas;
  }
});

test("fonts: curated catalog normalization, Google Fonts URLs, presets, and active stacks", () => {
  assert.ok(STATUS_CARD_DISPLAY_FONT.includes("Orbitron"));
  assert.deepEqual(normalizeFontSelection(undefined), DEFAULT_FONT_SELECTION);
  assert.deepEqual(normalizeFontSelection({ title: "michroma", label: "share tech mono", body: "jura" }), {
    title: "Michroma",
    label: "Share Tech Mono",
    body: "Jura",
  });
  assert.deepEqual(normalizeFontSelection({ title: "BogusFont", label: "Rajdhani" }), {
    title: DEFAULT_FONT_SELECTION.title,
    label: "Rajdhani",
    body: DEFAULT_FONT_SELECTION.body,
  });

  // Every preset maps strictly to valid curated options
  const titleSet = new Set<string>(TITLE_FONT_OPTIONS.map((o) => o.family));
  const labelSet = new Set<string>(LABEL_FONT_OPTIONS.map((o) => o.family));
  const bodySet = new Set<string>(BODY_FONT_OPTIONS.map((o) => o.family));
  for (const preset of FONT_PRESETS) {
    assert.ok(titleSet.has(preset.fonts.title), `${preset.id} title valid`);
    assert.ok(labelSet.has(preset.fonts.label), `${preset.id} label valid`);
    assert.ok(bodySet.has(preset.fonts.body), `${preset.id} body valid`);
    assert.deepEqual(normalizeFontSelection(preset.id), preset.fonts);
  }

  // Single-weight 400-only fonts omit `:wght@`; multi-weight fonts include exact weights; duplicates collapse
  const url = buildGoogleFontsStylesheetUrl([
    "Bruno Ace SC",
    "Orbitron",
    "Share Tech Mono",
    "Orbitron",
    "Exo 2",
  ]);
  assert.ok(url.includes("family=Bruno+Ace+SC&"));
  assert.ok(url.includes("family=Share+Tech+Mono&"));
  assert.ok(url.includes("family=Orbitron:wght@600;700"));
  assert.ok(url.includes("family=Exo+2:wght@400;600;700"));
  assert.equal(url.match(/Orbitron/g)?.length, 1);

  const allUrl = buildGoogleFontsStylesheetUrl(getAllCuratedFontFamilies());
  assert.ok(allUrl.startsWith("https://fonts.googleapis.com/css2?"));

  const titleChoices = getFontSettingChoices("title");
  assert.ok("Orbitron" in titleChoices && "Cinzel" in titleChoices);
  assert.ok(buildFontStack("Cinzel", "title").includes("serif"));
  assert.ok(buildFontStack("Share Tech Mono", "label").includes("monospace"));

  setActiveFontSelection({ title: "Michroma", label: "Share Tech Mono", body: "Jura" });
  const updatedStacks = getActiveFontStacks();
  assert.ok(updatedStacks.title.includes("Michroma"));
  assert.ok(updatedStacks.label.includes("Share Tech Mono"));
  assert.ok(updatedStacks.body.includes("Jura"));

  // Restore defaults
  setActiveFontSelection(DEFAULT_FONT_SELECTION);
  assert.ok(getActiveFontStacks().title.includes(DEFAULT_FONT_SELECTION.title));
});

test("TODO batch: Deep Cuts overindulge, GM-only event routing, linked token name sync, and reverse Vault export", async () => {
  mockState.reset();
  const g = globalThis as Record<string, unknown>;
  const prevActorCreate = (g.Actor as { create: unknown }).create;

  try {
    // 1. Auto-open routing: player events stay suppressed for GM, while gmOnly events open only for GM
    assert.equal(shouldAutoOpenActorEvent(true, true, { gmOnly: false }), false);
    assert.equal(shouldAutoOpenActorEvent(false, true, { gmOnly: false }), true);
    assert.equal(shouldAutoOpenActorEvent(true, true, { gmOnly: true }), true);
    assert.equal(shouldAutoOpenActorEvent(false, true, { gmOnly: true }), false);

    // 2. Deep Cuts Overindulge blueprint & live execution
    assert.deepEqual(
      DEEP_CUTS_OVERINDULGE_CHOICES.map((c) => c.id),
      ["lucky-break", "loose-lips", "big-spender", "wander-off", "get-wild", "attract-trouble"],
    );
    const overBp = buildOverindulgeEventBlueprint({
      actorName: "Kael",
      currentStress: 5,
      wasTempted: true,
      factions: [{ uuid: "Actor.fac1", name: "Black Sun" }],
    });
    assert.equal(overBp.gmOnly, true);
    assert.equal(overBp.options[0]?.id, "random");
    assert.equal(overBp.options[0]?.badge, "Default");
    assert.equal(overBp.options.length, 8); // Random + 6 Deep Cuts + Don't Overindulge

    const applyUpdate = (target: Record<string, unknown>, payload: Record<string, unknown>): void => {
      for (const [k, v] of Object.entries(payload)) {
        const parts = k.split(".");
        let curr: Record<string, unknown> = target;
        for (let i = 0; i < parts.length - 1; i += 1) {
          const part = parts[i]!;
          if (typeof curr[part] !== "object" || curr[part] === null) curr[part] = {};
          curr = curr[part] as Record<string, unknown>;
        }
        curr[parts[parts.length - 1]!] = v;
      }
    };

    const makeMockActor = (
      id: string,
      type: string,
      name: string,
      system: Record<string, unknown>,
    ) => {
      const doc: Record<string, unknown> = {
        id,
        uuid: `Actor.${id}`,
        name,
        type,
        img: "icons/svg/mystery-man.svg",
        isOwner: true,
        items: makeMockItems([]),
        system,
        async update(payload: Record<string, unknown>) {
          applyUpdate(doc, payload);
          return doc;
        },
        async linkClock(clockUuid: string) {
          const clocks = Array.isArray((doc.system as { clocks?: unknown }).clocks)
            ? ([...(doc.system as { clocks: string[] }).clocks] as string[])
            : [];
          if (!clocks.includes(clockUuid)) clocks.push(clockUuid);
          (doc.system as { clocks: string[] }).clocks = clocks;
        },
      };
      return doc;
    };

    const zone = makeMockActor("z1", "zone", "Ord Mantell", { heat: 3, known: false, rep: 2 });
    const faction = makeMockActor("fac1", "faction", "Black Sun", { relations: [{ actorUuid: "Actor.crew1", status: 1 }] });
    const crew = makeMockActor("crew1", "crew", "Kestrel", {
      activeZoneUuid: "Actor.z1",
      relations: [{ actorUuid: "Actor.fac1", status: 1 }],
      pendingEvents: [],
    });
    const overEv = normalizePendingEvent({
      ...overBp,
      id: "ev-over-1",
      kind: "ad-hoc",
      createdAt: 1,
    })!;
    const pc = makeMockActor("pc1", "character", "Kael", {
      crewUuid: "Actor.crew1",
      coin: 1,
      tempted: true,
      clocks: [],
      downtime: { actionsTaken: 0, spendCoin: false },
      pendingEvents: [overEv],
    });
    mockState.actorStore.push(zone as never, faction as never, crew as never, pc as never);

    // Loose Lips (+1 Heat)
    await applyEventOption(pc as never, "ev-over-1", "loose-lips");
    assert.equal((zone.system as { heat: number }).heat, 4);

    // Big Spender with Coin >= 1 (-1 Coin -> 0)
    (pc.system as { pendingEvents: unknown[] }).pendingEvents = [overEv];
    await applyEventOption(pc as never, "ev-over-1", "big-spender");
    assert.equal((pc.system as { coin: number }).coin, 0);

    // Big Spender with Coin === 0 -> starts 8-clock "In Debt" at +2 ticks
    (g.Actor as { create: unknown }).create = async (data: Record<string, unknown>) => {
      const id = `clk-${mockState.actorStore.length + 1}`;
      const clkDoc = makeMockActor(id, "clock", String(data.name ?? "Clock"), {
        ...(data.system as Record<string, unknown>),
      });
      mockState.actorStore.push(clkDoc as never);
      return clkDoc;
    };
    (pc.system as { pendingEvents: unknown[] }).pendingEvents = [overEv];
    await applyEventOption(pc as never, "ev-over-1", "big-spender");
    const debtClock = mockState.actorStore.find((a) => a.type === "clock" && a.name === "In Debt");
    assert.ok(debtClock);
    assert.equal((debtClock.system as { max: number }).max, 8);
    assert.equal((debtClock.system as { category: string }).category, "other");
    assert.equal((debtClock.system as { value: number }).value, 2);

    // Wander Off (+1 downtime.actionsTaken)
    (pc.system as { pendingEvents: unknown[] }).pendingEvents = [overEv];
    await applyEventOption(pc as never, "ev-over-1", "wander-off");
    assert.equal((pc.system as { downtime: { actionsTaken: number } }).downtime.actionsTaken, 1);

    // Get Wild (-1 symmetric status with Black Sun)
    (pc.system as { pendingEvents: unknown[] }).pendingEvents = [overEv];
    await applyEventOptions(pc as never, "ev-over-1", [
      { optionId: "get-wild", inputValues: { factionUuid: "Actor.fac1" } },
    ]);
    assert.equal(
      ((crew.system as { relations: Array<{ status: number }> }).relations[0]?.status ?? 99),
      0,
    );
    assert.equal(
      ((faction.system as { relations: Array<{ status: number }> }).relations[0]?.status ?? 99),
      0,
    );

    // 3. Linked token name sync patch includes actor.name
    const desiredClock = getDesiredTokenPatchForActor(debtClock as never);
    assert.equal(desiredClock.name, "In Debt");
    assert.equal(desiredClock.actorLink, true);

    // 4. Reverse Vault Exporter: resolves UUIDs back to names and omits PCs/Crews/Clocks
    const expItems = [
      { id: "i1", uuid: "Item.i1", name: "Smooth Talker", type: "ability", img: "ab.svg", parent: undefined, system: { forcePower: false, crewAbility: false, category: "Smuggler", rarity: "common", summary: "<p>Edge</p>", longDesc: "", enhancements: [{ label: "Extra", effect: "+1d", unlocked: true }] } },
      { id: "i2", uuid: "Item.i2", name: "Force Leap", type: "ability", img: "fp.svg", parent: undefined, system: { forcePower: true, crewAbility: false, category: "Control", rarity: "rare", summary: "<p>Jump</p>", longDesc: "", enhancements: [] } },
      { id: "i3", uuid: "Item.i3", name: "Heavy Blaster", type: "gear", img: "g.svg", parent: undefined, system: { fine: false, load: 2, summary: "<p>Pew</p>", longDesc: "", dependsOn: "Item.i4", itemTags: ["Weapon"], rarity: "common", carried: true } },
      { id: "i4", uuid: "Item.i4", name: "Blaster Pistol", type: "gear", img: "g.svg", parent: undefined, system: { fine: false, load: 1, summary: "", longDesc: "", dependsOn: "", itemTags: [], rarity: "common", carried: false } },
      { id: "i5", uuid: "Item.i5", name: "Isolated Base", type: "upgrade", img: "u.svg", parent: undefined, system: { scope: "zone", upgradeType: "base", unlocked: true, fine: false, summary: "", description: "", options: [], selectedOption: 0, improvements: [], enhancements: [] } },
      { id: "i6", uuid: "Item.i6", name: "Smuggler", type: "class", img: "c.svg", parent: undefined, system: { insight: [], prowess: [], resolve: [], nature: [], startingAbilities: ["Item.i1"], startingItems: [{ item: "Item.i4", fine: true }], contactTags: [], kits: [{ name: "Pilot", actions: [{ action: "pilot", pips: 2 }], startingItems: [{ item: "Item.i3", fine: false }] }] } },
      { id: "i7", uuid: "Item.i7", name: "Embedded PC Item", type: "gear", img: "g.svg", parent: { id: "pc1" }, system: {} },
    ];
    const expActors = [
      { id: "pcX", uuid: "Actor.pcX", name: "Should Exclude PC", type: "character", img: "", items: makeMockItems([]), system: {} },
      { id: "crewX", uuid: "Actor.crewX", name: "Should Exclude Crew", type: "crew", img: "", items: makeMockItems([]), system: {} },
      { id: "clkX", uuid: "Actor.clkX", name: "Should Exclude Clock", type: "clock", img: "", items: makeMockItems([]), system: {} },
      { id: "fP", uuid: "Actor.fP", name: "Black Sun", type: "faction", img: "f.svg", items: makeMockItems([]), system: { tier: 4, category: "criminal", slug: "Syndicate", parentUuid: "", relations: [], description: "<p>Crime</p>" } },
      { id: "fC", uuid: "Actor.fC", name: "Pyke Wing", type: "faction", img: "f.svg", items: makeMockItems([]), system: { tier: 2, category: "criminal", slug: "", parentUuid: "Actor.fP", relations: [{ actorUuid: "Actor.crewX", status: -2 }], description: "" } },
      { id: "nG", uuid: "Actor.nG", name: "Jax", type: "npc", img: "n.svg", items: makeMockItems([]), system: { slug: "Fixer", species: "Human", factionUuid: "Actor.fP", factionRole: "Broker", isCohort: false, isTutor: false, contactTags: ["Smuggler"] } },
      { id: "nT", uuid: "Actor.nT", name: "Master Vex", type: "npc", img: "n.svg", items: makeMockItems([]), system: { slug: "Mentor", species: "Miraluka", isCohort: false, isTutor: true, tutorAbilities: ["Item.i2"], tutorActions: ["pilot"], description: "" } },
      { id: "zE", uuid: "Actor.zE", name: "Ord Mantell", type: "zone", img: "z.svg", items: makeMockItems([{ id: "zu1", name: "Isolated Base", type: "upgrade", system: {} }]), system: { slug: "Scrapyards", location: "Mid Rim", heat: 6, known: true, rep: 3, tutors: [{ actorUuid: "Actor.nT", unlocked: true }], description: "<p>Junk</p>" } },
    ];
    const exported = buildVaultExportBundle({
      items: expItems as unknown as Item[],
      actors: expActors as unknown as Actor[],
    });
    assert.equal(exported.abilities.length, 1);
    assert.equal((exported.abilities[0]?.system.enhancements as Array<{ unlocked: boolean }>)[0]?.unlocked, false);
    assert.equal(exported.forcePowers.length, 1);
    assert.equal(exported.gear.find((x) => x.name === "Heavy Blaster")?.system.dependsOn, "Blaster Pistol");
    assert.deepEqual(exported.classes[0]?.system.startingAbilities, ["Smooth Talker"]);
    assert.deepEqual(exported.classes[0]?.system.startingItems, [{ item: "Blaster Pistol", fine: true }]);
    assert.equal(exported.factions?.find((f) => f.name === "Pyke Wing")?.parentFactionName, "Black Sun");
    assert.deepEqual(exported.factions?.find((f) => f.name === "Pyke Wing")?.system.relations, []);
    assert.equal(exported.generalNpcs?.[0]?.system.factionName, "Black Sun");
    assert.deepEqual(exported.tutors?.[0]?.system.tutorAbilities, ["Force Leap"]);
    assert.deepEqual(exported.zones?.[0]?.zoneUpgrades, ["Isolated Base"]);
    assert.deepEqual(exported.zones?.[0]?.zoneTutors, ["Master Vex"]);
    assert.equal(exported.zones?.[0]?.system.heat, 0);
  } finally {
    (g.Actor as { create: unknown }).create = prevActorCreate;
  }
});

test("TODO batch 2: Armory, migrations, shop pricing, Zone Merchants, permissions & Crew level-up polish", async () => {
  // 1. Gear classification, sorting, Armory grouping, rarity pricing, and shop partitioning
  assert.equal(classifyGearArmoryCategory(["Tool", "Weapon"]), "weapons");
  assert.equal(classifyGearArmoryCategory(["armor"]), "armor");
  assert.equal(classifyGearArmoryCategory(["enabler", "tool"]), "tools");
  assert.equal(classifyGearArmoryCategory(["consumable"]), "other");

  const armorySample = [
    { id: "g1", name: "Heavy Blaster", load: 2, itemTags: ["weapon"] },
    { id: "g2", name: "Blaster Pistol", load: 1, itemTags: ["weapon"] },
    { id: "g3", name: "Vibroknife", load: 1, itemTags: ["weapon"] },
    { id: "g4", name: "Thick Robes", load: 1, itemTags: ["armor"] },
    { id: "g5", name: "Data Slate", load: 1, itemTags: ["tool"] },
    { id: "g6", name: "Medpac", load: 0, itemTags: [] },
  ];
  const armoryGroups = groupArmoryGear(armorySample);
  assert.deepEqual(armoryGroups.map((g) => g.label), ["Weapons", "Armor", "Tools", "Other"]);
  assert.deepEqual(
    armoryGroups[0]?.items.map((i) => i.name),
    ["Blaster Pistol", "Vibroknife", "Heavy Blaster"],
  );
  assert.deepEqual(armoryGroups[3]?.items.map((i) => i.name), ["Medpac"]);

  assert.equal(getDefaultGearCost("universal"), 0);
  assert.equal(getDefaultGearCost("common"), 1);
  assert.equal(getDefaultGearCost("uncommon"), 2);
  assert.equal(getDefaultGearCost("unusual"), 2);
  assert.equal(getDefaultGearCost("rare"), 4);
  assert.equal(getDefaultGearCost("special"), 4);
  assert.equal(resolveGearCost(null, "rare"), 4);
  assert.equal(resolveGearCost(0, "rare"), 0);
  assert.equal(resolveGearCost(3, "common"), 3);

  const sortedShop = [
    { id: "s1", name: "Rare Saber", load: 1, cost: 4 },
    { id: "s2", name: "Pistol", load: 1, cost: 1 },
    { id: "s3", name: "Heavy Cannon", load: 2, cost: 4 },
  ].sort(compareGearByLoadAndName);
  assert.deepEqual(sortedShop.map((i) => i.id), ["s2", "s1", "s3"]);

  const part2Coin = partitionShopItems(sortedShop, 2);
  assert.deepEqual(part2Coin.affordable.map((i) => i.id), ["s2"]);
  assert.deepEqual(part2Coin.unaffordable.map((i) => i.id), ["s1", "s3"]);
  const partNoBuyer = partitionShopItems(sortedShop, null);
  assert.equal(partNoBuyer.affordable.length, 0);
  assert.equal(partNoBuyer.unaffordable.length, 3);

  assert.deepEqual(computeShopPurchase(3, 2), { canAfford: true, nextCoin: 1, coinSpent: 2 });
  assert.deepEqual(computeShopPurchase(1, 4), { canAfford: false, nextCoin: 1, coinSpent: 0 });

  // 2. Carried Load counts personal gear + carriedArmoryIds from Crew Armory
  assert.equal(
    computeCarriedLoad(
      [{ type: "gear", system: { load: 1, carried: true } }],
      [
        { id: "a1", type: "gear", system: { load: 2 } },
        { id: "a2", type: "gear", system: { load: 1 } },
      ],
      ["a1"],
    ),
    3,
  );

  // 3. Universal gear migration moves standard universal items to Crews and preserves fine items
  const migPlan = planUniversalGearMigration(
    [
      { name: "Blaster Pistol", rarity: "universal", data: { name: "Blaster Pistol", type: "gear", system: { rarity: "universal", carried: true } } },
      { name: "Medpac", rarity: "universal", data: { name: "Medpac", type: "gear", system: { rarity: "universal", carried: false } } },
    ],
    [{ id: "c1", name: "Ebon Hawk", gearNames: ["Blaster Pistol"] }],
    [
      {
        id: "pc1",
        name: "Kael",
        items: [
          { id: "i1", type: "gear", name: "Blaster Pistol", rarity: "universal", fine: false },
          { id: "i2", type: "gear", name: "Blaster Pistol", rarity: "universal", fine: true },
          { id: "i3", type: "gear", name: "Unique Blade", rarity: "common", fine: false },
        ],
      },
    ],
  );
  assert.equal(migPlan.hasChanges, true);
  assert.equal(migPlan.crewAdditions[0]?.itemsToCreate.length, 1);
  assert.equal(migPlan.crewAdditions[0]?.itemsToCreate[0]?.name, "Medpac");
  assert.deepEqual(migPlan.characterRemovals[0]?.itemIdsToDelete, ["i1"]);

  // 4. Zone Merchant helpers + Crew Level-Up card polish
  let merchList = upsertZoneMerchant([], { uuid: "Actor.m1", id: "m1" });
  assert.equal(merchList.length, 1);
  assert.equal(merchList[0]?.unlocked, false);
  const toggledMerch = toggleZoneMerchantUnlocked(merchList, { uuid: "Actor.m1", id: "m1" });
  assert.equal(toggledMerch.changed, true);
  assert.equal(toggledMerch.unlocked, true);
  assert.equal(removeZoneMerchant(toggledMerch.merchants, { uuid: "Actor.m1", id: "m1" }).length, 0);

  const polishedCrewEv = generateCrewLevelUpEvent(
    {
      crewUuid: "Actor.cr1",
      crewName: "Ravagers",
      ownedCrewAbilityNames: [],
      catalogCrewAbilities: [
        {
          id: "cab1",
          uuid: "Item.cab1",
          name: "Into the Night",
          category: "Crew",
          rarity: "common",
          forcePower: false,
          crewAbility: true,
          summary: "<p>Hidden approach</p>",
          enhancements: [],
        },
      ],
      lockedZoneUpgrades: [
        { zoneUuid: "Actor.z1", zoneName: "Tatooine", itemId: "u1", itemName: "Cantina Backroom", summary: "Safe meet" },
      ],
    },
    { id: "crew-polish", rng: () => 0.1 },
  );
  assert.ok(!String(polishedCrewEv.sourceLabel).startsWith("Common Hand"));
  assert.ok(!String(polishedCrewEv.sourceLabel).startsWith("Mythic Hand"));
  const abOpt = polishedCrewEv.options.find((o) =>
    o.rewards.some((r) => r.kind === "addAbility"),
  );
  if (abOpt) {
    assert.equal(abOpt.subtitle, "Ability");
    assert.equal(abOpt.badge, "Crew Ability");
  }

  // 5. GM query handlers: CreateClock, GrantCrewMembersResource, UpdateZoneUpgrade, GrantCrewAbility, ToggleZoneMerchant
  const g = globalThis as unknown as Record<string, unknown>;
  const gameObj = g.game as {
    items: { contents: unknown[] };
    user: Record<string, unknown>;
    users: { activeGM: unknown };
  };
  const prevUser = { ...gameObj.user };
  const prevActiveGm = gameObj.users.activeGM;
  const prevActors = [...mockState.actorStore];
  const prevItems = [...gameObj.items.contents];
  const prevActorCreate = (g.Actor as { create: unknown }).create;
  const prevFromUuid = g.fromUuid;

  try {
    const pc1 = {
      id: "pc1",
      uuid: "Actor.pc1",
      name: "Vex",
      type: "character",
      isOwner: true,
      ownership: { player1: 3 },
      system: {
        crewUuid: "Actor.crew1",
        coin: 2,
        stash: 1,
        clocks: [],
        levelUp: { xp: 3, level: 1, pendingDraws: 0, triggers: [] },
      },
      items: makeMockItems([
        { id: "cheap1", name: "Glowrod", type: "gear", system: { load: 0, rarity: "common", cost: 0, carried: false } },
      ]),
      update: async (payload: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(payload)) {
          if (k === "system.coin") (pc1.system as { coin: number }).coin = Number(v);
          if (k === "system.stash") (pc1.system as { stash: number }).stash = Number(v);
          if (k === "system.levelUp.xp") pc1.system.levelUp.xp = Number(v);
          if (k === "system.clocks") (pc1.system as { clocks: string[] }).clocks = v as string[];
        }
      },
      createEmbeddedDocuments: async (_docType: string, docs: Array<Record<string, unknown>>) => {
        for (const d of docs) {
          (pc1.items as unknown as { contents: unknown[] }).contents.push({
            id: `added-${(pc1.items as unknown as { contents: unknown[] }).contents.length}`,
            ...d,
          });
        }
        return [];
      },
      linkClock: async (u: string) => {
        if (!(pc1.system.clocks as string[]).includes(u)) (pc1.system.clocks as string[]).push(u);
      },
    };
    const pc2 = {
      id: "pc2",
      uuid: "Actor.pc2",
      name: "Kora",
      type: "character",
      isOwner: false,
      ownership: { player2: 3 },
      system: {
        crewUuid: "Actor.crew1",
        coin: 0,
        stash: 0,
        clocks: [],
        levelUp: { xp: 1, level: 1, pendingDraws: 0, triggers: [] },
      },
      items: makeMockItems([]),
      update: async (payload: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(payload)) {
          if (k === "system.stash") (pc2.system as { stash: number }).stash = Number(v);
          if (k === "system.levelUp.xp") pc2.system.levelUp.xp = Number(v);
        }
      },
    };
    const upgItem = {
      id: "upg1",
      name: "Docking Bay",
      type: "upgrade",
      system: { scope: "zone", upgradeType: "base", unlocked: false, options: [], selectedOption: -1, improvements: [], enhancements: [] },
      update: async (payload: Record<string, unknown>) => {
        if ("system.unlocked" in payload) upgItem.system.unlocked = Boolean(payload["system.unlocked"]);
      },
    };
    const zone1 = {
      id: "zone1",
      uuid: "Actor.zone1",
      name: "Corellia",
      type: "zone",
      isOwner: false,
      ownership: { gm1: 3, default: 2 },
      system: {
        tutors: [],
        merchants: [{ actorUuid: "Actor.merch1", unlocked: false }],
      },
      items: makeMockItems([upgItem]),
      update: async (payload: Record<string, unknown>) => {
        if ("system.merchants" in payload) {
          zone1.system.merchants = payload["system.merchants"] as typeof zone1.system.merchants;
        }
      },
    };
    const merch1 = {
      id: "merch1",
      uuid: "Actor.merch1",
      name: "Slicer Pete",
      type: "npc",
      img: "merch.webp",
      isOwner: false,
      ownership: { gm1: 3, default: 0 },
      system: { slug: "Fence", isMerchant: true },
      items: makeMockItems([
        {
          id: "w1",
          name: "Dataspike",
          type: "gear",
          system: { load: 1, fine: false, rarity: "common", cost: 2, summary: "<p>Hack</p>" },
          toObject: () => ({ name: "Dataspike", type: "gear", system: { load: 1, fine: false, rarity: "common", cost: 2, summary: "<p>Hack</p>" } }),
        },
        {
          id: "w2",
          name: "Beskar Cuirass",
          type: "gear",
          system: { load: 2, fine: true, rarity: "rare", cost: null, summary: "<p>Armor</p>" },
          toObject: () => ({ name: "Beskar Cuirass", type: "gear", system: { load: 2, fine: true, rarity: "rare", cost: null, summary: "<p>Armor</p>" } }),
        },
      ]),
      update: async (payload: Record<string, unknown>) => {
        if ("ownership.default" in payload) merch1.ownership.default = Number(payload["ownership.default"]);
      },
    };
    const crew1 = {
      id: "crew1",
      uuid: "Actor.crew1",
      name: "Starlight",
      type: "crew",
      isOwner: true,
      ownership: { player1: 3 },
      system: { zones: ["Actor.zone1"], clocks: [] },
      items: makeMockItems([]),
      createEmbeddedDocuments: async (_docType: string, docs: Array<Record<string, unknown>>) => {
        for (const d of docs) {
          (crew1.items as unknown as { contents: unknown[] }).contents.push({
            id: `ca-${(crew1.items as unknown as { contents: unknown[] }).contents.length}`,
            ...d,
          });
        }
        return [];
      },
    };
    const crewAbWorld = {
      id: "cabW",
      uuid: "Item.cabW",
      name: "Pack Rats",
      type: "ability",
      system: { crewAbility: true, category: "Crew", rarity: "common", summary: "" },
      toObject: () => ({ name: "Pack Rats", type: "ability", system: { crewAbility: true, category: "Crew", rarity: "common", summary: "" } }),
    };

    mockState.actorStore.push(pc1 as never, pc2 as never, zone1 as never, merch1 as never, crew1 as never);
    gameObj.items.contents.push(crewAbWorld);
    g.fromUuid = async (uuid: string) =>
      mockState.actorStore.find((a) => a.uuid === uuid) ??
      (gameObj.items.contents as Array<{ uuid?: string }>).find((i) => i.uuid === uuid) ??
      null;
    (g.Actor as { create: unknown }).create = async (data: Record<string, unknown>) => {
      const created = {
        id: "clkCreated",
        uuid: "Actor.clkCreated",
        name: String(data.name ?? "Clock"),
        type: "clock",
        system: data.system ?? {},
        ownership: data.ownership ?? {},
      };
      mockState.actorStore.push(created as never);
      return created;
    };

    Object.assign(gameObj.user, { id: "gm1", isGM: true, isActiveGM: true });
    const createdClockUuid = await handleCreateClockQuery(
      { ownerUuid: "Actor.pc1", category: "project", name: "Decode Holocron", bypassPlayerRestriction: true },
      { user: { id: "player1", isGM: false } },
    );
    assert.equal(createdClockUuid, "Actor.clkCreated");

    const grantedCount = await handleGrantCrewMembersResourceQuery(
      { crewUuid: "Actor.crew1", field: "xp", amount: 2 },
      { user: { id: "player1", isGM: false } },
    );
    assert.equal(grantedCount, 2);
    assert.equal(pc1.system.levelUp.xp, 5);
    assert.equal(pc2.system.levelUp.xp, 3);

    const upgOk = await handleUpdateZoneUpgradeQuery(
      { crewUuid: "Actor.crew1", zoneUuid: "Actor.zone1", mode: "unlock", itemId: "upg1" },
      { user: { id: "player1", isGM: false } },
    );
    assert.equal(upgOk, true);
    assert.equal(upgItem.system.unlocked, true);

    const abOk = await handleGrantCrewAbilityQuery(
      { characterUuid: "Actor.pc1", crewUuid: "Actor.crew1", itemUuid: "Item.cabW", itemName: "Pack Rats" },
      { user: { id: "player1", isGM: false } },
    );
    assert.equal(abOk, true);
    assert.equal(crew1.items.contents.length, 1);

    const merchToggleOk = await handleToggleZoneMerchantQuery(
      { crewUuid: "Actor.crew1", zoneUuid: "Actor.zone1", merchantUuid: "Actor.merch1" },
      { user: { id: "player1", isGM: false } },
    );
    assert.equal(merchToggleOk, true);
    assert.equal(zone1.system.merchants[0]?.unlocked, true);
    assert.equal(merch1.ownership.default, 2);

    // 6. cleanupTriggeringClock sends DELETE_TRIGGERING_CLOCK_QUERY before local unlink
    const unownedClk = {
      id: "clkDel",
      uuid: "Actor.clkDel",
      name: "Temp Study",
      type: "clock",
      isOwner: false,
      items: makeMockItems([]),
      system: { value: 4, max: 4 },
    };
    pc1.system.clocks = ["Actor.clkDel"];
    mockState.actorStore.push(unownedClk as never);
    let sawClockStillLinkedWhenQueryRan = false;
    gameObj.user = { id: "player1", isGM: false, isActiveGM: false, character: pc1 as never };
    gameObj.users = {
      activeGM: {
        id: "gm1",
        query: async (_qName: string, _payload: Record<string, unknown>) => {
          sawClockStillLinkedWhenQueryRan = (pc1.system.clocks as string[]).includes("Actor.clkDel");
          return true;
        },
      },
    };
    await cleanupTriggeringClock("Actor.clkDel", pc1 as unknown as DisjunctusActor);
    assert.equal(sawClockStillLinkedWhenQueryRan, true);

    // 7. MerchantShopWindow prepares affordable vs Unaffordable Items & completes purchase
    const shopWin = new MerchantShopWindow({ merchant: merch1 as unknown as Actor });
    const ctx = await shopWin._prepareContext({});
    assert.equal(ctx.hasBuyer, true);
    assert.equal(ctx.buyerCoin, 2);
    assert.equal((ctx.affordableItems as Array<{ id: string }>).map((x) => x.id).join(","), "w1");
    assert.equal((ctx.unaffordableItems as Array<{ id: string }>).map((x) => x.id).join(","), "w2");

    await shopWin._onBuyItem(new Event("click"), {
      closest: () => ({ dataset: { shopItemId: "w1" } }),
    } as unknown as HTMLElement);
    assert.equal(pc1.system.coin, 0);
    assert.equal(pc1.items.contents.some((i) => i.name === "Dataspike"), true);

    // Without assigned character, all items appear in Unaffordable Items
    gameObj.user.character = null;
    const noBuyerCtx = await shopWin._prepareContext({});
    assert.equal(noBuyerCtx.hasBuyer, false);
    assert.equal((noBuyerCtx.affordableItems as unknown[]).length, 0);
    assert.equal((noBuyerCtx.unaffordableItems as unknown[]).length, 2);
  } finally {
    gameObj.user = prevUser;
    gameObj.users.activeGM = prevActiveGm;
    mockState.actorStore.length = 0;
    mockState.actorStore.push(...prevActors);
    gameObj.items.contents.length = 0;
    gameObj.items.contents.push(...prevItems);
    (g.Actor as { create: unknown }).create = prevActorCreate;
    g.fromUuid = prevFromUuid;
  }
});

test("character gear ordering: crew armory items first, personal items in highlighted section", async () => {
  const armoryIn = [
    { name: "Sniper Rifle", load: 2 },
    { name: "Blaster Pistol", load: 1 },
    { name: "Comlink", load: 0 },
  ];
  const personalIn = [
    { name: "Heavy Repeater", load: 2 },
    { name: "Ascension Gun", load: 1 },
    { name: "Antitoxin", load: 0 },
  ];
  const armoryCopy = [...armoryIn];
  const personalCopy = [...personalIn];

  const partitioned = partitionCharacterGear(armoryIn, personalIn);
  assert.deepEqual(armoryIn, armoryCopy);
  assert.deepEqual(personalIn, personalCopy);
  assert.deepEqual(
    partitioned.discreetArmory.map((g) => g.name),
    ["Comlink", "Blaster Pistol"],
  );
  assert.deepEqual(
    partitioned.discreetPersonal.map((g) => g.name),
    ["Antitoxin", "Ascension Gun"],
  );
  assert.deepEqual(
    partitioned.discreet.map((g) => g.name),
    ["Comlink", "Blaster Pistol", "Antitoxin", "Ascension Gun"],
  );
  assert.deepEqual(
    partitioned.conspicuousArmory.map((g) => g.name),
    ["Sniper Rifle"],
  );
  assert.deepEqual(
    partitioned.conspicuousPersonal.map((g) => g.name),
    ["Heavy Repeater"],
  );
  assert.deepEqual(
    partitioned.conspicuous.map((g) => g.name),
    ["Sniper Rifle", "Heavy Repeater"],
  );

  const g = globalThis as unknown as { fromUuid: (uuid: string) => Promise<unknown> };
  const prevFromUuid = g.fromUuid;
  const prevActors = [...mockState.actorStore];

  const crewGearActor = {
    id: "crewGear1",
    uuid: "Actor.crewGear1",
    name: "Mynocks",
    type: "crew",
    isOwner: true,
    items: makeMockItems([
      { id: "ag1", name: "Blaster Pistol", type: "gear", system: { load: 1, summary: "" } },
      { id: "ag2", name: "Heavy Blaster", type: "gear", system: { load: 2, summary: "" } },
    ]),
    system: { zones: [], activeZoneUuid: "" },
  };
  const pcGearActor = {
    id: "pcGear1",
    uuid: "Actor.pcGear1",
    name: "Talen",
    type: "character",
    isOwner: true,
    derived: null,
    items: makeMockItems([
      { id: "pg1", name: "Ascension Gun", type: "gear", system: { load: 1, carried: true, summary: "" } },
      { id: "pg2", name: "Aurek Carbine", type: "gear", system: { load: 2, carried: false, summary: "" } },
    ]),
    system: {
      crewUuid: "Actor.crewGear1",
      trauma: { max: 4, conditions: [] },
      stress: { value: 0, max: 6 },
      harm: { entries: [], healingValue: 0 },
      armor: { entries: [] },
      load: { selected: "discreet", discreetMax: 4, conspicuousMax: 6, carriedArmoryIds: ["ag1"] },
      attributes: {
        insight: { labelMode: "standard", customLabel: "", bonus: 0, actions: {} },
        prowess: { labelMode: "standard", customLabel: "", bonus: 0, actions: {} },
        resolve: { labelMode: "standard", customLabel: "", bonus: 0, actions: {} },
      },
      downtime: { actionsTaken: 0, spendCoin: false },
      levelUp: { level: 1, xp: 0, pendingDraws: 0, triggers: [] },
    },
  };

  mockState.actorStore.push(crewGearActor as never, pcGearActor as never);
  g.fromUuid = async (uuid: string) => mockState.actorStore.find((a) => a.uuid === uuid) ?? null;

  try {
    const sheet = new CharacterSheet({ document: pcGearActor });
    const ctx = await sheet._prepareContext({});
    assert.deepEqual(
      (ctx.discreetArmoryGear as Array<{ name: string }>).map((x) => x.name),
      ["Blaster Pistol"],
    );
    assert.deepEqual(
      (ctx.discreetPersonalGear as Array<{ name: string }>).map((x) => x.name),
      ["Ascension Gun"],
    );
    assert.deepEqual(
      (ctx.discreetGear as Array<{ name: string }>).map((x) => x.name),
      ["Blaster Pistol", "Ascension Gun"],
    );
    assert.deepEqual(
      (ctx.conspicuousArmoryGear as Array<{ name: string }>).map((x) => x.name),
      ["Heavy Blaster"],
    );
    assert.deepEqual(
      (ctx.conspicuousPersonalGear as Array<{ name: string }>).map((x) => x.name),
      ["Aurek Carbine"],
    );
    assert.deepEqual(
      (ctx.conspicuousGear as Array<{ name: string }>).map((x) => x.name),
      ["Heavy Blaster", "Aurek Carbine"],
    );
  } finally {
    mockState.actorStore.length = 0;
    mockState.actorStore.push(...prevActors);
    g.fromUuid = prevFromUuid;
  }

  const mainHbs = fs.readFileSync(path.resolve("disjunctus/templates/character/main.hbs"), "utf8");
  assert.equal(mainHbs.includes("gear-personal-section"), true);
  assert.equal(mainHbs.includes("gear-row {{#if this.isPersonal}}gear-personal"), false);

  const charCss = fs.readFileSync(path.resolve("src/styles/character.css"), "utf8");
  assert.equal(charCss.includes("&.gear-personal-section"), true);
  assert.equal(charCss.includes("&.gear-personal {"), false);
});

test("TODO batch 3: GM roll send, GM invoke whisper, Work tabs, Vice Purveyors, Medics, Supply items/NPCs & NPC traits migration", async () => {
  const g = globalThis as unknown as {
    game: Record<string, unknown>;
    ChatMessage: { create: (data: Record<string, unknown>) => Promise<unknown>; getSpeaker: (o?: unknown) => unknown };
    fromUuid: (uuid: string) => Promise<unknown>;
    foundry: { applications: { api: { DialogV2: { wait: (o: unknown) => Promise<unknown> } } } };
  };
  const gameObj = g.game as {
    user: Record<string, unknown>;
    users: { contents: Array<Record<string, unknown>>; activeGM?: unknown };
  };
  const prevUser = gameObj.user;
  const prevUsers = gameObj.users;
  const prevChatCreate = g.ChatMessage.create;
  const prevChatGetSpeaker = g.ChatMessage.getSpeaker;
  const prevWait = g.foundry.applications.api.DialogV2.wait;
  const prevFromUuid = g.fromUuid;
  const prevActors = [...mockState.actorStore];

  try {
    // 1. findOwningPlayerIds, collectActorWhisperRecipients & roll config normalization
    const pcOwnerTest = { id: "pcOwn", ownership: { default: 0, "user-p1": 3 } };
    const usersList = [
      { id: "gm1", name: "GM", isGM: true, active: true, character: null },
      { id: "user-p1", name: "Alice", isGM: false, active: true, character: { id: "pcOwn" } },
      { id: "user-p2", name: "Bob", isGM: false, active: false, character: { id: "pcOther" } },
    ];
    assert.deepEqual(findOwningPlayerIds(pcOwnerTest, usersList), {
      activeOwnerIds: ["user-p1"],
      allOwnerIds: ["user-p1"],
    });
    assert.deepEqual(collectActorWhisperRecipients(pcOwnerTest, usersList, "gm1"), [
      "user-p1",
      "gm1",
    ]);

    const normCfg = normalizeRollDialogConfig({
      tab: "threat",
      selectedStat: "action:prowess:brawl",
      extraDice: 99,
      desperate: true,
      dontUseForcePips: false,
      threatText: "Stormtroopers",
      extraThreats: 2,
      extraThreatTexts: ["Alarm", "Reinforcements", "Ignored"],
    });
    assert.equal(normCfg.extraDice, 5);
    assert.equal(normCfg.desperate, true);
    assert.deepEqual(normCfg.extraThreatTexts, ["Alarm", "Reinforcements"]);
    assert.equal(normalizeUseForceDialogConfig({ tab: "edge", extraDice: -10 }).extraDice, -5);

    // sendRollDialogToOwner dispatches query to active owner user
    const queriedCalls: Array<{ queryName: string; payload: unknown }> = [];
    gameObj.user = { id: "gm1", isGM: true, isActiveGM: true };
    gameObj.users = {
      contents: [
        { id: "gm1", name: "GM", isGM: true, active: true },
        {
          id: "user-p1",
          name: "Alice",
          isGM: false,
          active: true,
          character: { id: "pcOwn" },
          query: async (queryName: string, payload: unknown) => {
            queriedCalls.push({ queryName, payload });
            return true;
          },
        },
      ],
    };
    const sentOk = await sendRollDialogToOwner(
      { id: "pcOwn", uuid: "Actor.pcOwn", name: "Korr", ownership: { "user-p1": 3 } } as unknown as never,
      normCfg,
    );
    assert.equal(sentOk, true);
    assert.equal(queriedCalls.length, 1);
    assert.equal(queriedCalls[0]?.queryName, "disjunctus.sendRollDialog");

    // Offline owner falls back to whispered chat prompt
    const chatCreated: Array<Record<string, unknown>> = [];
    g.ChatMessage.create = async (data: Record<string, unknown>) => {
      chatCreated.push(data);
      return { id: "msg-1", ...data };
    };
    g.ChatMessage.getSpeaker = (opts?: unknown) => {
      const rec = (opts ?? {}) as { actor?: { id?: string; name?: string } };
      return { actor: rec.actor?.id ?? null, alias: rec.actor?.name ?? "Actor" };
    };
    gameObj.users = {
      contents: [
        { id: "gm1", name: "GM", isGM: true, active: true },
        { id: "user-p1", name: "Alice", isGM: false, active: false, character: { id: "pcOwn" } },
      ],
    };
    await sendRollDialogToOwner(
      { id: "pcOwn", uuid: "Actor.pcOwn", name: "Korr", ownership: { "user-p1": 3 } } as unknown as never,
      normCfg,
    );
    assert.equal(chatCreated.length, 1);
    assert.deepEqual(chatCreated[0]?.whisper, ["user-p1", "gm1"]);
    assert.ok(String(chatCreated[0]?.content).includes('data-action="open-sent-roll"'));

    // 2. GM Harm invoke whispers prompt with Accept & Tough Out buttons
    g.foundry.applications.api.DialogV2.wait = async () => "Broken ribs hamper sprint";
    chatCreated.length = 0;
    await openInvokeDialog(
      {
        id: "pcOwn",
        uuid: "Actor.pcOwn",
        name: "Korr",
        ownership: { "user-p1": 3 },
      } as unknown as never,
      "Harm",
      "L2 Cracked Ribs",
      { harmIndex: 0 },
    );
    assert.equal(chatCreated.length, 1);
    assert.deepEqual(chatCreated[0]?.whisper, ["user-p1", "gm1"]);
    assert.ok(String(chatCreated[0]?.content).includes('data-action="accept-invoke-prompt"'));
    assert.ok(String(chatCreated[0]?.content).includes('data-action="tough-out-invoke-prompt"'));

    // 3. WorkDowntimeDialog context exposes Project & Coin tabs
    const workPc = {
      id: "pcWork",
      uuid: "Actor.pcWork",
      name: "Bex",
      type: "character",
      derived: {
        attributes: {
          insight: { rating: 2, displayName: "Insight" },
          prowess: { rating: 1, displayName: "Prowess" },
          resolve: { rating: 1, displayName: "Resolve" },
        },
      },
      system: {
        coin: 3,
        stash: 5,
        forceSensitive: false,
        attributes: {
          insight: { actions: { study: { pips: 2, forcePips: 0, visible: true } } },
          prowess: { actions: {} },
          resolve: { actions: {} },
        },
      },
    };
    const workWin = new WorkDowntimeDialog(workPc as unknown as never, [], "project");
    const workCtx = await workWin._prepareContext({});
    assert.equal(workCtx.isProject, true);
    assert.equal(workCtx.isCoin, false);
    assert.equal(workCtx.coin, 3);
    assert.equal(workCtx.stash, 5);

    // 4. Supply Clock items, NPCs, Zone restriction & Crew supply cohorts
    const zAlderaan = {
      id: "zAld",
      uuid: "Actor.zAld",
      name: "Alderaan",
      type: "zone",
      items: makeMockItems([]),
      update: async (patch: Record<string, unknown>) => {
        if ("system.medics" in patch) {
          zAlderaan.system.medics = patch["system.medics"] as typeof zAlderaan.system.medics;
        }
        return zAlderaan;
      },
      system: {
        heat: 1,
        rep: 2,
        known: true,
        pointOfContactUuid: "",
        npcs: [{ actorUuid: "Actor.npcZ", role: "Smuggler" }],
        tutors: [],
        merchants: [],
        medics: [{ actorUuid: "Actor.npcMed", unlocked: true }],
      },
    };
    const npcMed = {
      id: "npcMed",
      uuid: "Actor.npcMed",
      name: "Dr. Kal",
      type: "npc",
      img: "icons/svg/mystery-man.svg",
      isOwner: true,
      items: makeMockItems([]),
      system: { isMedic: true, medicTier: 3, isVicePurveyor: true, vicePurveyorType: "Spice" },
    };
    const npcZoneBound = {
      id: "npcZ",
      uuid: "Actor.npcZ",
      name: "Kaelen",
      type: "npc",
      img: "icons/svg/mystery-man.svg",
      isOwner: true,
      items: makeMockItems([]),
      system: { isCohort: true, cohortKind: "gang", cohortHarm: 1, cohortArmor: false },
    };
    const npcFree = {
      id: "npcF",
      uuid: "Actor.npcF",
      name: "Vexx",
      type: "npc",
      img: "icons/svg/mystery-man.svg",
      isOwner: true,
      items: makeMockItems([]),
      system: { isTutor: true, isCohort: true, cohortKind: "expert", cohortHarm: 0, cohortArmor: true },
    };
    const supplyClk = {
      id: "supClk",
      uuid: "Actor.supClk",
      name: "Black Market Cache",
      type: "clock",
      isOwner: true,
      items: makeMockItems([
        { id: "sg1", name: "Thermal Detonator", type: "gear", system: { load: 1, summary: "" } },
      ]),
      system: { category: "supply", value: 1, max: 4, count: 1, supplyNpcs: ["Actor.npcZ", "Actor.npcF"] },
    };
    const crewSup = {
      id: "crewSup",
      uuid: "Actor.crewSup",
      name: "Outriders",
      type: "crew",
      isOwner: true,
      items: makeMockItems([]),
      system: { activeZoneUuid: "Actor.zOther", zones: ["Actor.zAld"], clocks: [], contacts: [] },
    };
    const pcSup = {
      id: "pcSup",
      uuid: "Actor.pcSup",
      name: "Jyn",
      type: "character",
      isOwner: true,
      derived: null,
      items: makeMockItems([]),
      system: {
        crewUuid: "Actor.crewSup",
        vicePurveyors: ["Actor.npcMed"],
        clocks: ["Actor.supClk"],
        trauma: { max: 4, conditions: [] },
        stress: { value: 0, max: 6 },
        harm: { entries: [], healingValue: 0 },
        armor: { entries: [] },
        load: {
          selected: "discreet",
          discreetMax: 4,
          conspicuousMax: 6,
          carriedArmoryIds: [],
          carriedSupplyKeys: [makeSupplyCarryKey("Actor.supClk", "sg1")],
        },
        attributes: getCharacterSystem({ system: {} }).attributes,
        downtime: { actionsTaken: 0, spendCoin: false },
        levelUp: { level: 1, xp: 0, pendingDraws: 0, triggers: [] },
      },
    };
    mockState.actorStore.push(
      zAlderaan as never,
      npcMed as never,
      npcZoneBound as never,
      npcFree as never,
      supplyClk as never,
      crewSup as never,
      pcSup as never,
    );
    g.fromUuid = async (uuid: string) => mockState.actorStore.find((a) => a.uuid === uuid) ?? null;

    // Zone-bound NPC blocked when crew activeZoneUuid is elsewhere, usable when unconstrained or matched
    const zoneSnapshots = [
      {
        uuid: zAlderaan.uuid,
        id: zAlderaan.id,
        name: zAlderaan.name,
        pointOfContactUuid: "",
        npcs: zAlderaan.system.npcs,
        tutors: [],
        merchants: [],
        medics: zAlderaan.system.medics,
      },
    ];
    assert.equal(isSupplyNpcUsableInActiveZone(npcZoneBound, "Actor.zOther", zoneSnapshots).usable, false);
    assert.equal(isSupplyNpcUsableInActiveZone(npcZoneBound, "Actor.zAld", zoneSnapshots).usable, true);
    assert.equal(isSupplyNpcUsableInActiveZone(npcFree, "Actor.zOther", zoneSnapshots).usable, true);

    assert.equal(
      computeCarriedLoad(
        [],
        [],
        [],
        [{ supplyKey: makeSupplyCarryKey("Actor.supClk", "sg1"), type: "gear", system: { load: 1 } }],
        [makeSupplyCarryKey("Actor.supClk", "sg1")],
      ),
      1,
    );

    const charSheet = new CharacterSheet({ document: pcSup });
    const pcCtx = await charSheet._prepareContext({});
    assert.equal((pcCtx.linkedVicePurveyors as Array<{ name: string }>)[0]?.name, "Dr. Kal");
    assert.equal((pcCtx.discreetSupplyGear as Array<{ name: string }>)[0]?.name, "Thermal Detonator");
    assert.equal((pcCtx.availableTutors as Array<{ name: string; isSupply: boolean }>)[0]?.name, "Vexx");

    const crewSheet = new CrewSheet({ document: crewSup });
    const crewCtx = await crewSheet._prepareContext({});
    const crewCohorts = crewCtx.cohorts as Array<{ name: string; isSupplyCohort: boolean }>;
    // Only Vexx is usable in zOther; Kaelen is bound to Alderaan
    assert.deepEqual(
      crewCohorts.map((c) => c.name),
      ["Vexx"],
    );
    assert.equal(crewCohorts[0]?.isSupplyCohort, true);

    // Medic Zone collect helper + prompt HTML
    assert.deepEqual(
      collectAvailableMedicUuids("Actor.zAld", [
        { uuid: "Actor.zAld", id: "zAld", name: "Alderaan", medics: zAlderaan.system.medics },
      ]),
      [{ medicUuid: "Actor.npcMed", zoneName: "Alderaan" }],
    );
    const medRes = upsertZoneMedic([], npcMed);
    assert.equal(toggleZoneMedicUnlocked(medRes, npcMed).unlocked, true);
    assert.equal(
      await handleToggleZoneMedicQuery(
        { crewUuid: "Actor.crewSup", zoneUuid: "Actor.zAld", medicUuid: "Actor.npcMed" },
        { user: { id: "gm1", isGM: true } },
      ),
      true,
    );

    chatCreated.length = 0;
    await postSupplyClockTickPrompt(supplyClk as unknown as Actor, pcSup as unknown as Actor, "Test usage");
    assert.equal(chatCreated.length, 1);
    assert.ok(String(chatCreated[0]?.content).includes('data-action="tick-supply-clock"'));
    assert.ok(buildSupplyTickPromptHtml({ clockUuid: "Actor.supClk", clockName: "Cache", clockValue: 1, clockMax: 4, reason: "R" }).includes("tick-supply-clock"));

    // 5. NPC Generator traits labels, migration parser, & live portrait prompt
    assert.deepEqual(getSpeciesFieldLabels("Twi'lek"), { skinLabel: "Skin", featureLabel: "Lekku" });
    assert.deepEqual(getSpeciesFieldLabels("Devaronian"), { skinLabel: "Skin", featureLabel: "Horns" });

    const legacyDesc = [
      "<p><strong>Twi'lek</strong> • Female • Homeworld: Ryloth</p>",
      "<p><strong>Appearance:</strong> 172 cm, Skin: Teal, Lekku: Blue (Mid-back), Eyes: Amber</p>",
      "<p><strong>First Look:</strong> scarred</p>",
      "<p><strong>Demeanor:</strong> guarded</p>",
      "<p>Owns a hidden docking bay in Level 1313.</p>",
    ].join("");
    const parsedDesc = parseGeneratedNpcDescription(legacyDesc);
    assert.equal(parsedDesc.didMigrate, true);
    assert.equal(parsedDesc.extracted.gender, "Female");
    assert.equal(parsedDesc.extracted.homeworld, "Ryloth");
    assert.equal(parsedDesc.extracted.height, "172 cm");
    assert.equal(parsedDesc.extracted.skinLabel, "Skin");
    assert.equal(parsedDesc.extracted.skinColor, "Teal");
    assert.equal(parsedDesc.extracted.featureLabel, "Lekku");
    assert.equal(parsedDesc.extracted.featureDesc, "Blue, mid-back");
    assert.equal(parsedDesc.extracted.eyeColor, "Amber");
    assert.equal(parsedDesc.extracted.firstLook, "scarred");
    assert.equal(parsedDesc.extracted.demeanor, "guarded");
    assert.equal(parsedDesc.remainingHtml, "<p>Owns a hidden docking bay in Level 1313.</p>");

    // Unparseable Appearance stays safely in description
    const weirdDesc = "<p><strong>Appearance:</strong> glowing tattoos everywhere without colons</p><p><strong>Demeanor:</strong> sly</p>";
    const weirdParsed = parseGeneratedNpcDescription(weirdDesc);
    assert.equal(weirdParsed.didMigrate, true);
    assert.equal(weirdParsed.extracted.demeanor, "sly");
    assert.ok(weirdParsed.remainingHtml.includes("glowing tattoos everywhere without colons"));

    const migPlan = planNpcDescriptionMigration([
      {
        id: "nMig",
        name: "Sora",
        species: "",
        gender: "",
        homeworld: "",
        height: "",
        skinLabel: "",
        skinColor: "",
        featureLabel: "",
        featureDesc: "",
        eyeColor: "",
        firstLook: "",
        demeanor: "",
        description: legacyDesc,
      },
    ]);
    assert.equal(migPlan.length, 1);
    assert.equal(migPlan[0]?.patch["system.featureDesc"], "Blue, mid-back");
    assert.equal(migPlan[0]?.patch["system.description"], "<p>Owns a hidden docking bay in Level 1313.</p>");
  } finally {
    gameObj.user = prevUser;
    gameObj.users = prevUsers;
    g.ChatMessage.create = prevChatCreate;
    g.ChatMessage.getSpeaker = prevChatGetSpeaker;
    g.foundry.applications.api.DialogV2.wait = prevWait;
    g.fromUuid = prevFromUuid;
    mockState.actorStore.length = 0;
    mockState.actorStore.push(...prevActors);
  }
});

test("Token Status Menu revamp: multi-mode PC/NPC/Crew/Faction/Zone cards, 80px grid layouts, 3-mode Clock labels, and downtime coin pips", async () => {
  // 1. Display mode cycling & dimensions across actor types
  const makeCycleToken = (actor: Record<string, unknown>, initFlags: Record<string, unknown> = {}) => {
    const tok: Record<string, unknown> = {
      id: `tok-${String(actor.id)}`,
      actorId: actor.id,
      actor,
      actorLink: true,
      displayName: TOKEN_DISPLAY_NAME_NONE,
      width: 6,
      height: 2,
      disposition: 1,
      flags: initFlags,
      async update(payload: Record<string, unknown>) {
        for (const [k, v] of Object.entries(payload)) {
          if (k.startsWith("flags.disjunctus.")) {
            const key = k.slice("flags.disjunctus.".length);
            const cur = ((tok.flags as Record<string, unknown>).disjunctus as Record<string, unknown> | undefined) ?? {};
            (tok.flags as Record<string, unknown>).disjunctus = { ...cur, [key]: v };
          } else {
            tok[k] = v;
          }
        }
        return tok;
      },
    };
    return tok;
  };

  const pcActorMock = { id: "pcCyc", uuid: "Actor.pcCyc", type: "character", name: "Korr", system: {} };
  const pcTok = makeCycleToken(pcActorMock);
  assert.equal(getTokenCardMode(pcTok as never, "character"), "full");
  assert.deepEqual(getStatusCardDimensions("character", "full"), { width: 6, height: 2 });

  // Full (6×2) -> Compact (6×1) -> Downtime (5×2) -> Normal (1×1) -> Full (6×2)
  await cycleTokenDisplayMode(pcTok as never);
  assert.equal(getTokenCardMode(pcTok as never, "character"), "compact");
  assert.equal(pcTok.width, 6);
  assert.equal(pcTok.height, 1);

  await cycleTokenDisplayMode(pcTok as never);
  assert.equal(getTokenCardMode(pcTok as never, "character"), "downtime");
  assert.equal(pcTok.width, 5);
  assert.equal(pcTok.height, 2);

  await cycleTokenDisplayMode(pcTok as never);
  assert.equal(getTokenCardMode(pcTok as never, "character"), "normal");
  assert.equal(isTokenStatusCard(pcTok as never), false);
  assert.equal(pcTok.width, 1);
  assert.equal(pcTok.height, 1);
  assert.equal(pcTok.displayName, TOKEN_DISPLAY_NAME_OWNER_HOVER);

  await cycleTokenDisplayMode(pcTok as never);
  assert.equal(getTokenCardMode(pcTok as never, "character"), "full");
  assert.equal(pcTok.width, 6);
  assert.equal(pcTok.height, 2);
  assert.equal(pcTok.displayName, TOKEN_DISPLAY_NAME_NONE);

  // Faction with parent cycles default (4×1) -> subfaction (4×1) -> normal (1×1) -> default
  const childFacMock = {
    id: "facSub",
    uuid: "Actor.facSub",
    type: "faction",
    name: "Inquisitorius",
    system: { parentUuid: "Actor.facEmp", relations: [] },
  };
  const subFacTok = makeCycleToken(childFacMock, { disjunctus: { cardMode: "default", statusCard: true } });
  await cycleTokenDisplayMode(subFacTok as never);
  assert.equal(getTokenCardMode(subFacTok as never, "faction", true), "subfaction");
  assert.equal(subFacTok.width, 4);
  assert.equal(subFacTok.height, 1);
  // Coerces back to "default" safely if parent disappears
  assert.equal(getTokenCardMode(subFacTok as never, "faction", false), "default");
  await cycleTokenDisplayMode(subFacTok as never);
  assert.equal(getTokenCardMode(subFacTok as never, "faction", true), "normal");
  await cycleTokenDisplayMode(subFacTok as never);
  assert.equal(getTokenCardMode(subFacTok as never, "faction", true), "default");

  // Clock display modes: under (default) -> overlay -> native (displayName=50) -> under (displayName=0)
  const clkActorMock = { id: "clkMode", uuid: "Actor.clkMode", type: "clock", name: "Patrol", system: { category: "mission-bad" } };
  const clkModeTok = makeCycleToken(clkActorMock);
  assert.equal(getTokenClockDisplayMode(clkModeTok as never), "under");
  await cycleTokenDisplayMode(clkModeTok as never);
  assert.equal(getTokenClockDisplayMode(clkModeTok as never), "overlay");
  assert.equal(clkModeTok.displayName, TOKEN_DISPLAY_NAME_NONE);
  await cycleTokenDisplayMode(clkModeTok as never);
  assert.equal(getTokenClockDisplayMode(clkModeTok as never), "native");
  assert.equal(clkModeTok.displayName, TOKEN_DISPLAY_NAME_ALWAYS);
  await cycleTokenDisplayMode(clkModeTok as never);
  assert.equal(getTokenClockDisplayMode(clkModeTok as never), "under");
  assert.equal(clkModeTok.displayName, TOKEN_DISPLAY_NAME_NONE);

  // Clock 3-mode vector layouts at 80px grid
  const clkUnderLayout = computeClockTokenLayout(80, 80, { value: 2, max: 4, count: 1, type: "clock", category: "project" }, "under");
  assert.equal(clkUnderLayout.labelSlot?.mode, "under");
  if (clkUnderLayout.kind === "clock" && clkUnderLayout.labelSlot) {
    assert.ok(clkUnderLayout.circles[0]!.cy < clkUnderLayout.labelSlot.y, "Clock circle sits cleanly above under-label band");
    assert.ok(clkUnderLayout.labelSlot.y + clkUnderLayout.labelSlot.maxHeight / 2 <= 80, "Under label stays inside 80px token bounds");
  }
  const clkOverlayLayout = computeClockTokenLayout(160, 80, { value: 3, max: 6, count: 2, type: "clock", category: "mission-other" }, "overlay");
  assert.equal(clkOverlayLayout.labelSlot?.mode, "overlay");
  assert.equal(clkOverlayLayout.labelSlot?.x, 80);
  assert.equal(clkOverlayLayout.labelSlot?.y, 40);
  assert.ok((clkOverlayLayout.labelSlot?.maxHeight ?? 0) >= 70, "Overlay mode allows using full vertical interior for long names");
  const clkNativeLayout = computeClockTokenLayout(160, 160, { value: 4, max: 8, count: 4, type: "clock", category: "other" }, "native");
  assert.equal(clkNativeLayout.labelSlot, null);

  // Clock Mode 1 under label wraps cleanly up to 2 lines and ellipses longer text
  const wrappedClockName = formatClockUnderLabel(
    "Imperial Security Bureau Orbital Defense Network Intrusion",
    76,
    9.5,
    2,
  );
  const wrappedLines = wrappedClockName.split("\n");
  assert.ok(wrappedLines.length <= 2);
  assert.ok(wrappedClockName.endsWith("…"));
  assert.equal(formatClockUnderLabel("Short Name", 76, 9.5, 2), "Short Name");

  // 2. Comprehensive World Snapshot + 80px Grid Status Card Layouts
  const richWorld = {
    characters: [
      { id: "pcR", uuid: "Actor.pcR", contacts: [{ actorUuid: "Actor.nMerc", standing: 1 as const }], vicePurveyors: ["Actor.nVice"] },
    ],
    crews: [
      {
        id: "crewR",
        uuid: "Actor.crewR",
        name: "Starlight",
        activeZoneUuid: "Actor.zCore",
        zones: ["Actor.zCore", "Actor.zRim"],
        contacts: [],
        relations: [
          { actorUuid: "Actor.fAlly", status: 3 },
          { actorUuid: "Actor.fWar", status: -3 },
        ],
        armoryItems: [
          { id: "arm1", name: "Heavy Blaster", type: "gear", system: { load: 2, fine: true } },
          { id: "arm2", name: "Unselected Rifle", type: "gear", system: { load: 2 } },
        ],
      },
    ],
    factions: [
      { id: "fAlly", uuid: "Actor.fAlly", name: "Rebel Cell" },
      { id: "fWar", uuid: "Actor.fWar", name: "Crimson Sun" },
    ],
    npcs: [
      { id: "nTut1", uuid: "Actor.nTut1", name: "Master Ven", system: { isTutor: true } },
      { id: "nTut2", uuid: "Actor.nTut2", name: "Slicer Nix", system: { isTutor: true } },
      { id: "nSupTut", uuid: "Actor.nSupTut", name: "Cache Tutor", system: { isTutor: true } },
      { id: "nMerc", uuid: "Actor.nMerc", name: "Jek", system: { isMerchant: true } },
      { id: "nVice", uuid: "Actor.nVice", name: "Zora", system: { isVicePurveyor: true } },
    ],
    zones: [
      {
        id: "zCore",
        uuid: "Actor.zCore",
        name: "Corellia",
        known: true,
        npcs: [],
        tutors: [{ actorUuid: "Actor.nTut1", unlocked: true }, { actorUuid: "Actor.nTut2", unlocked: true }],
        merchants: [{ actorUuid: "Actor.nMerc", unlocked: true }],
        medics: [],
      },
      {
        id: "zRim",
        uuid: "Actor.zRim",
        name: "Ryloth",
        known: true,
        npcs: [{ actorUuid: "Actor.nSupTut", role: "Agent" }],
        tutors: [],
        merchants: [],
        medics: [],
      },
    ],
    supplyClocks: [
      {
        id: "sClkR",
        uuid: "Actor.sClkR",
        name: "Stash",
        supplyNpcs: ["Actor.nSupTut"], // bound to zRim -> filtered out while activeZone is zCore
        gearItems: [{ id: "sg1", name: "Thermal Charge", type: "gear", system: { load: 1 } }],
      },
    ],
  };

  const pcRichSnap = buildCharacterCardSnapshot(
    {
      id: "pcR",
      uuid: "Actor.pcR",
      name: "Korr",
      img: "worlds/custom/korr.webp",
      flags: { disjunctus: { selectedTutorUuid: "Actor.nTut1" } },
      items: [
        { id: "sk1", name: "Piloting Skill", type: "skill", system: {} }, // must be excluded from carriedItems
        { id: "g0", name: "Comlink", type: "gear", system: { load: 0, carried: false } }, // load 0 always included
        { id: "g1", name: "Medpac", type: "gear", system: { load: 1, carried: true } },
        { id: "gUnused", name: "Spare Rope", type: "gear", system: { load: 1, carried: false } },
      ],
      system: {
        crewUuid: "Actor.crewR",
        forceSensitive: true,
        stress: { value: 3, max: 6 },
        tempted: false,
        edge: { value: 0 },
        trauma: { conditions: ["Cold"], max: 4 },
        harm: { entries: [{ level: 2, label: "Broken Ribs", toughedOut: false }] },
        load: {
          selected: "discreet",
          discreetMax: 4,
          conspicuousMax: 6,
          carriedArmoryIds: ["arm1"],
          carriedSupplyKeys: [makeSupplyCarryKey("Actor.sClkR", "sg1")],
        },
        clocks: ["Actor.sClkR"],
        downtime: { actionsTaken: 1, extraCoinActions: 2, spendCoin: true },
        levelUp: { xp: 8 },
      },
    },
    richWorld,
    null,
  );

  // Carried items exclude skill items, include load 0 + carried personal + carried armory + carried supply
  assert.deepEqual(
    pcRichSnap.carriedItems.map((i) => i.name),
    ["Heavy Blaster", "Comlink", "Medpac", "Thermal Charge"],
  );
  assert.equal(pcRichSnap.carriedLoad, 4);
  assert.equal(pcRichSnap.selectedTutorUuid, "Actor.nTut1");
  assert.equal(pcRichSnap.selectedTutorName, "Master Ven");
  // Supply Tutor bound to zRim is excluded while crew's active zone is zCore
  assert.deepEqual(
    pcRichSnap.availableTutors.map((t) => t.uuid),
    ["Actor.nTut1", "Actor.nTut2"],
  );
  assert.equal(
    getNextCycledTutorUuid("Actor.nTut1", pcRichSnap.availableTutors),
    "Actor.nTut2",
  );
  assert.equal(
    getNextCycledTutorUuid("Actor.nTut2", pcRichSnap.availableTutors),
    "",
  );
  assert.equal(getActorSelectedTutorUuid({ flags: { disjunctus: { selectedTutorUuid: "Actor.nTut2" } } }), "Actor.nTut2");

  const assertBoxesInside = (
    boxes: ReadonlyArray<{ readonly x: number; readonly y: number; readonly width: number; readonly height: number }>,
    maxW: number,
    maxH: number,
    label: string,
  ) => {
    for (const b of boxes) {
      assert.ok(b.x >= 0, `${label}: x (${b.x}) >= 0`);
      assert.ok(b.y >= 0, `${label}: y (${b.y}) >= 0`);
      assert.ok(b.x + b.width <= maxW + 0.01, `${label}: x+w (${b.x + b.width}) <= ${maxW}`);
      assert.ok(b.y + b.height <= maxH + 0.01, `${label}: y+h (${b.y + b.height}) <= ${maxH}`);
    }
  };

  // PC Compact 6×1 at 80px grid (480×80): Edge omitted when 0, Tempted rect reserved even when inactive
  const compactLayout = computeCharacterCompactLayout(480, 80, pcRichSnap);
  assert.equal(compactLayout.edgeText, null);
  assert.equal(compactLayout.temptedPill?.active, false);
  assert.ok((compactLayout.temptedPill?.rect.width ?? 0) > 30);
  assertBoxesInside(compactLayout.stressRow.boxes, 480, 80, "compact stress");
  assertBoxesInside(compactLayout.traumaRow.boxes, 480, 80, "compact trauma");

  // PC Full 6×2 at 80px grid (480×160): Edge shown even when 0, Load sits next to Items header, Harm/Trauma invoke rects created
  const fullLayout = computeCharacterFullLayout(480, 160, pcRichSnap);
  assert.equal(fullLayout.edgeText.text, "EDGE 0");
  assert.equal(fullLayout.loadText?.text, "DISC 4/4");
  assert.equal(fullLayout.loadText?.y, fullLayout.itemsHeader.y);
  assert.ok((fullLayout.loadText?.x ?? 0) > fullLayout.itemsHeader.x);
  assert.equal(fullLayout.harmEntries.length, 1);
  assert.equal(fullLayout.harmEntries[0]?.harmIndex, 0);
  assert.equal(fullLayout.traumaEntries.length, 1);
  assert.equal(fullLayout.traumaEntries[0]?.condition, "Cold");
  assert.equal(fullLayout.itemLines.length, 4);
  assertBoxesInside(fullLayout.stressRow.boxes, 480, 160, "full stress");
  assertBoxesInside(fullLayout.harmEntries.map((h) => h.rect), 480, 160, "full harms");
  assertBoxesInside(fullLayout.traumaEntries.map((t) => t.rect), 480, 160, "full traumas");

  // Crowded Full PC (6 Harms + 5 Traumas) scales chips into compact grid without overlap or overflow
  const crowdedFull = computeCharacterFullLayout(480, 160, {
    ...pcRichSnap,
    harmEntries: Array.from({ length: 6 }, (_, idx) => ({
      index: idx,
      level: ((idx % 3) + 1) as 1 | 2 | 3,
      label: `Injury ${idx + 1}`,
      toughedOut: false,
    })),
    traumaConditions: ["Cold", "Haunted", "Obsessed", "Paranoid", "Ruthless"],
  });
  assert.equal(crowdedFull.harmEntries.length, 6);
  assert.equal(crowdedFull.traumaEntries.length, 5);
  assertBoxesInside(crowdedFull.harmEntries.map((h) => h.rect), 480, 160, "crowded harms");
  assertBoxesInside(crowdedFull.traumaEntries.map((t) => t.rect), 480, 160, "crowded traumas");
  for (const hChip of crowdedFull.harmEntries) {
    assert.ok(hChip.rect.height <= 12, "Harm invoke chip height stays compact");
    assert.ok(hChip.rect.y + hChip.rect.height < crowdedFull.traumaHeader.y, "Harm chips never cross into Trauma header");
  }
  for (const tChip of crowdedFull.traumaEntries) {
    assert.ok(tChip.rect.height <= 12, "Trauma invoke chip height stays compact");
  }

  // PC Downtime 5×2 at 80px grid (400×160): Tutor is inline with Actions pips; Harm moves to bottom row
  const dtLayout = computeCharacterDowntimeLayout(400, 160, pcRichSnap);
  assert.equal(dtLayout.actionPips.length, 4);
  assert.equal(dtLayout.actionPips[0]?.kind, "free");
  assert.equal(dtLayout.actionPips[0]?.filled, true);
  assert.equal(dtLayout.actionPips[1]?.kind, "free");
  assert.equal(dtLayout.actionPips[1]?.filled, false);
  assert.equal(dtLayout.actionPips[2]?.kind, "coin");
  assert.equal(dtLayout.actionPips[2]?.filled, false);
  assert.equal(dtLayout.tutorRow?.valueText.text, "Master Ven");
  assert.equal(dtLayout.tutorRow?.label.y, dtLayout.actionsLabel.y);
  assert.ok(dtLayout.harmRow.labelY > dtLayout.actionsLabel.y, "Harm renders cleanly below Actions & Tutor row");
  assertBoxesInside(dtLayout.stressRow.boxes, 400, 160, "downtime stress");
  assertBoxesInside(dtLayout.actionPips, 400, 160, "downtime action pips");
  // When no tutors are available in the zone, tutorRow is omitted completely
  const noTutorDt = computeCharacterDowntimeLayout(400, 160, { ...pcRichSnap, availableTutors: [], selectedTutorUuid: "", selectedTutorName: "" });
  assert.equal(noTutorDt.tutorRow, null);

  // Actualized PCs omit Tempted button across all PC card modes
  const actualizedSnap = { ...pcRichSnap, actualized: true, tempted: false };
  assert.equal(computeCharacterCompactLayout(480, 80, actualizedSnap).temptedPill, null);
  assert.equal(computeCharacterFullLayout(480, 160, actualizedSnap).temptedPill, null);
  assert.equal(computeCharacterDowntimeLayout(400, 160, actualizedSnap).temptedPill, null);

  // NPC active/inactive Merchant/Tutor/Vice Purveyor flags at 400×80 (5×1)
  const npcMercSnap = buildNpcStatusCardSnapshot(
    { id: "nMerc", uuid: "Actor.nMerc", name: "Jek", system: { isMerchant: true, isTutor: true } },
    richWorld,
  );
  const npcMercLayout = computeNpcStatusCardLayout(400, 80, npcMercSnap);
  assert.equal(npcMercLayout.serviceIcons.length, 2);
  assert.equal(npcMercLayout.serviceIcons[0]?.kind, "merchant");
  assert.equal(npcMercLayout.serviceIcons[0]?.active, true);
  assert.equal(npcMercLayout.serviceIcons[1]?.kind, "tutor");
  assert.equal(npcMercLayout.serviceIcons[1]?.active, false);

  const npcViceSnap = buildNpcStatusCardSnapshot(
    { id: "nVice", uuid: "Actor.nVice", name: "Zora", system: { isVicePurveyor: true } },
    richWorld,
  );
  assert.equal(npcViceSnap.vicePurveyorActive, true);

  // Crew 4×1 card at 320×80: Infamy pips, Active Zone (no Crew Tier)
  assert.equal(toRomanNumeral(3), "III");
  const crewSnap = buildCrewStatusCardSnapshot(
    {
      name: "Starlight",
      system: { infamyModifier: 1, coin: 3, activeZoneUuid: "Actor.zCore", zones: ["Actor.zCore", "Actor.zRim"], levelUp: { level: 3 } },
    },
    richWorld,
  );
  assert.equal(crewSnap.infamy, 3); // 2 known zones + 1 modifier
  assert.equal(crewSnap.activeZoneName, "Corellia");
  const crewLayout = computeCrewStatusCardLayout(320, 80, crewSnap);
  assert.equal(crewLayout.infamyRow.boxes.filter((b) => b.filled).length, 3);
  assert.equal(crewLayout.activeZoneText?.text, "Corellia");

  // Faction Ally flag (+3), At War sabers (-3), and Subfaction indent
  const allyFacSnap = buildFactionStatusCardSnapshot(
    { id: "fAlly", uuid: "Actor.fAlly", name: "Rebel Cell", system: { tier: 3, parentUuid: "Actor.fParent" } },
    richWorld,
  );
  const warFacSnap = buildFactionStatusCardSnapshot(
    { id: "fWar", uuid: "Actor.fWar", name: "Crimson Sun", system: { tier: 5 } },
    richWorld,
  );
  const allyDefault = computeFactionStatusCardLayout(320, 80, allyFacSnap, "default");
  const allySub = computeFactionStatusCardLayout(320, 80, allyFacSnap, "subfaction");
  const warLayout = computeFactionStatusCardLayout(320, 80, warFacSnap, "default");
  assert.equal(allyDefault.statusIcon?.kind, "allyFlag");
  assert.equal(warLayout.statusIcon?.kind, "atWar");
  assert.equal(allySub.isSubfaction, true);
  assert.ok(allySub.treeConnector !== null);
  assert.ok(allySub.nameX > allyDefault.nameX);
  assert.ok(allySub.nameFontSize < allyDefault.nameFontSize);

  // Zone Current Zone pill & Known pill
  const zCoreSnap = buildZoneStatusCardSnapshot(
    { id: "zCore", uuid: "Actor.zCore", name: "Corellia", system: { heat: 3, known: false, rep: 2 } },
    null,
    richWorld,
  );
  assert.equal(zCoreSnap.isCurrentZone, true);
  const zCoreLayout = computeZoneStatusCardLayout(400, 80, zCoreSnap);
  assert.equal(zCoreLayout.currentZonePill.active, true);
  assert.equal(zCoreLayout.knownPill.active, false);
  assertBoxesInside(zCoreLayout.heatRow.boxes, 400, 80, "zone heat");
  assertBoxesInside(zCoreLayout.repRow.boxes, 400, 80, "zone rep");
  assertBoxesInside(crewLayout.infamyRow.boxes, 320, 80, "crew infamy");

  // 3. Downtime extraCoinActions increments when spending Coin and resets on Reset
  const coinPcUpdates: Array<Record<string, unknown>> = [];
  const coinPc = {
    id: "pcCoin",
    uuid: "Actor.pcCoin",
    name: "Korr",
    type: "character",
    system: {
      stress: { value: 2, max: 6 },
      tempted: false,
      coin: 3,
      stash: 0,
      downtime: { actionsTaken: 2, extraCoinActions: 0, spendCoin: true },
    },
    async update(patch: Record<string, unknown>) {
      coinPcUpdates.push(patch);
      if ("system.coin" in patch) coinPc.system.coin = Number(patch["system.coin"]);
      if ("system.stress.value" in patch) coinPc.system.stress.value = Number(patch["system.stress.value"]);
      if ("system.downtime.actionsTaken" in patch) coinPc.system.downtime.actionsTaken = Number(patch["system.downtime.actionsTaken"]);
      if ("system.downtime.extraCoinActions" in patch) coinPc.system.downtime.extraCoinActions = Number(patch["system.downtime.extraCoinActions"]);
      if ("system.downtime.spendCoin" in patch) coinPc.system.downtime.spendCoin = Boolean(patch["system.downtime.spendCoin"]);
      return coinPc;
    },
  };
  await consumeDowntimeAction(coinPc as unknown as never);
  assert.equal(coinPc.system.coin, 2);
  assert.equal(coinPc.system.downtime.extraCoinActions, 1);

  await handleIndulgeVice(coinPc as unknown as never);
  assert.equal(coinPc.system.coin, 0);
  assert.equal(coinPc.system.downtime.extraCoinActions, 2);

  await handleResetDowntime(coinPc as unknown as never);
  assert.equal(coinPc.system.downtime.actionsTaken, 0);
  assert.equal(coinPc.system.downtime.extraCoinActions, 0);
  assert.equal(coinPc.system.downtime.spendCoin, false);
});

test("form field uniqueness audit: no duplicate non-radio names across sheet PARTS, syncTarget mirroring, and trainTutor guard", () => {
  const sheetClasses = [
    CharacterSheet,
    ContactSheet,
    ClockSheet,
    CrewSheet,
    FactionSheet,
    ZoneSheet,
    AbilitySheet,
    ClassSheet,
    GearSheet,
    HeritageSheet,
    SkillSheet,
    UpgradeSheet,
  ] as const;

  const extractFormNames = (src: string): string[] => {
    const names: string[] = [];
    const tagRe = /<(input|select|textarea|prose-mirror)\b([^>]*)>/gi;
    for (const match of src.matchAll(tagRe)) {
      const tag = (match[1] ?? "").toLowerCase();
      const attrs = match[2] ?? "";
      const typeMatch = /\btype=["']([^"']+)["']/i.exec(attrs);
      const inputType = (typeMatch?.[1] ?? "").toLowerCase();
      if (tag === "input" && inputType === "radio") continue;
      const nameMatch = /\bname=["']([^"']+)["']/i.exec(attrs);
      if (nameMatch?.[1]) {
        names.push(nameMatch[1]);
      }
    }
    const partialRe = /\{\{>\s*(disjunctus-inline-edit|disjunctus-rich-text)\b([\s\S]*?)\}\}/g;
    for (const match of src.matchAll(partialRe)) {
      const args = match[2] ?? "";
      const nameMatch = /\bname=["']([^"']+)["']/.exec(args);
      if (nameMatch?.[1]) {
        names.push(nameMatch[1]);
      }
    }
    return names;
  };

  for (const SheetCls of sheetClasses) {
    const parts = (SheetCls as { PARTS?: Record<string, { template?: string }> }).PARTS ?? {};
    const counts = new Map<string, number>();
    for (const part of Object.values(parts)) {
      const tpl = part.template ?? "";
      const diskPath = path.normalize(tpl.replace(/^systems\//, ""));
      const src = fs.readFileSync(diskPath, "utf8");
      for (const fieldName of extractFormNames(src)) {
        counts.set(fieldName, (counts.get(fieldName) ?? 0) + 1);
      }
    }

    for (const [fieldName, count] of counts.entries()) {
      if (SheetCls === ContactSheet && fieldName === "system.factionRole" && count === 2) {
        const contactSrc = fs.readFileSync("disjunctus/templates/contact-sheet.hbs", "utf8");
        assert.ok(
          contactSrc.includes("{{#if (or settingsOpen (not editable))}}") &&
            contactSrc.includes("{{#if settingsOpen}}"),
          "ContactSheet system.factionRole duplicate must remain guarded by mutually exclusive settingsOpen blocks",
        );
        continue;
      }
      assert.equal(
        count,
        1,
        `${SheetCls.name} has duplicate non-radio form field name="${fieldName}" (${count} occurrences)`,
      );
    }
  }

  // Character Vice canonical vs mirrored inline-edit + trainTutor form-submit suppression
  const headerHbs = fs.readFileSync("disjunctus/templates/character/header.hbs", "utf8");
  const downtimeHbs = fs.readFileSync("disjunctus/templates/character/downtime.hbs", "utf8");
  assert.match(headerHbs, /name="system\.vice"/);
  assert.doesNotMatch(downtimeHbs, /name="system\.vice"/);
  assert.match(downtimeHbs, /syncTarget="system\.vice"/);
  const trainTutorTags = downtimeHbs.match(/<input\b[^>]*name="trainTutor"[^>]*>/g) ?? [];
  assert.equal(trainTutorTags.length, 2);
  for (const tag of trainTutorTags) {
    assert.match(tag, /data-no-form-submit="true"/);
  }

  // transformCharacterSubmitData strips trainTutor immutably
  const rawSubmit = {
    name: "Kaelen",
    trainTutor: "Actor.tutor1",
    system: { edge: { value: 2 }, vice: "Gambling" },
  };
  const transformed = transformCharacterSubmitData(rawSubmit, {
    name: "Kaelen",
    system: { useAliasAsName: false, actualized: false, stress: { max: 9 } },
  });
  assert.equal("trainTutor" in transformed, false);
  assert.equal(rawSubmit.trainTutor, "Actor.tutor1");
  assert.equal((transformed.system as { vice: string }).vice, "Gambling");

  // bindInlineClickEdits bidirectional mirroring between canonical and syncTarget controls
  type Listener = (ev: Event) => void;
  class MockEl {
    hidden = false;
    textContent = "";
    value = "";
    placeholder = "";
    dataset: Record<string, string | undefined> = {};
    private readonly attrs = new Map<string, string>();
    private readonly classes = new Set<string>();
    private readonly listeners = new Map<string, Listener[]>();
    classList = {
      toggle: (cls: string, force?: boolean) => {
        const next = force ?? !this.classes.has(cls);
        if (next) this.classes.add(cls);
        else this.classes.delete(cls);
        return next;
      },
      contains: (cls: string) => this.classes.has(cls),
    };
    parentContainer: MockEl | null = null;
    childDisplay: MockEl | null = null;
    childInput: MockEl | null = null;
    queryAllMap = new Map<string, MockEl[]>();

    setAttribute(k: string, v: string): void {
      this.attrs.set(k, v);
    }
    getAttribute(k: string): string | null {
      return this.attrs.get(k) ?? null;
    }
    querySelector(sel: string): MockEl | null {
      if (sel === ".inline-click-display") return this.childDisplay;
      if (sel === ".inline-click-input") return this.childInput;
      return null;
    }
    querySelectorAll(sel: string): MockEl[] {
      return this.queryAllMap.get(sel) ?? [];
    }
    closest(sel: string): MockEl | null {
      return sel === ".inline-click-edit" ? this.parentContainer : null;
    }
    addEventListener(type: string, fn: Listener): void {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    dispatchEvent(ev: Event): boolean {
      for (const fn of this.listeners.get(ev.type) ?? []) {
        fn(ev);
      }
      return true;
    }
    focus(): void {}
    select(): void {}
    blur(): void {
      this.dispatchEvent(new Event("blur"));
    }
  }

  const makeInlinePair = (opts: {
    name?: string;
    syncTarget?: string;
    value: string;
  }): { container: MockEl; display: MockEl; input: MockEl } => {
    const container = new MockEl();
    container.dataset.placeholder = "Add vice...";
    const display = new MockEl();
    display.textContent = opts.value || "Add vice...";
    const input = new MockEl();
    input.value = opts.value;
    input.placeholder = "Add vice...";
    input.hidden = true;
    input.parentContainer = container;
    if (opts.name) input.setAttribute("name", opts.name);
    if (opts.syncTarget) input.dataset.syncTarget = opts.syncTarget;
    container.childDisplay = display;
    container.childInput = input;
    return { container, display, input };
  };

  const root = new MockEl();
  const headerPair = makeInlinePair({ name: "system.vice", value: "Sabacc" });
  const downtimePair = makeInlinePair({ syncTarget: "system.vice", value: "Sabacc" });
  root.queryAllMap.set(".inline-click-edit", [headerPair.container, downtimePair.container]);
  root.queryAllMap.set(".inline-click-input[data-sync-target]", [downtimePair.input]);
  root.queryAllMap.set("input[name], textarea[name]", [headerPair.input]);

  bindInlineClickEdits(root as unknown as HTMLElement, true);

  let canonicalChangeEvents = 0;
  let canonicalBubbles = false;
  headerPair.input.addEventListener("change", (ev) => {
    canonicalChangeEvents += 1;
    canonicalBubbles = ev.bubbles;
  });

  // Editing mirror propagates to canonical and suppresses mirror's own change propagation
  downtimePair.display.dispatchEvent(new Event("click"));
  downtimePair.input.value = "Spice";
  downtimePair.input.blur();
  let mirrorPropagated = true;
  const mirrorChangeEv = new Event("change", { bubbles: true });
  mirrorChangeEv.stopPropagation = () => {
    mirrorPropagated = false;
  };
  downtimePair.input.dispatchEvent(mirrorChangeEv);

  assert.equal(mirrorPropagated, false);
  assert.equal(headerPair.input.value, "Spice");
  assert.equal(headerPair.display.textContent, "Spice");
  assert.equal(canonicalChangeEvents, 1);
  assert.equal(canonicalBubbles, true);

  // Editing canonical updates mirror input and display
  headerPair.display.dispatchEvent(new Event("click"));
  headerPair.input.value = "Deathsticks";
  headerPair.input.blur();
  assert.equal(downtimePair.input.value, "Deathsticks");
  assert.equal(downtimePair.display.textContent, "Deathsticks");

  // BaseDisjunctusActorSheet._onChangeForm ignores data-no-form-submit="true" and unnamed inputs
  class MockHtmlBase {
    readonly dataset: Record<string, string | undefined>;
    private readonly fieldName: string | null;
    constructor(fieldName: string | null, noFormSubmit?: string) {
      this.fieldName = fieldName;
      this.dataset = noFormSubmit ? { noFormSubmit } : {};
    }
    getAttribute(attr: string): string | null {
      return attr === "name" ? this.fieldName : null;
    }
  }

  const g = globalThis as Record<string, unknown>;
  const prevHtmlElement = g.HTMLElement;
  const baseProto = Object.getPrototypeOf(BaseDisjunctusActorSheet.prototype) as {
    _onChangeForm: (formConfig: unknown, event: Event) => void;
  };
  const prevSuperOnChangeForm = baseProto._onChangeForm;
  const forwardedTargets: unknown[] = [];

  try {
    g.HTMLElement = MockHtmlBase;
    baseProto._onChangeForm = (_cfg: unknown, ev: Event) => {
      forwardedTargets.push(ev.target);
    };

    const sheetStub = Object.create(BaseDisjunctusActorSheet.prototype) as BaseDisjunctusActorSheet;
    const makeEv = (target: unknown): Event => ({ target }) as unknown as Event;

    sheetStub._onChangeForm({}, makeEv(new MockHtmlBase(null)));
    sheetStub._onChangeForm({}, makeEv(new MockHtmlBase("trainTutor", "true")));
    const edgeTarget = new MockHtmlBase("system.edge.value");
    sheetStub._onChangeForm({}, makeEv(edgeTarget));

    assert.deepEqual(forwardedTargets, [edgeTarget]);
  } finally {
    baseProto._onChangeForm = prevSuperOnChangeForm;
    if (prevHtmlElement === undefined) {
      delete g.HTMLElement;
    } else {
      g.HTMLElement = prevHtmlElement;
    }
  }
});

test("Sidebar subtab ordering/filters, Crew tier schema removal, and ReX Force pip attribute enforcement", async () => {
  // 1. Crews subtab precedes Factions subtab
  assert.deepEqual(
    FACTIONS_SUBTABS.map((s) => s.key),
    ["crews", "factions"],
  );

  // 2. Gear sidebar includes "other" subtab for gear without weapon/armor/tool tags
  assert.deepEqual(
    GEAR_SUBTABS.map((s) => s.key),
    ["weapons", "armor", "tools", "other", "special", "all"],
  );
  const otherSub = GEAR_SUBTABS.find((s) => s.key === "other")!;
  const mkGear = (tags: string[], rarity = "common") =>
    ({ type: "gear", system: { itemTags: tags, rarity } }) as unknown as Item;
  assert.equal(otherSub.matches(mkGear([])), true);
  assert.equal(otherSub.matches(mkGear(["Utility"])), true);
  assert.equal(otherSub.matches(mkGear(["Weapon"])), false);
  assert.equal(otherSub.matches(mkGear(["armor"])), false);
  assert.equal(otherSub.matches(mkGear(["Tool"])), false);

  // 3. CrewData schema has no tier field (while Faction tier remains)
  const crewFields = CrewData.defineSchema();
  assert.equal("tier" in crewFields, false);
  const factionFields = FactionData.defineSchema();
  assert.equal("tier" in factionFields, true);

  // 4. filterForcePipActionsForAttribute & isForcePipActionValidForReclaim enforce matching attribute
  const allForceChoices = [
    { value: "insight::survey", label: "Survey (Perception, 0/1)" },
    { value: "prowess::skirmish", label: "Skirmish (Might, 0/1)" },
    { value: "resolve::attune", label: "Attune (Willpower, 0/1)" },
  ];
  assert.deepEqual(filterForcePipActionsForAttribute(allForceChoices, "prowess"), [
    { value: "prowess::skirmish", label: "Skirmish (Might, 0/1)" },
  ]);
  assert.deepEqual(filterForcePipActionsForAttribute(allForceChoices, "resolve"), [
    { value: "resolve::attune", label: "Attune (Willpower, 0/1)" },
  ]);
  assert.equal(filterForcePipActionsForAttribute(allForceChoices, "none").length, 3);
  assert.deepEqual(
    filterForcePipActionsForAttribute([{ value: "insight::survey", label: "Survey" }], "prowess"),
    [{ value: "none", label: "No Action Under Force Pip Cap" }],
  );

  assert.equal(isForcePipActionValidForReclaim("prowess::skirmish", "prowess"), true);
  assert.equal(isForcePipActionValidForReclaim("insight::survey", "prowess"), false);
  assert.equal(isForcePipActionValidForReclaim("none", "prowess"), true);
  assert.equal(isForcePipActionValidForReclaim("insight::survey", "none"), true);

  // 5. buildBreakTemptationEventBlueprint links forcePipAction to reclaimAttr and defaults within attribute
  const bp = buildBreakTemptationEventBlueprint({
    actorName: "Kaelen",
    heritageItemId: "her1",
    alignment: "light",
    tenets: [{ original: "Protect the weak.", current: "Protect the weak.", status: "intact" }],
    unreclaimedAttributes: [
      { key: "prowess", displayName: "Body" },
      { key: "resolve", displayName: "Spirit" },
    ],
    forcePipActions: allForceChoices,
    existingTraumas: [],
    singleTenetIndex: 0,
  });
  const forceField = bp.options[0]?.inputs?.find((f) => f.name === "forcePipAction");
  assert.equal(forceField?.kind, "select");
  if (forceField?.kind === "select") {
    assert.equal(forceField.filterByPrefixInput, "reclaimAttr");
    assert.equal(forceField.defaultValue, "prowess::skirmish");
  }
  const normalized = normalizeEventBlueprint(bp);
  const normForce = normalized?.options[0]?.inputs?.find((f) => f.name === "forcePipAction");
  assert.equal(normForce?.kind, "select");
  if (normForce?.kind === "select") {
    assert.equal(normForce.filterByPrefixInput, "reclaimAttr");
    assert.equal(normForce.emptyOptionLabel, "No Action Under Force Pip Cap");
  }

  // 6. applyEventOption rejects mismatched forcePipAction during rexTenet reward application
  let updatedActorPayloads: Record<string, unknown>[] = [];
  let updatedHeritageCount = 0;
  const mockHeritage = {
    id: "h1",
    type: "heritage",
    system: {
      alignment: "light",
      tenets: [{ original: "Old", current: "Old", status: "intact" }],
    },
    update: async () => {
      updatedHeritageCount += 1;
    },
  };
  const queuedEvent = normalizePendingEvent({
    ...bp,
    id: "evt-rex-1",
    kind: "ad-hoc",
    createdAt: Date.now(),
  })!;
  const mockChar = {
    id: "c1",
    uuid: "Actor.c1",
    name: "Kaelen",
    type: "character",
    isOwner: true,
    system: {
      tempted: true,
      stress: { value: 9, max: 9 },
      actualized: false,
      attributes: {
        insight: { reclaimed: false, actions: { survey: { visible: true, pips: 1, forcePips: 0 } } },
        prowess: { reclaimed: false, actions: { skirmish: { visible: true, pips: 1, forcePips: 0 } } },
        resolve: { reclaimed: false, actions: { attune: { visible: true, pips: 1, forcePips: 0 } } },
      },
      pendingEvents: [queuedEvent],
    },
    items: makeMockItems([mockHeritage]),
    update: async (payload: Record<string, unknown>) => {
      updatedActorPayloads.push(payload);
    },
  } as unknown as DisjunctusActor;

  const opt = bp.options[0]!;
  const mismatchOk = await applyEventOption(mockChar, "evt-rex-1", opt.id, {
    tenetText: "Updated Tenet",
    reclaimAttr: "prowess",
    forcePipAction: "insight::survey",
  });
  assert.equal(mismatchOk, false);
  assert.equal(updatedHeritageCount, 0);
  assert.equal(updatedActorPayloads.length, 0);

  const matchOk = await applyEventOption(mockChar, "evt-rex-1", opt.id, {
    tenetText: "Updated Tenet",
    reclaimAttr: "prowess",
    forcePipAction: "prowess::skirmish",
  });
  assert.equal(matchOk, true);
  assert.equal(updatedHeritageCount, 1);
  assert.equal(updatedActorPayloads[0]?.["system.attributes.prowess.reclaimed"], true);
  assert.equal(updatedActorPayloads[0]?.["system.attributes.prowess.actions.skirmish.forcePips"], 1);

  // 7. Gray Reforge verb/status, legacy "replaced" migration, and Entered Temptation explainer HTML
  assert.deepEqual(getTraditionActionVerb("light"), {
    verb: "Reinterpret",
    pastVerb: "Reinterpreted",
    status: "reinterpreted",
  });
  assert.deepEqual(getTraditionActionVerb("dark"), {
    verb: "Reject",
    pastVerb: "Rejected",
    status: "rejected",
  });
  assert.deepEqual(getTraditionActionVerb("gray"), {
    verb: "Reforge",
    pastVerb: "Reforged",
    status: "reforged",
  });

  const darkExplainer = getReXExplainerHtml("dark");
  const lightExplainer = getReXExplainerHtml("light");
  const grayExplainer = getReXExplainerHtml("gray");
  assert.ok(darkExplainer.includes("<strong>Reject</strong>"));
  assert.ok(darkExplainer.includes("rejection"));
  assert.ok(lightExplainer.includes("<strong>Reinterpret</strong>"));
  assert.ok(lightExplainer.includes("interpretation"));
  assert.ok(grayExplainer.includes("<strong>Reforge</strong>"));
  assert.ok(grayExplainer.includes("reforging"));
  assert.ok(grayExplainer.includes("1 Force pip to an action in that attribute"));

  const temptGray = buildEnterTemptationEventBlueprint("Rook", "gray");
  assert.ok(temptGray.options[0]?.description.includes("<strong>Reforge</strong>"));

  const migratedHeritage = HeritageData.migrateData({
    alignment: "gray",
    tenets: [{ original: "A", current: "B", status: "replaced" }],
  });
  assert.deepEqual(migratedHeritage.tenets, [{ original: "A", current: "B", status: "reforged" }]);
  assert.equal(
    getHeritageSystem({ system: { alignment: "gray", tenets: [{ original: "A", current: "B", status: "replaced" }] } })
      .tenets[0]?.status,
    "reforged",
  );
});

test("Fix 1: orphan-link cleanup planners, consolidated patches, and active-GM prune execution", async () => {
  const npcDel = { id: "npc1", uuid: "Actor.npc1", type: "npc" };
  const npcKeep = { id: "npc2", uuid: "Actor.npc2", type: "npc" };
  const clkDel = { id: "clk1", uuid: "Actor.clk1", type: "clock" };
  const facDel = { id: "fac1", uuid: "Actor.fac1", type: "faction" };
  const zoneDel = { id: "zone1", uuid: "Actor.zone1", type: "zone" };
  const crewDel = { id: "crew1", uuid: "Actor.crew1", type: "crew" };

  const worldSnaps = [
    {
      id: "pc1",
      uuid: "Actor.pc1",
      type: "character",
      selectedTutorUuid: "Actor.npc1",
      system: {
        crewUuid: "Actor.crew1",
        clocks: ["Actor.clk1", "Actor.clkKeep"],
        contacts: [
          { actorUuid: "Actor.npc1", standing: 1 },
          { actorUuid: "Actor.npc2", standing: 0 },
        ],
        vicePurveyors: ["Actor.npc1", "Actor.npc2"],
        load: {
          carriedSupplyKeys: ["Actor.clk1::itemA", "Actor.clkKeep::itemB"],
          carriedArmoryIds: ["arm1"],
        },
      },
    },
    {
      id: "pcClean",
      uuid: "Actor.pcClean",
      type: "character",
      selectedTutorUuid: "Actor.npc2",
      system: {
        crewUuid: "",
        clocks: ["Actor.clkKeep"],
        contacts: [{ actorUuid: "Actor.npc2", standing: 0 }],
        vicePurveyors: ["Actor.npc2"],
        load: { carriedSupplyKeys: ["Actor.clkKeep::itemB"], carriedArmoryIds: [] },
      },
    },
    {
      id: "zone1",
      uuid: "Actor.zone1",
      type: "zone",
      system: {
        pointOfContactUuid: "Actor.npc1",
        factions: ["Actor.fac1", "Actor.facKeep"],
        npcs: [{ actorUuid: "Actor.npc1", role: "Fixer" }, { actorUuid: "Actor.npc2", role: "Ally" }],
        tutors: [{ actorUuid: "Actor.npc1", unlocked: true }],
        merchants: [{ actorUuid: "Actor.npc1", unlocked: true }],
        medics: [{ actorUuid: "Actor.npc1", unlocked: false }],
        clocks: ["Actor.clk1"],
      },
    },
    {
      id: "clkKeep",
      uuid: "Actor.clkKeep",
      type: "clock",
      system: {
        supplyNpcs: ["Actor.npc1", "Actor.npc2"],
      },
    },
    {
      id: "crew1",
      uuid: "Actor.crew1",
      type: "crew",
      system: {
        activeZoneUuid: "Actor.zone1",
        zones: ["Actor.zone1", "Actor.zoneKeep"],
        contacts: [{ actorUuid: "Actor.npc1", standing: 1 }],
        clocks: ["Actor.clk1"],
        relations: [{ actorUuid: "Actor.fac1", status: -2 }, { actorUuid: "Actor.facKeep", status: 1 }],
      },
    },
    {
      id: "facChild",
      uuid: "Actor.facChild",
      type: "faction",
      system: {
        parentUuid: "Actor.fac1",
        clocks: ["Actor.clk1"],
        relations: [{ actorUuid: "Actor.fac1", status: 3 }, { actorUuid: "Actor.crew1", status: -1 }],
      },
    },
    {
      id: "npc2",
      uuid: "Actor.npc2",
      type: "npc",
      system: {
        factionUuid: "Actor.fac1",
        factionName: "Syndicate",
        factionRole: "Enforcer",
        clocks: ["Actor.clk1"],
      },
    },
  ];

  // 1. Deleting NPC produces consolidated patches and touches pcClean not at all
  const npcPatches = planDeletedActorCleanup(npcDel, worldSnaps);
  assert.equal(npcPatches.some((p) => p.actorId === "pcClean"), false);
  const pcNpcPatch = npcPatches.find((p) => p.actorId === "pc1")?.update;
  assert.deepEqual(pcNpcPatch?.["system.contacts"], [{ actorUuid: "Actor.npc2", standing: 0 }]);
  assert.deepEqual(pcNpcPatch?.["system.vicePurveyors"], ["Actor.npc2"]);
  assert.equal(pcNpcPatch?.["flags.disjunctus.selectedTutorUuid"], "");
  const zoneNpcPatch = npcPatches.find((p) => p.actorId === "zone1")?.update;
  assert.equal(zoneNpcPatch?.["system.pointOfContactUuid"], "");
  assert.deepEqual(zoneNpcPatch?.["system.npcs"], [{ actorUuid: "Actor.npc2", role: "Ally" }]);
  assert.deepEqual(zoneNpcPatch?.["system.tutors"], []);
  assert.deepEqual(zoneNpcPatch?.["system.merchants"], []);
  assert.deepEqual(zoneNpcPatch?.["system.medics"], []);
  assert.deepEqual(npcPatches.find((p) => p.actorId === "clkKeep")?.update["system.supplyNpcs"], ["Actor.npc2"]);

  // 2. Deleting Clock prunes clocks + matching carriedSupplyKeys in one patch
  const clkPatches = planDeletedActorCleanup(clkDel, worldSnaps);
  assert.equal(clkPatches.some((p) => p.actorId === "pcClean"), false);
  const pcClkPatch = clkPatches.find((p) => p.actorId === "pc1")?.update;
  assert.deepEqual(pcClkPatch?.["system.clocks"], ["Actor.clkKeep"]);
  assert.deepEqual(pcClkPatch?.["system.load.carriedSupplyKeys"], ["Actor.clkKeep::itemB"]);

  // 3. Deleting Faction clears parentUuid, npc faction fields, zone factions, and relations
  const facPatches = planDeletedActorCleanup(facDel, worldSnaps);
  const npcFacPatch = facPatches.find((p) => p.actorId === "npc2")?.update;
  assert.deepEqual(npcFacPatch, {
    "system.factionUuid": "",
    "system.factionName": "",
    "system.factionRole": "",
  });
  assert.equal(facPatches.find((p) => p.actorId === "facChild")?.update["system.parentUuid"], "");

  // 4. Deleting Zone clears crew.zones + crew.activeZoneUuid
  const zonePatches = planDeletedActorCleanup(zoneDel, worldSnaps);
  assert.deepEqual(zonePatches.find((p) => p.actorId === "crew1")?.update, {
    "system.zones": ["Actor.zoneKeep"],
    "system.activeZoneUuid": "",
  });

  // 5. Deleting Crew clears pc.crewUuid + carriedArmoryIds and faction relations
  const crewPatches = planDeletedActorCleanup(crewDel, worldSnaps);
  assert.deepEqual(crewPatches.find((p) => p.actorId === "pc1")?.update, {
    "system.crewUuid": "",
    "system.load.carriedArmoryIds": [],
  });
  assert.deepEqual(crewPatches.find((p) => p.actorId === "facChild")?.update["system.relations"], [
    { actorUuid: "Actor.fac1", status: 3 },
  ]);

  // 6. planWorldOrphanLinkPrune catches pre-existing dead UUIDs while keeping live ones
  const liveOnlyWorld = [
    ...worldSnaps.filter((a) => a.id !== "pcClean" && a.id !== "npcKeep"),
    { id: "facKeep", uuid: "Actor.facKeep", type: "faction", system: { clocks: [], relations: [] } },
    { id: "zoneKeep", uuid: "Actor.zoneKeep", type: "zone", system: { factions: [], npcs: [], tutors: [], merchants: [], medics: [], clocks: [] } },
  ];
  // Remove npc1, clk1, fac1 -> simulate actors deleted before hook ran
  const deadTargetIds = new Set([npcDel.id, clkDel.id, facDel.id]);
  const brokenWorld = liveOnlyWorld.filter((a) => !deadTargetIds.has(a.id));
  const orphanPatches = planWorldOrphanLinkPrune(brokenWorld);
  const orphanPc1 = orphanPatches.find((p) => p.actorId === "pc1")?.update;
  assert.deepEqual(orphanPc1?.["system.contacts"], [{ actorUuid: "Actor.npc2", standing: 0 }]);
  assert.deepEqual(orphanPc1?.["system.clocks"], ["Actor.clkKeep"]);
  assert.deepEqual(orphanPc1?.["system.load.carriedSupplyKeys"], ["Actor.clkKeep::itemB"]);
  assert.equal(orphanPc1?.["flags.disjunctus.selectedTutorUuid"], "");

  // 7. cleanupDeletedActorLinks & pruneOrphanActorLinks respect isActiveGM and dispatch updates
  const prevUser = { ...(game.user ?? { id: "gm-1", isGM: true, isActiveGM: true }) };
  const prevActors = [...mockState.actorStore];
  try {
    const dispatches: Array<{ id: string; payload: Record<string, unknown> }> = [];
    const pcDoc = {
      id: "pc1",
      uuid: "Actor.pc1",
      type: "character",
      name: "Vey",
      isOwner: true,
      system: {
        crewUuid: "",
        clocks: ["Actor.clkDead", "Actor.clkLive"],
        contacts: [],
        vicePurveyors: [],
        load: { carriedSupplyKeys: ["Actor.clkDead::s1"], carriedArmoryIds: [] },
      },
      flags: { disjunctus: { selectedTutorUuid: "Actor.npcDead" } },
      update: async (payload: Record<string, unknown>) => {
        dispatches.push({ id: "pc1", payload });
      },
    };
    const clkLive = {
      id: "clkLive",
      uuid: "Actor.clkLive",
      type: "clock",
      name: "Live Clock",
      isOwner: true,
      system: { supplyNpcs: [] },
      update: async () => undefined,
    };
    mockState.actorStore.splice(0, mockState.actorStore.length, pcDoc as never, clkLive as never);

    game.user = { id: "p1", name: "Player", isGM: false, isActiveGM: false };
    assert.equal(await cleanupDeletedActorLinks(clkDel), 0);
    assert.equal(await pruneOrphanActorLinks(), 0);
    assert.equal(dispatches.length, 0);

    game.user = { id: "gm", name: "GM", isGM: true, isActiveGM: true };
    const updatedFromDelete = await cleanupDeletedActorLinks({
      id: "clkDead",
      uuid: "Actor.clkDead",
      type: "clock",
    });
    assert.equal(updatedFromDelete, 1);
    assert.deepEqual(dispatches[0]?.payload, {
      "system.clocks": ["Actor.clkLive"],
      "system.load.carriedSupplyKeys": [],
    });

    dispatches.length = 0;
    const prunedCount = await pruneOrphanActorLinks();
    assert.equal(prunedCount, 1);
    assert.equal(dispatches[0]?.payload["flags.disjunctus.selectedTutorUuid"], "");
  } finally {
    game.user = prevUser as never;
    mockState.actorStore.splice(0, mockState.actorStore.length, ...prevActors);
  }
});

test("TODO batch 4: Start Downtime clears Edge, public log rendering, and pure change-log helpers", () => {
  // 1. Start Downtime macro clears system.edge.value = 0
  const macroPath = path.resolve("macros/start-downtime.js");
  const macroSource = fs.readFileSync(macroPath, "utf8");
  assert.ok(macroSource.includes('"system.edge.value": 0'), "start-downtime.js must reset Edge to 0");

  // 2. sameRecipientSet normalizes order, whitespace, and duplicates
  assert.equal(sameRecipientSet(["p1", "gm-1", "p1"], ["gm-1", " p1 "]), true);
  assert.equal(sameRecipientSet(["p1", "gm-1"], ["p2", "gm-1"]), false);
  assert.equal(sameRecipientSet(undefined, []), true);

  // 3. coalescePatchOps merges sequential updates to same path & drops round-trip no-ops
  const coalesced = coalescePatchOps([
    { kind: "updateField", actorUuid: "Actor.pc1", path: "system.stress.value", before: 1, after: 2 },
    { kind: "updateField", actorUuid: "Actor.pc1", path: "system.stress.value", before: 2, after: 4 },
    { kind: "updateField", actorUuid: "Actor.pc1", path: "system.edge.value", before: 1, after: 0 },
    { kind: "updateField", actorUuid: "Actor.pc1", path: "system.edge.value", before: 0, after: 1 },
    { kind: "createEmbeddedItem", actorUuid: "Actor.pc1", itemId: "it1", itemData: { name: "Saber" } },
  ]);
  assert.equal(coalesced.length, 2);
  assert.deepEqual(coalesced[0], {
    kind: "updateField",
    actorUuid: "Actor.pc1",
    path: "system.stress.value",
    before: 1,
    after: 4,
  });
  assert.equal(coalesced[1]?.kind, "createEmbeddedItem");

  // 4. buildPublicLogHtml renders all 6 milestone types with escaped HTML and full details
  const enterHtml = buildPublicLogHtml({
    kind: "enterTemptation",
    actorName: "Kael <Vey>",
    reason: "Max Stress",
    alignment: "light",
  });
  assert.ok(enterHtml.includes("Kael &lt;Vey&gt;"));
  assert.ok(enterHtml.includes("Entered Temptation"));
  assert.ok(enterHtml.includes("Max Stress"));
  assert.ok(enterHtml.includes("Light"));

  const breakHtml = buildPublicLogHtml({
    kind: "breakTemptation",
    actorName: "Kael",
    pastVerb: "Reinterpreted",
    tenetNumber: 2,
    newTenetText: "Act with <compassion>",
    originalTenetText: "Obey the Council",
    reclaimedAttribute: { before: "Conviction", after: "Resolve" },
    forcePip: { actionLabel: "Attune", attributeLabel: "Resolve", before: 0, after: 1 },
    clearedTemptation: true,
    unlockedActualization: true,
  });
  assert.ok(breakHtml.includes("Reinterpreted Tenet #2"));
  assert.ok(breakHtml.includes("Act with &lt;compassion&gt;"));
  assert.ok(breakHtml.includes("Conviction"));
  assert.ok(breakHtml.includes("Resolve"));
  assert.ok(breakHtml.includes("Attune"));
  assert.ok(breakHtml.includes("0 &rarr; 1"));

  const traumaHtml = buildPublicLogHtml({
    kind: "trauma",
    actorName: "Kael",
    condition: "Haunted",
    totalTraumas: 2,
    maxTrauma: 4,
    allConditions: ["Cold", "Haunted"],
    exitedTemptation: true,
  });
  assert.ok(traumaHtml.includes("Suffered Trauma: Haunted"));
  assert.ok(traumaHtml.includes("<strong>2</strong> / 4"));
  assert.ok(traumaHtml.includes("Cold, Haunted"));

  assert.equal(getHarmLevelSeverityLabel(3), "Severe");
  const harmHtml = buildPublicLogHtml({
    kind: "harm",
    actorName: "Kael",
    harmLabel: "Blaster Burn",
    harmLevel: 2,
    clearedHealingFrom: 3,
  });
  assert.ok(harmHtml.includes("Suffered Harm: Blaster Burn"));
  assert.ok(harmHtml.includes("Level 2 (Moderate)"));
  assert.ok(harmHtml.includes("3 &rarr; 0"));

  const lvlHtml = buildPublicLogHtml({
    kind: "levelUp",
    actorName: "Kael",
    title: "Level 2 Advancement",
    cards: [
      {
        title: "Force Leap",
        badge: "Force Power",
        effects: ["Gained Force Power: Force Leap", "+1 XP"],
      },
    ],
    bonusEffects: ["+1 pip in Sway (now 2)"],
  });
  assert.ok(lvlHtml.includes("Level 2 Advancement"));
  assert.ok(lvlHtml.includes("Force Leap"));
  assert.ok(lvlHtml.includes("Gained Force Power: Force Leap"));
  assert.ok(lvlHtml.includes("Bonus Grants"));
  assert.ok(lvlHtml.includes("+1 pip in Sway (now 2)"));

  const clkHtml = buildPublicLogHtml({
    kind: "clockComplete",
    actorName: "Kael",
    clockName: "Study Holocron",
    eventTitle: "Holocron Unlocked",
    cards: [{ title: "Ancient Secret", effects: ["Gained Ability: Battle Meditation"] }],
  });
  assert.ok(clkHtml.includes("Study Holocron"));
  assert.ok(clkHtml.includes("Holocron Unlocked"));
  assert.ok(clkHtml.includes("Ancient Secret"));
  assert.ok(clkHtml.includes("Gained Ability: Battle Meditation"));
});

test("TODO batch 4: private change-log whispers, linked public logs, Undo/Redo, and GM delete query", async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevUser = g.game && (g.game as { user?: unknown }).user;
  const prevUsers = g.game && (g.game as { users?: unknown }).users;
  const prevMessages = g.game && (g.game as { messages?: unknown }).messages;
  const prevChatCreate = (g.ChatMessage as { create: unknown }).create;
  const prevConfirm = foundry.applications.api.DialogV2.confirm;
  const prevRandomId = foundry.utils.randomID;
  const prevFromUuid = g.fromUuid;
  const prevActors = [...mockState.actorStore];

  interface MockMessage {
    id: string;
    content: string;
    whisper?: string[];
    author: { id: string };
    speaker?: Record<string, unknown>;
    flags: Record<string, unknown>;
    deleted?: boolean;
    update: (data: Record<string, unknown>) => Promise<MockMessage>;
    delete: () => Promise<MockMessage>;
  }

  const messageStore: MockMessage[] = [];
  let seqId = 1;
  const makeMockMsg = (data: Record<string, unknown>): MockMessage => {
    const id = `msg-${seqId++}`;
    const msg: MockMessage = {
      id,
      content: String(data.content ?? ""),
      ...(Array.isArray(data.whisper) ? { whisper: [...(data.whisper as string[])] } : {}),
      author: { id: String((g.game as { user?: { id?: string } }).user?.id ?? "gm-1") },
      ...(data.speaker ? { speaker: data.speaker as Record<string, unknown> } : {}),
      flags: foundry.utils.duplicate((data.flags as Record<string, unknown>) ?? {}),
      async update(patch: Record<string, unknown>) {
        if ("content" in patch) this.content = String(patch.content ?? "");
        if ("flags.disjunctus.changeLog" in patch) {
          const dFlags = (this.flags.disjunctus ?? {}) as Record<string, unknown>;
          dFlags.changeLog = foundry.utils.duplicate(patch["flags.disjunctus.changeLog"]);
          this.flags.disjunctus = dFlags;
        }
        return this;
      },
      async delete() {
        this.deleted = true;
        const idx = messageStore.findIndex((m) => m.id === this.id);
        if (idx >= 0) messageStore.splice(idx, 1);
        return this;
      },
    };
    return msg;
  };

  try {
    let randSeq = 1;
    foundry.utils.randomID = () => `id${randSeq++}`;
    (g.ChatMessage as { create: (data: Record<string, unknown>) => Promise<MockMessage> }).create = async (
      data: Record<string, unknown>,
    ) => {
      const msg = makeMockMsg(data);
      messageStore.push(msg);
      return msg;
    };

    const gmUser = { id: "gm-1", isGM: true, isActiveGM: true };
    const p1User = { id: "p1", isGM: false, active: true };
    const p2User = { id: "p2", isGM: false, active: true };
    const p3User = { id: "p3", isGM: false, active: true };
    (g.game as { user: unknown; users: unknown; messages: unknown }).user = gmUser;
    (g.game as { users: unknown }).users = {
      contents: [gmUser, p1User, p2User, p3User],
      get: (id: string) => [gmUser, p1User, p2User, p3User].find((u) => u.id === id),
      activeGM: gmUser,
    };
    (g.game as { messages: unknown }).messages = {
      contents: messageStore,
      get: (id: string) => messageStore.find((m) => m.id === id),
    };

    const pc1Items: Array<{
      id: string;
      uuid: string;
      name: string;
      type: string;
      system: Record<string, unknown>;
      update: (p: Record<string, unknown>) => Promise<unknown>;
    }> = [];
    const heritageItem = {
      id: "her1",
      uuid: "Actor.pc1.Item.her1",
      name: "Jedi",
      type: "heritage",
      system: {
        alignment: "light",
        fulfilmentAbility: "",
        tenets: [
          { original: "Seek peace", current: "Seek peace", status: "intact" },
          { original: "Serve all", current: "Serve all", status: "intact" },
          { original: "Guard life", current: "Guard life", status: "intact" },
        ],
      },
      async update(payload: Record<string, unknown>) {
        if ("system.tenets" in payload) {
          this.system.tenets = foundry.utils.duplicate(payload["system.tenets"]) as never;
        }
        return this;
      },
    };
    pc1Items.push(heritageItem);

    const pc1 = {
      id: "pc1",
      uuid: "Actor.pc1",
      name: "Kael",
      type: "character",
      isOwner: true,
      ownership: { default: 0, p1: 3 },
      items: {
        contents: pc1Items,
        get: (id: string) => pc1Items.find((i) => i.id === id),
      },
      system: {
        crewUuid: "",
        tempted: false,
        actualized: false,
        stress: { value: 6, max: 9 },
        trauma: { max: 4, conditions: [] as string[] },
        harm: { entries: [] as Array<Record<string, unknown>>, healingValue: 0 },
        attributes: {
          insight: {
            key: "insight",
            traditionLabel: "Wisdom",
            labelMode: "heritage",
            customLabel: "",
            reclaimed: false,
            bonus: 0,
            actions: { study: { pips: 1, forcePips: 0, visible: true } },
          },
          prowess: {
            key: "prowess",
            traditionLabel: "Body",
            labelMode: "heritage",
            customLabel: "",
            reclaimed: false,
            bonus: 0,
            actions: {},
          },
          resolve: {
            key: "resolve",
            traditionLabel: "Spirit",
            labelMode: "heritage",
            customLabel: "",
            reclaimed: false,
            bonus: 0,
            actions: {},
          },
        },
        levelUp: { level: 1, xp: 0, pendingDraws: 1, triggers: [] },
        pendingEvents: [] as Array<Record<string, unknown>>,
      },
      async update(payload: Record<string, unknown>) {
        for (const [key, val] of Object.entries(payload)) {
          if (key === "system.stress.value") this.system.stress.value = val as number;
          else if (key === "system.tempted") this.system.tempted = val as boolean;
          else if (key === "system.trauma.conditions") this.system.trauma.conditions = foundry.utils.duplicate(val) as string[];
          else if (key === "system.attributes.insight.reclaimed") this.system.attributes.insight.reclaimed = val as boolean;
          else if (key === "system.attributes.insight.actions.study.forcePips") {
            this.system.attributes.insight.actions.study.forcePips = val as number;
          } else if (key === "system.attributes.insight.actions.study.visible") {
            this.system.attributes.insight.actions.study.visible = val as boolean;
          } else if (key === "system.levelUp.xp") this.system.levelUp.xp = val as number;
          else if (key === "system.levelUp.pendingDraws") this.system.levelUp.pendingDraws = val as number;
          else if (key === "system.pendingEvents") this.system.pendingEvents = foundry.utils.duplicate(val) as never[];
        }
        return this;
      },
      async createEmbeddedDocuments(_type: string, docs: Array<Record<string, unknown>>) {
        const created = docs.map((d, i) => ({
          id: `emb${pc1Items.length + i + 1}`,
          uuid: `Actor.pc1.Item.emb${pc1Items.length + i + 1}`,
          name: String(d.name ?? "Item"),
          type: String(d.type ?? "ability"),
          system: foundry.utils.duplicate((d.system as Record<string, unknown>) ?? {}),
          update: async () => undefined,
        }));
        pc1Items.push(...created);
        return created;
      },
      async deleteEmbeddedDocuments(_type: string, ids: string[]) {
        for (const id of ids) {
          const idx = pc1Items.findIndex((i) => i.id === id);
          if (idx >= 0) pc1Items.splice(idx, 1);
        }
        return [];
      },
    };

    const pc2 = {
      id: "pc2",
      uuid: "Actor.pc2",
      name: "Zara",
      type: "character",
      isOwner: true,
      ownership: { default: 0, p2: 3 },
      items: { contents: [], get: () => undefined },
      system: { stress: { value: 2, max: 9 } },
      async update(payload: Record<string, unknown>) {
        if ("system.stress.value" in payload) this.system.stress.value = payload["system.stress.value"] as number;
        return this;
      },
    };

    mockState.actorStore.splice(0, mockState.actorStore.length, pc1 as never, pc2 as never);
    g.fromUuid = async (uuid: string) =>
      mockState.actorStore.find((a) => a.uuid === uuid) ?? null;
    for (const cat of ["stress", "trauma", "harm", "xp", "downtime", "clocks", "crew"]) {
      mockState.settingsStore.set(`disjunctus.log.${cat}`, true);
    }

    // 1. Tidy logs whisper only to GM + owning player(s), and different recipient sets do not coalesce
    await recordSheetChange("stress", pc1 as never, "Stress: 5 → 6", "system.stress.value", 5, 6);
    assert.equal(messageStore.length, 1);
    assert.deepEqual([...(messageStore[0]?.whisper ?? [])].sort(), ["gm-1", "p1"]);

    await recordSheetChange("stress", pc2 as never, "Stress: 1 → 2", "system.stress.value", 1, 2);
    assert.equal(messageStore.length, 2);
    assert.deepEqual([...(messageStore[1]?.whisper ?? [])].sort(), ["gm-1", "p2"]);

    // 2. Entering Temptation posts BOTH a private tidy entry and an un-whispered public card;
    //    clicking Undo reverts system.tempted AND deletes the linked public card; Redo restores both.
    messageStore.length = 0;
    pc1.system.tempted = true;
    await recordSheetChange(
      "stress",
      pc1 as never,
      "Tempted: No → Yes",
      "system.tempted",
      false,
      true,
      undefined,
      { publicLog: buildEnterTemptationPublicLog(pc1 as never, "Max Stress") },
    );
    assert.equal(messageStore.length, 2);
    const pubEnter = messageStore.find((m) => !m.whisper);
    const privEnter = messageStore.find((m) => Array.isArray(m.whisper));
    assert.ok(pubEnter, "Public display card should not have whisper array");
    assert.ok(pubEnter.content.includes("Entered Temptation"));
    assert.ok(pubEnter.content.includes("Light"));
    assert.ok(privEnter, "Private tidy log should be whispered");
    assert.deepEqual([...(privEnter.whisper ?? [])].sort(), ["gm-1", "p1"]);
    const privFlag = (privEnter.flags.disjunctus as { changeLog: { entries: Array<{ id: string; publicMessageId?: string }> } }).changeLog;
    assert.equal(privFlag.entries[0]?.publicMessageId, pubEnter.id);

    // Simulate Undo and Redo button clicks via wireChangeLogMessage
    const clickListeners = new Map<string, () => Promise<void>>();
    const makeFakeHtml = (msg: MockMessage) => {
      clickListeners.clear();
      const entries = ((msg.flags.disjunctus as { changeLog: { entries: Array<{ id: string; undone: boolean }> } }).changeLog.entries);
      const btns = entries.map((e) => ({
        dataset: { logAction: e.undone ? "redo" : "undo", entryId: e.id },
        addEventListener: (_ev: string, fn: () => Promise<void>) => {
          clickListeners.set(`${e.undone ? "redo" : "undo"}:${e.id}`, fn);
        },
      }));
      return {
        querySelectorAll: () => btns,
      } as unknown as HTMLElement;
    };

    wireChangeLogMessage(privEnter as never, makeFakeHtml(privEnter));
    const entryId = privFlag.entries[0]!.id;
    await clickListeners.get(`undo:${entryId}`)?.();
    assert.equal(pc1.system.tempted, false);
    assert.equal(messageStore.some((m) => m.id === pubEnter.id), false, "Public card deleted on Undo");

    wireChangeLogMessage(privEnter as never, makeFakeHtml(privEnter));
    await clickListeners.get(`redo:${entryId}`)?.();
    assert.equal(pc1.system.tempted, true);
    const repostedPub = messageStore.find((m) => !m.whisper);
    assert.ok(repostedPub && repostedPub.content.includes("Entered Temptation"), "Public card restored on Redo");

    // 3. applyEventOptions for Break Temptation (rexTenet) posts rich public card + undoable tidy log
    messageStore.length = 0;
    pc1.system.stress.value = 9;
    pc1.system.tempted = true;
    const rexEvent = {
      id: "ev-rex-pub",
      kind: "ad-hoc",
      title: "Break Temptation",
      description: "ReX a Tenet",
      createdAt: 100,
      options: [
        {
          id: "rex-0",
          title: "Reinterpret Tenet #1",
          description: "Test",
          rewards: [
            {
              kind: "rexTenet",
              heritageItemId: "her1",
              tenetIndex: 0,
              textInputName: "tenetText",
              reclaimInputName: "reclaimAttr",
              forcePipInputName: "forcePipAction",
            },
          ],
        },
      ],
    };
    pc1.system.pendingEvents = [rexEvent];
    const rexOk = await applyEventOption(pc1 as never, "ev-rex-pub", "rex-0", {
      tenetText: "Peace through empathy",
      reclaimAttr: "insight",
      forcePipAction: "insight::study",
    });
    assert.equal(rexOk, true);
    assert.equal(heritageItem.system.tenets[0]?.current, "Peace through empathy");
    assert.equal(pc1.system.attributes.insight.reclaimed, true);
    assert.equal(pc1.system.attributes.insight.actions.study.forcePips, 1);

    const pubRex = messageStore.find((m) => !m.whisper);
    const privRex = messageStore.find((m) => Array.isArray(m.whisper));
    assert.ok(pubRex && privRex);
    assert.ok(pubRex.content.includes("Reinterpreted Tenet #1"));
    assert.ok(pubRex.content.includes("Peace through empathy"));
    assert.ok(pubRex.content.includes("Wisdom"));
    assert.ok(pubRex.content.includes("Insight"));
    assert.ok(pubRex.content.includes("Study"));
    assert.ok(pubRex.content.includes("0 &rarr; 1"));

    // Deleting the tidy log and confirming Undo reverts all rexTenet mutations AND deletes public card
    foundry.applications.api.DialogV2.confirm = async () => true;
    await handleDeleteChangeLogMessage(privRex as never);
    assert.equal(heritageItem.system.tenets[0]?.current, "Seek peace");
    assert.equal(heritageItem.system.tenets[0]?.status, "intact");
    assert.equal(pc1.system.tempted, true);
    assert.equal(pc1.system.stress.value, 9);
    assert.equal(pc1.system.attributes.insight.reclaimed, false);
    assert.equal(pc1.system.attributes.insight.actions.study.forcePips, 0);
    assert.equal(messageStore.some((m) => m.id === pubRex.id), false);

    // 4. applyEventOptions for Level-Up & Clock Completion & Trauma
    messageStore.length = 0;
    pc1.system.pendingEvents = [
      {
        id: "ev-lvl-pub",
        kind: "level-up",
        title: "Level 2 Advancement",
        description: "Pick 1",
        createdAt: 100,
        options: [
          {
            id: "opt-ab",
            title: "Force Push",
            badge: "Force Power",
            description: "Push foes",
            rewards: [{ kind: "addAbility", itemUuid: "", itemName: "Force Push", category: "Alter", rarity: "common", forcePower: true }],
          },
        ],
      },
      {
        id: "ev-clk-pub",
        kind: "clock-complete",
        title: "Holocron Decoded",
        sourceLabel: "Ancient Holocron",
        description: "Done",
        createdAt: 101,
        options: [
          {
            id: "opt-xp",
            title: "Mastery Insight",
            description: "Gain XP",
            rewards: [{ kind: "addXp", amount: 2 }],
          },
        ],
      },
      {
        id: "ev-trm-pub",
        kind: "ad-hoc",
        title: "Suffer Trauma",
        description: "Trauma",
        createdAt: 102,
        options: [
          {
            id: "opt-trm",
            title: "Gain Trauma",
            description: "Take trauma",
            rewards: [{ kind: "takeTrauma", inputName: "cond", exitTemptation: true }],
          },
        ],
      },
    ];

    assert.equal(await applyEventOption(pc1 as never, "ev-lvl-pub", "opt-ab"), true);
    const pubLvl = messageStore.find((m) => !m.whisper && m.content.includes("Level 2 Advancement"));
    assert.ok(pubLvl && pubLvl.content.includes("Force Push") && pubLvl.content.includes("Gained Force Power: Force Push"));

    messageStore.length = 0;
    assert.equal(await applyEventOption(pc1 as never, "ev-clk-pub", "opt-xp"), true);
    const pubClk = messageStore.find((m) => !m.whisper && m.content.includes("Ancient Holocron"));
    assert.ok(pubClk && pubClk.content.includes("Mastery Insight") && pubClk.content.includes("+2 XP"));

    messageStore.length = 0;
    assert.equal(await applyEventOption(pc1 as never, "ev-trm-pub", "opt-trm", { cond: "Reckless" }), true);
    const pubTrm = messageStore.find((m) => !m.whisper && m.content.includes("Suffered Trauma: Reckless"));
    assert.ok(pubTrm && pubTrm.content.includes("<strong>1</strong> / 4"));

    // 5. handleDeletePublicLogQuery enforces activeGM, publicLog flag, and ownership
    const pubTrmId = pubTrm!.id;
    const nonPubMsg = makeMockMsg({ content: "<p>Regular chat</p>", flags: {} });
    messageStore.push(nonPubMsg);

    assert.equal(await handleDeletePublicLogQuery({ messageId: nonPubMsg.id }, { user: gmUser as never }), false);
    assert.equal(await handleDeletePublicLogQuery({ messageId: pubTrmId }, { user: p3User as never }), false);
    assert.equal(messageStore.some((m) => m.id === pubTrmId), true);
    assert.equal(await handleDeletePublicLogQuery({ messageId: pubTrmId }, { user: p1User as never }), true);
    assert.equal(messageStore.some((m) => m.id === pubTrmId), false);

    // 6. recordCompoundSheetChange & recordLogNote respect whisper recipients and options
    messageStore.length = 0;
    await recordCompoundSheetChange(
      "harm",
      pc1 as never,
      "Added Harm",
      [{ kind: "updateField", actorUuid: pc1.uuid, path: "system.stress.value", before: 0, after: 0 }],
    );
    await recordLogNote("downtime", pc2 as never, "Worked on project");
    assert.equal(messageStore.length, 2);
    assert.deepEqual([...(messageStore[0]?.whisper ?? [])].sort(), ["gm-1", "p1"]);
    assert.deepEqual([...(messageStore[1]?.whisper ?? [])].sort(), ["gm-1", "p2"]);
  } finally {
    (g.game as { user: unknown }).user = prevUser;
    (g.game as { users: unknown }).users = prevUsers;
    (g.game as { messages: unknown }).messages = prevMessages;
    (g.ChatMessage as { create: unknown }).create = prevChatCreate;
    foundry.applications.api.DialogV2.confirm = prevConfirm;
    foundry.utils.randomID = prevRandomId;
    g.fromUuid = prevFromUuid;
    mockState.actorStore.splice(0, mockState.actorStore.length, ...prevActors);
    for (const cat of ["stress", "trauma", "harm", "xp", "downtime", "clocks", "crew"]) {
      mockState.settingsStore.delete(`disjunctus.log.${cat}`);
    }
  }
});

test("v0.1.11: submit buttons never combine type=submit with data-action and dialog submissions guard concurrent calls", async () => {
  // 1. Template invariant: no <button> has both type="submit" and data-action="..."
  for (const tplPath of collectHbsTemplates("disjunctus/templates")) {
    const src = fs.readFileSync(tplPath, "utf8");
    const buttons = src.match(/<button\b[^>]*>/gi) ?? [];
    for (const btnTag of buttons) {
      const isSubmit = /\btype\s*=\s*(?:"submit"|'submit')/i.test(btnTag);
      const hasAction = /\bdata-action\s*=\s*(?:"[^"]+"|'[^']+')/i.test(btnTag);
      assert.equal(
        isSubmit && hasAction,
        false,
        `${tplPath} must not combine type="submit" and data-action on the same button: ${btnTag}`,
      );
    }
  }

  // 2. Concurrent / re-entrant submission guards on Roll, Use the Force, and Work dialogs
  const g = globalThis as unknown as {
    Roll?: unknown;
    ChatMessage: { create: (data: Record<string, unknown>) => Promise<unknown> };
    game: { user: unknown };
  };
  const prevRoll = g.Roll;
  const prevChatCreate = g.ChatMessage.create;
  const prevConfirm = foundry.applications.api.DialogV2.confirm;
  const prevUser = g.game.user;

  const chatPayloads: Record<string, unknown>[] = [];
  let confirmResult = false;
  let confirmCalls = 0;

  class MockRoll {
    readonly formula: string;
    terms: Array<{ results: Array<{ result: number }> }> = [];
    constructor(formula: string) {
      this.formula = formula;
    }
    async evaluate(): Promise<this> {
      await Promise.resolve();
      this.terms = [{ results: [{ result: 6 }, { result: 4 }] }];
      return this;
    }
  }

  g.Roll = MockRoll;
  g.ChatMessage.create = async (data: Record<string, unknown>) => {
    await Promise.resolve();
    chatPayloads.push(data);
    return data;
  };
  foundry.applications.api.DialogV2.confirm = async () => {
    confirmCalls++;
    await Promise.resolve();
    return confirmResult;
  };
  g.game.user = { id: "player-1", isGM: false, isActiveGM: false };

  try {
    const makePc = () => {
      const pc = {
        id: "pc-submit",
        uuid: "Actor.pc-submit",
        name: "Kael",
        type: "character",
        isOwner: true,
        ownership: { "player-1": 3 },
        derived: {
          lifestyle: 1,
          attributes: {
            insight: { rating: 2, displayName: "Insight" },
            prowess: { rating: 1, displayName: "Prowess" },
            resolve: { rating: 2, displayName: "Resolve" },
          },
        },
        system: {
          forceSensitive: true,
          tempted: true,
          edge: { value: 2, max: 3 },
          coin: 1,
          stash: 0,
          downtime: { actionsTaken: 0, maxActions: 2, extraCoinActions: 0, spendCoin: false },
          attributes: {
            insight: { actions: { study: { pips: 2, forcePips: 0, visible: true } } },
            prowess: { actions: { skirmish: { pips: 1, forcePips: 0, visible: true } } },
            resolve: { actions: { attune: { pips: 1, forcePips: 1, visible: true } } },
          },
        },
        updateCalls: 0,
        async update(patch: Record<string, unknown>): Promise<unknown> {
          this.updateCalls++;
          await Promise.resolve();
          if (typeof patch["system.coin"] === "number") this.system.coin = patch["system.coin"];
          if (typeof patch["system.stash"] === "number") this.system.stash = patch["system.stash"];
          if (typeof patch["system.downtime.actionsTaken"] === "number") {
            this.system.downtime.actionsTaken = patch["system.downtime.actionsTaken"];
          }
          return this;
        },
        async updateLogged(
          _cat: string,
          _label: string,
          path: string,
          nextVal: unknown,
        ): Promise<void> {
          this.updateCalls++;
          await Promise.resolve();
          if (path === "system.edge.value" && typeof nextVal === "number") {
            this.system.edge.value = nextVal;
          }
        },
      };
      return pc;
    };

    // DisjunctusRollDialog: concurrent _onExecuteRoll() calls post only once
    const stubEl = { querySelector: () => null } as unknown as HTMLElement;
    const rollPc = makePc();
    const rollDlg = new DisjunctusRollDialog(rollPc as unknown as never, "threat", "action:insight:study");
    rollDlg.element = stubEl;
    await Promise.all([rollDlg._onExecuteRoll(), rollDlg._onExecuteRoll()]);
    assert.equal(chatPayloads.length, 1);

    // DisjunctusRollDialog: cancelling Temptation warning resets #submitting so retry succeeds
    chatPayloads.length = 0;
    confirmResult = false;
    const forceRollDlg = new DisjunctusRollDialog(
      rollPc as unknown as never,
      "threat",
      "action:resolve:attune",
    );
    forceRollDlg.element = stubEl;
    await forceRollDlg._onExecuteRoll();
    assert.equal(confirmCalls, 1);
    assert.equal(chatPayloads.length, 0);

    confirmResult = true;
    await forceRollDlg._onExecuteRoll();
    assert.equal(confirmCalls, 2);
    assert.equal(chatPayloads.length, 1);

    // UseTheForceDialog: concurrent _onSpendEdge() calls deduct Edge and post only once
    chatPayloads.length = 0;
    const edgePc = makePc();
    const forceDlg = new UseTheForceDialog(edgePc as unknown as never, "edge");
    forceDlg.element = stubEl;
    await Promise.all([forceDlg._onSpendEdge(), forceDlg._onSpendEdge()]);
    assert.equal(edgePc.system.edge.value, 1);
    assert.equal(edgePc.updateCalls, 1);
    assert.equal(chatPayloads.length, 1);

    // WorkDowntimeDialog: concurrent _onWorkCoin() calls grant Coin and consume action only once
    const workPc = makePc();
    const workDlg = new WorkDowntimeDialog(workPc as unknown as never, [], "coin");
    workDlg.element = stubEl;
    await Promise.all([workDlg._onWorkCoin(), workDlg._onWorkCoin()]);
    assert.equal(workPc.system.coin, 2);
    assert.equal(workPc.system.downtime.actionsTaken, 1);
  } finally {
    if (prevRoll === undefined) {
      delete g.Roll;
    } else {
      g.Roll = prevRoll;
    }
    g.ChatMessage.create = prevChatCreate;
    foundry.applications.api.DialogV2.confirm = prevConfirm;
    g.game.user = prevUser;
  }
});
