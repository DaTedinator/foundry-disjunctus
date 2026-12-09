import {
  ATTRIBUTE_ACTIONS,
  ATTRIBUTE_KEYS,
  BASE_MAX_STRESS,
  CREW_MAX_COIN,
  CREW_MAX_CRED,
  CREW_MAX_INFAMY_MOD,
  CREW_MIN_INFAMY_MOD,
  MAX_CLOCK_SEGMENTS,
  MAX_TRAUMA,
  SYSTEM_ID,
  UPGRADE_SCOPES,
  ZONE_MAX_HEAT,
  ZONE_MAX_REP,
  normalizeClockCategory,
  normalizeFactionCategory,
  normalizeUpgradeTypeForScope,
  type Alignment,
  type AttributeKey,
  type ClockCategory,
  type ClockCount,
  type ClockType,
  type FactionCategory,
  type LoadType,
  type Rarity,
  type ShipUpgradeType,
  type Standing,
  type TenetStatus,
  type UpgradeScope,
  type UpgradeType,
  type ZoneUpgradeType,
} from "../data/constants.js";
import type { ChangeLogFlag } from "../logging/change-log.js";
import type { ContactLinkEntry } from "../logic/actor-links.js";
import type { PublicLogKind } from "../logic/public-logs.js";
import type {
  ActionState,
  AttributeLabelMode,
  AttributeState,
} from "../logic/attributes.js";
import type {
  FactionRelationEntry,
  ZoneMedicEntry,
  ZoneMerchantEntry,
  ZoneNpcEntry,
  ZoneTutorEntry,
  ZoneUnlockableNpcEntry,
} from "../logic/relations.js";
import type {
  EnhancementEntry,
  UpgradeImprovementTier,
  UpgradeOption,
} from "../logic/upgrades.js";
import {
  normalizeEventBlueprint,
  normalizePendingEvents,
  type DynamicCategoryDrawSpec,
  type EventBlueprint,
  type EventInputField,
  type EventLayout,
  type EventOption,
  type EventOptionTone,
  type EventReward,
  type EventTone,
  type PendingEvent,
  type PendingEventKind,
} from "../logic/events.js";

export type {
  ActionState,
  Alignment,
  AttributeKey,
  AttributeLabelMode,
  AttributeState,
  ClockCategory,
  ClockCount,
  ClockType,
  ContactLinkEntry,
  DynamicCategoryDrawSpec,
  EnhancementEntry,
  EventBlueprint,
  EventInputField,
  EventLayout,
  EventOption,
  EventOptionTone,
  EventReward,
  EventTone,
  FactionCategory,
  FactionRelationEntry,
  LoadType,
  PendingEvent,
  PendingEventKind,
  Rarity,
  ShipUpgradeType,
  Standing,
  TenetStatus,
  UpgradeImprovementTier,
  UpgradeOption,
  UpgradeScope,
  UpgradeType,
  ZoneMedicEntry,
  ZoneMerchantEntry,
  ZoneNpcEntry,
  ZoneTutorEntry,
  ZoneUnlockableNpcEntry,
  ZoneUpgradeType,
};

/**
 * Canonical Foundry Actor `type` values registered by Disjunctus.
 */
export const ACTOR_TYPES = ["character", "npc", "clock", "faction", "zone", "crew"] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

/**
 * Canonical Foundry Item `type` values registered by Disjunctus.
 */
