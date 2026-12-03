import { formatFullName, formatNamePart, generateSpeciesName } from "./markov.js";
import { createRng } from "./rng.js";
import type {
  CanonicalNpcTag,
  GeneratedNpc,
  MarkovModel,
  NpcGenerationOverrides,
  NpcGeneratorDataBundle,
  NpcRng,
  PlanetProfile,
  SpeciesProfile,
  TitleEntry,
  TitlesData,
} from "./types.js";

export const GENERATOR_VERSION = "1.0.0";

export const CANONICAL_TAGS: readonly CanonicalNpcTag[] = [
  "noble",
  "criminal",
  "techie",
  "light_side",
  "dark_side",
  "rebel",
  "imperial",
  "merchant",
  "bounty_hunter",
] as const;

const CANONICAL_TAG_SET: ReadonlySet<string> = new Set(CANONICAL_TAGS);

export const TAG_CONFLICTS: Readonly<Record<string, readonly string[]>> = {
  imperial: ["rebel"],
  rebel: ["imperial"],
  light_side: ["dark_side"],
  dark_side: ["light_side"],
};

const TAG_COUNT_WEIGHTS: Readonly<Record<string, number>> = {
  "0": 10,
  "1": 45,
  "2": 35,
  "3": 10,
};

const GENDER_WEIGHTS: Readonly<Record<string, number>> = {
  Female: 47,
  Male: 47,
  "Non-binary": 6,
};

/**
 * Translated generator overrides + original Disjunctus `contactTags` list produced
 * by `translateContactTagsToGeneratorOverrides`.
 */
export interface TranslatedContactTagsResult {
  readonly overrides: NpcGenerationOverrides;
  readonly actorTags: readonly string[];
}

/**
 * Translate Disjunctus class/actor `contactTags` (which may include `"droid"`,
 * `"core"`, or `"outer_rim"`) into clean `NpcGenerationOverrides`:
 * - `"droid"` pins `species: "droid"` while remaining in `actorTags`.
 * - `"core"` maps to `"core_world"` for `planets.json` weighting while preserving `"core"` in `actorTags`.
 * - If only species/region tags are present with zero canonical role tags, sets
 *   `supplementCanonicalTag: true` so the generator appends 1 non-conflicting canonical role tag.
 *
 * @param rawTags - Incoming Disjunctus contact tag list.
 * @returns `{ overrides, actorTags }` ready for `generateCharacter` + `Actor.create`.
 */
export function translateContactTagsToGeneratorOverrides(
  rawTags: readonly string[],
): TranslatedContactTagsResult {
  const actorTags: string[] = [];
  const generatorTags: string[] = [];
  let speciesOverride: string | undefined;
  let hasCanonicalTag = false;

  for (const raw of rawTags) {
    const tag = raw.trim().toLowerCase();
    if (!tag) continue;
    if (!actorTags.includes(tag)) actorTags.push(tag);

    if (tag === "droid") {
      speciesOverride = "droid";
      continue;
    }
    if (tag === "core") {
      if (!generatorTags.includes("core_world")) generatorTags.push("core_world");
      continue;
    }
    if (CANONICAL_TAG_SET.has(tag)) {
      hasCanonicalTag = true;
    }
    if (!generatorTags.includes(tag)) {
      generatorTags.push(tag);
    }
  }

  return {
    actorTags,
    overrides: {
      ...(speciesOverride ? { species: speciesOverride } : {}),
      ...(generatorTags.length > 0 ? { tags: generatorTags } : {}),
      ...(actorTags.length > 0 && !hasCanonicalTag ? { supplementCanonicalTag: true } : {}),
    },
  };
}

function pickRandomValidTag(existingTags: readonly string[], rng: NpcRng): string | null {
  const valid = CANONICAL_TAGS.filter((candidate) => {
    if (existingTags.includes(candidate)) return false;
    const conflicts = TAG_CONFLICTS[candidate] ?? [];
    return !existingTags.some((c) => conflicts.includes(c));
  });
  return rng.pick(valid);
}

