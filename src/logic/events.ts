import {
  ATTRIBUTE_KEYS,
  type AttributeKey,
  type Rarity,
} from "../data/constants.js";

const VALID_RARITIES: ReadonlySet<Rarity> = new Set([
  "universal",
  "common",
  "uncommon",
  "rare",
  "unusual",
  "unique",
  "special",
  "mythic",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asString(raw: unknown, fallback = ""): string {
  return typeof raw === "string" ? raw : fallback;
}

function asFiniteInt(raw: unknown, fallback = 0): number {
  const num = Number(raw);
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

function asAttributeKey(raw: unknown): AttributeKey | null {
  return ATTRIBUTE_KEYS.includes(raw as AttributeKey) ? (raw as AttributeKey) : null;
}

function asRarity(raw: unknown): Rarity {
  return typeof raw === "string" && VALID_RARITIES.has(raw as Rarity)
    ? (raw as Rarity)
    : "common";
}

/**
 * Visual presentation tone of an Event Window (`reward`, `warning`, or `consequence`).
 */
export type EventTone = "reward" | "warning" | "consequence";

/**
 * Grid layout style for Event option cards (`cards`, `compact`, or `form`).
 */
export type EventLayout = "cards" | "compact" | "form";

/**
 * Visual button/card tone for an individual Event option.
 */
export type EventOptionTone = "default" | "muted" | "danger";

/**
 * Interactive input field embedded inside an Event option card (collected and
 * forwarded to `applyEventOption` when the option is confirmed).
 */
export type EventInputField =
  | {
      readonly kind: "select";
      readonly name: string;
      readonly label: string;
      readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
      readonly defaultValue?: string;
      readonly filterByPrefixInput?: string;
      readonly emptyOptionLabel?: string;
    }
  | {
      readonly kind: "combobox";
      readonly name: string;
      readonly label: string;
      readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
      readonly placeholder?: string;
      readonly defaultValue?: string;
    }
  | {
      readonly kind: "text";
      readonly name: string;
      readonly label: string;
      readonly placeholder?: string;
      readonly defaultValue?: string;
      readonly required?: boolean;
    }
  | {
      readonly kind: "textarea";
      readonly name: string;
      readonly label: string;
      readonly placeholder?: string;
      readonly defaultValue?: string;
      readonly rows?: number;
      readonly required?: boolean;
    };

/**
 * Dynamic category draw specification resolved at clock-completion time
 * (used by Ability / Force Power Draw #3's 4-segment study projects).
 */
export interface DynamicCategoryDrawSpec {
  readonly category: string;
  readonly forcePower: boolean;
  readonly count: number;
}

/**
 * Atomic outcome executed when a player or GM confirms an Event option
 * (or applied automatically via `bonusGrants`).
 */
export type EventReward =
  | {
      readonly kind: "addAbility";
      readonly itemUuid: string;
      readonly itemName: string;
      readonly rarity: Rarity;
      readonly category: string;
      readonly forcePower: boolean;
      readonly crewAbility?: boolean;
      readonly summary?: string;
    }
  | {
      readonly kind: "unlockEnhancement";
      readonly targetActorUuid?: string;
      readonly itemId?: string;
      readonly itemName: string;
      readonly enhancementIndex: number;
      readonly enhancementLabel: string;
      readonly enhancementEffect: string;
      readonly targetItemType?: "ability" | "upgrade";
    }
  | {
      readonly kind: "chooseAbilityEnhancement";
      readonly itemId: string;
      readonly itemName: string;
      readonly inputName: string;
      readonly candidates: ReadonlyArray<{
        readonly enhancementIndex: number;
        readonly label: string;
        readonly effect: string;
      }>;
      readonly allowCustomNew?: boolean;
    }
  | {
      readonly kind: "addActionPip";
      readonly attribute: AttributeKey;
      readonly action: string;
      readonly actionLabel: string;
      readonly setVisible?: boolean;
    }
  | {
      readonly kind: "chooseFirstActionPip";
      readonly attribute: AttributeKey;
      readonly attributeLabel: string;
      readonly candidates: ReadonlyArray<{ readonly action: string; readonly label: string }>;
    }
  | {
      readonly kind: "addAttributeBonus";
      readonly attribute: AttributeKey;
      readonly attributeLabel: string;
      readonly amount: number;
    }
  | {
      readonly kind: "replaceAttributeBonus";
      readonly attribute: AttributeKey;
      readonly attributeLabel: string;
      readonly action: string;
      readonly actionLabel: string;
    }
  | {
      readonly kind: "revealAction";
      readonly attribute: AttributeKey;
      readonly attributeLabel: string;
      readonly action: string;
      readonly actionLabel: string;
    }
  | {
      readonly kind: "addSkill";
      readonly itemUuid: string;
      readonly itemName: string;
      readonly forceSkill: boolean;
      readonly summary?: string;
    }
  | {
      readonly kind: "addGear";
      readonly itemUuid: string;
      readonly itemName: string;
      readonly fine?: boolean;
      readonly summary?: string;
    }
  | {
      readonly kind: "contactStanding";
      readonly actorUuid: string;
      readonly actorName: string;
      readonly delta: number;
    }
  | {
      readonly kind: "addXp";
      readonly amount: number;
    }
  | {
      readonly kind: "addStash";
      readonly amount: number;
    }
  | {
      readonly kind: "addCoin";
      readonly amount: number;
    }
  | {
      readonly kind: "addCrewMembersStash";
      readonly amount: number;
    }
  | {
      readonly kind: "addCrewMembersXp";
      readonly amount: number;
    }
  | {
      readonly kind: "clearTempted";
    }
  | {
      readonly kind: "startProject";
      readonly clockName: string;
      readonly max: 4 | 8;
      readonly completionEvent: EventBlueprint;
    }
  | {
      readonly kind: "customText";
      readonly text: string;
    }
  | {
      readonly kind: "noop";
      readonly logMessage?: string;
      readonly noteInputName?: string;
    }
  | {
      readonly kind: "takeTrauma";
      readonly inputName?: string;
      readonly condition?: string;
      readonly exitTemptation?: boolean;
    }
  | {
      readonly kind: "rexTenet";
      readonly heritageItemId: string;
      readonly tenetIndex: number;
      readonly textInputName?: string;
      readonly reclaimInputName?: string;
      readonly forcePipInputName?: string;
    }
  | {
      readonly kind: "actualize";
      readonly heritageItemId?: string;
      readonly fulfilmentAbilityRef?: string;
      readonly fulfilmentAbilityName?: string;
    }
  | {
      readonly kind: "unlockUpgrade";
      readonly targetActorUuid: string;
      readonly itemId: string;
      readonly itemName: string;
      readonly triggerOptionsEvent?: boolean;
    }
  | {
      readonly kind: "selectUpgradeOption";
      readonly targetActorUuid: string;
      readonly itemId: string;
      readonly itemName: string;
      readonly optionIndex: number;
      readonly optionLabel: string;
    }
  | {
      readonly kind: "unlockUpgradeImprovement";
      readonly targetActorUuid: string;
      readonly itemId: string;
      readonly itemName: string;
      readonly tierIndex: number;
      readonly selectedOption?: number;
      readonly triggerOptionsEvent?: boolean;
    }
  | {
      readonly kind: "applyClassSetup";
      readonly classItemUuid: string;
      readonly classItemName: string;
      readonly kitIndex: number | null;
      readonly abilityInputName?: string;
    }
  | {
      readonly kind: "applyHeritageSetup";
      readonly heritageItemUuid: string;
      readonly heritageItemName: string;
      readonly powerRef?: string;
      readonly powerName?: string;
    }
  | {
      readonly kind: "adjustZoneHeat";
      readonly delta: number;
    }
  | {
      readonly kind: "bigSpender";
    }
  | {
      readonly kind: "loseDowntimeAction";
      readonly amount: number;
    }
  | {
      readonly kind: "adjustFactionStatus";
      readonly delta: number;
      readonly factionInputName?: string;
      readonly factionUuid?: string;
    }
  | {
      readonly kind: "openEntanglements";
    }
  | {
      readonly kind: "randomOverindulge";
      readonly factionInputName?: string;
    };

/**
 * Single selectable option card (or lone auto-grant card) inside an Event.
 */
export interface EventOption {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly description: string;
  readonly badge?: string;
  readonly highlightRarity?: "rare" | "mythic";
  readonly tone?: EventOptionTone;
  readonly buttonLabel?: string;
  readonly alwaysSelected?: boolean;
  readonly inputs?: readonly EventInputField[];
  readonly followUpEvent?: EventBlueprint;
  readonly bonusItems?: readonly string[];
  readonly rewards: readonly EventReward[];
  readonly disabled?: boolean;
  readonly disabledReason?: string;
}

/**
 * Reusable Event definition stored on Clocks (`completionEvent`) or instantiated
 * into an Actor's `pendingEvents` queue / GM inbox.
 */
export interface EventBlueprint {
  readonly title: string;
  readonly description: string;
  readonly sourceLabel?: string;
  readonly tone?: EventTone;
  readonly layout?: EventLayout;
  readonly pickCount?: number;
  readonly dismissible?: boolean;
  readonly gmOnly?: boolean;
  readonly deleteSourceClock?: boolean;
  readonly bonusGrants?: readonly EventReward[];
  readonly options: readonly EventOption[];
  readonly dynamicCategoryDraw?: DynamicCategoryDrawSpec;
}

/**
 * Origin classification of a queued `PendingEvent`.
 */
export type PendingEventKind = "level-up" | "clock-complete" | "ad-hoc";

/**
 * Concrete pending event stored on a Character, Crew, or world `gmPendingEvents` setting.
 */
export interface PendingEvent extends EventBlueprint {
  readonly id: string;
  readonly kind: PendingEventKind;
  readonly createdAt: number;
  readonly targetActorUuid?: string;
  readonly sourceClockUuid?: string;
  readonly deciderActorUuid?: string;
  readonly deciderName?: string;
}

/**
 * Normalize an arbitrary untrusted reward payload into a strictly typed `EventReward`,
 * returning `null` if required fields are missing or invalid.
 *
 * @param raw - Raw persisted or form reward object.
 * @returns Canonical `EventReward` or `null`.
 */
export function normalizeEventReward(raw: unknown): EventReward | null {
  if (!isRecord(raw) || typeof raw.kind !== "string") return null;

  switch (raw.kind) {
    case "addAbility": {
      const itemUuid = asString(raw.itemUuid).trim();
      const itemName = asString(raw.itemName).trim();
      if (!itemUuid && !itemName) return null;
      return {
        kind: "addAbility",
        itemUuid,
        itemName: itemName || itemUuid,
        rarity: asRarity(raw.rarity),
        category: asString(raw.category).trim(),
        forcePower: raw.forcePower === true,
        ...(raw.crewAbility === true ? { crewAbility: true } : {}),
        ...(typeof raw.summary === "string" && raw.summary ? { summary: raw.summary } : {}),
      };
    }
    case "unlockEnhancement": {
      const itemName = asString(raw.itemName).trim();
      const enhancementLabel = asString(raw.enhancementLabel).trim();
      const enhancementEffect = asString(raw.enhancementEffect);
      const enhancementIndex = Math.max(0, asFiniteInt(raw.enhancementIndex, 0));
      if (!itemName && !enhancementLabel && typeof raw.itemId !== "string") return null;
      const targetItemType =
        raw.targetItemType === "ability" || raw.targetItemType === "upgrade"
          ? raw.targetItemType
          : undefined;
      return {
        kind: "unlockEnhancement",
        ...(typeof raw.targetActorUuid === "string" && raw.targetActorUuid.trim()
          ? { targetActorUuid: raw.targetActorUuid.trim() }
          : {}),
        ...(typeof raw.itemId === "string" && raw.itemId.trim() ? { itemId: raw.itemId.trim() } : {}),
        itemName: itemName || "Item",
        enhancementIndex,
        enhancementLabel: enhancementLabel || `Enhancement ${enhancementIndex + 1}`,
        enhancementEffect,
        ...(targetItemType ? { targetItemType } : {}),
      };
    }
    case "chooseAbilityEnhancement": {
      const itemName = asString(raw.itemName).trim();
      const inputName = asString(raw.inputName).trim() || "enhancementChoice";
      const candidates = Array.isArray(raw.candidates)
        ? raw.candidates
            .filter((c): c is Record<string, unknown> => isRecord(c))
            .map((c) => ({
              enhancementIndex: Math.max(0, asFiniteInt(c.enhancementIndex, 0)),
              label: asString(c.label).trim() || "Enhancement",
              effect: asString(c.effect),
            }))
        : [];
      if (!itemName && !raw.itemId) return null;
      return {
        kind: "chooseAbilityEnhancement",
        itemId: asString(raw.itemId).trim(),
        itemName: itemName || "Ability",
        inputName,
        candidates,
        ...(raw.allowCustomNew === true ? { allowCustomNew: true } : {}),
      };
    }
    case "addActionPip": {
      const attribute = asAttributeKey(raw.attribute);
      const action = asString(raw.action).trim();
      if (!attribute || !action) return null;
      return {
        kind: "addActionPip",
        attribute,
        action,
        actionLabel: asString(raw.actionLabel).trim() || action,
        ...(raw.setVisible !== undefined ? { setVisible: raw.setVisible === true } : {}),
      };
    }
    case "chooseFirstActionPip": {
      const attribute = asAttributeKey(raw.attribute);
      if (!attribute || !Array.isArray(raw.candidates)) return null;
      const candidates = raw.candidates
        .filter((c): c is Record<string, unknown> => isRecord(c))
        .map((c) => ({
          action: asString(c.action).trim(),
          label: asString(c.label).trim() || asString(c.action).trim(),
        }))
        .filter((c) => c.action.length > 0);
      if (candidates.length === 0) return null;
      return {
        kind: "chooseFirstActionPip",
        attribute,
        attributeLabel: asString(raw.attributeLabel).trim() || attribute,
        candidates,
      };
    }
    case "addAttributeBonus": {
      const attribute = asAttributeKey(raw.attribute);
      if (!attribute) return null;
      return {
        kind: "addAttributeBonus",
        attribute,
        attributeLabel: asString(raw.attributeLabel).trim() || attribute,
        amount: Math.max(1, asFiniteInt(raw.amount, 1)),
      };
    }
    case "replaceAttributeBonus": {
      const attribute = asAttributeKey(raw.attribute);
      const action = asString(raw.action).trim();
      if (!attribute || !action) return null;
      return {
        kind: "replaceAttributeBonus",
        attribute,
        attributeLabel: asString(raw.attributeLabel).trim() || attribute,
        action,
        actionLabel: asString(raw.actionLabel).trim() || action,
      };
    }
    case "revealAction": {
      const attribute = asAttributeKey(raw.attribute);
      const action = asString(raw.action).trim();
      if (!attribute || !action) return null;
      return {
        kind: "revealAction",
        attribute,
        attributeLabel: asString(raw.attributeLabel).trim() || attribute,
        action,
        actionLabel: asString(raw.actionLabel).trim() || action,
      };
    }
    case "addSkill": {
      const itemUuid = asString(raw.itemUuid).trim();
      const itemName = asString(raw.itemName).trim();
      if (!itemUuid && !itemName) return null;
      return {
        kind: "addSkill",
        itemUuid,
        itemName: itemName || itemUuid,
        forceSkill: raw.forceSkill === true,
        ...(typeof raw.summary === "string" && raw.summary ? { summary: raw.summary } : {}),
      };
    }
    case "addGear": {
      const itemUuid = asString(raw.itemUuid).trim();
      const itemName = asString(raw.itemName).trim();
      if (!itemUuid && !itemName) return null;
      return {
        kind: "addGear",
        itemUuid,
        itemName: itemName || itemUuid,
        ...(raw.fine === true ? { fine: true } : {}),
        ...(typeof raw.summary === "string" && raw.summary ? { summary: raw.summary } : {}),
      };
    }
    case "contactStanding": {
      const actorUuid = asString(raw.actorUuid).trim();
      if (!actorUuid) return null;
      return {
        kind: "contactStanding",
        actorUuid,
        actorName: asString(raw.actorName).trim() || "Contact",
        delta: asFiniteInt(raw.delta, 1) || 1,
      };
    }
    case "addXp": {
      const amount = Math.max(1, asFiniteInt(raw.amount, 1));
      return { kind: "addXp", amount };
    }
    case "addStash": {
      const amount = Math.max(1, asFiniteInt(raw.amount, 1));
      return { kind: "addStash", amount };
    }
    case "addCoin": {
      const amount = Math.max(1, asFiniteInt(raw.amount, 1));
      return { kind: "addCoin", amount };
    }
    case "addCrewMembersStash": {
      const amount = Math.max(1, asFiniteInt(raw.amount, 1));
      return { kind: "addCrewMembersStash", amount };
    }
    case "addCrewMembersXp": {
      const amount = Math.max(1, asFiniteInt(raw.amount, 1));
      return { kind: "addCrewMembersXp", amount };
    }
    case "clearTempted":
      return { kind: "clearTempted" };
    case "startProject": {
      const clockName = asString(raw.clockName).trim();
      const completionEvent = normalizeEventBlueprint(raw.completionEvent);
      if (!clockName || !completionEvent) return null;
      return {
        kind: "startProject",
        clockName,
        max: asFiniteInt(raw.max, 4) >= 8 ? 8 : 4,
        completionEvent,
      };
    }
    case "customText": {
      const text = asString(raw.text).trim();
      if (!text) return null;
      return { kind: "customText", text };
    }
    case "noop":
      return {
        kind: "noop",
        ...(typeof raw.logMessage === "string" && raw.logMessage.trim()
          ? { logMessage: raw.logMessage.trim() }
          : {}),
        ...(typeof raw.noteInputName === "string" && raw.noteInputName.trim()
          ? { noteInputName: raw.noteInputName.trim() }
          : {}),
      };
    case "takeTrauma":
      return {
        kind: "takeTrauma",
        ...(typeof raw.inputName === "string" && raw.inputName.trim()
          ? { inputName: raw.inputName.trim() }
          : {}),
        ...(typeof raw.condition === "string" && raw.condition.trim()
          ? { condition: raw.condition.trim() }
          : {}),
        ...(raw.exitTemptation === true ? { exitTemptation: true } : {}),
      };
    case "rexTenet": {
      const heritageItemId = asString(raw.heritageItemId).trim();
      if (!heritageItemId) return null;
      return {
        kind: "rexTenet",
        heritageItemId,
        tenetIndex: Math.max(0, asFiniteInt(raw.tenetIndex, 0)),
        ...(typeof raw.textInputName === "string" && raw.textInputName.trim()
          ? { textInputName: raw.textInputName.trim() }
          : {}),
        ...(typeof raw.reclaimInputName === "string" && raw.reclaimInputName.trim()
          ? { reclaimInputName: raw.reclaimInputName.trim() }
          : {}),
        ...(typeof raw.forcePipInputName === "string" && raw.forcePipInputName.trim()
          ? { forcePipInputName: raw.forcePipInputName.trim() }
          : {}),
      };
    }
    case "actualize":
      return {
        kind: "actualize",
        ...(typeof raw.heritageItemId === "string" && raw.heritageItemId.trim()
          ? { heritageItemId: raw.heritageItemId.trim() }
          : {}),
        ...(typeof raw.fulfilmentAbilityRef === "string" && raw.fulfilmentAbilityRef.trim()
          ? { fulfilmentAbilityRef: raw.fulfilmentAbilityRef.trim() }
          : {}),
        ...(typeof raw.fulfilmentAbilityName === "string" && raw.fulfilmentAbilityName.trim()
          ? { fulfilmentAbilityName: raw.fulfilmentAbilityName.trim() }
          : {}),
      };
    case "unlockUpgrade": {
      const targetActorUuid = asString(raw.targetActorUuid).trim();
      const itemId = asString(raw.itemId).trim();
      if (!targetActorUuid || !itemId) return null;
      return {
        kind: "unlockUpgrade",
        targetActorUuid,
        itemId,
        itemName: asString(raw.itemName).trim() || "Upgrade",
        ...(raw.triggerOptionsEvent !== undefined
          ? { triggerOptionsEvent: raw.triggerOptionsEvent === true }
          : {}),
      };
    }
    case "selectUpgradeOption": {
      const targetActorUuid = asString(raw.targetActorUuid).trim();
      const itemId = asString(raw.itemId).trim();
      if (!targetActorUuid || !itemId) return null;
      return {
        kind: "selectUpgradeOption",
        targetActorUuid,
        itemId,
        itemName: asString(raw.itemName).trim() || "Upgrade",
        optionIndex: Math.max(0, asFiniteInt(raw.optionIndex, 0)),
        optionLabel: asString(raw.optionLabel).trim() || "Option",
      };
    }
    case "unlockUpgradeImprovement": {
      const targetActorUuid = asString(raw.targetActorUuid).trim();
      const itemId = asString(raw.itemId).trim();
      if (!targetActorUuid || !itemId) return null;
      return {
        kind: "unlockUpgradeImprovement",
        targetActorUuid,
        itemId,
        itemName: asString(raw.itemName).trim() || "Upgrade",
        tierIndex: Math.max(0, asFiniteInt(raw.tierIndex, 0)),
        ...(typeof raw.selectedOption === "number" && Number.isFinite(raw.selectedOption)
          ? { selectedOption: Math.max(0, Math.trunc(raw.selectedOption)) }
          : {}),
        ...(raw.triggerOptionsEvent !== undefined
          ? { triggerOptionsEvent: raw.triggerOptionsEvent === true }
          : {}),
      };
    }
    case "applyClassSetup": {
      const classItemUuid = asString(raw.classItemUuid).trim();
      if (!classItemUuid) return null;
      return {
        kind: "applyClassSetup",
        classItemUuid,
        classItemName: asString(raw.classItemName).trim() || "Class",
        kitIndex:
          raw.kitIndex === null || raw.kitIndex === undefined
            ? null
            : Math.max(0, asFiniteInt(raw.kitIndex, 0)),
        ...(typeof raw.abilityInputName === "string" && raw.abilityInputName.trim()
          ? { abilityInputName: raw.abilityInputName.trim() }
          : {}),
      };
    }
    case "applyHeritageSetup": {
      const heritageItemUuid = asString(raw.heritageItemUuid).trim();
      if (!heritageItemUuid) return null;
      return {
        kind: "applyHeritageSetup",
        heritageItemUuid,
        heritageItemName: asString(raw.heritageItemName).trim() || "Heritage",
        ...(typeof raw.powerRef === "string" && raw.powerRef.trim()
          ? { powerRef: raw.powerRef.trim() }
          : {}),
        ...(typeof raw.powerName === "string" && raw.powerName.trim()
          ? { powerName: raw.powerName.trim() }
          : {}),
      };
    }
    case "adjustZoneHeat":
      return {
        kind: "adjustZoneHeat",
        delta: asFiniteInt(raw.delta, 1) || 1,
      };
    case "bigSpender":
      return { kind: "bigSpender" };
    case "loseDowntimeAction":
      return {
        kind: "loseDowntimeAction",
        amount: Math.max(1, asFiniteInt(raw.amount, 1)),
      };
    case "adjustFactionStatus":
      return {
        kind: "adjustFactionStatus",
        delta: asFiniteInt(raw.delta, -1) || -1,
        ...(typeof raw.factionInputName === "string" && raw.factionInputName.trim()
          ? { factionInputName: raw.factionInputName.trim() }
          : {}),
        ...(typeof raw.factionUuid === "string" && raw.factionUuid.trim()
          ? { factionUuid: raw.factionUuid.trim() }
          : {}),
      };
    case "openEntanglements":
      return { kind: "openEntanglements" };
    case "randomOverindulge":
      return {
        kind: "randomOverindulge",
        ...(typeof raw.factionInputName === "string" && raw.factionInputName.trim()
          ? { factionInputName: raw.factionInputName.trim() }
          : {}),
      };
    default:
      return null;
  }
}

function normalizeEventInputField(raw: unknown): EventInputField | null {
  if (!isRecord(raw) || typeof raw.kind !== "string") return null;
  const name = asString(raw.name).trim();
  const label = asString(raw.label).trim();
  if (!name) return null;

  if (raw.kind === "select" || raw.kind === "combobox") {
    const options = Array.isArray(raw.options)
      ? raw.options
          .filter((o): o is Record<string, unknown> => isRecord(o))
          .map((o) => ({
            value: asString(o.value),
            label: asString(o.label).trim() || asString(o.value),
          }))
      : [];
    if (raw.kind === "select") {
      return {
        kind: "select",
        name,
        label: label || name,
        options,
        ...(typeof raw.defaultValue === "string" ? { defaultValue: raw.defaultValue } : {}),
        ...(typeof raw.filterByPrefixInput === "string" && raw.filterByPrefixInput.trim()
          ? { filterByPrefixInput: raw.filterByPrefixInput.trim() }
          : {}),
        ...(typeof raw.emptyOptionLabel === "string" && raw.emptyOptionLabel.trim()
          ? { emptyOptionLabel: raw.emptyOptionLabel.trim() }
          : {}),
      };
    }
    return {
      kind: "combobox",
      name,
      label: label || name,
      options,
      ...(typeof raw.placeholder === "string" && raw.placeholder ? { placeholder: raw.placeholder } : {}),
      ...(typeof raw.defaultValue === "string" ? { defaultValue: raw.defaultValue } : {}),
    };
  }

  if (raw.kind === "text") {
    return {
      kind: "text",
      name,
      label: label || name,
      ...(typeof raw.placeholder === "string" && raw.placeholder ? { placeholder: raw.placeholder } : {}),
      ...(typeof raw.defaultValue === "string" ? { defaultValue: raw.defaultValue } : {}),
      ...(raw.required === true ? { required: true } : {}),
    };
  }

  if (raw.kind === "textarea") {
    return {
      kind: "textarea",
      name,
      label: label || name,
      ...(typeof raw.placeholder === "string" && raw.placeholder ? { placeholder: raw.placeholder } : {}),
      ...(typeof raw.defaultValue === "string" ? { defaultValue: raw.defaultValue } : {}),
      ...(typeof raw.rows === "number" && Number.isFinite(raw.rows)
        ? { rows: Math.max(2, Math.min(8, Math.trunc(raw.rows))) }
        : {}),
      ...(raw.required === true ? { required: true } : {}),
    };
  }

  return null;
}

/**
 * Normalize an arbitrary persisted or form option object into a canonical `EventOption`.
 *
 * @param raw - Raw option object.
 * @param fallbackIndex - Zero-based fallback index used if `id` is blank.
 * @returns Canonical `EventOption` or `null`.
 */
export function normalizeEventOption(raw: unknown, fallbackIndex: number): EventOption | null {
  if (!isRecord(raw)) return null;
  const title = asString(raw.title).trim();
  const description = asString(raw.description);
  const rewards = Array.isArray(raw.rewards)
    ? raw.rewards
        .map((r) => normalizeEventReward(r))
        .filter((r): r is EventReward => r !== null)
    : [];
  const disabled = raw.disabled === true;
  if (!title && !description && rewards.length === 0 && !disabled) return null;

  const id = asString(raw.id).trim() || `opt-${fallbackIndex + 1}`;
  const highlightRarity =
    raw.highlightRarity === "rare" || raw.highlightRarity === "mythic"
      ? raw.highlightRarity
      : undefined;
  const bonusItems = Array.isArray(raw.bonusItems)
    ? raw.bonusItems
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim())
    : undefined;
  const optionTone: EventOptionTone | undefined =
    raw.tone === "muted" || raw.tone === "danger" || raw.tone === "default" ? raw.tone : undefined;
  const inputs = Array.isArray(raw.inputs)
    ? raw.inputs
        .map((inp) => normalizeEventInputField(inp))
        .filter((inp): inp is EventInputField => inp !== null)
    : undefined;
  const followUpEvent = normalizeEventBlueprint(raw.followUpEvent) ?? undefined;

  return {
    id,
    title: title || `Option ${fallbackIndex + 1}`,
    ...(typeof raw.subtitle === "string" && raw.subtitle.trim() ? { subtitle: raw.subtitle.trim() } : {}),
    description,
    ...(typeof raw.badge === "string" && raw.badge.trim() ? { badge: raw.badge.trim() } : {}),
    ...(highlightRarity ? { highlightRarity } : {}),
    ...(optionTone ? { tone: optionTone } : {}),
    ...(typeof raw.buttonLabel === "string" && raw.buttonLabel.trim()
      ? { buttonLabel: raw.buttonLabel.trim() }
      : {}),
    ...(raw.alwaysSelected === true ? { alwaysSelected: true } : {}),
    ...(inputs && inputs.length > 0 ? { inputs } : {}),
    ...(followUpEvent ? { followUpEvent } : {}),
    ...(bonusItems && bonusItems.length > 0 ? { bonusItems } : {}),
    rewards,
    ...(disabled ? { disabled: true } : {}),
    ...(typeof raw.disabledReason === "string" && raw.disabledReason.trim()
      ? { disabledReason: raw.disabledReason.trim() }
      : {}),
  };
}

function normalizeBonusGrants(raw: unknown): readonly EventReward[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const normalized = raw
    .map((r) => normalizeEventReward(r))
    .filter((r): r is EventReward => r !== null);
  return normalized.length > 0 ? normalized : undefined;
}

function normalizeDynamicCategoryDraw(raw: unknown): DynamicCategoryDrawSpec | undefined {
  if (!isRecord(raw)) return undefined;
  const category = asString(raw.category).trim();
  if (!category) return undefined;
  return {
    category,
    forcePower: raw.forcePower === true,
    count: Math.max(1, Math.min(6, asFiniteInt(raw.count, 3))),
  };
}

/**
 * Normalize an arbitrary `completionEvent` or blueprint payload into a valid `EventBlueprint`.
 *
 * @param raw - Raw persisted or builder blueprint payload.
 * @returns Normalized `EventBlueprint`, or `null` when empty/unusable.
 */
export function normalizeEventBlueprint(raw: unknown): EventBlueprint | null {
  if (!isRecord(raw)) return null;
  const title = asString(raw.title).trim();
  const description = asString(raw.description);
  const options = Array.isArray(raw.options)
    ? raw.options
        .map((opt, idx) => normalizeEventOption(opt, idx))
        .filter((opt): opt is EventOption => opt !== null)
    : [];
  const dynamicCategoryDraw = normalizeDynamicCategoryDraw(raw.dynamicCategoryDraw);
  const bonusGrants = normalizeBonusGrants(raw.bonusGrants);
  if (!title && options.length === 0 && !dynamicCategoryDraw && !bonusGrants) {
    return null;
  }

  const tone: EventTone | undefined =
    raw.tone === "reward" || raw.tone === "warning" || raw.tone === "consequence"
      ? raw.tone
      : undefined;
  const layout: EventLayout | undefined =
    raw.layout === "cards" || raw.layout === "compact" || raw.layout === "form"
      ? raw.layout
      : undefined;
  const parsedPickCount =
    typeof raw.pickCount === "number" && Number.isFinite(raw.pickCount)
      ? Math.max(1, Math.trunc(raw.pickCount))
      : undefined;

  return {
    title: title || "Event",
    description,
    ...(typeof raw.sourceLabel === "string" && raw.sourceLabel.trim()
      ? { sourceLabel: raw.sourceLabel.trim() }
      : {}),
    ...(tone ? { tone } : {}),
    ...(layout ? { layout } : {}),
    ...(parsedPickCount !== undefined && parsedPickCount > 1 ? { pickCount: parsedPickCount } : {}),
    ...(raw.dismissible === false ? { dismissible: false } : {}),
    ...(raw.gmOnly === true ? { gmOnly: true } : {}),
    ...(raw.deleteSourceClock === true ? { deleteSourceClock: true } : {}),
    ...(bonusGrants ? { bonusGrants } : {}),
    options,
    ...(dynamicCategoryDraw ? { dynamicCategoryDraw } : {}),
  };
}

/**
 * Normalize a raw persisted `PendingEvent` entry into a strictly conforming object.
 *
 * @param raw - Raw array entry from `pendingEvents` or `gmPendingEvents`.
 * @returns Canonical `PendingEvent` or `null` when invalid.
 */
export function normalizePendingEvent(raw: unknown): PendingEvent | null {
  const blueprint = normalizeEventBlueprint(raw);
  if (!blueprint || !isRecord(raw)) return null;

  const id = asString(raw.id).trim();
  if (!id) return null;

  const kind: PendingEventKind =
    raw.kind === "level-up" || raw.kind === "clock-complete" || raw.kind === "ad-hoc"
      ? raw.kind
      : "ad-hoc";

  return {
    ...blueprint,
    id,
    kind,
    createdAt: Math.max(0, asFiniteInt(raw.createdAt, 0)),
    ...(typeof raw.targetActorUuid === "string" && raw.targetActorUuid.trim()
      ? { targetActorUuid: raw.targetActorUuid.trim() }
      : {}),
    ...(typeof raw.sourceClockUuid === "string" && raw.sourceClockUuid.trim()
      ? { sourceClockUuid: raw.sourceClockUuid.trim() }
      : {}),
    ...(typeof raw.deciderActorUuid === "string" && raw.deciderActorUuid.trim()
      ? { deciderActorUuid: raw.deciderActorUuid.trim() }
      : {}),
    ...(typeof raw.deciderName === "string" && raw.deciderName.trim()
      ? { deciderName: raw.deciderName.trim() }
      : {}),
  };
}

/**
 * Normalize an untrusted array of `PendingEvent` records cleanly, dropping corrupt entries.
 *
 * @param raw - Raw array (e.g., from Actor system data or world setting).
 * @returns Sanitized array of `PendingEvent` items.
 */
export function normalizePendingEvents(raw: unknown): PendingEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => normalizePendingEvent(entry))
    .filter((entry): entry is PendingEvent => entry !== null);
}

