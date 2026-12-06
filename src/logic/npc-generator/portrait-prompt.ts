import { getSpeciesFieldLabels } from "./traits.js";
import type { GeneratedNpc } from "./types.js";

const SPECIES_ANATOMY_HINTS: Readonly<Record<string, string>> = {
  "twi'lek": "pair of patterned prehensile head-tails (lekku) draping cleanly over the shoulders",
  trandoshan: "reptilian humanoid with textured scaly hide, jagged snout, slitted eyes, and clawed feet",
  nautolan: "amphibious humanoid with large glossy dark eyes and banded head-tresses hanging down onto the chest",
  zabrak: "humanoid crowned with small cranial horns and crisp geometric facial markings",
  togruta: "humanoid with tall striped montrals and draping head-tails framing the face",
  "kel dor": "alien humanoid wearing a compact bronzed antiox breather mask and dark protective goggles",
  rodian: "insectoid-snouted alien with large multi-faceted eyes, ridged crest, and twin saucer antennae",
  wookiee: "towering fur-covered alien warrior with braided bandolier strap across the chest",
  bothan: "tapered furry lupine/equine alien features with alert ears",
  chiss: "striking blue-skinned humanoid with sleek dark hair and glowing crimson eyes without pupils",
  duros: "smooth bald alien with wide gaunt features and large red eyes",
  mon_calamari: "domed amphibious alien with wide-set bulbous eyes and mottled skin",
  "mon calamari": "domed amphibious alien with wide-set bulbous eyes and mottled skin",
  sullustan: "compact humanoid with jowled facial flaps and large dark eyes",
  ithorian: "hammer-headed alien with curved neck and twin gill-slits",
  devaronian: "humanoid with twin curving cranial horns and sharpened grin",
  jawa: "diminutive desert scavenger shrouded in roughspun hooded robes with glowing amber eyes in deep shadow",
  ewok: "small furry forest-dweller wearing a stitched leather cowl",
  droid: "articulated bipedal sci-fi droid with weathered metallic chassis plating, exposed servos, and glowing optical sensor",
  hutt: "massive heavy-bodied serpentine alien crime boss with wide heavy-lidded eyes",
};

const NON_VISUAL_DESCRIPTORS: ReadonlySet<string> = new Set([
  "accented",
  "distracted",
  "suspicious",
  "secretive",
]);

interface ProfessionVisualKit {
  readonly outfit: string;
  readonly prop: string;
}

const PROFESSION_KITS: ReadonlyArray<{
  readonly match: readonly string[];
  readonly kit: ProfessionVisualKit;
}> = [
  {
    match: ["slicer", "hacker", "techie", "engineer", "mechanic"],
    kit: {
      outfit: "multi-pocketed utility vest over a rolled-sleeve tunic, tool harness, and worn knee boots",
      prop: "holding a compact datapad or wrist-linked slicing deck",
    },
  },
  {
    match: ["medic", "doctor", "healer"],
    kit: {
      outfit: "structured asymmetrical field coat over utility trousers and shin guards with a crossbody med-satchel",
      prop: "carrying a compact medical scanner",
    },
  },
  {
    match: ["bounty", "hunter", "mercenary", "enforcer", "assassin", "soldier", "guard"],
    kit: {
      outfit: "tactical segmented utility vest and leather gun-belt over rugged spacer trousers and tall boots",
      prop: "a heavy blaster pistol in hand or holstered low with a vibroblade sheath",
    },
  },
  {
    match: ["smuggler", "pilot", "scout", "courier", "spacer"],
    kit: {
      outfit: "weathered flight jacket over a layered wrap shirt, thigh holster, and worn boots",
      prop: "with pilot goggles or gloved hand resting near a hip blaster",
    },
  },
  {
    match: ["merchant", "trader", "quartermaster", "fixer", "broker", "information"],
    kit: {
      outfit: "layered travel cloak over a structured tunic, satchel strap, and practical pouches",
      prop: "holding an encrypted comm-slate or cargo manifest tablet",
    },
  },
  {
    match: ["noble", "diplomat", "bureaucrat", "leader", "politician", "aristocrat"],
    kit: {
      outfit: "tailored high-collared asymmetrical long coat with subtle embroidered trim and tall polished boots",
      prop: "standing with commanding posture and a signet clasp or crisp datapad",
    },
  },
  {
    match: ["mystic", "jedi", "sith", "force", "inquisitor", "acolyte", "scholar"],
    kit: {
      outfit: "layered monk-like tabard and wrapped greaves with an armored chest plate or weathered cloak",
      prop: "with a matte metallic hilt strapped at the belt",
    },
  },
];

function inferHeightCue(heightCm: number, isDroid: boolean): string {
  if (isDroid) return "medium-frame standing";
  if (heightCm >= 200) return "tall, broad-shouldered";
  if (heightCm <= 145) return "short, compact";
  if (heightCm <= 165) return "lean, compact";
  return "well-proportioned standing";
}

