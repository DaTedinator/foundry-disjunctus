import {
  ATTRIBUTE_ACTIONS,
  ATTRIBUTE_KEYS,
  FORCE_POWER_CATEGORIES,
  normalizeAbilityCategory,
  type AttributeKey,
  type Rarity,
  type Standing,
} from "../data/constants.js";
import { computeAttributeRating, getAttributeDisplayName } from "./attributes.js";
import {
  describeEventReward,
  type DynamicCategoryDrawSpec,
  type EventOption,
  type EventReward,
  type PendingEvent,
} from "./events.js";
import { capitalizeLabel, escapeHtml } from "./text.js";
import type { CharacterAttributesMap } from "../types/system.js";

/**
 * Standard draw rarity weights used for Abilities, Force Powers, and Hands.
 */
export const RARITY_WEIGHTS: Readonly<Record<"common" | "uncommon" | "rare" | "mythic", number>> = {
  common: 6,
  uncommon: 4,
  rare: 2,
  mythic: 1,
} as const;

/**
 * Tutor draw rarity weights: `unique` and `special` abilities are weighted alongside `uncommon` (`4`).
 */
export const TUTOR_RARITY_WEIGHTS: Readonly<Record<Rarity, number>> = {
  universal: 6,
  common: 6,
  uncommon: 4,
  unusual: 4,
  rare: 2,
  mythic: 1,
  unique: 4,
  special: 4,
} as const;

const ELIGIBLE_NORMAL_RARITIES: ReadonlySet<Rarity> = new Set([
  "universal",
  "common",
  "uncommon",
  "unusual",
  "rare",
  "mythic",
]);

/**
 * Lightweight catalog/owned ability snapshot consumed by the pure level-up engine.
 */
export interface LevelUpAbilitySnapshot {
  readonly id: string;
  readonly uuid: string;
  readonly name: string;
  readonly category: string;
  readonly rarity: Rarity;
  readonly forcePower: boolean;
  readonly crewAbility: boolean;
  readonly summary: string;
  readonly enhancements: ReadonlyArray<{
    readonly label: string;
    readonly effect: string;
    readonly unlocked: boolean;
  }>;
}

/**
 * Lightweight Skill snapshot consumed by Bonus Draw #2/#3.
 */
export interface LevelUpSkillSnapshot {
  readonly id: string;
  readonly uuid: string;
  readonly name: string;
  readonly forceSkill: boolean;
  readonly summary: string;
}

/**
 * Lightweight owned-item snapshot (abilities and skills owned on the Character Actor).
 */
export interface LevelUpOwnedItemSnapshot {
  readonly id: string;
  readonly uuid: string;
  readonly type: string;
  readonly name: string;
  readonly category: string;
  readonly rarity: Rarity;
  readonly forcePower: boolean;
  readonly crewAbility: boolean;
  readonly forceSkill: boolean;
  readonly enhancements: ReadonlyArray<{
    readonly label: string;
    readonly effect: string;
    readonly unlocked: boolean;
  }>;
}

/**
 * Linked Contact snapshot consumed by Bonus Draw #4.
 */
export interface LevelUpContactSnapshot {
  readonly actorUuid: string;
  readonly name: string;
  readonly standing: Standing;
}

/**
 * Active Tutor snapshot when Training with an unlocked Tutor NPC.
 */
export interface LevelUpTutorSnapshot {
  readonly name: string;
  readonly abilityRefs: readonly string[];
}

/**
 * Pure immutable input passed into the Level-Up Draw & Hand Engine.
 */
export interface LevelUpEngineInput {
  readonly actorName: string;
  readonly forceSensitive: boolean;
  readonly attributes: CharacterAttributesMap;
  readonly ownedItems: readonly LevelUpOwnedItemSnapshot[];
  readonly contacts: readonly LevelUpContactSnapshot[];
  readonly catalogAbilities: readonly LevelUpAbilitySnapshot[];
  readonly catalogSkills: readonly LevelUpSkillSnapshot[];
  readonly tutor?: LevelUpTutorSnapshot | null;
  readonly pendingProjectRewards?: readonly EventReward[];
  readonly pendingCategoryDraws?: readonly DynamicCategoryDrawSpec[];
}

interface EffectiveLevelUpState {
  readonly input: LevelUpEngineInput;
  readonly usedKeys: Set<string>;
}

function cloneAttributesMap(
  attrs: CharacterAttributesMap,
): Record<AttributeKey, CharacterAttributesMap[AttributeKey]> {
  return {
    insight: {
      ...attrs.insight,
      actions: { ...attrs.insight.actions },
    },
    prowess: {
      ...attrs.prowess,
      actions: { ...attrs.prowess.actions },
    },
    resolve: {
      ...attrs.resolve,
      actions: { ...attrs.resolve.actions },
    },
  };
}

/**
 * Project rewards from incomplete linked Project clocks onto an immutable copy
 * of `input` and pre-seed `usedKeys`, invalidating duplicate draws as if those
 * projects had already been completed.
 *
 * @param input - Raw `LevelUpEngineInput` snapshot.
 * @returns Normalized effective input and initial `usedKeys` set.
 */