/**
 * Return a new array with `event` appended (avoiding duplicate IDs).
 *
 * @param list - Existing `PendingEvent` list.
 * @param event - Event to append.
 * @returns New immutable array containing `event`.
 */
export function appendPendingEvent(
  list: readonly PendingEvent[],
  event: PendingEvent,
): PendingEvent[] {
  if (list.some((e) => e.id === event.id)) return [...list];
  return [...list, event];
}

/**
 * Return a new array with `event` inserted at the front (used for chained follow-up events
 * so the open `EventWindow` transitions seamlessly to it).
 *
 * @param list - Existing `PendingEvent` list.
 * @param event - Event to prepend.
 * @returns New immutable array starting with `event`.
 */
export function prependPendingEvent(
  list: readonly PendingEvent[],
  event: PendingEvent,
): PendingEvent[] {
  const filtered = list.filter((e) => e.id !== event.id);
  return [event, ...filtered];
}

/**
 * Return a new array without the event matching `eventId`.
 *
 * @param list - Existing `PendingEvent` list.
 * @param eventId - Event ID to remove.
 * @returns Filtered immutable array.
 */
export function removePendingEvent(
  list: readonly PendingEvent[],
  eventId: string,
): PendingEvent[] {
  return list.filter((e) => e.id !== eventId);
}