export const ITEM_TYPES = ["class", "heritage", "ability", "gear", "skill", "upgrade"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

/**
 * Valid Cohort classifications for Cohort-enabled `npc` Actors.
 */
export type CohortKind = "gang" | "expert";

/**
 * Harm entry shape stored on `CharacterData.harm.entries`.
 */
export interface HarmEntry {
  readonly level: 1 | 2 | 3 | 4;
  readonly label: string;
  readonly toughedOut: boolean;
}

/**
 * Armor entry shape stored on `CharacterData.armor.entries`.
 */
export interface ArmorEntry {
  readonly label: string;
  readonly used: boolean;
}

/**
 * Single Advancement XP trigger row and its accumulated event notes.
 */
export interface XpTriggerEntry {
  readonly label: string;
  readonly events: readonly string[];
}

/**
 * Shared Advancement tracking state used by `CharacterSystem` and `CrewSystem`.
 */
export interface LevelUpState {
  readonly level: number;
  readonly xp: number;
  readonly pendingDraws: number;
  readonly triggers: readonly XpTriggerEntry[];
}

/**
 * Character Stress state.
 */
export interface StressState {
  readonly value: number;
  readonly max: number;
}

/**
 * Character Trauma cap and unlocked condition tags.
 */
export interface TraumaState {
  readonly max: number;
  readonly conditions: readonly string[];
}

/**
 * Character Edge pool state.
 */
export interface EdgeState {
  readonly value: number;
}

/**
 * Character Harm list and healing clock progress (`0..4`).
 */
export interface HarmState {
  readonly entries: readonly HarmEntry[];
  readonly healingValue: number;
}

/**
 * Character Armor box list.
 */
export interface ArmorState {
  readonly entries: readonly ArmorEntry[];
}

/**
 * Character carried Load stance and tier thresholds.
 */
export interface LoadState {
  readonly selected: "" | LoadType;
  readonly discreetMax: number;
  readonly conspicuousMax: number;
  readonly carriedArmoryIds: readonly string[];
  readonly carriedSupplyKeys: readonly string[];
}

/**
 * Character Downtime action tracking state.
 */
export interface DowntimeState {
  readonly actionsTaken: number;
  readonly extraCoinActions: number;
  readonly spendCoin: boolean;
}

/**
 * Persisted Action pip + visibility state inside `CharacterData.attributes[key].actions`.
 */
export interface CharacterActionState extends ActionState {
  readonly visible: boolean;
}

/**
 * Normalized Attribute schema block on `CharacterSystem.attributes`.
 */
export interface CharacterAttributeState extends AttributeState {
  readonly labelMode: AttributeLabelMode;
  readonly customLabel: string;
  readonly bonus: number;
  readonly actions: Record<string, CharacterActionState>;
}

/**
 * Complete three-Attribute map stored on `CharacterSystem.attributes`.
 */
export type CharacterAttributesMap = Record<AttributeKey, CharacterAttributeState>;

/**
 * Heritage Tenet entry stored on `HeritageSystem.tenets`.
 */
export interface HeritageTenet {
  readonly original: string;
  readonly current: string;
  readonly status: TenetStatus;
}

/**
 * Starting Item/Skill reference stored on `ClassSystem` and `HeritageSystem`.
 */
export interface StartingItemEntry {
  readonly item: string;
  readonly fine: boolean;
}

/**
 * Action entry stored inside `ClassSystem` attribute arrays and `ClassKitEntry.actions`.
 */
export interface ClassActionEntry {
  readonly action: string;
  readonly pips: number;
}

/**
 * Named starting Kit stored inside `ClassSystem.kits`.
 */
export interface ClassKitEntry {
  readonly name: string;
  readonly actions: readonly ClassActionEntry[];
  readonly startingItems: readonly StartingItemEntry[];
}

/**
 * Canonical `system` schema shape for `character` Actors (`CharacterData`).
 */
export interface CharacterSystem {
  readonly trueName: string;
  readonly alias: string;
  readonly showAlias: boolean;
  readonly useAliasAsName: boolean;
  readonly look: string;
  readonly vice: string;
  readonly vicePurveyors: readonly string[];
  readonly notes: string;
  readonly biography: string;
  readonly crewUuid: string;
  readonly forceSensitive: boolean;
  readonly autoSortClocks: boolean;
  readonly autoSortContacts: boolean;
  readonly attributes: CharacterAttributesMap;
  readonly stress: StressState;
  readonly tempted: boolean;
  readonly actualized: boolean;
  readonly trauma: TraumaState;
  readonly edge: EdgeState;
  readonly harm: HarmState;
  readonly armor: ArmorState;
  readonly load: LoadState;
  readonly clocks: readonly string[];
  readonly contacts: readonly ContactLinkEntry[];
  readonly coin: number;
  readonly stash: number;
  readonly downtime: DowntimeState;
  readonly levelUp: LevelUpState;
  readonly pendingEvents: readonly PendingEvent[];
}

/**
 * Canonical `system` schema shape for `npc` Actors (`NpcData`).
 */
export interface NpcSystem {
  readonly slug: string;
  readonly species: string;
  readonly gender: string;
  readonly homeworld: string;
  readonly height: string;
  readonly skinLabel: string;
  readonly skinColor: string;
  readonly featureLabel: string;
  readonly featureDesc: string;
  readonly eyeColor: string;
  readonly firstLook: string;
  readonly demeanor: string;
  readonly showTraits: boolean;
  readonly factionName: string;
  readonly factionUuid: string;
  readonly factionRole: string;
  readonly isContact: boolean;
  readonly showClocks: boolean;
  readonly isCohort: boolean;
  readonly isTutor: boolean;
  readonly isMerchant: boolean;
  readonly isMedic: boolean;
  readonly medicTier: number;
  readonly isVicePurveyor: boolean;
  readonly vicePurveyorType: string;
  readonly tutorAbilities: readonly string[];
  readonly tutorActions: readonly string[];
  readonly cohortKind: CohortKind;
  readonly cohortType: string;
  readonly cohortHarm: number;
  readonly cohortArmor: boolean;
  readonly description: string;
  readonly contactTags: readonly string[];
  readonly clocks: readonly string[];
  readonly autoSortClocks: boolean;
  readonly notes: string;
}

/**
 * Canonical `system` schema shape for `clock` Actors (`ClockData`).
 */
export interface ClockSystem {
  readonly description: string;
  readonly value: number;
  readonly max: number;
  readonly count: ClockCount;
  readonly type: ClockType;
  readonly category: ClockCategory;
  readonly completionEvent: EventBlueprint | null;
  readonly completionTriggered: boolean;
  readonly deleteOnComplete: boolean;
  readonly supplyNpcs: readonly string[];
}

/**
 * Canonical `system` schema shape for `faction` Actors (`FactionData`).
 */
export interface FactionSystem {
  readonly slug: string;
  readonly tier: number;
  readonly category: FactionCategory;
  readonly parentUuid: string;
  readonly clocks: readonly string[];
  readonly autoSortClocks: boolean;
  readonly relations: readonly FactionRelationEntry[];
  readonly description: string;
  readonly notes: string;
}

/**
 * Canonical `system` schema shape for `zone` Actors (`ZoneData`).
 */
export interface ZoneSystem {
  readonly slug: string;
  readonly location: string;
  readonly heat: number;
  readonly known: boolean;
  readonly rep: number;
  readonly pointOfContactUuid: string;
  readonly factions: readonly string[];
  readonly npcs: readonly ZoneNpcEntry[];
  readonly tutors: readonly ZoneTutorEntry[];
  readonly merchants: readonly ZoneMerchantEntry[];
  readonly medics: readonly ZoneMedicEntry[];
  readonly clocks: readonly string[];
  readonly autoSortClocks: boolean;
  readonly description: string;
  readonly notes: string;
}

/**
 * Canonical `system` schema shape for `crew` Actors (`CrewData`).
 */
export interface CrewSystem {
  readonly slug: string;
  readonly shipName: string;
  readonly shipClass: string;
  readonly reputation: string;
  readonly infamyModifier: number;
  readonly coin: number;
  readonly vault: number;
  readonly cred: number;
  readonly bank: number;
  readonly activeZoneUuid: string;
  readonly zones: readonly string[];
  readonly contacts: readonly ContactLinkEntry[];
  readonly clocks: readonly string[];
  readonly autoSortClocks: boolean;
  readonly relations: readonly FactionRelationEntry[];
  readonly levelUp: LevelUpState;
  readonly description: string;
  readonly notes: string;
  readonly pendingEvents: readonly PendingEvent[];
}

/**
 * Canonical `system` schema shape for `class` Items (`ClassData`).
 */
export interface ClassSystem {
  readonly insight: readonly ClassActionEntry[];
  readonly prowess: readonly ClassActionEntry[];
  readonly resolve: readonly ClassActionEntry[];
  readonly nature: readonly string[];
  readonly startingAbilities: readonly string[];
  readonly startingItems: readonly StartingItemEntry[];
  readonly contactTags: readonly string[];
  readonly kits: readonly ClassKitEntry[];
}

/**
 * Canonical `system` schema shape for `heritage` Items (`HeritageData`).
 */
export interface HeritageSystem {
  readonly alignment: Alignment;
  readonly tenets: readonly HeritageTenet[];
  readonly startingPowers: readonly string[];
  readonly startingItems: readonly StartingItemEntry[];
  readonly fulfilmentAbility: string;
}

/**
 * Canonical `system` schema shape for `ability` Items (`AbilityData`).
 */
export interface AbilitySystem {
  readonly forcePower: boolean;
  readonly crewAbility: boolean;
  readonly category: string;
  readonly rarity: Rarity;
  readonly summary: string;
  readonly longDesc: string;
  readonly enhancements: readonly EnhancementEntry[];
}

/**
 * Canonical `system` schema shape for `gear` Items (`GearData`).
 */
export interface GearSystem {
  readonly fine: boolean;
  readonly load: number;
  readonly summary: string;
  readonly longDesc: string;
  readonly dependsOn: string;
  readonly itemTags: readonly string[];
  readonly rarity: Rarity;
  readonly cost: number | null;
  readonly carried: boolean;
}

/**
 * Canonical `system` schema shape for `skill` Items (`SkillData`).
 */
export interface SkillSystem {
  readonly forceSkill: boolean;
  readonly fine: boolean;
  readonly summary: string;
  readonly longDesc: string;
  readonly itemTags: readonly string[];
  readonly rarity: Rarity;
}

/**
 * Canonical `system` schema shape for `upgrade` Items (`UpgradeData`).
 */
export interface UpgradeSystem {
  readonly scope: UpgradeScope;
  readonly upgradeType: UpgradeType;
  readonly unlocked: boolean;
  readonly fine: boolean;
  readonly summary: string;
  readonly description: string;
  readonly options: readonly UpgradeOption[];
  readonly selectedOption: number;
  readonly improvements: readonly UpgradeImprovementTier[];
  readonly enhancements: readonly EnhancementEntry[];
}

/**
 * Mapping from canonical `ActorType` string to its `system` shape.
 */
export interface ActorSystemByType {
  readonly character: CharacterSystem;
  readonly npc: NpcSystem;
  readonly clock: ClockSystem;
  readonly faction: FactionSystem;
  readonly zone: ZoneSystem;
  readonly crew: CrewSystem;
}

/**
 * Mapping from canonical `ItemType` string to its `system` shape.
 */
export interface ItemSystemByType {
  readonly class: ClassSystem;
  readonly heritage: HeritageSystem;
  readonly ability: AbilitySystem;
  readonly gear: GearSystem;
  readonly skill: SkillSystem;
  readonly upgrade: UpgradeSystem;
}

/**
 * Discriminated union of all Disjunctus Actor system models.
 */
export type DisjunctusActorSystem = ActorSystemByType[ActorType];

/**
 * Discriminated union of all Disjunctus Item system models.
 */
export type DisjunctusItemSystem = ItemSystemByType[ItemType];

/**
 * Custom Disjunctus flags stored on `ChatMessage.flags.disjunctus`.
 */
export interface DisjunctusChatSentRollFlag {
  readonly kind: "roll" | "useForce";
  readonly actorUuid: string;
  readonly config?: Record<string, unknown>;
}

export interface DisjunctusChatInvokePromptFlag {
  readonly actorUuid: string;
  readonly kind: "Harm" | "Trauma";
  readonly label: string;
  readonly harmIndex: number | null;
  readonly reason: string;
  readonly resolved: boolean;
  readonly resolution: "accepted" | "toughedOut" | null;
}

export interface DisjunctusChatSupplyTickPromptFlag {
  readonly clockUuid: string;
  readonly ticked: boolean;
}

export interface DisjunctusChatPublicLogFlag {
  readonly kind: PublicLogKind;
  readonly actorUuid?: string;
}

export interface DisjunctusChatFlags {
  readonly changeLog?: ChangeLogFlag;
  readonly desperateXpClaimed?: boolean;
  readonly critEdgeClaimed?: boolean;
  readonly darkCallsApplied?: boolean;
  readonly sentRoll?: DisjunctusChatSentRollFlag;
  readonly invokePrompt?: DisjunctusChatInvokePromptFlag;
  readonly supplyTickPrompt?: DisjunctusChatSupplyTickPromptFlag;
  readonly publicLog?: DisjunctusChatPublicLogFlag;
}

/**
 * Custom Disjunctus flags stored on `Folder.flags.disjunctus`.
 */
export interface DisjunctusFolderFlags {
  readonly tab?: string;
  readonly subtab?: string;
}

/**
 * Minimal document-like wrapper accepted by boundary system accessors.
 */
export interface SystemCarrier {
  readonly system?: object | null;
}

const RARITIES: readonly Rarity[] = [
  "universal",
  "common",
  "uncommon",
  "rare",
  "unusual",
  "unique",
  "special",
  "mythic",
] as const;

const ALIGNMENTS: readonly Alignment[] = ["light", "dark", "gray"] as const;
const TENET_STATUSES: readonly TenetStatus[] = [
  "intact",
  "reinterpreted",
  "rejected",
  "reforged",
] as const;
const ATTRIBUTE_LABEL_MODES: readonly AttributeLabelMode[] = [
  "heritage",
  "original",
  "custom",
] as const;

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null;
}

