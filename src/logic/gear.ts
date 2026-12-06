import type { Rarity } from "../data/constants.js";

/**
 * Armory gear category bucket matching the Gear sidebar tabs.
 */
export type ArmoryCategory = "weapons" | "armor" | "tools" | "other";

/**
 * Ordered Armory gear category descriptors.
 */
export const ARMORY_CATEGORIES: ReadonlyArray<{
  readonly key: ArmoryCategory;
  readonly label: string;
}> = [
  { key: "weapons", label: "Weapons" },
  { key: "armor", label: "Armor" },
  { key: "tools", label: "Tools" },
  { key: "other", label: "Other" },
];

/**
 * Grouped Armory gear bucket keyed by `ArmoryCategory`.
 */
export interface ArmoryGearGroup<T> {
  readonly key: ArmoryCategory;
  readonly label: string;
  readonly items: T[];
}

/**
 * View model describing an item displayed inside a Merchant Shop window.
 */
export interface ShopItemView {
  readonly id: string;
  readonly name: string;
  readonly load: number;
  readonly loadLabel: string;
  readonly fine: boolean;
  readonly rarity: Rarity;
  readonly rarityLabel: string;
  readonly cost: number;
  readonly hasCustomCost: boolean;
  readonly summary: string;
}

/**
 * Classify a `gear` item into its Armory column (`weapons`, `armor`, `tools`, or `other`)
 * using normalized `itemTags`, matching sidebar precedence.
 *
 * @param itemTags - Item tags attached to the `gear` item.
 * @returns Matching `ArmoryCategory`.
 */
export function classifyGearArmoryCategory(itemTags: readonly string[]): ArmoryCategory {
  const normalized = new Set(itemTags.map((t) => t.trim().toLowerCase()).filter(Boolean));
  if (normalized.has("weapon")) return "weapons";
  if (normalized.has("armor")) return "armor";
  if (normalized.has("tool")) return "tools";
  return "other";
}

/**
 * Compare two `gear` items by `load` ascending, then alphabetically by `name` (case-insensitive).
 *
 * @param a - First gear entry.
 * @param b - Second gear entry.
 * @returns Standard comparator sign (`< 0`, `0`, `> 0`).
 */