function resolveTags(
  overrideTags: readonly string[] | undefined,
  supplementCanonicalTag: boolean | undefined,
  rng: NpcRng,
): string[] {
  if (Array.isArray(overrideTags)) {
    const cleaned = Array.from(new Set(overrideTags.map((t) => String(t).trim()).filter(Boolean)));
    if (supplementCanonicalTag && !cleaned.some((t) => CANONICAL_TAG_SET.has(t))) {
      const extra = pickRandomValidTag(cleaned, rng);
      if (extra) cleaned.push(extra);
    }
    return cleaned;
  }

  if (supplementCanonicalTag) {
    const one = pickRandomValidTag([], rng);
    return one ? [one] : [];
  }

  const count = Number(rng.pickWeightedKey(TAG_COUNT_WEIGHTS)) || 0;
  const chosen: string[] = [];
  const pool: CanonicalNpcTag[] = [...CANONICAL_TAGS];

  for (let i = 0; i < count && pool.length > 0; i += 1) {
    const valid = pool.filter((candidate) => {
      const conflicts = TAG_CONFLICTS[candidate] ?? [];
      return !chosen.some((c) => conflicts.includes(c));
    });
    if (valid.length === 0) break;
    const pick = rng.pick(valid);
    if (!pick) break;
    chosen.push(pick);
    pool.splice(pool.indexOf(pick), 1);
  }

  return chosen;
}

/**
 * Match a species profile by `id` or `name` (case-insensitive), or roll weighted.
 *
 * @param speciesList - Full list of `SpeciesProfile` entries.
 * @param overrideSpecies - Optional species ID or display name.
 * @param rng - Seeded RNG toolkit.
 * @returns Selected `SpeciesProfile`.
 */
export function resolveSpecies(
  speciesList: readonly SpeciesProfile[],
  overrideSpecies: string | undefined,
  rng: NpcRng,
): SpeciesProfile {
  if (overrideSpecies !== undefined && overrideSpecies.trim() !== "") {
    const target = overrideSpecies.trim().toLowerCase();
    const match = speciesList.find(
      (s) => s.id.toLowerCase() === target || s.name.toLowerCase() === target,
    );
    if (!match) {
      throw new Error(`Unknown species "${overrideSpecies}".`);
    }
    return match;
  }

  const weighted = speciesList.map((s) => ({
    ...s,
    weight: s.selectionWeight ?? 1,
  }));
  const picked = rng.pickWeighted(weighted);
  if (!picked) {
    throw new Error("Species catalog is empty.");
  }
  return picked;
}

function resolveGender(
  species: SpeciesProfile,
  overrideGender: string | undefined,
  rng: NpcRng,
): string {
  if (overrideGender !== undefined && overrideGender.trim() !== "") {
    return overrideGender.trim();
  }
  if (Array.isArray(species.genders) && species.genders.length > 0) {
    return rng.pick(species.genders) ?? "Non-binary";
  }
  return rng.pickWeightedKey(GENDER_WEIGHTS) ?? "Female";
}

function resolveHomeworld(
  planets: readonly PlanetProfile[],
  species: SpeciesProfile,
  tags: readonly string[],
  overrideHomeworld: string | undefined,
  rng: NpcRng,
): string {
  if (overrideHomeworld !== undefined && overrideHomeworld.trim() !== "") {
    const target = overrideHomeworld.trim();
    const match = planets.find(
      (p) =>
        p.id.toLowerCase() === target.toLowerCase() || p.name.toLowerCase() === target.toLowerCase(),
    );
    return match ? match.name : target;
  }

  // Only prioritize species homeworld if no explicit regional tag (e.g. outer_rim/core_world) is steering the roll
  const hasRegionTag = tags.includes("outer_rim") || tags.includes("core_world");
  if (!hasRegionTag && species.homeworld && rng.chance(0.3)) {
    return species.homeworld;
  }

  const picked = rng.pickWeighted(planets, tags, 4);
  return picked ? picked.name : "Coruscant";
}

function pickGenderedTitle(entry: TitleEntry, gender: string): string | null {
  if (entry.label) return entry.label;
  const g = gender.toLowerCase();
  if (g === "female" && entry.female) return entry.female;
  if (g === "male" && entry.male) return entry.male;
  return entry.neutral ?? entry.male ?? entry.female ?? null;
}

function rollTitle(
  titlesData: TitlesData,
  params: {
    readonly tags: readonly string[];
    readonly profession: string;
    readonly gender: string;
    readonly isDroid: boolean;
  },
  rng: NpcRng,
): string | null {
  if (params.isDroid) return null;

  for (const combo of titlesData.combos ?? []) {
    if (combo.requires.every((req) => params.tags.includes(req))) {
      if (rng.chance(combo.chance ?? 0.8)) {
        const picked = rng.pickWeighted(combo.titles);
        return picked ? pickGenderedTitle(picked, params.gender) : null;
      }
    }
  }

  let chance = titlesData.baseChance ?? 0.12;
  for (const tag of params.tags) {
    chance = Math.max(chance, titlesData.tagChanceBoost?.[tag] ?? 0);
  }
  const profBoost = titlesData.professionChanceBoost?.[params.profession] ?? 0;
  chance = Math.min(0.9, chance + profBoost * 0.5);

  if (!rng.chance(chance)) {
    return null;
  }

  const candidatePool: TitleEntry[] = [];
  for (const tag of params.tags) {
    const entries = titlesData.byTag?.[tag];
    if (entries) candidatePool.push(...entries);
  }

  if (candidatePool.length === 0) {
    const fallback = rng.pickWeighted(titlesData.fallbackTitles ?? []);
    return fallback ? pickGenderedTitle(fallback, params.gender) : null;
  }

  const picked = rng.pickWeighted(candidatePool);
  return picked ? pickGenderedTitle(picked, params.gender) : null;
}