function readRawSystem(carrier: SystemCarrier | null | undefined): Record<string, unknown> {
  return carrier && isRecord(carrier.system) ? (carrier.system as Record<string, unknown>) : {};
}

function asString(val: unknown, fallback = ""): string {
  return typeof val === "string" ? val : fallback;
}

function asBool(val: unknown, fallback = false): boolean {
  return typeof val === "boolean" ? val : fallback;
}

function asNumber(val: unknown, fallback = 0): number {
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

function asInt(val: unknown, min: number, max?: number, fallback = min): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  const truncated = Math.trunc(num);
  if (max === undefined) return Math.max(min, truncated);
  return Math.max(min, Math.min(max, truncated));
}

function asStringList(val: unknown, nonEmpty = false): string[] {
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  for (const entry of val) {
    if (typeof entry !== "string") continue;
    if (nonEmpty && !entry.trim()) continue;
    out.push(entry);
  }
  return out;
}

function normalizeChoice<T extends string>(val: unknown, choices: readonly T[], fallback: T): T {
  return typeof val === "string" && (choices as readonly string[]).includes(val)
    ? (val as T)
    : fallback;
}

function normalizeContactList(raw: unknown): ContactLinkEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ContactLinkEntry[] = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      const actorUuid = entry.trim();
      if (actorUuid) out.push({ actorUuid, standing: 0 });
      continue;
    }
    if (!isRecord(entry)) continue;
    const actorUuid = typeof entry.actorUuid === "string" ? entry.actorUuid.trim() : "";
    if (!actorUuid) continue;
    const num = Number(entry.standing);
    const standing: Standing = num === 1 ? 1 : num === -1 ? -1 : 0;
    out.push({ actorUuid, standing });
  }
  return out;
}