/**
 * Immutably record which Crew PC was randomly rolled to decide the specified event.
 *
 * @param list - Existing Crew `PendingEvent` list.
 * @param eventId - Target event ID.
 * @param decider - Chosen PC `{ actorUuid, name }`.
 * @returns Updated immutable array of pending events.
 */
export function setEventDecider(
  list: readonly PendingEvent[],
  eventId: string,
  decider: { readonly actorUuid: string; readonly name: string },
): PendingEvent[] {
  return list.map((ev) =>
    ev.id === eventId
      ? { ...ev, deciderActorUuid: decider.actorUuid, deciderName: decider.name }
      : ev,
  );
}

/**
 * Determine which Actor (or the GM inbox) receives a completed Clock's `completionEvent`.
 *
 * Rules:
 * - Zero linked Character/Crew owners → GM inbox (`{ target: "gm" }`).
 * - Exactly one linked Character/Crew owner → that Actor.
 * - Multiple linked owners → if `triggeringUserId` belongs to a single linked Character owner,
 *   that Character receives it; otherwise ambiguous/GM ticks route to `{ target: "gm" }`.
 *
 * @param params - Linked owner descriptors and optional triggering Foundry User ID.
 * @returns Target descriptor (`actor` with UUID, or `gm`).
 */
export function resolveClockCompletionRecipient(params: {
  readonly linkedOwners: ReadonlyArray<{
    readonly actorUuid: string;
    readonly actorType: "character" | "crew";
    readonly ownerUserIds: readonly string[];
  }>;
  readonly triggeringUserId?: string;
}): { readonly target: "actor"; readonly actorUuid: string } | { readonly target: "gm" } {
  const { linkedOwners, triggeringUserId } = params;
  if (linkedOwners.length === 0) return { target: "gm" };
  if (linkedOwners.length === 1) {
    return { target: "actor", actorUuid: linkedOwners[0]!.actorUuid };
  }

  const uid = triggeringUserId?.trim() ?? "";
  if (!uid) return { target: "gm" };

  const matchingPcs = linkedOwners.filter(
    (owner) => owner.actorType === "character" && owner.ownerUserIds.includes(uid),
  );
  if (matchingPcs.length === 1) {
    return { target: "actor", actorUuid: matchingPcs[0]!.actorUuid };
  }
  return { target: "gm" };
}