export function compareGearByLoadAndName(
  a: { readonly load: number; readonly name: string },
  b: { readonly load: number; readonly name: string },
): number {
  const loadDiff = a.load - b.load;
  if (loadDiff !== 0) return loadDiff;
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

/**
 * Partition `gear` items into the four ordered Armory groups (`Weapons`, `Armor`, `Tools`, `Other`),
 * sorting each bucket by load ascending and then alphabetically by name.
 *
 * @param items - Gear items to group.
 * @returns Four ordered `ArmoryGearGroup` entries.
 */
export function groupArmoryGear<
  T extends { readonly name: string; readonly load: number; readonly itemTags: readonly string[] },
>(items: readonly T[]): Array<ArmoryGearGroup<T>> {
  const buckets = new Map<ArmoryCategory, T[]>(ARMORY_CATEGORIES.map((c) => [c.key, []]));
  for (const item of items) {
    const cat = classifyGearArmoryCategory(item.itemTags);
    buckets.get(cat)?.push(item);
  }
  return ARMORY_CATEGORIES.map(({ key, label }) => {
    const list = buckets.get(key) ?? [];
    return {
      key,
      label,
      items: [...list].sort(compareGearByLoadAndName),
    };
  });
}

/**
 * Return the default Coin cost of a `gear` item derived from its `Rarity`:
 * - `universal` -> `0`
 * - `common` -> `1`
 * - `uncommon` / `unusual` -> `2`
 * - `rare` / `unique` / `special` / `mythic` -> `4`
 *
 * @param rarity - Gear rarity tier.
 * @returns Default Coin cost (`>= 0`).
 */
export function getDefaultGearCost(rarity: Rarity): number {
  switch (rarity) {
    case "universal":
      return 0;
    case "common":
      return 1;
    case "uncommon":
    case "unusual":
      return 2;
    case "rare":
    case "unique":
    case "special":
    case "mythic":
      return 4;
  }
}

/**
 * Resolve the effective Coin price of a `gear` item, honoring any explicit non-negative
 * `cost` override before falling back to `getDefaultGearCost(rarity)`.
 *
 * @param cost - Explicit item cost override (or `null`/`undefined` to use rarity default).
 * @param rarity - Gear rarity tier.
 * @returns Effective integer Coin cost (`>= 0`).
 */
export function resolveGearCost(cost: number | null | undefined, rarity: Rarity): number {
  if (typeof cost === "number" && Number.isFinite(cost) && cost >= 0) {
    return Math.trunc(cost);
  }
  return getDefaultGearCost(rarity);
}

/**
 * Partition merchant items into `affordable` and `unaffordable` lists, each sorted
 * by `load` ascending and then alphabetically by `name`.
 * When `buyerCoin === null` (e.g., player has no assigned Character), all items go
 * into `unaffordable`.
 *
 * @param items - Merchant ware entries.
 * @param buyerCoin - Assigned character's available Coin, or `null` if no character is assigned.
 * @returns Immutable `{ affordable, unaffordable }` buckets.
 */
export function partitionShopItems<
  T extends { readonly cost: number; readonly load: number; readonly name: string },
>(
  items: readonly T[],
  buyerCoin: number | null,
): { readonly affordable: T[]; readonly unaffordable: T[] } {
  const sorted = [...items].sort(compareGearByLoadAndName);
  if (buyerCoin === null) {
    return { affordable: [], unaffordable: sorted };
  }
  const affordable: T[] = [];
  const unaffordable: T[] = [];
  for (const item of sorted) {
    if (item.cost <= buyerCoin) {
      affordable.push(item);
    } else {
      unaffordable.push(item);
    }
  }
  return { affordable, unaffordable };
}

/**
 * Compute Coin deduction outcome for buying an item of `itemCost` with `buyerCoin`.
 *
 * @param buyerCoin - Character's current Coin (`>= 0`).
 * @param itemCost - Item price in Coin (`>= 0`).
 * @returns Affordability, resulting Coin balance, and Coin spent.
 */
export function computeShopPurchase(
  buyerCoin: number,
  itemCost: number,
): { readonly canAfford: boolean; readonly nextCoin: number; readonly coinSpent: number } {
  const coin = Math.max(0, Math.trunc(buyerCoin));
  const cost = Math.max(0, Math.trunc(itemCost));
  if (coin < cost) {
    return { canAfford: false, nextCoin: coin, coinSpent: 0 };
  }
  return { canAfford: true, nextCoin: coin - cost, coinSpent: cost };
}

/**
 * Partitioned Character gear view buckets grouped by load tier (`<= 1` Discreet, `>= 2` Conspicuous)
 * with Crew Armory items ordered before personal items in each tier.
 */
export interface CharacterGearPartition<T> {
  readonly discreetArmory: readonly T[];
  readonly discreetPersonal: readonly T[];
  readonly discreetSupply: readonly T[];
  readonly conspicuousArmory: readonly T[];
  readonly conspicuousPersonal: readonly T[];
  readonly conspicuousSupply: readonly T[];
  readonly discreet: readonly T[];
  readonly conspicuous: readonly T[];
}

/**
 * Partition Character gear into Discreet (`load <= 1`) and Conspicuous (`load >= 2`) tiers,
 * ordering Crew Armory items first, personal items second, and Supply Clock items last,
 * sorting each bucket by load ascending then name alphabetically without mutating inputs.
 *
 * @param armoryItems - Gear items provided by the linked Crew Armory.
 * @param personalItems - Gear items owned directly by the Character.
 * @param supplyItems - Gear items attached to the Character's linked Supply Clocks.
 * @returns Partitioned and ordered gear lists for Discreet and Conspicuous columns.
 */
export function partitionCharacterGear<T extends { readonly load: number; readonly name: string }>(
  armoryItems: readonly T[],
  personalItems: readonly T[],
  supplyItems: readonly T[] = [],
): CharacterGearPartition<T> {
  const discreetArmory = armoryItems.filter((g) => g.load <= 1).sort(compareGearByLoadAndName);
  const discreetPersonal = personalItems.filter((g) => g.load <= 1).sort(compareGearByLoadAndName);
  const discreetSupply = supplyItems.filter((g) => g.load <= 1).sort(compareGearByLoadAndName);
  const conspicuousArmory = armoryItems.filter((g) => g.load >= 2).sort(compareGearByLoadAndName);
  const conspicuousPersonal = personalItems.filter((g) => g.load >= 2).sort(compareGearByLoadAndName);
  const conspicuousSupply = supplyItems.filter((g) => g.load >= 2).sort(compareGearByLoadAndName);
  return {
    discreetArmory,
    discreetPersonal,
    discreetSupply,
    conspicuousArmory,
    conspicuousPersonal,
    conspicuousSupply,
    discreet: [...discreetArmory, ...discreetPersonal, ...discreetSupply],
    conspicuous: [...conspicuousArmory, ...conspicuousPersonal, ...conspicuousSupply],
  };
}