function normalizeRelationList(raw: unknown): FactionRelationEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: FactionRelationEntry[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const actorUuid = typeof entry.actorUuid === "string" ? entry.actorUuid.trim() : "";
    if (!actorUuid) continue;
    out.push({
      actorUuid,
      status: asInt(entry.status, -3, 3, 0),
    });
  }
  return out;
}

function normalizeLevelUp(raw: unknown): LevelUpState {
  const obj = isRecord(raw) ? raw : {};
  const rawTriggers = Array.isArray(obj.triggers) ? obj.triggers : [];
  const triggers: XpTriggerEntry[] = [];
  for (const entry of rawTriggers) {
    if (!isRecord(entry)) continue;
    triggers.push({
      label: asString(entry.label),
      events: asStringList(entry.events),
    });
  }
  return {
    level: asInt(obj.level, 1, undefined, 1),
    xp: asInt(obj.xp, 0, undefined, 0),
    pendingDraws: asInt(obj.pendingDraws, 0, undefined, 0),
    triggers,
  };
}

function normalizeStartingItems(raw: unknown): StartingItemEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: StartingItemEntry[] = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (trimmed) out.push({ item: trimmed, fine: false });
      continue;
    }
    if (!isRecord(entry)) continue;
    const item = typeof entry.item === "string" ? entry.item.trim() : "";
    if (!item) continue;
    out.push({ item, fine: entry.fine === true });
  }
  return out;
}

function normalizeClassActions(raw: unknown): ClassActionEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ClassActionEntry[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const action = typeof entry.action === "string" ? entry.action : "";
    if (!action) continue;
    out.push({
      action,
      pips: asInt(entry.pips, 0, 3, 0),
    });
  }
  return out;
}

