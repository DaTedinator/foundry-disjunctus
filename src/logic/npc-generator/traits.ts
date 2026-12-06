/**
 * Pure structured NPC appearance & trait helpers and migration parser for
 * converting legacy generator HTML descriptions into editable NPC fields.
 */

export interface SpeciesFieldLabels {
  readonly skinLabel: string;
  readonly featureLabel: string;
}

/**
 * Canonical per-species labels for skin/covering and secondary anatomical feature
 * matching `disjunctus/data/npc_generator/species.json`.
 */
export const SPECIES_FIELD_LABELS: Readonly<Record<string, SpeciesFieldLabels>> = {
  human: { skinLabel: "Skin", featureLabel: "Hair" },
  "twi'lek": { skinLabel: "Skin", featureLabel: "Lekku" },
  rodian: { skinLabel: "Skin", featureLabel: "Feature" },
  wookiee: { skinLabel: "Fur", featureLabel: "Mane" },
  bothan: { skinLabel: "Fur", featureLabel: "Mane" },
  chiss: { skinLabel: "Skin", featureLabel: "Hair" },
  duros: { skinLabel: "Skin", featureLabel: "Feature" },
  hutt: { skinLabel: "Hide", featureLabel: "Feature" },
  ithorian: { skinLabel: "Skin", featureLabel: "Feature" },
  "mon calamari": { skinLabel: "Skin", featureLabel: "Feature" },
  mon_calamari: { skinLabel: "Skin", featureLabel: "Feature" },
  sullustan: { skinLabel: "Skin", featureLabel: "Feature" },
  trandoshan: { skinLabel: "Scales", featureLabel: "Crest" },
  togruta: { skinLabel: "Skin", featureLabel: "Montrals & Lekku" },
  nautolan: { skinLabel: "Skin", featureLabel: "Head-tails" },
  "kel dor": { skinLabel: "Skin", featureLabel: "Feature" },
  bith: { skinLabel: "Skin", featureLabel: "Feature" },
  devaronian: { skinLabel: "Skin", featureLabel: "Horns" },
  jawa: { skinLabel: "Attire", featureLabel: "Hood" },
  ewok: { skinLabel: "Fur", featureLabel: "Hood" },
  zabrak: { skinLabel: "Skin", featureLabel: "Cranial Horns" },
  droid: { skinLabel: "Plating", featureLabel: "Chassis" },
  exotic: { skinLabel: "Skin/Hide", featureLabel: "Exotic Feature" },
};

/**
 * Resolve species-appropriate front-end labels for covering (`skinLabel`) and
 * hair/feature (`featureLabel`, e.g., `"Lekku"`, `"Horns"`, `"Mane"`).
 *
 * @param species - NPC species string.
 * @returns `{ skinLabel, featureLabel }` defaults if species is custom/empty.
 */
export function getSpeciesFieldLabels(species: string): SpeciesFieldLabels {
  const key = species.trim().toLowerCase();
  return SPECIES_FIELD_LABELS[key] ?? { skinLabel: "Skin", featureLabel: "Hair / Feature" };
}

/**
 * Structured appearance & personality trait fields stored on `NpcData`.
 */
export interface NpcTraitsFields {
  readonly species?: string;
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
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, " ")
    .replace(/&bull;/gi, "•")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'");
}

function stripTagsAndDecode(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
}

function parseIdentityParagraph(innerHtml: string): {
  readonly species: string;
  readonly gender: string;
  readonly homeworld: string;
} | null {
  const m = innerHtml.match(
    /^\s*<strong>([\s\S]*?)<\/strong>\s*•\s*([^•]+?)\s*•\s*Homeworld:\s*([\s\S]+?)\s*$/i,
  );
  if (!m) return null;
  const species = stripTagsAndDecode(m[1] ?? "");
  const gender = stripTagsAndDecode(m[2] ?? "");
  const homeworld = stripTagsAndDecode(m[3] ?? "");
  if (!species || !gender || !homeworld) return null;
  return { species, gender, homeworld };
}