function resolveProfessionKit(npc: GeneratedNpc): ProfessionVisualKit {
  const hay = `${npc.identity.profession} ${npc.name.title ?? ""} ${npc.identity.tags.join(" ")}`.toLowerCase();
  for (const entry of PROFESSION_KITS) {
    if (entry.match.some((kw) => hay.includes(kw))) {
      return entry.kit;
    }
  }
  if (npc.identity.tags.includes("imperial")) {
    return {
      outfit: "crisp charcoal-olive imperial duty tunic, utility belt, and tall boots",
      prop: "holding a datapad with cool authority",
    };
  }
  if (npc.identity.tags.includes("rebel")) {
    return {
      outfit: "weathered rebellion field jacket with chest pouches, holster belt, and laced boots",
      prop: "carrying a compact blaster carbine or field comlink",
    };
  }
  if (npc.identity.tags.includes("criminal")) {
    return {
      outfit: "scuffed spacer vest over dark work-shirt, bandolier belt, and worn boots",
      prop: "one hand resting casually near a hip blaster",
    };
  }
  return {
    outfit: "practical layered spacer coat with utility pouches, trousers, and sturdy boots",
    prop: "holding a weathered belt-pouch strap or compact comlink",
  };
}

/**
 * Live editable NPC Actor fields consumed by `buildLiveNpcPortraitPrompt`.
 */
export interface LiveNpcPromptSnapshot {
  readonly name: string;
  readonly species?: string;
  readonly slug?: string;
  readonly factionName?: string;
  readonly factionRole?: string;
  readonly gender?: string;
  readonly homeworld?: string;
  readonly height?: string;
  readonly skinLabel?: string;
  readonly skinColor?: string;
  readonly featureLabel?: string;
  readonly featureDesc?: string;
  readonly eyeColor?: string;
  readonly firstLook?: string;
  readonly demeanor?: string;
  readonly tags?: readonly string[];
  readonly descriptionText?: string;
}

function parseHeightCueFromString(rawHeight: string | undefined, isDroid: boolean): string {
  if (!rawHeight?.trim()) return isDroid ? "medium-frame standing" : "well-proportioned standing";
  const cmMatch = rawHeight.match(/(\d+(?:\.\d+)?)\s*cm/i);
  if (cmMatch?.[1]) {
    return inferHeightCue(Number(cmMatch[1]), isDroid);
  }
  return rawHeight.trim();
}

function composePortraitPrompt(params: {
  readonly species: string;
  readonly gender: string;
  readonly roleText: string;
  readonly heightCue: string;
  readonly skinPhrase: string | null;
  readonly featurePhrase: string | null;
  readonly eyePhrase: string | null;
  readonly visualDescriptors: readonly string[];
  readonly demeanorList: readonly string[];
  readonly kitHay: string;
  readonly tags: readonly string[];
}): string {
  const speciesLower = params.species.trim().toLowerCase();
  const isDroid = speciesLower === "droid";
  const anatomyHint = SPECIES_ANATOMY_HINTS[speciesLower];

  const traitList = [params.skinPhrase, params.featurePhrase, params.eyePhrase].filter(
    (x): x is string => Boolean(x),
  );
  const withClause =
    traitList.length === 0
      ? ""
      : traitList.length === 1
        ? ` with ${traitList[0]}`
        : traitList.length === 2
          ? ` with ${traitList[0]} and ${traitList[1]}`
          : ` with ${traitList.slice(0, -1).join(", ")}, and ${traitList[traitList.length - 1]}`;

  const subjectHeader = isDroid
    ? `${params.heightCue} Star Wars ${params.roleText} droid${withClause}`
    : `${params.heightCue} ${params.gender} ${params.species} ${params.roleText}${withClause}`;

  const featureSentence = anatomyHint
    ? `${anatomyHint}${params.visualDescriptors.length > 0 ? `, noticeably ${params.visualDescriptors.join(", ")}` : ""}`
    : params.visualDescriptors.length > 0
      ? `noticeably ${params.visualDescriptors.join(", ")}`
      : "";

  const syntheticForKit: GeneratedNpc = {
    meta: { generatorVersion: "1.0.0", seed: "kit" },
    name: { title: null, first: "", last: null, full: "" },
    identity: {
      species: params.species,
      gender: params.gender,
      homeworld: "",
      tags: params.tags,
      profession: params.kitHay,
      slug: params.roleText,
    },
    appearance: {
      heightCm: 175,
      skinOrCovering: { type: "Skin", color: "Natural" },
      hairOrFeature: null,
      eyeColor: "Dark",
      descriptors: [],
    },
    personality: { demeanor: [] },
  };
  const kit = resolveProfessionKit(syntheticForKit);
  const demeanor =
    params.demeanorList.length > 0
      ? `${params.demeanorList.slice(0, 2).join(" and ").toLowerCase()} expression and stance`
      : "composed standing posture";

  const segments = [
    `Full-body standing character concept illustration (vertical 2:3 framing) of a ${subjectHeader}`,
    featureSentence,
    `wearing ${kit.outfit}, ${kit.prop}`,
    demeanor,
    "Star Wars tabletop RPG sourcebook concept art, painterly digital illustration with expressive brushwork, grounded lived-in sci-fi fabrics and weathered gear, crisp silhouette, clean even studio lighting, isolated full-body figure on a plain solid light neutral gray background with no scenery or background clutter",
  ].filter((part) => part.trim().length > 0);

  return `${segments.join(". ")}.`;
}