function normalizeAttributes(raw: unknown): CharacterAttributesMap {
  const attrsObj = isRecord(raw) ? raw : {};
  const result = {} as Record<AttributeKey, CharacterAttributeState>;

  for (const attrKey of ATTRIBUTE_KEYS) {
    const rawAttr = isRecord(attrsObj[attrKey]) ? attrsObj[attrKey] : {};
    const rawActions = isRecord(rawAttr.actions) ? rawAttr.actions : {};
    const actions: Record<string, CharacterActionState> = {};

    const actionKeys = new Set<string>([
      ...ATTRIBUTE_ACTIONS[attrKey],
      ...Object.keys(rawActions),
    ]);
    for (const actionKey of actionKeys) {
      const rawAct = isRecord(rawActions[actionKey]) ? rawActions[actionKey] : {};
      actions[actionKey] = {
        pips: asInt(rawAct.pips, 0, 3, 0),
        forcePips: asInt(rawAct.forcePips, 0, 2, 0),
        visible: rawAct.visible === true,
      };
    }

    result[attrKey] = {
      key: attrKey,
      traditionLabel: asString(rawAttr.traditionLabel),
      labelMode: normalizeChoice(rawAttr.labelMode, ATTRIBUTE_LABEL_MODES, "heritage"),
      customLabel: asString(rawAttr.customLabel),
      reclaimed: rawAttr.reclaimed === true,
      bonus: asInt(rawAttr.bonus, 0, 2, 0),
      actions,
    };
  }

  return result;
}

/**
 * Type guard checking whether `type` is a valid Disjunctus `ActorType`.
 *
 * @param type - Candidate `actor.type` string.
 * @returns `true` if `type` is a registered Disjunctus Actor subtype.
 */
export function isActorType(type: unknown): type is ActorType {
  return typeof type === "string" && (ACTOR_TYPES as readonly string[]).includes(type);
}

/**
 * Type guard checking whether `type` is a valid Disjunctus `ItemType`.
 *
 * @param type - Candidate `item.type` string.
 * @returns `true` if `type` is a registered Disjunctus Item subtype.
 */
export function isItemType(type: unknown): type is ItemType {
  return typeof type === "string" && (ITEM_TYPES as readonly string[]).includes(type);
}

/**
 * Extract a strongly typed, normalized `CharacterSystem` view from a `character` Actor.
 * Tolerates partial test mocks without mutating the source document.
 *
 * @param actor - Character Actor document (or mock carrier).
 * @returns Normalized `CharacterSystem`.
 */
export function getCharacterSystem(actor: SystemCarrier | null | undefined): CharacterSystem {
  const sys = readRawSystem(actor);
  const rawStress = isRecord(sys.stress) ? sys.stress : {};
  const rawTrauma = isRecord(sys.trauma) ? sys.trauma : {};
  const rawEdge = isRecord(sys.edge) ? sys.edge : {};
  const rawHarm = isRecord(sys.harm) ? sys.harm : {};
  const rawArmor = isRecord(sys.armor) ? sys.armor : {};
  const rawLoad = isRecord(sys.load) ? sys.load : {};
  const rawDt = isRecord(sys.downtime) ? sys.downtime : {};

  const harmEntries: HarmEntry[] = Array.isArray(rawHarm.entries)
    ? rawHarm.entries
        .filter((e): e is Record<string, unknown> => isRecord(e))
        .map((e) => ({
          level: asInt(e.level, 1, 4, 1) as 1 | 2 | 3 | 4,
          label: asString(e.label),
          toughedOut: e.toughedOut === true,
        }))
    : [];

  const armorEntries: ArmorEntry[] = Array.isArray(rawArmor.entries)
    ? rawArmor.entries
        .filter((e): e is Record<string, unknown> => isRecord(e))
        .map((e) => ({
          label: asString(e.label),
          used: e.used === true,
        }))
    : [];

  const selectedLoad: "" | LoadType =
    rawLoad.selected === "discreet" || rawLoad.selected === "conspicuous"
      ? rawLoad.selected
      : "";

  return {
    trueName: asString(sys.trueName),
    alias: asString(sys.alias),
    showAlias: sys.showAlias === true,
    useAliasAsName: sys.useAliasAsName === true,
    look: asString(sys.look),
    vice: asString(sys.vice),
    vicePurveyors: asStringList(sys.vicePurveyors),
    notes: asString(sys.notes),
    biography: asString(sys.biography),
    crewUuid: asString(sys.crewUuid),
    forceSensitive: sys.forceSensitive === true,
    autoSortClocks: sys.autoSortClocks === true,
    autoSortContacts: sys.autoSortContacts === true,
    attributes: normalizeAttributes(sys.attributes),
    stress: {
      value: asInt(rawStress.value, 0, undefined, 0),
      max: asInt(rawStress.max, 1, undefined, BASE_MAX_STRESS),
    },
    tempted: sys.tempted === true,
    actualized: sys.actualized === true,
    trauma: {
      max: asInt(rawTrauma.max, 1, undefined, MAX_TRAUMA),
      conditions: asStringList(rawTrauma.conditions, true),
    },
    edge: {
      value: asInt(rawEdge.value, 0, undefined, 0),
    },
    harm: {
      entries: harmEntries,
      healingValue: asInt(rawHarm.healingValue, 0, 4, 0),
    },
    armor: {
      entries: armorEntries,
    },
    load: {
      selected: selectedLoad,
      discreetMax: asInt(rawLoad.discreetMax, 0, undefined, 4),
      conspicuousMax: asInt(rawLoad.conspicuousMax, 0, undefined, 6),
      carriedArmoryIds: asStringList(rawLoad.carriedArmoryIds),
      carriedSupplyKeys: asStringList(rawLoad.carriedSupplyKeys),
    },
    clocks: asStringList(sys.clocks),
    contacts: normalizeContactList(sys.contacts),
    coin: asInt(sys.coin, 0, undefined, 0),
    stash: asInt(sys.stash, 0, undefined, 0),
    downtime: {
      actionsTaken: asInt(rawDt.actionsTaken, 0, undefined, 0),
      extraCoinActions: asInt(rawDt.extraCoinActions, 0, undefined, 0),
      spendCoin: rawDt.spendCoin === true,
    },
    levelUp: normalizeLevelUp(sys.levelUp),
    pendingEvents: normalizePendingEvents(sys.pendingEvents),
  };
}

