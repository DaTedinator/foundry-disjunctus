import { escapeHtml } from "../text.js";
import {
  CANONICAL_TAGS,
  GENERATOR_VERSION,
  TAG_CONFLICTS,
  generateCharacterFromBundle,
  generateNpcSlug,
  prepareStep1,
  resolveSpecies,
  translateContactTagsToGeneratorOverrides,
} from "./generator.js";
import {
  buildNpcPortraitPrompt,
  buildPortraitPromptFromActorSnapshot,
} from "./portrait-prompt.js";
import type {
  GeneratedNpc,
  MarkovModel,
  NpcGenerationOverrides,
  NpcGeneratorInstance,
  NpcReferenceData,
  OraclesData,
  PlanetProfile,
  SpeciesProfile,
  TitlesData,
} from "./types.js";

export {
  CANONICAL_TAGS,
  GENERATOR_VERSION,
  TAG_CONFLICTS,
  buildNpcPortraitPrompt,
  buildPortraitPromptFromActorSnapshot,
  generateCharacterFromBundle,
  generateNpcSlug,
  prepareStep1,
  resolveSpecies,
  translateContactTagsToGeneratorOverrides,
};
export type * from "./types.js";

function createBrowserFetchLoader(basePath: string): (relPath: string) => Promise<unknown> {
  const normalizedBase = basePath.replace(/\/+$/, "");
  return async (relativePath: string): Promise<unknown> => {
    const cleanRel = relativePath.replace(/^\/+/, "");
    const encodedRel = cleanRel
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    const url = `${normalizedBase}/${encodedRel}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to load ${url} (${res.status} ${res.statusText})`);
    }
    return res.json();
  };
}

/**
 * Create a cached Star Wars NPC generator instance using an explicit JSON loader
 * (Node `fs` in tests) or browser `fetch` against `systems/disjunctus/data/npc_generator`.
 *
 * @param options - Optional `basePath` or custom JSON `loader`.
 * @returns Cached `NpcGeneratorInstance`.
 */
export function createNpcGenerator(options: {
  readonly basePath?: string;
  readonly loader?: (relPath: string) => Promise<unknown>;
} = {}): NpcGeneratorInstance {
  const basePath = options.basePath ?? "systems/disjunctus/data/npc_generator";
  const loadJson = options.loader ?? createBrowserFetchLoader(basePath);

  let coreDataPromise: Promise<{
    readonly speciesList: readonly SpeciesProfile[];
    readonly planets: readonly PlanetProfile[];
    readonly titles: TitlesData;
    readonly oracles: OraclesData;
  }> | null = null;
  const markovCache = new Map<string, Promise<MarkovModel>>();

  async function loadCoreData() {
    if (!coreDataPromise) {
      coreDataPromise = Promise.all([
        loadJson("species.json"),
        loadJson("planets.json"),
        loadJson("titles.json"),
        loadJson("oracles.json"),
      ]).then(([speciesList, planets, titles, oracles]) => ({
        speciesList: speciesList as readonly SpeciesProfile[],
        planets: planets as readonly PlanetProfile[],
        titles: titles as TitlesData,
        oracles: oracles as OraclesData,
      }));
    }
    return coreDataPromise;
  }

  async function loadMarkovModel(markovFile: string): Promise<MarkovModel | null> {
    if (!markovFile) return null;
    if (!markovCache.has(markovFile)) {
      const promise = loadJson(`markov/${markovFile}`) as Promise<MarkovModel>;
      markovCache.set(markovFile, promise);
    }
    return markovCache.get(markovFile) ?? null;
  }

  async function generateCharacter(
    overrides: NpcGenerationOverrides = {},
  ): Promise<GeneratedNpc> {
    const core = await loadCoreData();
    const { rng, tags, species } = prepareStep1(core.speciesList, overrides);
    const markovModel = await loadMarkovModel(species.markovFile);

    return generateCharacterFromBundle(
      {
        ...core,
        markovModel,
        selectedSpecies: species,
        resolvedTags: tags,
        rng,
      },
      overrides,
    );
  }

  async function generateBatch(
    count = 5,
    overrides: NpcGenerationOverrides = {},
  ): Promise<GeneratedNpc[]> {
    const total = Math.max(1, Math.min(100, Number(count) || 1));
    const results: GeneratedNpc[] = [];
    for (let i = 0; i < total; i += 1) {
      const itemOverrides: NpcGenerationOverrides = overrides.seed
        ? { ...overrides, seed: `${overrides.seed}-${i + 1}` }
        : overrides;
      results.push(await generateCharacter(itemOverrides));
    }
    return results;
  }

  async function getReferenceData(): Promise<NpcReferenceData> {
    const core = await loadCoreData();
    return {
      species: core.speciesList,
      planets: core.planets,
      tags: [...CANONICAL_TAGS],
      tagConflicts: { ...TAG_CONFLICTS },
      oracles: core.oracles,
    };
  }

  function clearCache(): void {
    coreDataPromise = null;
    markovCache.clear();
  }

  return {
    generateCharacter,
    generateBatch,
    getReferenceData,
    clearCache,
  };
}