function parseAppearanceParagraph(innerHtml: string): Partial<NpcTraitsFields> | null {
  const m = innerHtml.match(/^\s*<strong>\s*Appearance:\s*<\/strong>\s*([\s\S]+?)\s*$/i);
  if (!m) return null;
  const plain = stripTagsAndDecode(m[1] ?? "");
  if (!plain) return null;

  const segments = plain.split(",").map((s) => s.trim()).filter(Boolean);
  if (segments.length === 0) return null;

  const parsed: Record<string, string> = {};
  let sawSkin = false;

  for (const seg of segments) {
    if (/^\d+\s*cm$/i.test(seg) && !parsed.height) {
      parsed.height = seg;
      continue;
    }
    const kv = seg.match(/^([^:]+):\s*(.+)$/);
    if (!kv) {
      return null;
    }
    const label = (kv[1] ?? "").trim();
    const val = (kv[2] ?? "").trim();
    if (!label || !val) return null;

    if (label.toLowerCase() === "eyes") {
      if (parsed.eyeColor) return null;
      parsed.eyeColor = val;
      continue;
    }

    const withParen = val.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
    if (withParen) {
      const colorPart = (withParen[1] ?? "").trim();
      const lengthPart = (withParen[2] ?? "").trim();
      if (!colorPart || !lengthPart || parsed.featureDesc) return null;
      parsed.featureLabel = label;
      parsed.featureDesc = `${colorPart}, ${lengthPart.toLowerCase()}`;
      continue;
    }

    if (!sawSkin) {
      sawSkin = true;
      parsed.skinLabel = label;
      parsed.skinColor = val;
      continue;
    }

    if (!parsed.featureDesc) {
      parsed.featureLabel = label;
      parsed.featureDesc = val;
      continue;
    }

    return null;
  }

  return Object.keys(parsed).length > 0 ? (parsed as Partial<NpcTraitsFields>) : null;
}

function parseLabeledParagraph(innerHtml: string, expectedLabel: string): string | null {
  const escaped = expectedLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^\\s*<strong>\\s*${escaped}:\\s*<\\/strong>\\s*([\\s\\S]+?)\\s*$`, "i");
  const m = innerHtml.match(re);
  if (!m) return null;
  const text = stripTagsAndDecode(m[1] ?? "");
  return text || null;
}

/**
 * Parse legacy generator HTML paragraphs out of an NPC's `system.description` into
 * structured trait fields and strip only the cleanly parsed generator paragraphs.
 * Any custom prose or paragraph that fails to parse cleanly stays untouched in `remainingHtml`.
 *
 * @param descriptionHtml - Existing `system.description` HTML string.
 * @returns `{ extracted, remainingHtml, didMigrate }`.
 */
export function parseGeneratedNpcDescription(descriptionHtml: string): {
  readonly extracted: Partial<NpcTraitsFields>;
  readonly remainingHtml: string;
  readonly didMigrate: boolean;
} {
  if (!descriptionHtml.trim()) {
    return { extracted: {}, remainingHtml: descriptionHtml, didMigrate: false };
  }

  const paragraphRegex = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  const keptChunks: string[] = [];
  const extracted: Record<string, string> = {};
  let lastIndex = 0;
  let didMigrate = false;

  for (const match of descriptionHtml.matchAll(paragraphRegex)) {
    const idx = match.index ?? 0;
    const prefix = descriptionHtml.slice(lastIndex, idx);
    if (prefix.trim()) keptChunks.push(prefix);
    lastIndex = idx + match[0].length;

    const fullTag = match[0];
    const inner = match[1] ?? "";

    const identity = parseIdentityParagraph(inner);
    if (identity) {
      extracted.species = identity.species;
      extracted.gender = identity.gender;
      extracted.homeworld = identity.homeworld;
      didMigrate = true;
      continue;
    }

    const appearance = parseAppearanceParagraph(inner);
    if (appearance) {
      Object.assign(extracted, appearance);
      didMigrate = true;
      continue;
    }

    const firstLook = parseLabeledParagraph(inner, "First Look");
    if (firstLook) {
      extracted.firstLook = firstLook;
      didMigrate = true;
      continue;
    }

    const demeanor = parseLabeledParagraph(inner, "Demeanor");
    if (demeanor) {
      extracted.demeanor = demeanor;
      didMigrate = true;
      continue;
    }

    keptChunks.push(fullTag);
  }

  const tail = descriptionHtml.slice(lastIndex);
  if (tail.trim()) keptChunks.push(tail);

  return {
    extracted: extracted as Partial<NpcTraitsFields>,
    remainingHtml: didMigrate ? keptChunks.join("").trim() : descriptionHtml,
    didMigrate,
  };
}