/**
 * Build a rich, art-directed character portrait prompt from a `GeneratedNpc` payload,
 * formatted as a full-body Star Wars RPG sourcebook concept art illustration.
 *
 * @param npc - Structured generated NPC payload.
 * @returns Clean single-string image generation prompt.
 */
export function buildNpcPortraitPrompt(npc: GeneratedNpc): string {
  const titlePrefix = npc.name.title ? `${npc.name.title.toLowerCase()} ` : "";
  const visualDescriptors = npc.appearance.descriptors
    .map((d) => d.trim().toLowerCase())
    .filter((d) => d.length > 0 && !NON_VISUAL_DESCRIPTORS.has(d));

  return composePortraitPrompt({
    species: npc.identity.species,
    gender: npc.identity.gender.toLowerCase(),
    roleText: `${titlePrefix}${npc.identity.profession.toLowerCase()}`.trim(),
    heightCue: inferHeightCue(
      npc.appearance.heightCm,
      npc.identity.species.trim().toLowerCase() === "droid",
    ),
    skinPhrase: `${npc.appearance.skinOrCovering.color.toLowerCase()} ${npc.appearance.skinOrCovering.type.toLowerCase()}`,
    featurePhrase: npc.appearance.hairOrFeature
      ? `${npc.appearance.hairOrFeature.length.toLowerCase()} ${npc.appearance.hairOrFeature.color.toLowerCase()} ${npc.appearance.hairOrFeature.type.toLowerCase()}`
      : null,
    eyePhrase: `${npc.appearance.eyeColor.toLowerCase()} eyes`,
    visualDescriptors,
    demeanorList: npc.personality.demeanor,
    kitHay: `${npc.identity.profession} ${npc.name.title ?? ""}`,
    tags: npc.identity.tags,
  });
}

/**
 * Build a live portrait generation prompt on-the-fly from an NPC Actor's current
 * editable sheet fields (`species`, `slug`, `gender`, `height`, covering/feature,
 * `eyeColor`, `firstLook`, `demeanor`, `factionRole`, `contactTags`, and fallback description).
 *
 * @param snapshot - Current live NPC fields snapshot.
 * @returns Single-string art-directed portrait prompt.
 */
export function buildLiveNpcPortraitPrompt(snapshot: LiveNpcPromptSnapshot): string {
  const species = snapshot.species?.trim() || "Human";
  const isDroid = species.trim().toLowerCase() === "droid";
  const defaults = getSpeciesFieldLabels(species);
  const slug = snapshot.slug?.trim() || "Spacer";
  const gender = snapshot.gender?.trim().toLowerCase() || "adult";

  const skinLabel = (snapshot.skinLabel?.trim() || defaults.skinLabel).toLowerCase();
  const skinColor = snapshot.skinColor?.trim().toLowerCase() || "";
  const skinPhrase = skinColor ? `${skinColor} ${skinLabel}` : null;

  const featureLabel = (snapshot.featureLabel?.trim() || defaults.featureLabel).toLowerCase();
  const featureDesc = snapshot.featureDesc?.trim().toLowerCase() || "";
  const featurePhrase = featureDesc ? `${featureDesc} ${featureLabel}` : null;

  const eyeColor = snapshot.eyeColor?.trim().toLowerCase() || "";
  const eyePhrase = eyeColor
    ? eyeColor.includes("eye") || eyeColor.includes("receptor") || eyeColor.includes("sensor")
      ? eyeColor
      : `${eyeColor} eyes`
    : null;

  const firstLookItems = (snapshot.firstLook ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter((d) => d.length > 0 && !NON_VISUAL_DESCRIPTORS.has(d));

  const fallbackDesc =
    firstLookItems.length === 0 && snapshot.descriptionText
      ? snapshot.descriptionText
          .replace(/<[^>]*>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 120)
      : "";
  const visualDescriptors = fallbackDesc ? [fallbackDesc] : firstLookItems;

  const demeanorList = (snapshot.demeanor ?? "")
    .split(",")
    .map((d) => d.trim())
    .filter(Boolean);

  return composePortraitPrompt({
    species,
    gender,
    roleText: slug,
    heightCue: parseHeightCueFromString(snapshot.height, isDroid),
    skinPhrase,
    featurePhrase,
    eyePhrase,
    visualDescriptors,
    demeanorList,
    kitHay: `${slug} ${snapshot.factionRole ?? ""} ${snapshot.factionName ?? ""}`,
    tags: snapshot.tags ?? [],
  });
}

/**
 * Fallback pure builder constructing a portrait prompt from an existing NPC Actor's
 * sheet fields (`name`, `species`, `slug`, `contactTags`, plain text `description`).
 *
 * @param snapshot - Lightweight NPC Actor fields.
 * @returns Clean image generation prompt string.
 */
export function buildPortraitPromptFromActorSnapshot(snapshot: LiveNpcPromptSnapshot): string {
  return buildLiveNpcPortraitPrompt(snapshot);
}