/**
 * Pure mapper converting a `GeneratedNpc` JSON payload into a valid Foundry VTT
 * `Actor.create(...)` document object with normalized `NpcData` schema fields and
 * `flags.disjunctus.portraitPrompt`.
 *
 * @param npc - Generated NPC payload.
 * @param options - Optional Contact flag, destination folder ID, extra tags, and Observer permissions.
 * @returns Clean `Actor.create` input payload.
 */
export function buildNpcActorCreateData(
  npc: GeneratedNpc,
  options: {
    readonly isContact?: boolean;
    readonly folderId?: string | null;
    readonly extraTags?: readonly string[];
    readonly grantObserver?: boolean;
  } = {},
): Record<string, unknown> {
  const mergedTags = Array.from(
    new Set([...npc.identity.tags, ...(options.extraTags ?? [])].map((t) => t.trim()).filter(Boolean)),
  );
  const portraitPrompt = buildNpcPortraitPrompt(npc);

  const featureLine = npc.appearance.hairOrFeature
    ? `${npc.appearance.hairOrFeature.type}: ${npc.appearance.hairOrFeature.color} (${npc.appearance.hairOrFeature.length})`
    : "";
  const appearanceParts = [
    `${npc.appearance.heightCm} cm`,
    `${npc.appearance.skinOrCovering.type}: ${npc.appearance.skinOrCovering.color}`,
    ...(featureLine ? [featureLine] : []),
    `Eyes: ${npc.appearance.eyeColor}`,
  ];
  const looksLine =
    npc.appearance.descriptors.length > 0
      ? `<p><strong>First Look:</strong> ${escapeHtml(npc.appearance.descriptors.join(", "))}</p>`
      : "";
  const demeanorLine =
    npc.personality.demeanor.length > 0
      ? `<p><strong>Demeanor:</strong> ${escapeHtml(npc.personality.demeanor.join(", "))}</p>`
      : "";

  const descriptionHtml = [
    `<p><strong>${escapeHtml(npc.identity.species)}</strong> • ${escapeHtml(npc.identity.gender)} • Homeworld: ${escapeHtml(npc.identity.homeworld)}</p>`,
    `<p><strong>Appearance:</strong> ${escapeHtml(appearanceParts.join(", "))}</p>`,
    looksLine,
    demeanorLine,
  ]
    .filter(Boolean)
    .join("");

  const slug = npc.identity.slug || (
    npc.name.title
      ? `a ${npc.name.title.toLowerCase()} ${npc.identity.profession.toLowerCase()}`
      : `a ${npc.identity.profession.toLowerCase()}`
  );

  return {
    name: npc.name.full,
    type: "npc",
    img: "icons/svg/mystery-man.svg",
    ...(options.folderId ? { folder: options.folderId } : {}),
    ...(options.grantObserver ? { ownership: { default: 2 } } : {}),
    system: {
      slug,
      species: npc.identity.species,
      factionName: "",
      factionUuid: "",
      factionRole: "",
      isContact: options.isContact !== false,
      showClocks: true,
      isCohort: false,
      isTutor: false,
      tutorAbilities: [],
      tutorActions: [],
      contactTags: mergedTags,
      description: descriptionHtml,
      clocks: [],
      autoSortClocks: true,
      notes: "",
    },
    flags: {
      disjunctus: {
        portraitPrompt,
        generatedNpcMeta: {
          seed: npc.meta.seed,
          generatorVersion: npc.meta.generatorVersion,
          homeworld: npc.identity.homeworld,
          profession: npc.identity.profession,
        },
      },
    },
  };
}