/**
 * Extract a strongly typed `NpcSystem` view from an `npc` Actor.
 * Preserves schema defaults (`isContact: true`, `showClocks: true`, `autoSortClocks: false`).
 *
 * @param actor - NPC Actor document (or mock carrier).
 * @returns Normalized `NpcSystem`.
 */
export function getNpcSystem(actor: SystemCarrier | null | undefined): NpcSystem {
  const sys = readRawSystem(actor);
  return {
    slug: asString(sys.slug),
    species: asString(sys.species),
    gender: asString(sys.gender),
    homeworld: asString(sys.homeworld),
    height: asString(sys.height),
    skinLabel: asString(sys.skinLabel),
    skinColor: asString(sys.skinColor),
    featureLabel: asString(sys.featureLabel),
    featureDesc: asString(sys.featureDesc),
    eyeColor: asString(sys.eyeColor),
    firstLook: asString(sys.firstLook),
    demeanor: asString(sys.demeanor),
    showTraits: asBool(sys.showTraits, true),
    factionName: asString(sys.factionName),
    factionUuid: asString(sys.factionUuid),
    factionRole: asString(sys.factionRole),
    isContact: asBool(sys.isContact, true),
    showClocks: asBool(sys.showClocks, true),
    isCohort: sys.isCohort === true,
    isTutor: sys.isTutor === true,
    isMerchant: sys.isMerchant === true,
    isMedic: sys.isMedic === true,
    medicTier: asInt(sys.medicTier, 1, 4, 1),
    isVicePurveyor: sys.isVicePurveyor === true,
    vicePurveyorType: asString(sys.vicePurveyorType),
    tutorAbilities: asStringList(sys.tutorAbilities, true),
    tutorActions: asStringList(sys.tutorActions, true),
    cohortKind: sys.cohortKind === "expert" ? "expert" : "gang",
    cohortType: asString(sys.cohortType),
    cohortHarm: asInt(sys.cohortHarm, 0, 2, 0),
    cohortArmor: sys.cohortArmor === true,
    description: asString(sys.description),
    contactTags: asStringList(sys.contactTags, true),
    clocks: asStringList(sys.clocks),
    autoSortClocks: sys.autoSortClocks === true,
    notes: asString(sys.notes),
  };
}

/**
 * Extract a strongly typed `ClockSystem` view from a `clock` Actor.
 *
 * @param actor - Clock Actor document (or mock carrier).
 * @returns Normalized `ClockSystem`.
 */
export function getClockSystem(actor: SystemCarrier | null | undefined): ClockSystem {
  const sys = readRawSystem(actor);
  const rawCount = asInt(sys.count, 1, 4, 1);
  const count = ([1, 2, 3, 4].includes(rawCount) ? rawCount : 1) as ClockCount;
  return {
    description: asString(sys.description),
    value: asInt(sys.value, 0, undefined, 0),
    max: asInt(sys.max, 1, MAX_CLOCK_SEGMENTS, 4),
    count,
    type: sys.type === "track" ? "track" : "clock",
    category: normalizeClockCategory(sys.category),
    completionEvent: normalizeEventBlueprint(sys.completionEvent),
    completionTriggered: sys.completionTriggered === true,
    deleteOnComplete: sys.deleteOnComplete === true,
    supplyNpcs: asStringList(sys.supplyNpcs),
  };
}

/**
 * Extract a strongly typed `FactionSystem` view from a `faction` Actor.
 *
 * @param actor - Faction Actor document (or mock carrier).
 * @returns Normalized `FactionSystem`.
 */
export function getFactionSystem(actor: SystemCarrier | null | undefined): FactionSystem {
  const sys = readRawSystem(actor);
  return {
    slug: asString(sys.slug),
    tier: asInt(sys.tier, 1, 5, 1),
    category: normalizeFactionCategory(sys.category),
    parentUuid: asString(sys.parentUuid),
    clocks: asStringList(sys.clocks),
    autoSortClocks: sys.autoSortClocks === true,
    relations: normalizeRelationList(sys.relations),
    description: asString(sys.description),
    notes: asString(sys.notes),
  };
}

function normalizeZoneUnlockableList(rawList: unknown): ZoneUnlockableNpcEntry[] {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .filter((e): e is Record<string, unknown> => isRecord(e))
    .map((e) => ({
      actorUuid: asString(e.actorUuid).trim(),
      unlocked: e.unlocked === true,
    }))
    .filter((e) => e.actorUuid.length > 0);
}

/**
 * Extract a strongly typed `ZoneSystem` view from a `zone` Actor.
 *
 * @param actor - Zone Actor document (or mock carrier).
 * @returns Normalized `ZoneSystem`.
 */