function resolveNameParts(
  species: SpeciesProfile,
  markovModel: MarkovModel | null,
  overrides: NpcGenerationOverrides,
  rng: NpcRng,
): { readonly first: string; readonly last: string | null } {
  if (overrides.name && overrides.name.trim() !== "") {
    const parts = overrides.name.trim().split(/\s+/);
    return {
      first: formatNamePart(parts[0] ?? ""),
      last: parts.length > 1 ? formatFullName(parts.slice(1).join(" ")) : null,
    };
  }

  const generated = generateSpeciesName(markovModel, rng, { isDroid: Boolean(species.isDroid) });
  const first = overrides.firstName ? formatNamePart(overrides.firstName) : generated.first;
  const last =
    overrides.lastName !== undefined
      ? overrides.lastName
        ? formatFullName(overrides.lastName)
        : null
      : generated.last;

  return { first, last };
}

/**
 * Run Step 1 (RNG creation, tag resolution, species selection) so callers can lazy-load
 * only the selected species' Markov chain JSON before running Step 2–5.
 *
 * @param speciesList - Full loaded `SpeciesProfile` array.
 * @param overrides - Optional generation overrides.
 * @returns Initialized RNG, resolved tag list, and chosen `SpeciesProfile`.
 */
export function prepareStep1(
  speciesList: readonly SpeciesProfile[],
  overrides: NpcGenerationOverrides = {},
): {
  readonly rng: NpcRng;
  readonly tags: string[];
  readonly species: SpeciesProfile;
} {
  const rng = overrides._rng ?? createRng(overrides.seed);
  const tags = resolveTags(overrides.tags, overrides.supplementCanonicalTag, rng);
  const species = resolveSpecies(speciesList, overrides.species, rng);
  return { rng, tags, species };
}

/**
 * Build a lowercase Disjunctus-style indefinite-article slug for a generated NPC
 * (e.g. `"a shrewd Coruscant smuggler"` or `"an imposing Trandoshan bounty hunter"`).
 *
 * @param params - Species, droid flag, homeworld, profession, descriptors, and demeanor lists.
 * @param rng - Seeded `NpcRng` instance.
 * @returns Lowercase slug starting with `"a "` or `"an "`.
 */
export function generateNpcSlug(
  params: {
    readonly species: string;
    readonly isDroid: boolean;
    readonly homeworld: string;
    readonly profession: string;
    readonly descriptors: readonly string[];
    readonly demeanor: readonly string[];
  },
  rng: NpcRng,
): string {
  const cleanWord = (raw: string): string =>
    raw
      .trim()
      .replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, "");

  const professionRaw = params.profession.trim() || "spacer";
  const professionLower = professionRaw.toLowerCase();
  const profTokens = new Set(professionLower.split(/\s+/));

  const adjectiveCandidates: string[] = [];
  for (const d of params.demeanor) {
    const cleaned = cleanWord(d).toLowerCase();
    if (cleaned && !profTokens.has(cleaned) && cleaned.split(/\s+/).length <= 2) {
      adjectiveCandidates.push(cleaned);
    }
  }
  for (const look of params.descriptors) {
    const cleaned = cleanWord(look).toLowerCase();
    if (cleaned && !profTokens.has(cleaned) && cleaned.split(/\s+/).length <= 2) {
      adjectiveCandidates.push(cleaned);
    }
  }

  const originCandidates: string[] = [];
  if (params.homeworld.trim()) {
    originCandidates.push(params.homeworld.trim());
  }
  const speciesClean = params.species.trim();
  if (
    speciesClean &&
    speciesClean.toLowerCase() !== "human" &&
    !profTokens.has(speciesClean.toLowerCase()) &&
    !(params.isDroid && profTokens.has("droid"))
  ) {
    originCandidates.push(speciesClean);
  }

  const parts: string[] = [];
  const adj = adjectiveCandidates.length > 0 ? rng.pick(adjectiveCandidates) : null;
  const origin = originCandidates.length > 0 ? rng.pick(originCandidates) : null;

  if (adj && rng.chance(0.75)) {
    parts.push(adj);
  }
  if (origin && rng.chance(parts.length === 0 ? 0.8 : 0.45)) {
    parts.push(origin);
  }
  if (params.isDroid && !profTokens.has("droid")) {
    parts.push(`${professionLower} droid`);
  } else {
    parts.push(professionLower);
  }

  const body = parts.join(" ").replace(/\s+/g, " ").trim();
  const firstLetter = body.charAt(0).toLowerCase();
  const article = /^[aeiou]/.test(firstLetter) ? "an" : "a";
  return `${article} ${body}`;
}