export function buildEffectiveLevelUpState(input: LevelUpEngineInput): EffectiveLevelUpState {
  const usedKeys = new Set<string>();
  const pendingRewards = input.pendingProjectRewards ?? [];
  const pendingCategoryDraws = input.pendingCategoryDraws ?? [];
  if (pendingRewards.length === 0 && pendingCategoryDraws.length === 0) {
    return { input, usedKeys };
  }

  const nextAttrs = cloneAttributesMap(input.attributes);
  const nextOwned: LevelUpOwnedItemSnapshot[] = input.ownedItems.map((item) => ({
    ...item,
    enhancements: item.enhancements.map((e) => ({ ...e })),
  }));
  const nextContacts = input.contacts.map((c) => ({ ...c }));

  for (const spec of pendingCategoryDraws) {
    usedKeys.add(`ltp-cat:${spec.forcePower ? "fp" : "ab"}:${spec.category.toLowerCase()}`);
  }

  for (const reward of pendingRewards) {
    switch (reward.kind) {
      case "addAbility": {
        const key = normalizeNameKey(reward.itemName);
        usedKeys.add(`ab:${key}`);
        usedKeys.add(`ltp-rare:${key}`);
        nextOwned.push({
          id: `proj-${key}`,
          uuid: reward.itemUuid,
          type: "ability",
          name: reward.itemName,
          category: reward.category,
          rarity: reward.rarity,
          forcePower: reward.forcePower,
          crewAbility: reward.crewAbility === true,
          forceSkill: false,
          enhancements: [],
        });
        break;
      }
      case "unlockEnhancement": {
        const nameNeedle = normalizeNameKey(reward.itemName);
        for (let i = 0; i < nextOwned.length; i += 1) {
          const owned = nextOwned[i]!;
          if (
            (reward.itemId && owned.id === reward.itemId) ||
            normalizeNameKey(owned.name) === nameNeedle
          ) {
            usedKeys.add(`enh:${owned.id}:${reward.enhancementIndex}`);
            nextOwned[i] = {
              ...owned,
              enhancements: owned.enhancements.map((e, idx) =>
                idx === reward.enhancementIndex ? { ...e, unlocked: true } : e,
              ),
            };
          }
        }
        break;
      }
      case "addSkill": {
        const key = normalizeNameKey(reward.itemName);
        usedKeys.add(`skill:${key}`);
        nextOwned.push({
          id: `proj-sk-${key}`,
          uuid: reward.itemUuid,
          type: "skill",
          name: reward.itemName,
          category: "",
          rarity: "common",
          forcePower: false,
          crewAbility: false,
          forceSkill: reward.forceSkill,
          enhancements: [],
        });
        break;
      }
      case "addActionPip": {
        const attr = nextAttrs[reward.attribute];
        const prev = attr.actions[reward.action] ?? { pips: 0, forcePips: 0, visible: true };
        nextAttrs[reward.attribute] = {
          ...attr,
          actions: {
            ...attr.actions,
            [reward.action]: {
              ...prev,
              pips: Math.min(3, prev.pips + 1),
              visible: reward.setVisible !== false ? true : prev.visible,
            },
          },
        };
        usedKeys.add(`act-pip:${reward.attribute}:${reward.action}`);
        usedKeys.add(`act-ltp:${reward.attribute}:${reward.action}`);
        break;
      }
      case "addAttributeBonus": {
        const attr = nextAttrs[reward.attribute];
        nextAttrs[reward.attribute] = {
          ...attr,
          bonus: Math.min(2, attr.bonus + reward.amount),
        };
        usedKeys.add(`attr-bonus:${reward.attribute}`);
        break;
      }
      case "replaceAttributeBonus": {
        const attr = nextAttrs[reward.attribute];
        const prev = attr.actions[reward.action] ?? { pips: 0, forcePips: 0, visible: true };
        nextAttrs[reward.attribute] = {
          ...attr,
          bonus: Math.max(0, attr.bonus - 1),
          actions: {
            ...attr.actions,
            [reward.action]: {
              ...prev,
              pips: Math.min(3, prev.pips + 1),
              visible: true,
            },
          },
        };
        usedKeys.add(`act-replace:${reward.attribute}:${reward.action}`);
        break;
      }
      case "revealAction": {
        const attr = nextAttrs[reward.attribute];
        const prev = attr.actions[reward.action] ?? { pips: 0, forcePips: 0, visible: false };
        nextAttrs[reward.attribute] = {
          ...attr,
          actions: {
            ...attr.actions,
            [reward.action]: { ...prev, visible: true },
          },
        };
        usedKeys.add(`bonus-reveal:${reward.attribute}:${reward.action}`);
        break;
      }
      case "contactStanding": {
        usedKeys.add(`contact:${reward.actorUuid}`);
        break;
      }
      default:
        break;
    }
  }

  return {
    input: {
      ...input,
      attributes: nextAttrs,
      ownedItems: nextOwned,
      contacts: nextContacts,
    },
    usedKeys,
  };
}

/**
 * Return the normal rarity weight (`6/4/2/1`) or `0` if excluded from standard draws.
 *
 * @param rarity - Item rarity tag.
 * @returns Positive integer weight or `0` for `unique`/`special`.
 */
export function getStandardRarityWeight(rarity: Rarity): number {
  if (!ELIGIBLE_NORMAL_RARITIES.has(rarity)) return 0;
  if (rarity === "rare") return RARITY_WEIGHTS.rare;
  if (rarity === "mythic") return RARITY_WEIGHTS.mythic;
  if (rarity === "uncommon" || rarity === "unusual") return RARITY_WEIGHTS.uncommon;
  return RARITY_WEIGHTS.common;
}

/**
 * Check whether an Ability/Force Power catalog item is eligible for normal level-up draws
 * (excludes Crew Abilities, Heritage abilities, and `unique` / `special` rarities).
 *
 * @param item - Ability snapshot.
 * @returns `true` if eligible for normal Ability or Force Power draws.
 */
export function isEligibleNormalDrawAbility(
  item: Pick<LevelUpAbilitySnapshot, "crewAbility" | "category" | "rarity">,
): boolean {
  if (item.crewAbility) return false;
  if (normalizeAbilityCategory(item.category).toLowerCase() === "heritage") return false;
  return ELIGIBLE_NORMAL_RARITIES.has(item.rarity);
}

/**
 * Determine which non-Force Ability categories a Character currently accesses.
 * `"General"` is always accessed; `"Heritage"` is never accessed; Lightsaber Forms
 * and any other owned non-Force ability categories count as accessed.
 *
 * @param ownedItems - Character's embedded items.
 * @returns Deduplicated array of accessed category labels.
 */
export function getAccessedAbilityCategories(
  ownedItems: readonly Pick<LevelUpOwnedItemSnapshot, "type" | "forcePower" | "crewAbility" | "category">[],
): string[] {
  const accessed = new Set<string>(["General"]);
  for (const item of ownedItems) {
    if (item.type !== "ability" || item.forcePower || item.crewAbility) continue;
    const cat = normalizeAbilityCategory(item.category);
    if (!cat || cat.toLowerCase() === "heritage") continue;
    accessed.add(cat);
  }
  return Array.from(accessed);
}

/**
 * Determine which canonical Force Disciplines (`Alter`, `Control`, `Sense`)
 * a Character currently accesses (`"Other"` is never an accessed discipline).
 *
 * @param ownedItems - Character's embedded items.
 * @returns Array of accessed canonical Force discipline labels.
 */
export function getAccessedForceDisciplines(
  ownedItems: readonly Pick<LevelUpOwnedItemSnapshot, "type" | "forcePower" | "crewAbility" | "category">[],
): string[] {
  const canonical = new Set(FORCE_POWER_CATEGORIES.filter((c) => c !== "Other"));
  const accessed = new Set<string>();
  for (const item of ownedItems) {
    if (item.type !== "ability" || !item.forcePower || item.crewAbility) continue;
    const cat = normalizeAbilityCategory(item.category);
    if (canonical.has(cat)) accessed.add(cat);
  }
  return Array.from(accessed);
}

/**
 * Pick one item uniformly or proportionally from weighted candidates.
 *
 * @param entries - Candidate `{ item, weight }` entries (weights `<= 0` ignored).
 * @param rng - Random generator `[0, 1)`.
 * @returns Selected item or `null` if no positive-weight entries remain.
 */
export function pickWeighted<T>(
  entries: ReadonlyArray<{ readonly item: T; readonly weight: number }>,
  rng: () => number = Math.random,
): T | null {
  const positive = entries.filter((e) => e.weight > 0);
  if (positive.length === 0) return null;
  let total = 0;
  for (const entry of positive) total += entry.weight;
  let threshold = Math.max(0, Math.min(0.999999999, rng())) * total;
  for (const entry of positive) {
    threshold -= entry.weight;
    if (threshold < 0) return entry.item;
  }
  return positive[positive.length - 1]!.item;
}