export function getZoneSystem(actor: SystemCarrier | null | undefined): ZoneSystem {
  const sys = readRawSystem(actor);
  const npcs: ZoneNpcEntry[] = Array.isArray(sys.npcs)
    ? sys.npcs
        .filter((e): e is Record<string, unknown> => isRecord(e))
        .map((e) => ({
          actorUuid: asString(e.actorUuid).trim(),
          role: asString(e.role),
        }))
        .filter((e) => e.actorUuid.length > 0)
    : [];
  return {
    slug: asString(sys.slug),
    location: asString(sys.location),
    heat: asInt(sys.heat, 0, ZONE_MAX_HEAT, 0),
    known: sys.known === true,
    rep: asInt(sys.rep, 0, ZONE_MAX_REP, 0),
    pointOfContactUuid: asString(sys.pointOfContactUuid),
    factions: asStringList(sys.factions),
    npcs,
    tutors: normalizeZoneUnlockableList(sys.tutors),
    merchants: normalizeZoneUnlockableList(sys.merchants),
    medics: normalizeZoneUnlockableList(sys.medics),
    clocks: asStringList(sys.clocks),
    autoSortClocks: sys.autoSortClocks === true,
    description: asString(sys.description),
    notes: asString(sys.notes),
  };
}

/**
 * Extract a strongly typed `CrewSystem` view from a `crew` Actor.
 *
 * @param actor - Crew Actor document (or mock carrier).
 * @returns Normalized `CrewSystem`.
 */
export function getCrewSystem(actor: SystemCarrier | null | undefined): CrewSystem {
  const sys = readRawSystem(actor);
  return {
    slug: asString(sys.slug),
    shipName: asString(sys.shipName),
    shipClass: asString(sys.shipClass),
    reputation: asString(sys.reputation),
    infamyModifier: asInt(sys.infamyModifier, CREW_MIN_INFAMY_MOD, CREW_MAX_INFAMY_MOD, 0),
    coin: asInt(sys.coin, 0, CREW_MAX_COIN, 0),
    vault: asInt(sys.vault, 0, undefined, 0),
    cred: asInt(sys.cred, 0, CREW_MAX_CRED, 0),
    bank: asInt(sys.bank, 0, undefined, 0),
    activeZoneUuid: asString(sys.activeZoneUuid),
    zones: asStringList(sys.zones),
    contacts: normalizeContactList(sys.contacts),
    clocks: asStringList(sys.clocks),
    autoSortClocks: sys.autoSortClocks === true,
    relations: normalizeRelationList(sys.relations),
    levelUp: normalizeLevelUp(sys.levelUp),
    description: asString(sys.description),
    notes: asString(sys.notes),
    pendingEvents: normalizePendingEvents(sys.pendingEvents),
  };
}

/**
 * Extract the shared `LevelUpState` block from either a `character` or `crew` Actor.
 *
 * @param actor - Character or Crew Actor document (or mock carrier).
 * @returns Normalized `LevelUpState`.
 */
export function getAdvancementSystem(actor: SystemCarrier | null | undefined): LevelUpState {
  const sys = readRawSystem(actor);
  return normalizeLevelUp(sys.levelUp);
}

/**
 * Extract a strongly typed `ClassSystem` view from a `class` Item.
 *
 * @param item - Class Item document (or mock carrier).
 * @returns Normalized `ClassSystem`.
 */
export function getClassSystem(item: SystemCarrier | null | undefined): ClassSystem {
  const sys = readRawSystem(item);
  const kits: ClassKitEntry[] = Array.isArray(sys.kits)
    ? sys.kits
        .filter((k): k is Record<string, unknown> => isRecord(k))
        .map((kit) => ({
          name: asString(kit.name, "Kit"),
          actions: normalizeClassActions(kit.actions),
          startingItems: normalizeStartingItems(kit.startingItems),
        }))
    : [];

  return {
    insight: normalizeClassActions(sys.insight),
    prowess: normalizeClassActions(sys.prowess),
    resolve: normalizeClassActions(sys.resolve),
    nature: asStringList(sys.nature, true),
    startingAbilities: asStringList(sys.startingAbilities),
    startingItems: normalizeStartingItems(sys.startingItems),
    contactTags: asStringList(sys.contactTags, true),
    kits,
  };
}

/**
 * Extract a strongly typed `HeritageSystem` view from a `heritage` Item.
 *
 * @param item - Heritage Item document (or mock carrier).
 * @returns Normalized `HeritageSystem`.
 */
export function getHeritageSystem(item: SystemCarrier | null | undefined): HeritageSystem {
  const sys = readRawSystem(item);
  const tenets: HeritageTenet[] = Array.isArray(sys.tenets)
    ? sys.tenets
        .filter((t): t is Record<string, unknown> => isRecord(t))
        .map((t) => {
          const rawStatus = t.status === "replaced" ? "reforged" : t.status;
          return {
            original: asString(t.original),
            current: asString(t.current),
            status: normalizeChoice(rawStatus, TENET_STATUSES, "intact"),
          };
        })
    : [];

  return {
    alignment: normalizeChoice(sys.alignment, ALIGNMENTS, "gray"),
    tenets,
    startingPowers: asStringList(sys.startingPowers),
    startingItems: normalizeStartingItems(sys.startingItems),
    fulfilmentAbility: asString(sys.fulfilmentAbility),
  };
}

/**
 * Extract a strongly typed `AbilitySystem` view from an `ability` Item.
 *
 * @param item - Ability Item document (or mock carrier).
 * @returns Normalized `AbilitySystem`.
 */