/**
 * Pure 5-step Star Wars character generation pipeline given a preloaded data bundle
 * and the selected species Markov chain model.
 *
 * @param dataBundle - Preloaded core catalogs, selected species Markov model, and Step 1 state.
 * @param overrides - Optional identity/name/profession overrides.
 * @returns Complete immutable `GeneratedNpc` JSON object.
 */
export function generateCharacterFromBundle(
  dataBundle: NpcGeneratorDataBundle,
  overrides: NpcGenerationOverrides = {},
): GeneratedNpc {
  const { speciesList, planets, titles, oracles, markovModel } = dataBundle;
  const rng = dataBundle.rng ?? overrides._rng ?? createRng(overrides.seed);

  // Step 1: Core Identity & Tags
  const tags = dataBundle.resolvedTags
    ? [...dataBundle.resolvedTags]
    : resolveTags(overrides.tags, overrides.supplementCanonicalTag, rng);
  const species =
    dataBundle.selectedSpecies ?? resolveSpecies(speciesList, overrides.species, rng);
  const gender = resolveGender(species, overrides.gender, rng);
  const homeworld = resolveHomeworld(planets, species, tags, overrides.homeworld, rng);

  // Step 2: Name
  const nameParts = resolveNameParts(species, markovModel, overrides, rng);

  // Step 3: Physical Appearance
  const heightCm = rng.bellCurveInt(
    species.heightCm.min,
    species.heightCm.max,
    species.heightCm.mean,
  );
  const skinOrCovering = {
    type: species.skin.label,
    color: rng.pick(species.skin.colors) ?? "Fair",
  };
  const hairOrFeature = species.hair
    ? {
        type: species.hair.hasHair ? "Hair" : (species.hair.featureLabel ?? "Feature"),
        color: rng.pick(species.hair.colors) ?? "Dark Brown",
        length: rng.pick(species.hair.lengths) ?? "Short",
      }
    : null;
  const eyeColor = rng.pick(species.eyeColors) ?? "Brown";
  const descriptorPool = species.isDroid
    ? oracles.firstLook.filter((entry) => !entry.excludeForDroid)
    : oracles.firstLook;
  const descriptorCount = rng.int(1, 2);
  const descriptors = rng
    .pickUniqueWeighted(descriptorPool, descriptorCount, tags, 3)
    .map((entry) => entry.label);

  // Step 4: Profession & Title
  const profession =
    overrides.profession && overrides.profession.trim() !== ""
      ? overrides.profession.trim()
      : (rng.pickWeighted(oracles.roles, tags, 4)?.label ?? "Spacer");

  let title: string | null = null;
  if (overrides.title !== undefined) {
    title = overrides.title && overrides.title.trim() ? overrides.title.trim() : null;
  } else {
    title = rollTitle(
      titles,
      { tags, profession, gender, isDroid: Boolean(species.isDroid) },
      rng,
    );
  }

  const fullName = [title, nameParts.first, nameParts.last].filter(Boolean).join(" ");

  // Step 5: Personality
  const demeanorCount = rng.int(1, 3);
  const demeanor = rng
    .pickUniqueWeighted(oracles.demeanor, demeanorCount, tags, 3)
    .map((entry) => entry.label);

  const slug = generateNpcSlug(
    {
      species: species.name,
      isDroid: Boolean(species.isDroid),
      homeworld,
      profession,
      descriptors,
      demeanor,
    },
    rng,
  );

  return {
    meta: {
      generatorVersion: GENERATOR_VERSION,
      seed: rng.seed,
    },
    name: {
      title,
      first: nameParts.first,
      last: nameParts.last,
      full: fullName,
    },
    identity: {
      species: species.name,
      gender,
      homeworld,
      tags,
      profession,
      slug,
    },
    appearance: {
      heightCm,
      skinOrCovering,
      hairOrFeature,
      eyeColor,
      descriptors,
    },
    personality: {
      demeanor,
    },
  };
}