/**
 * Uniformly pick a random Crew member PC to decide a Crew Event.
 *
 * @param members - Candidate PCs linked to the Crew.
 * @param rng - Optional deterministic RNG (`[0, 1)`) for testing.
 * @returns Chosen member descriptor, or `null` if the Crew has no linked PCs.
 */
export function pickRandomCrewDecider<T extends { readonly actorUuid: string; readonly name: string }>(
  members: readonly T[],
  rng: () => number = Math.random,
): { readonly actorUuid: string; readonly name: string } | null {
  if (members.length === 0) return null;
  const idx = Math.min(members.length - 1, Math.max(0, Math.floor(rng() * members.length)));
  const picked = members[idx]!;
  return { actorUuid: picked.actorUuid, name: picked.name };
}

/**
 * Format a single `EventReward` into a concise human-readable line for UI cards,
 * chat messages, and GM clock-completion previews.
 *
 * @param reward - Canonical `EventReward` entry.
 * @returns Display string summarizing the reward.
 */
export function describeEventReward(reward: EventReward): string {
  switch (reward.kind) {
    case "addAbility":
      return `${reward.crewAbility ? "Crew Ability" : reward.forcePower ? "Force Power" : "Ability"}: ${reward.itemName}`;
    case "unlockEnhancement":
      return `Enhancement: ${reward.itemName} — ${reward.enhancementLabel}`;
    case "chooseAbilityEnhancement":
      return `Choose enhancement on ${reward.itemName}`;
    case "addActionPip":
      return `+1 pip in ${reward.actionLabel}`;
    case "chooseFirstActionPip":
      return `+1st pip in ${reward.attributeLabel} (choose action)`;
    case "addAttributeBonus":
      return `+${reward.amount} to ${reward.attributeLabel} rolls`;
    case "replaceAttributeBonus":
      return `Replace +1 ${reward.attributeLabel} roll bonus with 1 pip in ${reward.actionLabel}`;
    case "revealAction":
      return `Add ${reward.actionLabel} (${reward.attributeLabel}) to sheet at 0 pips`;
    case "addSkill":
      return `${reward.forceSkill ? "Force Talent" : "Skill"}: ${reward.itemName}`;
    case "addGear":
      return `Gain Gear: ${reward.itemName}${reward.fine ? " (Fine)" : ""}`;
    case "contactStanding":
      return `${reward.delta >= 0 ? "+" : ""}${reward.delta} standing with ${reward.actorName}`;
    case "addXp":
      return `+${reward.amount} XP`;
    case "addStash":
      return `+${reward.amount} Stash`;
    case "addCoin":
      return `+${reward.amount} Coin`;
    case "addCrewMembersStash":
      return `+${reward.amount} Stash for every crewmember`;
    case "addCrewMembersXp":
      return `+${reward.amount} XP for every crewmember`;
    case "clearTempted":
      return "Clear Tempted";
    case "startProject":
      return `Start ${reward.max}-clock: ${reward.clockName}`;
    case "customText":
      return reward.text;
    case "noop":
      return reward.logMessage ?? "No change";
    case "takeTrauma":
      return reward.condition ? `Trauma: ${reward.condition}` : "Gain a Trauma condition";
    case "rexTenet":
      return `ReX Tenet #${reward.tenetIndex + 1}, Reclaim Attribute, & +1 Force pip`;
    case "actualize":
      return reward.fulfilmentAbilityName
        ? `Full Actualization + ${reward.fulfilmentAbilityName}`
        : "Full Actualization";
    case "unlockUpgrade":
      return `Unlock Upgrade: ${reward.itemName}`;
    case "selectUpgradeOption":
      return `${reward.itemName}: ${reward.optionLabel}`;
    case "unlockUpgradeImprovement":
      return `Unlock Improvement Tier ${reward.tierIndex + 1} on ${reward.itemName}`;
    case "applyClassSetup":
      return `${reward.classItemName} Setup`;
    case "applyHeritageSetup":
      return reward.powerName
        ? `${reward.heritageItemName} (${reward.powerName})`
        : `${reward.heritageItemName} Setup`;
    case "adjustZoneHeat":
      return `${reward.delta >= 0 ? "+" : ""}${reward.delta} Heat in current Zone`;
    case "bigSpender":
      return "Lose 1 Coin (or start/advance In Debt 8-clock +2)";
    case "loseDowntimeAction":
      return `Lose ${reward.amount} Downtime action${reward.amount === 1 ? "" : "s"}`;
    case "adjustFactionStatus":
      return `${reward.delta >= 0 ? "+" : ""}${reward.delta} Status with a Faction`;
    case "openEntanglements":
      return "Face an Entanglement";
    case "randomOverindulge":
      return "Roll randomly among Deep Cuts overindulgence effects";
  }
}

/**
 * Determine whether an Actor-queued `PendingEvent` should auto-open `EventWindow` on the
 * current client (`gmOnly` events auto-open only on the GM's screen; normal player/crew events
 * auto-open only on non-GM owning players' screens so GMs aren't interrupted by player prompts
 * and can still open them manually from the sheet banner).
 *
 * @param isGm - Whether the current user is the GM.
 * @param isOwner - Whether the current user owns the target Actor.
 * @param event - Pending/blueprint event metadata (`gmOnly`).
 * @returns `true` if the EventWindow should open automatically on this client.
 */
export function shouldAutoOpenActorEvent(
  isGm: boolean,
  isOwner: boolean,
  event?: { readonly gmOnly?: boolean } | null,
): boolean {
  if (event?.gmOnly === true) return isGm;
  return isOwner && !isGm;
}
