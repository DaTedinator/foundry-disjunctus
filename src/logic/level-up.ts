import {
  ATTRIBUTE_ACTIONS,
  ATTRIBUTE_KEYS,
  FORCE_POWER_CATEGORIES,
  normalizeAbilityCategory,
  type AttributeKey,
  type Rarity,
  type Standing,
} from "../data/constants.js";
import { computeAttributeRating, getActionCaps, getAttributeDisplayName } from "./attributes.js";
import {
  describeEventReward,
  type DynamicCategoryDrawSpec,
  type EventInputField,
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
  readonly actions?: readonly string[];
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
 * Check whether an Ability catalog item is eligible for Crew Level-Up draws
 * (requires `crewAbility === true` and normal drawable rarity).
 *
 * @param item - Ability snapshot.
 * @returns `true` if eligible for Crew Level-Up Ability draws.
 */
export function isEligibleCrewDrawAbility(
  item: Pick<LevelUpAbilitySnapshot, "crewAbility" | "rarity">,
): boolean {
  return item.crewAbility && ELIGIBLE_NORMAL_RARITIES.has(item.rarity);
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
  readonly inputs?: readonly EventInputField[];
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
  const kindPlural = forcePower ? "Force powers" : "abilities";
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

  const subDrawOrder = shuffleOrder([1, 2, 3, 4, 5, 6] as const, rng);
  for (const subDraw of subDrawOrder) {
    if (subDraw === 1) {
      // 1. [Category] Ability / [Discipline] Power (accessed category/discipline, rarity-weighted)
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
        subtitle: forcePower ? `${cat} Power` : `${cat} Ability`,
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
      // 2. Initial [Category] Ability / Initial [Discipline] Power (common from any eligible category)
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
        subtitle: forcePower ? `Initial ${cat} Power` : `Initial ${cat} Ability`,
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
      // 3. [Category] Studies / [Discipline] Meditation (4-clock easy LTP, accessed)
      const categoryPools = accessedList
        .filter((cat) => {
          const lower = cat.toLowerCase();
          return lower !== "general" && lower !== "heritage";
        })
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
      const clockName = forcePower ? `${pickedCat.cat} Meditation` : `${pickedCat.cat} Studies`;
      return {
        title: `Draw 3 ${pickedCat.cat} ${kindPlural}, pick 1`,
        subtitle: clockName,
        badge: "4-Clock Project",
        description: `Start an easy 4-clock project to draw 3 ${pickedCat.cat} ${kindPlural} and choose 1 on completion.`,
        rewards: [
          {
            kind: "startProject",
            clockName,
            max: 4,
            completionEvent: {
              title: `${clockName} Complete`,
              description: `Choose one of these drawn ${pickedCat.cat} ${kindPlural}.`,
              deleteSourceClock: true,
              options: [],
              dynamicCategoryDraw: spec,
            },
          },
        ],
      };
    }

    if (subDraw === 4) {
      // 4. Initial [Category] Studies / Secrets of [Discipline] (8-clock LTP, UNACCESSED)
      const unaccessedNames = new Map<string, string>();
      if (forcePower) {
        for (const disc of FORCE_POWER_CATEGORIES) {
          if (disc === "Other") continue;
          const lower = disc.toLowerCase();
          if (accessedSet.has(lower)) continue;
          if (usedKeys.has(`ltp-cat:fp:${lower}`)) continue;
          if (eligible.some((ab) => normalizeAbilityCategory(ab.category).toLowerCase() === lower)) {
            unaccessedNames.set(lower, disc);
          }
        }
      } else {
        for (const ab of eligible) {
          const cat = normalizeAbilityCategory(ab.category);
          const lower = cat.toLowerCase();
          if (!cat || lower === "general" || lower === "heritage") continue;
          if (accessedSet.has(lower) || usedKeys.has(`ltp-cat:ab:${lower}`)) continue;
          if (!unaccessedNames.has(lower)) {
            unaccessedNames.set(lower, cat);
          }
        }
      }
      const unaccessedList = Array.from(unaccessedNames.values());
      const pickedCat = pickWeighted(
        unaccessedList.map((cat) => ({ item: cat, weight: 1 })),
        rng,
      );
      if (!pickedCat) continue;
      usedKeys.add(`ltp-cat:${forcePower ? "fp" : "ab"}:${pickedCat.toLowerCase()}`);
      const spec: DynamicCategoryDrawSpec = {
        category: pickedCat,
        forcePower,
        count: 3,
      };
      const clockName = forcePower ? `Secrets of ${pickedCat}` : `Initial ${pickedCat} Studies`;
      return {
        title: `Draw 3 ${pickedCat} ${kindPlural}, pick 1`,
        subtitle: clockName,
        badge: "8-Clock Project",
        description: `Start an 8-clock project to draw 3 ${pickedCat} ${kindPlural} and choose 1 on completion.`,
        rewards: [
          {
            kind: "startProject",
            clockName,
            max: 8,
            completionEvent: {
              title: `${clockName} Complete`,
              description: `Choose one of these drawn ${pickedCat} ${kindPlural}.`,
              deleteSourceClock: true,
              options: [],
              dynamicCategoryDraw: spec,
            },
          },
        ],
      };
    }

    if (subDraw === 5) {
      // 5. Advanced Studies / Advanced Meditation (8-clock LTP, specific rare/mythic from accessed)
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
        subtitle: forcePower ? "Advanced Meditation" : "Advanced Studies",
        badge: "8-Clock Project",
        description: `<p>Start an 8-clock project to learn <strong>${escapeHtml(picked.name)}</strong>.</p>${previewHtml}`,
        ...(highlight ? { highlightRarity: highlight } : {}),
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
                  subtitle: cat,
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

    if (subDraw === 6) {
      // 6. Ability Enhancement / Power Enhancement (specific locked enhancement + 6 XP)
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
        subtitle: forcePower ? "Power Enhancement" : "Ability Enhancement",
        badge: `${kindLabel} Enhancement`,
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

function computeVisibleEffectiveRating(attr: CharacterAttributesMap[AttributeKey]): number {
  return computeVisibleBaseRating(attr) + Math.max(0, attr.bonus ?? 0);
}

function tryActionDraw(
  input: LevelUpEngineInput,
  usedKeys: Set<string>,
  rng: () => number,
): DrawResult | null {
  const subDrawOrder = shuffleOrder([1, 2, 3, 4, 5, 6] as const, rng);

  for (const subDraw of subDrawOrder) {
    if (subDraw === 1) {
      // 1. Open to [Attribute]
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
        title: `1st ${attrLabel} Action`,
        subtitle: `Open to ${attrLabel}`,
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
      // 2. Learning to [Action]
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
        subtitle: `Learning to ${picked.actionLabel}`,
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
      // 3. Mastering [Attribute]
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
        subtitle: `Mastering ${picked.attrLabel}`,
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
      // 4. Understanding [Action]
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
        subtitle: `Understanding ${picked.actionLabel}`,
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
      // 5. Incredible [Attribute]: rating 3, <= 4 actions on sheet, no +1 bonus yet
      const candidates = ATTRIBUTE_KEYS.filter((k) => {
        const attr = input.attributes[k];
        const visible = getVisibleActions(attr);
        return (
          computeVisibleBaseRating(attr) === 3 &&
          visible.length <= 4 &&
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
        subtitle: `Incredible ${attrLabel}`,
        badge: "Attribute",
        description: `Gain +1 bonus die to ${attrLabel} rolls (requires base rating 3 and ≤ 4 actions).`,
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
      // 6. Flexible [Attribute]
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
        subtitle: `Flexible ${picked.attrLabel}`,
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
      // 1. New Understanding: add off-sheet action at 0 pips (requires <= 4 total attribute pips)
      const candidates: Array<{
        readonly attrKey: AttributeKey;
        readonly attrLabel: string;
        readonly action: string;
        readonly actionLabel: string;
      }> = [];
      for (const attrKey of ATTRIBUTE_KEYS) {
        const attr = input.attributes[attrKey];
        if (computeVisibleEffectiveRating(attr) > 4) continue;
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
        title: `${picked.actionLabel} (${picked.attrLabel})`,
        subtitle: "New Understanding",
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
        subtitle: wantForce ? "Epiphany" : "Private Studies",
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
        subtitle: "Good Relations",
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
        subtitle: "Not Done Learning",
        badge: "Bonus",
        description: "Gain +4 Experience toward your next Level Up.",
        rewards: [{ kind: "addXp", amount: 4 }],
      };
    }

    if (subDraw === 6 && !usedKeys.has("bonus:stash4")) {
      usedKeys.add("bonus:stash4");
      return {
        title: "+4 Stash",
        subtitle: "Private Dealings",
        badge: "Bonus",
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

function findAttributeKeyForAction(actionKey: string): AttributeKey | null {
  const needle = normalizeNameKey(actionKey);
  for (const attrKey of ATTRIBUTE_KEYS) {
    if ((ATTRIBUTE_ACTIONS[attrKey] as readonly string[]).includes(needle)) {
      return attrKey;
    }
  }
  return null;
}

function tryTutorActionDraw(
  input: LevelUpEngineInput,
  usedKeys: Set<string>,
  rng: () => number,
): DrawResult | null {
  const tutor = input.tutor;
  const tutorActionKeys = tutor?.actions ?? [];
  if (!tutor || tutorActionKeys.length === 0) return null;

  const { maxNormalPips } = getActionCaps(input.forceSensitive, false);
  const subDrawOrder = shuffleOrder([1, 2] as const, rng);

  for (const subDraw of subDrawOrder) {
    if (subDraw === 1) {
      // 1. [Action] Lessons: +1 pip in an action the tutor has that is on your sheet (within normal cap)
      const candidates: Array<{
        readonly attrKey: AttributeKey;
        readonly attrLabel: string;
        readonly action: string;
        readonly actionLabel: string;
        readonly pips: number;
      }> = [];
      for (const rawKey of tutorActionKeys) {
        const actKey = normalizeNameKey(rawKey);
        const attrKey = findAttributeKeyForAction(actKey);
        if (!attrKey) continue;
        const attr = input.attributes[attrKey];
        const act = attr.actions[actKey];
        if (!act?.visible || act.pips >= maxNormalPips) continue;
        if (usedKeys.has(`act-pip:${attrKey}:${actKey}`)) continue;
        candidates.push({
          attrKey,
          attrLabel: getAttributeDisplayName(attr),
          action: actKey,
          actionLabel: capitalizeLabel(actKey),
          pips: Math.max(0, act.pips),
        });
      }
      const picked = pickWeighted(candidates.map((item) => ({ item, weight: 1 })), rng);
      if (!picked) continue;
      usedKeys.add(`act-pip:${picked.attrKey}:${picked.action}`);
      return {
        title: `${picked.actionLabel} (${picked.pips} → ${picked.pips + 1})`,
        subtitle: `${picked.actionLabel} Lessons`,
        badge: `Tutor: ${tutor.name}`,
        description: `${tutor.name} drills ${picked.actionLabel} with you (+1 pip).`,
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

    if (subDraw === 2) {
      // 2. [Action] Basics: Add an off-sheet action the tutor has at 0 pips + 10 XP
      const candidates: Array<{
        readonly attrKey: AttributeKey;
        readonly attrLabel: string;
        readonly action: string;
        readonly actionLabel: string;
      }> = [];
      for (const rawKey of tutorActionKeys) {
        const actKey = normalizeNameKey(rawKey);
        const attrKey = findAttributeKeyForAction(actKey);
        if (!attrKey) continue;
        const attr = input.attributes[attrKey];
        const act = attr.actions[actKey];
        if (act?.visible) continue;
        if (usedKeys.has(`bonus-reveal:${attrKey}:${actKey}`)) continue;
        candidates.push({
          attrKey,
          attrLabel: getAttributeDisplayName(attr),
          action: actKey,
          actionLabel: capitalizeLabel(actKey),
        });
      }
      const picked = pickWeighted(candidates.map((item) => ({ item, weight: 1 })), rng);
      if (!picked) continue;
      usedKeys.add(`bonus-reveal:${picked.attrKey}:${picked.action}`);
      return {
        title: `${picked.actionLabel} (${picked.attrLabel})`,
        subtitle: `${picked.actionLabel} Basics`,
        badge: `Tutor: ${tutor.name}`,
        description: `${tutor.name} introduces you to ${picked.actionLabel} on your sheet at 0 pips.`,
        bonusItems: ["+10 XP"],
        rewards: [
          {
            kind: "revealAction",
            attribute: picked.attrKey,
            attributeLabel: picked.attrLabel,
            action: picked.action,
            actionLabel: picked.actionLabel,
          },
          { kind: "addXp", amount: 10 },
        ],
      };
    }
  }

  return null;
}

function tryTutorAbilityDraw(
  input: LevelUpEngineInput,
  usedKeys: Set<string>,
  rng: () => number,
): DrawResult | null {
  const tutor = input.tutor;
  if (!tutor || tutor.abilityRefs.length === 0) return null;

  const resolvedRefs = resolveTutorRefNames(tutor.abilityRefs, input.catalogAbilities);
  const ownedNames = findOwnedAbilityNames(input);

  const tryTutorLessons = (): DrawResult | null => {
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
    const cat = normalizeAbilityCategory(picked.category) || "Ability";
    return {
      title: picked.name,
      subtitle: `${cat} Lessons`,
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

  const tryTutorMastery = (): DrawResult | null => {
    const candidates = input.ownedItems.filter(
      (owned) =>
        owned.type === "ability" &&
        !owned.crewAbility &&
        matchesTutorAbility({ uuid: owned.uuid, name: owned.name }, resolvedRefs) &&
        !usedKeys.has(`tutor-mastery:${owned.id}`),
    );
    const picked = pickWeighted(candidates.map((item) => ({ item, weight: 1 })), rng);
    if (!picked) return null;
    usedKeys.add(`tutor-mastery:${picked.id}`);

    const lockedEnhs: Array<{
      readonly enhancementIndex: number;
      readonly label: string;
      readonly effect: string;
    }> = [];
    picked.enhancements.forEach((enh, idx) => {
      if (!enh.unlocked) {
        lockedEnhs.push({
          enhancementIndex: idx,
          label: enh.label || `Enhancement ${idx + 1}`,
          effect: enh.effect,
        });
      }
    });

    const enhListHtml =
      lockedEnhs.length > 0
        ? `<ul>${lockedEnhs
            .map(
              (c) =>
                `<li><strong>${escapeHtml(c.label)}</strong>${c.effect ? `: ${c.effect}` : ""}</li>`,
            )
            .join("")}</ul>`
        : "<p class=\"muted\">No predefined locked enhancements remain — choose <em>New enhancement</em> to create one with the GM.</p>";

    const selectField: EventInputField = {
      kind: "select",
      name: "enhancementChoice",
      label: "Choose Enhancement",
      options: [
        ...lockedEnhs.map((c) => ({
          value: String(c.enhancementIndex),
          label: c.label,
        })),
        {
          value: "__new__",
          label: "New enhancement (flag for GM)",
        },
      ],
      defaultValue: lockedEnhs[0] !== undefined ? String(lockedEnhs[0].enhancementIndex) : "__new__",
    };

    const kindLabel = picked.forcePower ? "Force Power" : "Ability";
    return {
      title: `${picked.name} Enhancement`,
      subtitle: `${picked.name} Mastery`,
      badge: `Tutor: ${tutor.name}`,
      description: `<p>Choose an enhancement for <strong>${escapeHtml(picked.name)}</strong>:</p>${enhListHtml}`,
      bonusItems: ["+6 XP"],
      inputs: [selectField],
      rewards: [
        {
          kind: "chooseAbilityEnhancement",
          itemId: picked.id,
          itemName: picked.name,
          inputName: "enhancementChoice",
          candidates: lockedEnhs,
          allowCustomNew: true,
        },
        { kind: "addXp", amount: 6 },
      ],
    };
  };

  // Rule: [Ability] Lessons weighted 2x over [Ability] Mastery.
  const firstPick = pickWeighted(
    [
      { item: "lessons" as const, weight: 2 },
      { item: "mastery" as const, weight: 1 },
    ],
    rng,
  );

  if (firstPick === "lessons") {
    return tryTutorLessons() ?? tryTutorMastery();
  }
  return tryTutorMastery() ?? tryTutorLessons();
}

function tryGeneralDraw(
  input: LevelUpEngineInput,
  usedKeys: Set<string>,
  rng: () => number,
): DrawResult | null {
  const categories = input.forceSensitive
    ? (["ability", "forcePower", "action"] as const)
    : (["ability", "action"] as const);
  for (const cat of shuffleOrder(categories, rng)) {
    const res =
      cat === "ability"
        ? tryAbilityLikeDraw(input, false, usedKeys, rng)
        : cat === "forcePower"
          ? tryAbilityLikeDraw(input, true, usedKeys, rng)
          : tryActionDraw(input, usedKeys, rng);
    if (res) return res;
  }
  return null;
}

type HandSlot =
  | { readonly kind: "ability" }
  | { readonly kind: "forcePower" }
  | { readonly kind: "action" }
  | { readonly kind: "bonusAbility" }
  | { readonly kind: "bonusAction" }
  | { readonly kind: "tutorAbility" }
  | { readonly kind: "tutorAction" }
  | { readonly kind: "general" };

interface HandTemplate {
  readonly id: string;
  readonly label: string;
  readonly rarity: "common" | "rare" | "mythic";
  readonly requiresForce: boolean;
  readonly slots: readonly HandSlot[];
  readonly grantAutoBonus: boolean;
}

const TUTOR_HAND_TEMPLATES: readonly HandTemplate[] = [
  {
    id: "tutor-ta-ta-tac-gen",
    label: "Tutor Ability / Tutor Ability / Tutor Action / General",
    rarity: "common",
    requiresForce: false,
    slots: [
      { kind: "tutorAbility" },
      { kind: "tutorAbility" },
      { kind: "tutorAction" },
      { kind: "general" },
    ],
    grantAutoBonus: false,
  },
  {
    id: "tutor-ta-tac-gen-gen",
    label: "Tutor Ability / Tutor Action / General / General",
    rarity: "common",
    requiresForce: false,
    slots: [
      { kind: "tutorAbility" },
      { kind: "tutorAction" },
      { kind: "general" },
      { kind: "general" },
    ],
    grantAutoBonus: false,
  },
];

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

  if (slot.kind === "tutorAbility") {
    const res = tryTutorAbilityDraw(input, usedKeys, rng);
    if (!res) {
      return makeDisabledOption(
        nextOptId("t-ab", usedIds),
        "Tutor Ability",
        "No remaining legal Tutor Ability draws exist.",
      );
    }
    return { id: nextOptId("t-ab", usedIds), ...res };
  }

  if (slot.kind === "tutorAction") {
    const res = tryTutorActionDraw(input, usedKeys, rng);
    if (!res) {
      return makeDisabledOption(
        nextOptId("t-act", usedIds),
        "Tutor Action",
        "No remaining legal Tutor Action draws exist.",
      );
    }
    return { id: nextOptId("t-act", usedIds), ...res };
  }

  if (slot.kind === "general") {
    const res = tryGeneralDraw(input, usedKeys, rng);
    if (!res) {
      return makeDisabledOption(
        nextOptId("gen", usedIds),
        "General",
        "No remaining legal General draws exist for this character.",
      );
    }
    return { id: nextOptId("gen", usedIds), ...res };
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
    ...(primary!.inputs ? { inputs: primary!.inputs } : {}),
    ...(bonusItems.length > 0 ? { bonusItems } : {}),
    rewards: [...primary!.rewards, ...bonus!.rewards],
  };
}

/**
 * Draw a complete Character Level-Up Hand (or Tutor Hand when training with a Tutor)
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
  const usedIds = new Set<string>();

  if (effectiveInput.tutor) {
    const chosenTutorHand =
      pickWeighted(
        TUTOR_HAND_TEMPLATES.map((h) => ({ item: h, weight: 1 })),
        rng,
      ) ?? TUTOR_HAND_TEMPLATES[0]!;
    const tutorOptions: EventOption[] = chosenTutorHand.slots.map((slot) =>
      resolveSlotOption(slot, effectiveInput, usedKeys, usedIds, rng),
    );
    return {
      id: options?.id ?? `lvl-${Date.now()}-${Math.floor(rng() * 1e6)}`,
      kind: "level-up",
      createdAt: options?.now ?? Date.now(),
      title: `Training with ${effectiveInput.tutor.name}`,
      sourceLabel: chosenTutorHand.label,
      description: `Choose 1 advancement option from your training session (${chosenTutorHand.label}).`,
      options: tutorOptions,
    };
  }

  const eligibleHands = HAND_TEMPLATES.filter((h) => effectiveInput.forceSensitive || !h.requiresForce);
  const chosenHand =
    pickWeighted(
      eligibleHands.map((h) => ({ item: h, weight: RARITY_WEIGHTS[h.rarity] })),
      rng,
    ) ?? HAND_TEMPLATES[0]!;

  const cardOptions: EventOption[] = [];
  if (chosenHand.grantAutoBonus) {
    const autoBonus = tryBonusDraw(effectiveInput, usedKeys, rng);
    if (autoBonus) {
      cardOptions.push({
        id: nextOptId("bonus-auto", usedIds),
        ...autoBonus,
        badge: "Bonus • Always Included",
        alwaysSelected: true,
      });
    }
  }

  for (const slot of chosenHand.slots) {
    cardOptions.push(resolveSlotOption(slot, effectiveInput, usedKeys, usedIds, rng));
  }

  const selectableCount = cardOptions.filter((o) => !o.alwaysSelected && !o.disabled).length;
  return {
    id: options?.id ?? `lvl-${Date.now()}-${Math.floor(rng() * 1e6)}`,
    kind: "level-up",
    createdAt: options?.now ?? Date.now(),
    title: "Level Up",
    sourceLabel: chosenHand.label,
    description:
      selectableCount === 1
        ? "Gain the advancement option below."
        : `Choose 1 advancement option (${chosenHand.label}).`,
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
      subtitle: spec.category,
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

/**
 * Locked Zone Upgrade candidate supplied to `generateCrewLevelUpEvent`.
 */
export interface CrewUpgradeCandidate {
  readonly zoneUuid: string;
  readonly zoneName: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly summary: string;
}

/**
 * Pure input snapshot for generating a Crew Level-Up Hand per `obsidian_vault/!Rules/Level-Ups.md`.
 */
export interface CrewLevelUpEngineInput {
  readonly crewUuid: string;
  readonly crewName: string;
  readonly ownedCrewAbilityNames: readonly string[];
  readonly catalogCrewAbilities: readonly LevelUpAbilitySnapshot[];
  readonly lockedZoneUpgrades: readonly CrewUpgradeCandidate[];
}

type CrewSlotKind = "ability" | "upgrade" | "goody";

interface CrewHandTemplate {
  readonly id: string;
  readonly label: string;
  readonly rarity: "common" | "mythic";
  readonly autoSlot?: CrewSlotKind;
  readonly choiceSlots?: readonly [CrewSlotKind, CrewSlotKind];
  readonly allAutoSlots?: readonly CrewSlotKind[];
}

const CREW_HAND_TEMPLATES: readonly CrewHandTemplate[] = [
  {
    id: "crew-goody-ab-ab",
    label: "Common Hand (Goody + Ability / Ability)",
    rarity: "common",
    autoSlot: "goody",
    choiceSlots: ["ability", "ability"],
  },
  {
    id: "crew-goody-ab-upg",
    label: "Common Hand (Goody + Ability / Upgrade)",
    rarity: "common",
    autoSlot: "goody",
    choiceSlots: ["ability", "upgrade"],
  },
  {
    id: "crew-ab-goody-goody",
    label: "Common Hand (Ability + Goody / Goody)",
    rarity: "common",
    autoSlot: "ability",
    choiceSlots: ["goody", "goody"],
  },
  {
    id: "crew-upg-goody-goody",
    label: "Common Hand (Upgrade + Goody / Goody)",
    rarity: "common",
    autoSlot: "upgrade",
    choiceSlots: ["goody", "goody"],
  },
  {
    id: "crew-mythic-3goody",
    label: "Mythic Hand (Goody + Goody + Goody)",
    rarity: "mythic",
    allAutoSlots: ["goody", "goody", "goody"],
  },
] as const;

function tryCrewAbilityDraw(
  input: CrewLevelUpEngineInput,
  usedKeys: Set<string>,
  rng: () => number,
): DrawResult | null {
  const ownedSet = new Set(input.ownedCrewAbilityNames.map((n) => normalizeNameKey(n)));
  const pool = input.catalogCrewAbilities.filter(
    (ab) =>
      isEligibleCrewDrawAbility(ab) &&
      !ownedSet.has(normalizeNameKey(ab.name)) &&
      !usedKeys.has(`crew-ab:${normalizeNameKey(ab.name)}`),
  );
  const picked = pickWeighted(
    pool.map((item) => ({ item, weight: getStandardRarityWeight(item.rarity) })),
    rng,
  );
  if (!picked) return null;
  usedKeys.add(`crew-ab:${normalizeNameKey(picked.name)}`);
  const cat = normalizeAbilityCategory(picked.category) || "Crew";
  const highlight = highlightForRarity(picked.rarity);
  return {
    title: picked.name,
    subtitle: "Crew Ability",
    badge: "Crew Ability",
    description: picked.summary || `Gain Crew Ability ${picked.name}.`,
    ...(highlight ? { highlightRarity: highlight } : {}),
    rewards: [
      {
        kind: "addAbility",
        itemUuid: picked.uuid,
        itemName: picked.name,
        rarity: picked.rarity,
        category: cat,
        forcePower: false,
        crewAbility: true,
        ...(picked.summary ? { summary: picked.summary } : {}),
      },
    ],
  };
}

function tryCrewUpgradeDraw(
  input: CrewLevelUpEngineInput,
  usedKeys: Set<string>,
  rng: () => number,
): DrawResult | null {
  const available = input.lockedZoneUpgrades.filter(
    (u) => !usedKeys.has(`crew-upg:${u.zoneUuid}:${u.itemId}`),
  );
  if (available.length === 0) return null;

  const distinctZones = Array.from(new Set(available.map((u) => u.zoneUuid)));
  const canDoTwoZones = distinctZones.length >= 2 && !usedKeys.has("crew-upg-draw:two");
  const canDoSingleWithXp = !usedKeys.has("crew-upg-draw:one");

  const modeOrder = shuffleOrder(
    canDoTwoZones && canDoSingleWithXp
      ? (["two", "one"] as const)
      : canDoTwoZones
        ? (["two"] as const)
        : (["one"] as const),
    rng,
  );

  for (const mode of modeOrder) {
    if (mode === "two" && distinctZones.length >= 2) {
      const shuffledZones = shuffleOrder(distinctZones, rng);
      const z1 = shuffledZones[0]!;
      const z2 = shuffledZones[1]!;
      const u1 = pickWeighted(
        available.filter((u) => u.zoneUuid === z1).map((item) => ({ item, weight: 1 })),
        rng,
      );
      const u2 = pickWeighted(
        available.filter((u) => u.zoneUuid === z2).map((item) => ({ item, weight: 1 })),
        rng,
      );
      if (!u1 || !u2) continue;
      usedKeys.add(`crew-upg:${u1.zoneUuid}:${u1.itemId}`);
      usedKeys.add(`crew-upg:${u2.zoneUuid}:${u2.itemId}`);
      usedKeys.add("crew-upg-draw:two");
      const desc = [
        `<p><strong>${escapeHtml(u1.zoneName)} — ${escapeHtml(u1.itemName)}:</strong> ${u1.summary || "Unlock Zone Upgrade."}</p>`,
        `<p><strong>${escapeHtml(u2.zoneName)} — ${escapeHtml(u2.itemName)}:</strong> ${u2.summary || "Unlock Zone Upgrade."}</p>`,
      ].join("");
      return {
        title: `${u1.itemName} & ${u2.itemName}`,
        subtitle: `${u1.zoneName} & ${u2.zoneName} Upgrades`,
        badge: "Zone Upgrades",
        description: desc,
        rewards: [
          {
            kind: "unlockUpgrade",
            targetActorUuid: u1.zoneUuid,
            itemId: u1.itemId,
            itemName: u1.itemName,
          },
          {
            kind: "unlockUpgrade",
            targetActorUuid: u2.zoneUuid,
            itemId: u2.itemId,
            itemName: u2.itemName,
          },
        ],
      };
    }

    if (mode === "one") {
      const picked = pickWeighted(
        available.map((item) => ({ item, weight: 1 })),
        rng,
      );
      if (!picked) continue;
      usedKeys.add(`crew-upg:${picked.zoneUuid}:${picked.itemId}`);
      usedKeys.add("crew-upg-draw:one");
      return {
        title: picked.itemName,
        subtitle: `${picked.zoneName} Upgrade`,
        badge: "Zone Upgrade",
        description: picked.summary
          ? `${picked.summary}<p>Also grants <strong>+6 XP</strong> to the Crew.</p>`
          : `Unlock ${picked.itemName} in ${picked.zoneName} and gain +6 Crew XP.`,
        bonusItems: ["+6 XP"],
        rewards: [
          {
            kind: "unlockUpgrade",
            targetActorUuid: picked.zoneUuid,
            itemId: picked.itemId,
            itemName: picked.itemName,
          },
          { kind: "addXp", amount: 6 },
        ],
      };
    }
  }

  return null;
}

function tryCrewGoodyDraw(usedKeys: Set<string>, rng: () => number): DrawResult | null {
  const candidates: ReadonlyArray<{
    readonly key: string;
    readonly build: () => DrawResult;
  }> = [
    {
      key: "crew-goody:easy",
      build: () => ({
        title: "+6 Crew XP",
        subtitle: "It Comes Easy",
        badge: "Goody",
        description: "The Crew immediately gains +6 XP toward its next advancement.",
        rewards: [{ kind: "addXp", amount: 6 }],
      }),
    },
    {
      key: "crew-goody:windfall",
      build: () => ({
        title: "+4 Stash per Crewmember",
        subtitle: "Windfall",
        badge: "Goody",
        description: "Every crewmember gains +4 Stash.",
        rewards: [{ kind: "addCrewMembersStash", amount: 4 }],
      }),
    },
    {
      key: "crew-goody:lessons",
      build: () => ({
        title: "+2 XP per Crewmember",
        subtitle: "Applying Lessons",
        badge: "Goody",
        description: "Every crewmember gains +2 XP (not the Crew itself).",
        rewards: [{ kind: "addCrewMembersXp", amount: 2 }],
      }),
    },
  ];

  const unused = candidates.filter((c) => !usedKeys.has(c.key));
  const picked =
    pickWeighted(
      (unused.length > 0 ? unused : candidates).map((item) => ({ item, weight: 1 })),
      rng,
    ) ?? candidates[0]!;
  usedKeys.add(picked.key);
  return picked.build();
}

function resolveCrewSlotDraw(
  slot: CrewSlotKind,
  input: CrewLevelUpEngineInput,
  usedKeys: Set<string>,
  usedIds: Set<string>,
  rng: () => number,
  alwaysSelected: boolean,
): EventOption {
  let result: DrawResult | null = null;
  if (slot === "ability") {
    result = tryCrewAbilityDraw(input, usedKeys, rng);
  } else if (slot === "upgrade") {
    result = tryCrewUpgradeDraw(input, usedKeys, rng);
  } else {
    result = tryCrewGoodyDraw(usedKeys, rng);
  }

  if (!result && slot !== "goody") {
    result = tryCrewGoodyDraw(usedKeys, rng);
  }

  if (!result) {
    return makeDisabledOption(
      nextOptId(`crew-${slot}`, usedIds),
      capitalizeLabel(slot),
      `No eligible ${slot} draws remain.`,
    );
  }

  return {
    id: nextOptId(`crew-${slot}`, usedIds),
    ...result,
    ...(alwaysSelected
      ? {
          badge: `${result.badge ? `${result.badge} • ` : ""}Always Included`,
          alwaysSelected: true,
        }
      : {}),
  };
}

/**
 * Draw a complete Crew Level-Up Hand following the rules in `obsidian_vault/!Rules/Level-Ups.md`.
 *
 * @param input - Pure snapshot of the Crew, owned Crew Abilities, and locked Zone Upgrades.
 * @param options - Optional deterministic overrides (`id`, `now`, `rng`).
 * @returns Fully formed `PendingEvent` ready to queue on the Crew Actor.
 */
export function generateCrewLevelUpEvent(
  input: CrewLevelUpEngineInput,
  options?: { readonly id?: string; readonly now?: number; readonly rng?: () => number },
): PendingEvent {
  const rng = options?.rng ?? Math.random;
  const usedKeys = new Set<string>();
  const usedIds = new Set<string>();

  const eligibleHands = CREW_HAND_TEMPLATES.filter((hand) => {
    const usesAbility =
      hand.autoSlot === "ability" ||
      hand.choiceSlots?.includes("ability") ||
      hand.allAutoSlots?.includes("ability");
    const usesUpgrade =
      hand.autoSlot === "upgrade" ||
      hand.choiceSlots?.includes("upgrade") ||
      hand.allAutoSlots?.includes("upgrade");
    if (usesUpgrade && input.lockedZoneUpgrades.length === 0) return false;
    if (usesAbility) {
      const ownedSet = new Set(input.ownedCrewAbilityNames.map((n) => normalizeNameKey(n)));
      const hasAb = input.catalogCrewAbilities.some(
        (ab) => isEligibleCrewDrawAbility(ab) && !ownedSet.has(normalizeNameKey(ab.name)),
      );
      if (!hasAb) return false;
    }
    return true;
  });

  const pool = eligibleHands.length > 0 ? eligibleHands : [CREW_HAND_TEMPLATES[4]!];
  const chosenHand =
    pickWeighted(
      pool.map((h) => ({ item: h, weight: h.rarity === "mythic" ? 1 : 4 })),
      rng,
    ) ?? pool[0]!;

  const cardOptions: EventOption[] = [];
  if (chosenHand.allAutoSlots) {
    for (const slot of chosenHand.allAutoSlots) {
      cardOptions.push(resolveCrewSlotDraw(slot, input, usedKeys, usedIds, rng, true));
    }
  } else {
    if (chosenHand.autoSlot) {
      cardOptions.push(resolveCrewSlotDraw(chosenHand.autoSlot, input, usedKeys, usedIds, rng, true));
    }
    if (chosenHand.choiceSlots) {
      for (const slot of chosenHand.choiceSlots) {
        cardOptions.push(resolveCrewSlotDraw(slot, input, usedKeys, usedIds, rng, false));
      }
    }
  }

  const selectableCount = cardOptions.filter((o) => !o.alwaysSelected && !o.disabled).length;
  return {
    id: options?.id ?? `crew-lvl-${Date.now()}-${Math.floor(rng() * 1e6)}`,
    kind: "level-up",
    createdAt: options?.now ?? Date.now(),
    title: "Crew Level Up",
    sourceLabel: chosenHand.label,
    description:
      selectableCount === 0
        ? `Mythic Crew Level-Up! Gain all ${cardOptions.length} rewards below.`
        : selectableCount === 1
          ? `Gain the advancement option below (${chosenHand.label}).`
          : `Choose 1 of the selectable advancement options below (${chosenHand.label}).`,
    options: cardOptions,
  };
}