function shuffleOrder<T>(items: readonly T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.max(0, Math.min(0.999999999, rng())) * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

function normalizeNameKey(raw: string): string {
  return raw.trim().toLowerCase();
}

function findOwnedAbilityNames(input: LevelUpEngineInput): Set<string> {
  return new Set(
    input.ownedItems
      .filter((i) => i.type === "ability")
      .map((i) => normalizeNameKey(i.name)),
  );
}

function findOwnedSkillNames(input: LevelUpEngineInput): Set<string> {
  return new Set(
    input.ownedItems
      .filter((i) => i.type === "skill")
      .map((i) => normalizeNameKey(i.name)),
  );
}

function nextOptId(prefix: string, usedIds: Set<string>): string {
  let idx = 1;
  while (usedIds.has(`${prefix}-${idx}`)) idx += 1;
  const id = `${prefix}-${idx}`;
  usedIds.add(id);
  return id;
}

function highlightForRarity(rarity: Rarity): "rare" | "mythic" | undefined {
  if (rarity === "rare" || rarity === "mythic") return rarity;
  return undefined;
}

interface DrawResult {
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly badge?: string;
  readonly highlightRarity?: "rare" | "mythic";
  readonly bonusItems?: readonly string[];
  readonly rewards: readonly EventReward[];
}

function makeDisabledOption(
  id: string,
  categoryTitle: string,
  reason: string,
): EventOption {
  return {
    id,
    title: `No Legal ${categoryTitle} Draw`,
    subtitle: categoryTitle,
    description: reason,
    rewards: [],
    disabled: true,
    disabledReason: reason,
  };
}

function tryAbilityLikeDraw(
  input: LevelUpEngineInput,
  forcePower: boolean,
  usedKeys: Set<string>,
  rng: () => number,
): DrawResult | null {
  const kindLabel = forcePower ? "Force Power" : "Ability";
  const ownedNames = findOwnedAbilityNames(input);
  const eligible = input.catalogAbilities.filter(
    (ab) =>
      ab.forcePower === forcePower &&
      isEligibleNormalDrawAbility(ab) &&
      !ownedNames.has(normalizeNameKey(ab.name)) &&
      !usedKeys.has(`ab:${normalizeNameKey(ab.name)}`),
  );

  const accessedList = forcePower
    ? getAccessedForceDisciplines(input.ownedItems)
    : getAccessedAbilityCategories(input.ownedItems);
  const accessedSet = new Set(accessedList.map((c) => c.toLowerCase()));

  const subDrawOrder = shuffleOrder([1, 2, 3, 4, 5] as const, rng);
  for (const subDraw of subDrawOrder) {
    if (subDraw === 1) {
      // 1. Unowned ability/power from accessed category/discipline (rarity-weighted)
      const candidates = eligible.filter((ab) =>
        accessedSet.has(normalizeAbilityCategory(ab.category).toLowerCase()),
      );
      const picked = pickWeighted(
        candidates.map((item) => ({ item, weight: getStandardRarityWeight(item.rarity) })),
        rng,
      );
      if (!picked) continue;
      usedKeys.add(`ab:${normalizeNameKey(picked.name)}`);
      const highlight = highlightForRarity(picked.rarity);
      const cat = normalizeAbilityCategory(picked.category);
      return {
        title: picked.name,
        subtitle: `${cat} • ${capitalizeLabel(picked.rarity)}`,
        badge: kindLabel,
        description: picked.summary || `Gain ${picked.name}.`,
        ...(highlight ? { highlightRarity: highlight } : {}),
        rewards: [
          {
            kind: "addAbility",
            itemUuid: picked.uuid,
            itemName: picked.name,
            rarity: picked.rarity,
            category: cat,
            forcePower,
            ...(picked.summary ? { summary: picked.summary } : {}),
          },
        ],
      };
    }

    if (subDraw === 2) {
      // 2. Common ability/power from ANY eligible category
      const candidates = eligible.filter(
        (ab) => ab.rarity === "common" || ab.rarity === "universal",
      );
      const picked = pickWeighted(
        candidates.map((item) => ({ item, weight: 1 })),
        rng,
      );
      if (!picked) continue;
      usedKeys.add(`ab:${normalizeNameKey(picked.name)}`);
      const cat = normalizeAbilityCategory(picked.category);
      return {
        title: picked.name,
        subtitle: `${cat} • Common`,
        badge: kindLabel,
        description: picked.summary || `Gain ${picked.name}.`,
        rewards: [
          {
            kind: "addAbility",
            itemUuid: picked.uuid,
            itemName: picked.name,
            rarity: picked.rarity,
            category: cat,
            forcePower,
            ...(picked.summary ? { summary: picked.summary } : {}),
          },
        ],
      };
    }

    if (subDraw === 3) {
      // 3. Easy LTP (4-clock) to draw 3 abilities/powers from a specific accessed category and choose 1
      const categoryPools = accessedList
        .map((cat) => {
          const pool = eligible.filter(
            (ab) => normalizeAbilityCategory(ab.category).toLowerCase() === cat.toLowerCase(),
          );
          return { cat, count: pool.length };
        })
        .filter((entry) => entry.count > 0 && !usedKeys.has(`ltp-cat:${forcePower ? "fp" : "ab"}:${entry.cat.toLowerCase()}`));
      const pickedCat = pickWeighted(
        categoryPools.map((item) => ({ item, weight: 1 })),
        rng,
      );
      if (!pickedCat) continue;
      usedKeys.add(`ltp-cat:${forcePower ? "fp" : "ab"}:${pickedCat.cat.toLowerCase()}`);
      const spec: DynamicCategoryDrawSpec = {
        category: pickedCat.cat,
        forcePower,
        count: 3,
      };
      const clockName = `${pickedCat.cat} ${forcePower ? "Meditation" : "Training"}`;
      return {
        title: `${pickedCat.cat} Study`,
        subtitle: `Draw 3 ${pickedCat.cat} ${kindLabel.toLowerCase()}s, pick 1`,
        badge: "4-Clock Project",
        description: `Start a 4-clock to draw 3 ${pickedCat.cat} ${kindLabel.toLowerCase()}s and choose 1 on completion.`,
        rewards: [
          {
            kind: "startProject",
            clockName,
            max: 4,
            completionEvent: {
              title: `${pickedCat.cat} Study Complete`,
              description: `Choose one of these drawn ${pickedCat.cat} ${kindLabel.toLowerCase()}s.`,
              deleteSourceClock: true,
              options: [],
              dynamicCategoryDraw: spec,
            },
          },
        ],
      };
    }

    if (subDraw === 4) {
      // 4. LTP (8-clock) for a specific Rare or Mythic ability/power from an accessed category
      const candidates = eligible.filter(
        (ab) =>
          (ab.rarity === "rare" || ab.rarity === "mythic") &&
          accessedSet.has(normalizeAbilityCategory(ab.category).toLowerCase()) &&
          !usedKeys.has(`ltp-rare:${normalizeNameKey(ab.name)}`),
      );
      const picked = pickWeighted(
        candidates.map((item) => ({ item, weight: getStandardRarityWeight(item.rarity) })),
        rng,
      );
      if (!picked) continue;
      usedKeys.add(`ltp-rare:${normalizeNameKey(picked.name)}`);
      const highlight = highlightForRarity(picked.rarity);
      const cat = normalizeAbilityCategory(picked.category);
      const previewHtml = picked.summary
        ? `<div class="event-ability-preview">${picked.summary}</div>`
        : "";
      return {
        title: picked.name,
        subtitle: `${cat} • ${capitalizeLabel(picked.rarity)} ${kindLabel}`,
        badge: "8-Clock Project",
        description: `<p>Start an 8-clock project to learn <strong>${escapeHtml(picked.name)}</strong>.</p>${previewHtml}`,
        rewards: [
          {
            kind: "startProject",
            clockName: `Master ${picked.name}`,
            max: 8,
            completionEvent: {
              title: `Mastered ${picked.name}`,
              description: `Your long-term project completes, granting ${picked.name}.`,
              deleteSourceClock: true,
              options: [
                {
                  id: "grant-1",
                  title: picked.name,
                  subtitle: `${cat} • ${capitalizeLabel(picked.rarity)}`,
                  badge: kindLabel,
                  description: picked.summary || `Gain ${picked.name}.`,
                  ...(highlight ? { highlightRarity: highlight } : {}),
                  rewards: [
                    {
                      kind: "addAbility",
                      itemUuid: picked.uuid,
                      itemName: picked.name,
                      rarity: picked.rarity,
                      category: cat,
                      forcePower,
                      ...(picked.summary ? { summary: picked.summary } : {}),
                    },
                  ],
                },
              ],
            },
          },
        ],
      };
    }

    if (subDraw === 5) {
      // 5. Specific locked enhancement to a known ability / Force power, + 6 XP
      const enhCandidates: Array<{
        readonly itemId: string;
        readonly itemName: string;
        readonly enhancementIndex: number;
        readonly label: string;
        readonly effect: string;
      }> = [];
      for (const owned of input.ownedItems) {
        if (owned.type !== "ability" || owned.forcePower !== forcePower) continue;
        owned.enhancements.forEach((enh, idx) => {
          const dedupeKey = `enh:${owned.id}:${idx}`;
          if (!enh.unlocked && !usedKeys.has(dedupeKey)) {
            enhCandidates.push({
              itemId: owned.id,
              itemName: owned.name,
              enhancementIndex: idx,
              label: enh.label || `Enhancement ${idx + 1}`,
              effect: enh.effect,
            });
          }
        });
      }
      const picked = pickWeighted(
        enhCandidates.map((item) => ({ item, weight: 1 })),
        rng,
      );
      if (!picked) continue;
      usedKeys.add(`enh:${picked.itemId}:${picked.enhancementIndex}`);
      return {
        title: `${picked.itemName}: ${picked.label}`,
        subtitle: `${kindLabel} Upgrade`,
        badge: "Enhancement",
        description: picked.effect || `Unlock ${picked.label} on ${picked.itemName}.`,
        bonusItems: ["+6 XP"],
        rewards: [
          {
            kind: "unlockEnhancement",
            itemId: picked.itemId,
            itemName: picked.itemName,
            enhancementIndex: picked.enhancementIndex,
            enhancementLabel: picked.label,
            enhancementEffect: picked.effect,
            targetItemType: "ability",
          },
          { kind: "addXp", amount: 6 },
        ],
      };
    }
  }

  return null;
}

function getVisibleActions(
  attr: CharacterAttributesMap[AttributeKey],
): Array<{ readonly key: string; readonly label: string; readonly pips: number }> {
  const out: Array<{ readonly key: string; readonly label: string; readonly pips: number }> = [];
  for (const key of ATTRIBUTE_ACTIONS[attr.key]) {
    const act = attr.actions[key];
    if (!act || !act.visible) continue;
    out.push({ key, label: capitalizeLabel(key), pips: Math.max(0, act.pips) });
  }
  return out;
}

function getOffSheetActions(
  attr: CharacterAttributesMap[AttributeKey],
): Array<{ readonly key: string; readonly label: string }> {
  const out: Array<{ readonly key: string; readonly label: string }> = [];
  for (const key of ATTRIBUTE_ACTIONS[attr.key]) {
    const act = attr.actions[key];
    if (!act || !act.visible) {
      out.push({ key, label: capitalizeLabel(key) });
    }
  }
  return out;
}

function computeVisibleBaseRating(attr: CharacterAttributesMap[AttributeKey]): number {
  const visibleMap: Record<string, { pips: number; forcePips: number }> = {};
  for (const act of getVisibleActions(attr)) {
    visibleMap[act.key] = { pips: act.pips, forcePips: 0 };
  }
  return computeAttributeRating(visibleMap, 0);
}

function tryActionDraw(
  input: LevelUpEngineInput,
  usedKeys: Set<string>,
  rng: () => number,
): DrawResult | null {
  const subDrawOrder = shuffleOrder([1, 2, 3, 4, 5, 6] as const, rng);

  for (const subDraw of subDrawOrder) {
    if (subDraw === 1) {
      // 1. 1st pip in a 1st action of choice in a specific attribute (with 0 visible actions with pips) + 6 XP
      const eligibleAttrs = ATTRIBUTE_KEYS.filter((k) => {
        const attr = input.attributes[k];
        const visible = getVisibleActions(attr);
        const withPips = visible.filter((a) => a.pips > 0);
        const zeroPip = visible.filter((a) => a.pips === 0);
        return (
          withPips.length === 0 &&
          zeroPip.length > 0 &&
          !usedKeys.has(`act-first:${k}`)
        );
      });
      const attrKey = pickWeighted(
        eligibleAttrs.map((item) => ({ item, weight: 1 })),
        rng,
      );
      if (!attrKey) continue;
      usedKeys.add(`act-first:${attrKey}`);
      const attr = input.attributes[attrKey];
      const attrLabel = getAttributeDisplayName(attr);
      const candidates = getVisibleActions(attr)
        .filter((a) => a.pips === 0)
        .map((a) => ({ action: a.key, label: a.label }));
      return {
        title: `New ${attrLabel} Action`,
        subtitle: "Choose a 0-pip action",
        badge: "Action",
        description: `Add 1 pip to any 0-pip ${attrLabel} action on your sheet.`,
        bonusItems: ["+6 XP"],
        rewards: [
          {
            kind: "chooseFirstActionPip",
            attribute: attrKey,
            attributeLabel: attrLabel,
            candidates,
          },
          { kind: "addXp", amount: 6 },
        ],
      };
    }

    if (subDraw === 2) {
      // 2. 1st pip in a specific 2nd action (attribute already has exactly 1 visible action with pips > 0)
      const candidates: Array<{
        readonly attrKey: AttributeKey;
        readonly attrLabel: string;
        readonly action: string;
        readonly actionLabel: string;
      }> = [];
      for (const attrKey of ATTRIBUTE_KEYS) {
        const attr = input.attributes[attrKey];
        const visible = getVisibleActions(attr);
        const withPips = visible.filter((a) => a.pips > 0);
        if (withPips.length !== 1) continue;
        const attrLabel = getAttributeDisplayName(attr);
        for (const act of visible.filter((a) => a.pips === 0)) {
          if (!usedKeys.has(`act-pip:${attrKey}:${act.key}`)) {
            candidates.push({ attrKey, attrLabel, action: act.key, actionLabel: act.label });
          }
        }
      }
      const picked = pickWeighted(candidates.map((item) => ({ item, weight: 1 })), rng);
      if (!picked) continue;
      usedKeys.add(`act-pip:${picked.attrKey}:${picked.action}`);
      return {
        title: `${picked.actionLabel} (0 → 1)`,
        subtitle: `2nd ${picked.attrLabel} Action`,
        badge: "Action",
        description: `Gain your first pip in ${picked.actionLabel} (${picked.attrLabel}).`,
        rewards: [
          {
            kind: "addActionPip",
            attribute: picked.attrKey,
            action: picked.action,
            actionLabel: picked.actionLabel,
          },
        ],
      };
    }

    if (subDraw === 3) {
      // 3. LTP (8-clock) to gain a 1st pip in a specific 3rd+ action (attribute already has >= 2 visible actions with pips > 0)
      const candidates: Array<{
        readonly attrKey: AttributeKey;
        readonly attrLabel: string;
        readonly action: string;
        readonly actionLabel: string;
      }> = [];
      for (const attrKey of ATTRIBUTE_KEYS) {
        const attr = input.attributes[attrKey];
        const visible = getVisibleActions(attr);
        const withPips = visible.filter((a) => a.pips > 0);
        if (withPips.length < 2) continue;
        const attrLabel = getAttributeDisplayName(attr);
        for (const act of visible.filter((a) => a.pips === 0)) {
          if (!usedKeys.has(`act-ltp:${attrKey}:${act.key}`)) {
            candidates.push({ attrKey, attrLabel, action: act.key, actionLabel: act.label });
          }
        }
      }
      const picked = pickWeighted(candidates.map((item) => ({ item, weight: 1 })), rng);
      if (!picked) continue;
      usedKeys.add(`act-ltp:${picked.attrKey}:${picked.action}`);
      return {
        title: `${picked.actionLabel} (0 → 1)`,
        subtitle: `3rd+ ${picked.attrLabel} Action`,
        badge: "8-Clock Project",
        description: `Start an 8-clock project to gain your first pip in ${picked.actionLabel}.`,
        rewards: [
          {
            kind: "startProject",
            clockName: `Train ${picked.actionLabel}`,
            max: 8,
            completionEvent: {
              title: `${picked.actionLabel} Training Complete`,
              description: `Gain +1 pip in ${picked.actionLabel}.`,
              deleteSourceClock: true,
              options: [
                {
                  id: "grant-1",
                  title: `${picked.actionLabel} (0 → 1)`,
                  subtitle: picked.attrLabel,
                  badge: "Action",
                  description: `Increase ${picked.actionLabel} from 0 to 1 pip.`,
                  rewards: [
                    {
                      kind: "addActionPip",
                      attribute: picked.attrKey,
                      action: picked.action,
                      actionLabel: picked.actionLabel,
                    },
                  ],
                },
              ],
            },
          },
        ],
      };
    }

    if (subDraw === 4) {
      // 4. 2nd pip in a specific visible action currently at 1 normal pip
      const candidates: Array<{
        readonly attrKey: AttributeKey;
        readonly attrLabel: string;
        readonly action: string;
        readonly actionLabel: string;
      }> = [];
      for (const attrKey of ATTRIBUTE_KEYS) {
        const attr = input.attributes[attrKey];
        const attrLabel = getAttributeDisplayName(attr);
        for (const act of getVisibleActions(attr)) {
          if (act.pips === 1 && !usedKeys.has(`act-pip:${attrKey}:${act.key}`)) {
            candidates.push({ attrKey, attrLabel, action: act.key, actionLabel: act.label });
          }
        }
      }
      const picked = pickWeighted(candidates.map((item) => ({ item, weight: 1 })), rng);
      if (!picked) continue;
      usedKeys.add(`act-pip:${picked.attrKey}:${picked.action}`);
      return {
        title: `${picked.actionLabel} (1 → 2)`,
        subtitle: picked.attrLabel,
        badge: "Action",
        description: `Raise ${picked.actionLabel} (${picked.attrLabel}) from 1 pip to 2 pips.`,
        rewards: [
          {
            kind: "addActionPip",
            attribute: picked.attrKey,
            action: picked.action,
            actionLabel: picked.actionLabel,
          },
        ],
      };
    }

    if (subDraw === 5) {
      // 5. +1 to rolls with a specific attribute whose base visible-action rating is 3 (only if no +1 bonus yet)
      const candidates = ATTRIBUTE_KEYS.filter((k) => {
        const attr = input.attributes[k];
        return (
          computeVisibleBaseRating(attr) === 3 &&
          (attr.bonus ?? 0) < 1 &&
          !usedKeys.has(`attr-bonus:${k}`)
        );
      });
      const attrKey = pickWeighted(candidates.map((item) => ({ item, weight: 1 })), rng);
      if (!attrKey) continue;
      usedKeys.add(`attr-bonus:${attrKey}`);
      const attrLabel = getAttributeDisplayName(input.attributes[attrKey]);
      return {
        title: `+1 ${attrLabel} Bonus`,
        subtitle: "Resistance & Push Rolls",
        badge: "Attribute",
        description: `Gain +1 bonus die to ${attrLabel} rolls (requires base Attribute rating 3).`,
        rewards: [
          {
            kind: "addAttributeBonus",
            attribute: attrKey,
            attributeLabel: attrLabel,
            amount: 1,
          },
        ],
      };
    }

    if (subDraw === 6) {
      // 6. Replace +1 attribute bonus with 1 pip in a specific off-sheet action
      const candidates: Array<{
        readonly attrKey: AttributeKey;
        readonly attrLabel: string;
        readonly action: string;
        readonly actionLabel: string;
      }> = [];
      for (const attrKey of ATTRIBUTE_KEYS) {
        const attr = input.attributes[attrKey];
        if ((attr.bonus ?? 0) <= 0) continue;
        const attrLabel = getAttributeDisplayName(attr);
        for (const off of getOffSheetActions(attr)) {
          if (!usedKeys.has(`act-replace:${attrKey}:${off.key}`)) {
            candidates.push({ attrKey, attrLabel, action: off.key, actionLabel: off.label });
          }
        }
      }
      const picked = pickWeighted(candidates.map((item) => ({ item, weight: 1 })), rng);
      if (!picked) continue;
      usedKeys.add(`act-replace:${picked.attrKey}:${picked.action}`);
      return {
        title: `${picked.actionLabel} (0 → 1)`,
        subtitle: `Trades +1 ${picked.attrLabel} Bonus`,
        badge: "Action",
        description: `Trade -1 ${picked.attrLabel} roll bonus to add ${picked.actionLabel} to your sheet with 1 pip.`,
        rewards: [
          {
            kind: "replaceAttributeBonus",
            attribute: picked.attrKey,
            attributeLabel: picked.attrLabel,
            action: picked.action,
            actionLabel: picked.actionLabel,
          },
        ],
      };
    }
  }

  return null;
}

function tryBonusDraw(
  input: LevelUpEngineInput,
  usedKeys: Set<string>,
  rng: () => number,
): DrawResult | null {
  const ownedSkills = findOwnedSkillNames(input);
  const subDrawOrder = shuffleOrder([1, 2, 3, 4, 5, 6] as const, rng);

  for (const subDraw of subDrawOrder) {
    if (subDraw === 1) {
      // 1. Add a specific off-sheet action at 0 pips
      const candidates: Array<{
        readonly attrKey: AttributeKey;
        readonly attrLabel: string;
        readonly action: string;
        readonly actionLabel: string;
      }> = [];
      for (const attrKey of ATTRIBUTE_KEYS) {
        const attr = input.attributes[attrKey];
        const attrLabel = getAttributeDisplayName(attr);
        for (const off of getOffSheetActions(attr)) {
          if (!usedKeys.has(`bonus-reveal:${attrKey}:${off.key}`)) {
            candidates.push({ attrKey, attrLabel, action: off.key, actionLabel: off.label });
          }
        }
      }
      const picked = pickWeighted(candidates.map((item) => ({ item, weight: 1 })), rng);
      if (!picked) continue;
      usedKeys.add(`bonus-reveal:${picked.attrKey}:${picked.action}`);
      return {
        title: `Add ${picked.actionLabel} (0 pips)`,
        subtitle: picked.attrLabel,
        badge: "Bonus",
        description: `Add ${picked.actionLabel} to your sheet at 0 pips.`,
        rewards: [
          {
            kind: "revealAction",
            attribute: picked.attrKey,
            attributeLabel: picked.attrLabel,
            action: picked.action,
            actionLabel: picked.actionLabel,
          },
        ],
      };
    }

    if (subDraw === 2 || subDraw === 3) {
      const wantForce = subDraw === 3;
      if (wantForce && !input.forceSensitive) continue;
      const candidates = input.catalogSkills.filter(
        (sk) =>
          sk.forceSkill === wantForce &&
          !ownedSkills.has(normalizeNameKey(sk.name)) &&
          !usedKeys.has(`skill:${normalizeNameKey(sk.name)}`),
      );
      const picked = pickWeighted(candidates.map((item) => ({ item, weight: 1 })), rng);
      if (!picked) continue;
      usedKeys.add(`skill:${normalizeNameKey(picked.name)}`);
      return {
        title: picked.name,
        subtitle: wantForce ? "Force Talent" : "Skill",
        badge: "Bonus",
        description: picked.summary || `Gain ${picked.name}.`,
        rewards: [
          {
            kind: "addSkill",
            itemUuid: picked.uuid,
            itemName: picked.name,
            forceSkill: wantForce,
            ...(picked.summary ? { summary: picked.summary } : {}),
          },
        ],
      };
    }

    if (subDraw === 4) {
      const candidates = input.contacts.filter(
        (c) => c.standing < 1 && !usedKeys.has(`contact:${c.actorUuid}`),
      );
      const picked = pickWeighted(candidates.map((item) => ({ item, weight: 1 })), rng);
      if (!picked) continue;
      usedKeys.add(`contact:${picked.actorUuid}`);
      return {
        title: `+1 Standing: ${picked.name}`,
        subtitle: "Contact Bond",
        badge: "Bonus",
        description: `Improve your standing with ${picked.name} by +1.`,
        rewards: [
          {
            kind: "contactStanding",
            actorUuid: picked.actorUuid,
            actorName: picked.name,
            delta: 1,
          },
        ],
      };
    }

    if (subDraw === 5 && !usedKeys.has("bonus:xp4")) {
      usedKeys.add("bonus:xp4");
      return {
        title: "+4 XP",
        subtitle: "Bonus",
        description: "Gain +4 Experience toward your next Level Up.",
        rewards: [{ kind: "addXp", amount: 4 }],
      };
    }

    if (subDraw === 6 && !usedKeys.has("bonus:stash4")) {
      usedKeys.add("bonus:stash4");
      return {
        title: "+4 Stash",
        subtitle: "Bonus",
        description: "Add +4 to your Stash.",
        rewards: [{ kind: "addStash", amount: 4 }],
      };
    }
  }

  return null;
}

function resolveTutorRefNames(
  refs: readonly string[],
  catalogAbilities: readonly LevelUpAbilitySnapshot[],
): { readonly uuids: ReadonlySet<string>; readonly names: ReadonlySet<string> } {
  const uuids = new Set<string>();
  const names = new Set<string>();
  for (const ref of refs) {
    const trimmed = ref.trim();
    if (!trimmed) continue;
    uuids.add(trimmed);
    const catalogMatch = catalogAbilities.find(
      (ab) => ab.uuid === trimmed || ab.id === trimmed || normalizeNameKey(ab.name) === normalizeNameKey(trimmed),
    );
    if (catalogMatch) {
      names.add(normalizeNameKey(catalogMatch.name));
    } else if (!trimmed.startsWith("Item.") && !trimmed.startsWith("Compendium.") && !trimmed.includes(".Item.")) {
      names.add(normalizeNameKey(trimmed));
    }
  }
  return { uuids, names };
}

function matchesTutorAbility(
  ability: Pick<LevelUpAbilitySnapshot, "uuid" | "name">,
  resolved: { readonly uuids: ReadonlySet<string>; readonly names: ReadonlySet<string> },
): boolean {
  return resolved.uuids.has(ability.uuid) || resolved.names.has(normalizeNameKey(ability.name));
}

function tryTutorDraws(
  input: LevelUpEngineInput,
  usedKeys: Set<string>,
  rng: () => number,
): {
  readonly extraOption?: DrawResult;
  readonly bonusGrant?: readonly EventReward[];
} {
  const tutor = input.tutor;
  if (!tutor || tutor.abilityRefs.length === 0) return {};

  const resolvedRefs = resolveTutorRefNames(tutor.abilityRefs, input.catalogAbilities);
  const ownedNames = findOwnedAbilityNames(input);

  const tryTutorOption = (): DrawResult | null => {
    const candidates = input.catalogAbilities.filter(
      (ab) =>
        !ab.crewAbility &&
        (!ab.forcePower || input.forceSensitive) &&
        !ownedNames.has(normalizeNameKey(ab.name)) &&
        !usedKeys.has(`ab:${normalizeNameKey(ab.name)}`) &&
        matchesTutorAbility(ab, resolvedRefs),
    );
    const picked = pickWeighted(
      candidates.map((item) => ({ item, weight: TUTOR_RARITY_WEIGHTS[item.rarity] ?? 4 })),
      rng,
    );
    if (!picked) return null;
    usedKeys.add(`ab:${normalizeNameKey(picked.name)}`);
    const highlight = highlightForRarity(picked.rarity);
    const cat = normalizeAbilityCategory(picked.category);
    return {
      title: picked.name,
      subtitle: `${cat} • ${capitalizeLabel(picked.rarity)}`,
      description: picked.summary || `${tutor.name} can teach you ${picked.name}.`,
      badge: `Tutor: ${tutor.name}`,
      ...(highlight ? { highlightRarity: highlight } : {}),
      rewards: [
        {
          kind: "addAbility",
          itemUuid: picked.uuid,
          itemName: picked.name,
          rarity: picked.rarity,
          category: cat,
          forcePower: picked.forcePower,
          ...(picked.summary ? { summary: picked.summary } : {}),
        },
      ],
    };
  };

  const tryTutorEnhancement = (): readonly EventReward[] | null => {
    const candidates: EventReward[] = [];
    for (const owned of input.ownedItems) {
      if (owned.type !== "ability" || owned.crewAbility) continue;
      if (!matchesTutorAbility({ uuid: owned.uuid, name: owned.name }, resolvedRefs)) {
        continue;
      }
      owned.enhancements.forEach((enh, idx) => {
        if (!enh.unlocked && !usedKeys.has(`enh:${owned.id}:${idx}`)) {
          candidates.push({
            kind: "unlockEnhancement",
            itemId: owned.id,
            itemName: owned.name,
            enhancementIndex: idx,
            enhancementLabel: enh.label || `Enhancement ${idx + 1}`,
            enhancementEffect: enh.effect,
            targetItemType: "ability",
          });
        }
      });
    }
    const picked = pickWeighted(candidates.map((item) => ({ item, weight: 1 })), rng);
    if (!picked || picked.kind !== "unlockEnhancement") return null;
    usedKeys.add(`enh:${picked.itemId ?? ""}:${picked.enhancementIndex}`);
    return [picked];
  };

  // Rule: Tutor #1 (specific ability/power tutor knows) weighted 3x over Tutor #2 (auto-granted shared enhancement).
  const firstPick = pickWeighted(
    [
      { item: "ability" as const, weight: 3 },
      { item: "enhancement" as const, weight: 1 },
    ],
    rng,
  );

  if (firstPick === "ability") {
    const opt = tryTutorOption();
    if (opt) return { extraOption: opt };
    const enh = tryTutorEnhancement();
    return enh ? { bonusGrant: enh } : {};
  }

  const enh = tryTutorEnhancement();
  if (enh) return { bonusGrant: enh };
  const opt = tryTutorOption();
  return opt ? { extraOption: opt } : {};
}

type HandSlot =
  | { readonly kind: "ability" }
  | { readonly kind: "forcePower" }
  | { readonly kind: "action" }
  | { readonly kind: "bonusAbility" }
  | { readonly kind: "bonusAction" };

interface HandTemplate {
  readonly id: string;
  readonly label: string;
  readonly rarity: "common" | "rare" | "mythic";
  readonly requiresForce: boolean;
  readonly slots: readonly HandSlot[];
  readonly grantAutoBonus: boolean;
}

const HAND_TEMPLATES: readonly HandTemplate[] = [
  // Common Hands (6x each)
  {
    id: "common-a-a-ac",
    label: "Ability / Ability / Action",
    rarity: "common",
    requiresForce: false,
    slots: [{ kind: "ability" }, { kind: "ability" }, { kind: "action" }],
    grantAutoBonus: false,
  },
  {
    id: "common-a-ac-ac",
    label: "Ability / Action / Action",
    rarity: "common",
    requiresForce: false,
    slots: [{ kind: "ability" }, { kind: "action" }, { kind: "action" }],
    grantAutoBonus: false,
  },
  {
    id: "common-a-fp-ac",
    label: "Ability / Force Power / Action",
    rarity: "common",
    requiresForce: true,
    slots: [{ kind: "ability" }, { kind: "forcePower" }, { kind: "action" }],
    grantAutoBonus: false,
  },
  {
    id: "common-fp-fp-ac",
    label: "Force Power / Force Power / Action",
    rarity: "common",
    requiresForce: true,
    slots: [{ kind: "forcePower" }, { kind: "forcePower" }, { kind: "action" }],
    grantAutoBonus: false,
  },
  {
    id: "common-fp-ac-ac",
    label: "Force Power / Action / Action",
    rarity: "common",
    requiresForce: true,
    slots: [{ kind: "forcePower" }, { kind: "action" }, { kind: "action" }],
    grantAutoBonus: false,
  },
  // Rare Hands (2x each)
  {
    id: "rare-ba-fp-fp",
    label: "(Bonus + Ability) / Force Power / Force Power",
    rarity: "rare",
    requiresForce: true,
    slots: [{ kind: "bonusAbility" }, { kind: "forcePower" }, { kind: "forcePower" }],
    grantAutoBonus: false,
  },
  {
    id: "rare-bac-fp-fp",
    label: "(Bonus + Action) / Force Power / Force Power",
    rarity: "rare",
    requiresForce: true,
    slots: [{ kind: "bonusAction" }, { kind: "forcePower" }, { kind: "forcePower" }],
    grantAutoBonus: false,
  },
  {
    id: "rare-bac-ba-fp",
    label: "(Bonus + Action) / (Bonus + Ability) / Force Power",
    rarity: "rare",
    requiresForce: true,
    slots: [{ kind: "bonusAction" }, { kind: "bonusAbility" }, { kind: "forcePower" }],
    grantAutoBonus: false,
  },
  // Mythic Hands (1x each)
  {
    id: "mythic-b-plus-a-fp-ac",
    label: "Bonus + (Ability / Force Power / Action)",
    rarity: "mythic",
    requiresForce: true,
    slots: [{ kind: "ability" }, { kind: "forcePower" }, { kind: "action" }],
    grantAutoBonus: true,
  },
  {
    id: "mythic-fp-fp-fp",
    label: "Force Power / Force Power / Force Power",
    rarity: "mythic",
    requiresForce: true,
    slots: [{ kind: "forcePower" }, { kind: "forcePower" }, { kind: "forcePower" }],
    grantAutoBonus: false,
  },
];

function resolveSlotOption(
  slot: HandSlot,
  input: LevelUpEngineInput,
  usedKeys: Set<string>,
  usedIds: Set<string>,
  rng: () => number,
): EventOption {
  if (slot.kind === "ability") {
    const res = tryAbilityLikeDraw(input, false, usedKeys, rng);
    if (!res) {
      return makeDisabledOption(
        nextOptId("ab", usedIds),
        "Ability",
        "No remaining legal Ability draws exist for this character.",
      );
    }
    return { id: nextOptId("ab", usedIds), ...res };
  }

  if (slot.kind === "forcePower") {
    const res = tryAbilityLikeDraw(input, true, usedKeys, rng);
    if (!res) {
      return makeDisabledOption(
        nextOptId("fp", usedIds),
        "Force Power",
        "No remaining legal Force Power draws exist for this character.",
      );
    }
    return { id: nextOptId("fp", usedIds), ...res };
  }

  if (slot.kind === "action") {
    const res = tryActionDraw(input, usedKeys, rng);
    if (!res) {
      return makeDisabledOption(
        nextOptId("act", usedIds),
        "Action",
        "No remaining legal Action draws exist for this character.",
      );
    }
    return { id: nextOptId("act", usedIds), ...res };
  }

  const primary =
    slot.kind === "bonusAbility"
      ? tryAbilityLikeDraw(input, false, usedKeys, rng)
      : tryActionDraw(input, usedKeys, rng);
  const bonus = tryBonusDraw(input, usedKeys, rng);
  const primaryLabel = slot.kind === "bonusAbility" ? "Ability" : "Action";

  if (!primary && !bonus) {
    return makeDisabledOption(
      nextOptId("combo", usedIds),
      `Bonus + ${primaryLabel}`,
      `No remaining legal Bonus or ${primaryLabel} draws exist.`,
    );
  }
  if (!primary && bonus) {
    return {
      id: nextOptId("combo", usedIds),
      title: bonus.title,
      subtitle: `${bonus.subtitle} (no legal ${primaryLabel} draw left)`,
      description: bonus.description,
      rewards: bonus.rewards,
    };
  }
  if (primary && !bonus) {
    return {
      id: nextOptId("combo", usedIds),
      ...primary,
    };
  }

  // Both succeeded: keep primary title & description, attach Bonus rewards as highlighted bonusItems
  const bonusItems = [
    ...(primary!.bonusItems ?? []),
    ...bonus!.rewards.map(describeEventReward),
  ];
  return {
    id: nextOptId("combo", usedIds),
    title: primary!.title,
    subtitle: primary!.subtitle,
    ...(primary!.badge ? { badge: primary!.badge } : {}),
    description: primary!.description,
    ...(primary!.highlightRarity ? { highlightRarity: primary!.highlightRarity } : {}),
    ...(bonusItems.length > 0 ? { bonusItems } : {}),
    rewards: [...primary!.rewards, ...bonus!.rewards],
  };
}

/**
 * Draw a complete Character Level-Up Hand (and optional Tutor Draw / Bonus Grant)
 * following the rules in `obsidian_vault/!Rules/Level-Ups.md`.
 *
 * @param input - Pure snapshot of character, owned items, contacts, catalog, and optional Tutor.
 * @param options - Optional deterministic overrides (`id`, `now`, `rng`).
 * @returns Fully formed `PendingEvent` ready to queue on the Character.
 */
export function generateLevelUpEvent(
  input: LevelUpEngineInput,
  options?: { readonly id?: string; readonly now?: number; readonly rng?: () => number },
): PendingEvent {
  const rng = options?.rng ?? Math.random;
  const { input: effectiveInput, usedKeys } = buildEffectiveLevelUpState(input);
  const eligibleHands = HAND_TEMPLATES.filter((h) => effectiveInput.forceSensitive || !h.requiresForce);
  const chosenHand =
    pickWeighted(
      eligibleHands.map((h) => ({ item: h, weight: RARITY_WEIGHTS[h.rarity] })),
      rng,
    ) ?? HAND_TEMPLATES[0]!;

  const usedIds = new Set<string>();

  const bonusGrants: EventReward[] = [];
  if (chosenHand.grantAutoBonus) {
    const autoBonus = tryBonusDraw(effectiveInput, usedKeys, rng);
    if (autoBonus) bonusGrants.push(...autoBonus.rewards);
  }

  const cardOptions: EventOption[] = chosenHand.slots.map((slot) =>
    resolveSlotOption(slot, effectiveInput, usedKeys, usedIds, rng),
  );

  if (effectiveInput.tutor) {
    const tutorDraw = tryTutorDraws(effectiveInput, usedKeys, rng);
    if (tutorDraw.bonusGrant) {
      bonusGrants.push(...tutorDraw.bonusGrant);
    }
    if (tutorDraw.extraOption) {
      cardOptions.push({
        id: nextOptId("tutor", usedIds),
        ...tutorDraw.extraOption,
      });
    }
  }

  return {
    id: options?.id ?? `lvl-${Date.now()}-${Math.floor(rng() * 1e6)}`,
    kind: "level-up",
    createdAt: options?.now ?? Date.now(),
    title: input.tutor ? `Training with ${input.tutor.name}` : "Level Up",
    sourceLabel: chosenHand.label,
    description:
      cardOptions.length === 1
        ? "Gain the advancement option below."
        : `Choose 1 advancement option (${chosenHand.label}).`,
    ...(bonusGrants.length > 0 ? { bonusGrants } : {}),
    options: cardOptions,
  };
}

/**
 * Draw up to `spec.count` distinct unowned eligible Abilities or Force Powers
 * from a single category/discipline when an Easy Long-Term Project completes
 * (Ability / Force Power Draw #3).
 *
 * @param input - Pure snapshot of the Character and world catalog.
 * @param spec - Category, Force Power toggle, and draw count (`3`).
 * @param options - Optional event title, id, timestamp, and deterministic RNG.
 * @returns `PendingEvent` containing up to `spec.count` selectable option cards.
 */
export function generateCategoryDrawEvent(
  input: LevelUpEngineInput,
  spec: DynamicCategoryDrawSpec,
  options?: {
    readonly id?: string;
    readonly title?: string;
    readonly now?: number;
    readonly rng?: () => number;
  },
): PendingEvent {
  const rng = options?.rng ?? Math.random;
  const { input: effectiveInput } = buildEffectiveLevelUpState(input);
  const ownedNames = findOwnedAbilityNames(effectiveInput);
  const targetCat = spec.category.toLowerCase();
  const pool = effectiveInput.catalogAbilities.filter(
    (ab) =>
      ab.forcePower === spec.forcePower &&
      isEligibleNormalDrawAbility(ab) &&
      normalizeAbilityCategory(ab.category).toLowerCase() === targetCat &&
      !ownedNames.has(normalizeNameKey(ab.name)),
  );

  const remaining = [...pool];
  const drawn: EventOption[] = [];
  for (let i = 0; i < spec.count; i += 1) {
    const picked = pickWeighted(
      remaining.map((item) => ({ item, weight: getStandardRarityWeight(item.rarity) })),
      rng,
    );
    if (!picked) break;
    const removeIdx = remaining.findIndex((x) => x.uuid === picked.uuid);
    if (removeIdx >= 0) remaining.splice(removeIdx, 1);

    const kindLabel = spec.forcePower ? "Force Power" : "Ability";
    const highlight = highlightForRarity(picked.rarity);
    drawn.push({
      id: `draw-${i + 1}`,
      title: picked.name,
      subtitle: `${spec.category} • ${capitalizeLabel(picked.rarity)}`,
      badge: kindLabel,
      description: picked.summary || `Gain ${picked.name}.`,
      ...(highlight ? { highlightRarity: highlight } : {}),
      rewards: [
        {
          kind: "addAbility",
          itemUuid: picked.uuid,
          itemName: picked.name,
          rarity: picked.rarity,
          category: spec.category,
          forcePower: spec.forcePower,
          ...(picked.summary ? { summary: picked.summary } : {}),
        },
      ],
    });
  }

  const finalOptions =
    drawn.length > 0
      ? drawn
      : [
          makeDisabledOption(
            "draw-none",
            spec.category,
            `No unowned eligible ${spec.category} ${spec.forcePower ? "Force powers" : "abilities"} remain.`,
          ),
        ];

  return {
    id: options?.id ?? `cat-${Date.now()}-${Math.floor(rng() * 1e6)}`,
    kind: "clock-complete",
    createdAt: options?.now ?? Date.now(),
    title: options?.title?.trim() || `${spec.category} Study Complete`,
    sourceLabel: "Project Completed",
    description:
      finalOptions.length === 1 && !finalOptions[0]?.disabled
        ? `Gain this ${spec.category} ${spec.forcePower ? "Force Power" : "Ability"}.`
        : `Choose 1 of the drawn ${spec.category} ${spec.forcePower ? "Force Powers" : "Abilities"}.`,
    options: finalOptions,
  };
}