function normalizeEnhancements(raw: unknown): EnhancementEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry) => {
    const rec = isRecord(entry) ? entry : {};
    return {
      label: asString(rec.label),
      effect: asString(rec.effect),
      unlocked: rec.unlocked === true,
    };
  });
}

function normalizeUpgradeOptions(raw: unknown): UpgradeOption[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry) => {
    const rec = isRecord(entry) ? entry : {};
    return {
      label: asString(rec.label),
      effect: asString(rec.effect),
    };
  });
}

function normalizeUpgradeImprovements(raw: unknown): UpgradeImprovementTier[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry) => {
    const rec = isRecord(entry) ? entry : {};
    const options = normalizeUpgradeOptions(rec.options);
    const rawSel = Number(rec.selectedOption ?? -1);
    const selectedOption =
      Number.isFinite(rawSel) && rawSel >= 0 && rawSel < options.length ? Math.trunc(rawSel) : -1;
    return {
      options,
      selectedOption,
      unlocked: rec.unlocked === true,
    };
  });
}

export function getAbilitySystem(item: SystemCarrier | null | undefined): AbilitySystem {
  const sys = readRawSystem(item);
  return {
    forcePower: sys.forcePower === true,
    crewAbility: sys.crewAbility === true,
    category: asString(sys.category),
    rarity: normalizeChoice(sys.rarity, RARITIES, "common"),
    summary: asString(sys.summary),
    longDesc: asString(sys.longDesc),
    enhancements: normalizeEnhancements(sys.enhancements),
  };
}

/**
 * Extract a strongly typed `GearSystem` view from a `gear` Item.
 * Defaults `load` to `0` when omitted/non-numeric so totals match `computeCarriedLoad`.
 *
 * @param item - Gear Item document (or mock carrier).
 * @returns Normalized `GearSystem`.
 */
export function getGearSystem(item: SystemCarrier | null | undefined): GearSystem {
  const sys = readRawSystem(item);
  let cost: number | null = null;
  if (typeof sys.cost === "number" && Number.isFinite(sys.cost) && sys.cost >= 0) {
    cost = Math.trunc(sys.cost);
  }
  return {
    fine: sys.fine === true,
    load: Math.max(0, asNumber(sys.load, 0)),
    summary: asString(sys.summary),
    longDesc: asString(sys.longDesc),
    dependsOn: asString(sys.dependsOn),
    itemTags: asStringList(sys.itemTags, true),
    rarity: normalizeChoice(sys.rarity, RARITIES, "common"),
    cost,
    carried: sys.carried === true,
  };
}

/**
 * Extract a strongly typed `SkillSystem` view from a `skill` Item.
 *
 * @param item - Skill Item document (or mock carrier).
 * @returns Normalized `SkillSystem`.
 */
export function getSkillSystem(item: SystemCarrier | null | undefined): SkillSystem {
  const sys = readRawSystem(item);
  return {
    forceSkill: sys.forceSkill === true,
    fine: sys.fine === true,
    summary: asString(sys.summary),
    longDesc: asString(sys.longDesc),
    itemTags: asStringList(sys.itemTags, true),
    rarity: normalizeChoice(sys.rarity, RARITIES, "common"),
  };
}

/**
 * Extract a strongly typed `UpgradeSystem` view from an `upgrade` Item.
 *
 * @param item - Upgrade Item document (or mock carrier).
 * @returns Normalized `UpgradeSystem`.
 */
export function getUpgradeSystem(item: SystemCarrier | null | undefined): UpgradeSystem {
  const sys = readRawSystem(item);
  const scope = normalizeChoice(sys.scope, UPGRADE_SCOPES, "ship");
  const options = normalizeUpgradeOptions(sys.options);
  const rawSel = Number(sys.selectedOption ?? -1);
  const selectedOption =
    Number.isFinite(rawSel) && rawSel >= 0 && rawSel < options.length
      ? Math.trunc(rawSel)
      : -1;

  return {
    scope,
    upgradeType: normalizeUpgradeTypeForScope(scope, sys.upgradeType),
    unlocked: sys.unlocked === true,
    fine: sys.fine === true,
    summary: asString(sys.summary),
    description: asString(sys.description),
    options,
    selectedOption,
    improvements: normalizeUpgradeImprovements(sys.improvements),
    enhancements: normalizeEnhancements(sys.enhancements),
  };
}

/**
 * Read typed Disjunctus flags from a `ChatMessage` document.
 *
 * @param message - Foundry ChatMessage document (or `null`/`undefined`).
 * @returns Normalized `DisjunctusChatFlags` object.
 */
export function getDisjunctusChatFlags(
  message: { readonly flags?: Record<string, unknown> } | null | undefined,
): DisjunctusChatFlags {
  const raw = message?.flags?.[SYSTEM_ID];
  return isRecord(raw) ? (raw as DisjunctusChatFlags) : {};
}

/**
 * Read typed Disjunctus sidebar-tab routing flags from a `Folder` document.
 *
 * @param folder - Foundry Folder document (or `null`/`undefined`).
 * @returns Normalized `DisjunctusFolderFlags` object.
 */
export function getDisjunctusFolderFlags(
  folder: { readonly flags?: Record<string, unknown> } | null | undefined,
): DisjunctusFolderFlags {
  const raw = folder?.flags?.[SYSTEM_ID];
  if (!isRecord(raw)) return {};
  return {
    ...(typeof raw.tab === "string" ? { tab: raw.tab } : {}),
    ...(typeof raw.subtab === "string" ? { subtab: raw.subtab } : {}),
  };
}
