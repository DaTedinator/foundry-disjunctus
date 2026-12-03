/**
 * Strictly typed interfaces and constants for the Star Wars NPC & Contact Generator
 * and its portrait prompt builder.
 */

/**
 * Canonical role/affiliation tags supported by the NPC generator weights and titles.
 */
export type CanonicalNpcTag =
  | "noble"
  | "criminal"
  | "techie"
  | "light_side"
  | "dark_side"
  | "rebel"
  | "imperial"
  | "merchant"
  | "bounty_hunter";

/**
 * Weighted entry shape consumed by `NpcRng.pickWeighted`.
 */
export interface WeightedOracleItem {
  readonly weight?: number;
  readonly tags?: readonly string[];
}

/**
 * Seeded pseudo-random generator toolkit matching `npc_generator/src/rng.js`.
 */
export interface NpcRng {
  readonly seed: string;
  next(): number;
  float(min?: number, max?: number): number;
  int(min: number, max: number): number;
  chance(probability: number): boolean;
  pick<T>(array: readonly T[]): T | null;
  bellCurveInt(min: number, max: number, mean?: number): number;
  pickWeightedKey(weightMap: Readonly<Record<string, number>>): string | null;
  pickWeighted<T extends WeightedOracleItem>(
    items: readonly T[],
    activeTags?: readonly string[],
    tagBoost?: number,
  ): T | null;
  pickUniqueWeighted<T extends WeightedOracleItem>(
    items: readonly T[],
    count: number,
    activeTags?: readonly string[],
    tagBoost?: number,
  ): T[];
}

/**
 * Hair / secondary anatomical feature metadata inside a `SpeciesProfile`.
 */
export interface SpeciesHairProfile {
  readonly hasHair: boolean;
  readonly featureLabel?: string;
  readonly colors: readonly string[];
  readonly lengths: readonly string[];
}

/**
 * Species definition loaded from `disjunctus/data/npc_generator/species.json`.
 */
export interface SpeciesProfile {
  readonly id: string;
  readonly name: string;
  readonly markovFile: string;
  readonly homeworld?: string;
  readonly selectionWeight?: number;
  readonly isDroid?: boolean;
  readonly genders?: readonly string[];
  readonly heightCm: {
    readonly min: number;
    readonly max: number;
    readonly mean: number;
  };
  readonly skin: {
    readonly label: string;
    readonly colors: readonly string[];
  };
  readonly hair: SpeciesHairProfile | null;
  readonly eyeColors: readonly string[];
}

/**
 * Planet entry loaded from `disjunctus/data/npc_generator/planets.json`.
 */
export interface PlanetProfile extends WeightedOracleItem {
  readonly id: string;
  readonly name: string;
  readonly region: string;
  readonly environment: string;
  readonly weight: number;
  readonly tags: readonly string[];
}

/**
 * Title entry supporting either invariant `label` or gendered variants.
 */
export interface TitleEntry extends WeightedOracleItem {
  readonly label?: string;
  readonly male?: string;
  readonly female?: string;
  readonly neutral?: string;
  readonly weight?: number;
}

/**
 * Multi-tag combo title rule in `titles.json`.
 */
export interface TitleComboRule {
  readonly requires: readonly string[];
  readonly chance?: number;
  readonly titles: readonly TitleEntry[];
}

/**
 * Titles configuration loaded from `disjunctus/data/npc_generator/titles.json`.
 */
export interface TitlesData {
  readonly baseChance?: number;
  readonly tagChanceBoost?: Readonly<Record<string, number>>;
  readonly professionChanceBoost?: Readonly<Record<string, number>>;
  readonly combos?: readonly TitleComboRule[];
  readonly byTag?: Readonly<Record<string, readonly TitleEntry[]>>;
  readonly fallbackTitles?: readonly TitleEntry[];
}

/**
 * Single oracle table entry (first look, profession/role, or demeanor).
 */
export interface OracleEntry extends WeightedOracleItem {
  readonly label: string;
  readonly excludeForDroid?: boolean;
}

/**
 * Starforged-adapted oracle tables loaded from `disjunctus/data/npc_generator/oracles.json`.
 */
export interface OraclesData {
  readonly source?: string;
  readonly firstLook: readonly OracleEntry[];
  readonly roles: readonly OracleEntry[];
  readonly demeanor: readonly OracleEntry[];
}

/**
 * Per-species Markov chain model loaded from `disjunctus/data/npc_generator/markov/*.json`.
 */
export interface MarkovModel {
  readonly species?: string;
  readonly recommended_order?: number;
  readonly word_count_weights?: Readonly<Record<string, number>>;
  readonly canon_names_lower?: readonly string[];
  readonly chains?: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, number>>>>>>>>;
}

/**
 * In-memory bundle consumed by pure generation functions.
 */
export interface NpcGeneratorDataBundle {
  readonly speciesList: readonly SpeciesProfile[];
  readonly planets: readonly PlanetProfile[];
  readonly titles: TitlesData;
  readonly oracles: OraclesData;
  readonly markovModel: MarkovModel | null;
  readonly selectedSpecies?: SpeciesProfile;
  readonly resolvedTags?: readonly string[];
  readonly rng?: NpcRng;
}

/**
 * Optional constraints & overrides passed into `generateCharacter`.
 */
export interface NpcGenerationOverrides {
  readonly seed?: string;
  readonly tags?: readonly string[];
  readonly species?: string;
  readonly gender?: string;
  readonly homeworld?: string;
  readonly name?: string;
  readonly firstName?: string;
  readonly lastName?: string | null;
  readonly profession?: string;
  readonly title?: string | null;
  readonly supplementCanonicalTag?: boolean;
  readonly _rng?: NpcRng;
}

/**
 * Canonical generated Star Wars NPC JSON object.
 */
export interface GeneratedNpc {
  readonly meta: {
    readonly generatorVersion: string;
    readonly seed: string;
  };
  readonly name: {
    readonly title: string | null;
    readonly first: string;
    readonly last: string | null;
    readonly full: string;
  };
  readonly identity: {
    readonly species: string;
    readonly gender: string;
    readonly homeworld: string;
    readonly tags: readonly string[];
    readonly profession: string;
    readonly slug: string;
  };
  readonly appearance: {
    readonly heightCm: number;
    readonly skinOrCovering: {
      readonly type: string;
      readonly color: string;
    };
    readonly hairOrFeature: {
      readonly type: string;
      readonly color: string;
      readonly length: string;
    } | null;
    readonly eyeColor: string;
    readonly descriptors: readonly string[];
  };
  readonly personality: {
    readonly demeanor: readonly string[];
  };
}

/**
 * Reference datasets exposed for generator dialog pickers.
 */
export interface NpcReferenceData {
  readonly species: readonly SpeciesProfile[];
  readonly planets: readonly PlanetProfile[];
  readonly tags: readonly CanonicalNpcTag[];
  readonly tagConflicts: Readonly<Record<string, readonly string[]>>;
  readonly oracles: OraclesData;
}

/**
 * Cached asynchronous Star Wars NPC generator facade.
 */
export interface NpcGeneratorInstance {
  generateCharacter(overrides?: NpcGenerationOverrides): Promise<GeneratedNpc>;
  generateBatch(count?: number, overrides?: NpcGenerationOverrides): Promise<GeneratedNpc[]>;
  getReferenceData(): Promise<NpcReferenceData>;
  clearCache(): void;
}
