import type { NpcRng, WeightedOracleItem } from "./types.js";

/**
 * Deterministic 32-bit FNV-1a string hash.
 *
 * @param str - Input seed string.
 * @returns Unsigned 32-bit integer hash.
 */
export function hashSeed(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Mulberry32 seeded PRNG returning floats in `[0, 1)`.
 *
 * @param seedInt - 32-bit unsigned seed integer.
 * @returns Next-float function.
 */
export function mulberry32(seedInt: number): () => number {
  let a = seedInt >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generate a readable random seed string (e.g., `"sw-849201"`).
 *
 * @returns Seed string.
 */
export function generateSeedString(): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return `sw-${num}`;
}

/**
 * Create a seeded RNG toolkit with bell-curve and tag-weighted selection helpers.
 *
 * @param seedInput - Optional caller-supplied seed (auto-generated when empty).
 * @returns Deterministically seeded `NpcRng` toolkit.
 */
export function createRng(seedInput?: string): NpcRng {
  const trimmed = seedInput !== undefined ? String(seedInput).trim() : "";
  const seed = trimmed.length > 0 ? trimmed : generateSeedString();
  const next = mulberry32(hashSeed(seed));

  const float = (min = 0, max = 1): number => min + next() * (max - min);

  const int = (min: number, max: number): number => Math.floor(float(min, max + 1));

  const chance = (probability: number): boolean => next() < probability;

  const pick = <T>(array: readonly T[]): T | null => {
    if (!array || array.length === 0) return null;
    return array[Math.floor(next() * array.length)] ?? null;
  };

  const bellCurveInt = (min: number, max: number, mean = (min + max) / 2): number => {
    const t = (next() + next() + next()) / 3;
    const value =
      t < 0.5 ? min + t * 2 * (mean - min) : mean + (t - 0.5) * 2 * (max - mean);
    return Math.max(min, Math.min(max, Math.round(value)));
  };

  const pickWeightedKey = (weightMap: Readonly<Record<string, number>>): string | null => {
    const entries = Object.entries(weightMap).filter(([, w]) => w > 0);
    if (entries.length === 0) return null;
    const total = entries.reduce((sum, [, w]) => sum + w, 0);
    let roll = next() * total;
    for (const [key, w] of entries) {
      roll -= w;
      if (roll <= 0) return key;
    }
    return entries[entries.length - 1]?.[0] ?? null;
  };

  const effectiveWeight = (
    item: WeightedOracleItem,
    activeTags: readonly string[],
    tagBoost: number,
  ): number => {
    const base = typeof item.weight === "number" ? item.weight : 1;
    if (base <= 0) return 0;
    if (activeTags.length === 0 || !item.tags || item.tags.length === 0) {
      return base;
    }
    let matches = 0;
    for (const tag of item.tags) {
      if (activeTags.includes(tag)) matches += 1;
    }
    if (matches === 0) return base;
    const multiplier = Math.min(tagBoost + 1, tagBoost + (matches - 1) * 0.5);
    return base * multiplier;
  };

  const pickWeighted = <T extends WeightedOracleItem>(
    items: readonly T[],
    activeTags: readonly string[] = [],
    tagBoost = 4,
  ): T | null => {
    if (!items || items.length === 0) return null;
    const weights = items.map((item) => effectiveWeight(item, activeTags, tagBoost));
    const total = weights.reduce((sum, w) => sum + w, 0);
    if (total <= 0) return pick(items);

    let roll = next() * total;
    for (let i = 0; i < items.length; i += 1) {
      roll -= weights[i] ?? 0;
      if (roll <= 0) return items[i] ?? null;
    }
    return items[items.length - 1] ?? null;
  };

  const pickUniqueWeighted = <T extends WeightedOracleItem>(
    items: readonly T[],
    count: number,
    activeTags: readonly string[] = [],
    tagBoost = 4,
  ): T[] => {
    const pool = [...items];
    const picked: T[] = [];
    const target = Math.min(count, pool.length);
    for (let i = 0; i < target; i += 1) {
      const choice = pickWeighted(pool, activeTags, tagBoost);
      if (!choice) break;
      picked.push(choice);
      const idx = pool.indexOf(choice);
      if (idx !== -1) pool.splice(idx, 1);
    }
    return picked;
  };

  return {
    seed,
    next,
    float,
    int,
    chance,
    pick,
    bellCurveInt,
    pickWeightedKey,
    pickWeighted,
    pickUniqueWeighted,
  };
}
