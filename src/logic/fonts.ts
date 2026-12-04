/**
 * Curated Star Wars / sci-fi display, HUD label, and body fonts backed by Google Fonts.
 * Separates Name titles, tactical HUD tags/labels, and subtitles/sheet body copy so
 * every surface has clear visual hierarchy rather than a uniform system font.
 */

export type TitleFontFamily =
  | "Orbitron"
  | "Bruno Ace SC"
  | "Audiowide"
  | "Michroma"
  | "Chakra Petch"
  | "Rajdhani"
  | "Oxanium"
  | "Syncopate"
  | "Russo One"
  | "Cinzel";

export type LabelFontFamily =
  | "Chakra Petch"
  | "Share Tech Mono"
  | "JetBrains Mono"
  | "Space Mono"
  | "Rajdhani"
  | "Oxanium"
  | "Teko"
  | "Saira Condensed"
  | "Aldrich";

export type BodyFontFamily =
  | "Exo 2"
  | "Space Grotesk"
  | "Rajdhani"
  | "Chakra Petch"
  | "Jura"
  | "Titillium Web"
  | "Saira"
  | "Quantico"
  | "Electrolize";

export type FontRole = "title" | "label" | "body";

export interface FontOptionMeta<T extends string = string> {
  readonly family: T;
  readonly label: string;
  readonly vibe: string;
  readonly weights: readonly number[];
}

export interface FontSelection {
  readonly title: TitleFontFamily;
  readonly label: LabelFontFamily;
  readonly body: BodyFontFamily;
}

export interface FontStacks {
  readonly title: string;
  readonly label: string;
  readonly body: string;
}

export interface FontPreset {
  readonly id:
    | "holo-console"
    | "andor-imperial"
    | "datapad-classic"
    | "rebel-tactical"
    | "outer-rim"
    | "high-republic";
  readonly name: string;
  readonly description: string;
  readonly fonts: FontSelection;
}

export const TITLE_FONT_OPTIONS: ReadonlyArray<FontOptionMeta<TitleFontFamily>> = [
  { family: "Orbitron", label: "Orbitron", vibe: "Wide geometric starship HUD (Recommended)", weights: [600, 700] },
  { family: "Bruno Ace SC", label: "Bruno Ace SC", vibe: "Architectural wide small-caps", weights: [400] },
  { family: "Audiowide", label: "Audiowide", vibe: "Sleek swooping space-age display", weights: [400] },
  { family: "Michroma", label: "Michroma", vibe: "Sharp Imperial console lettering", weights: [400] },
  { family: "Chakra Petch", label: "Chakra Petch", vibe: "Angled chamfered cyber/starport display", weights: [400, 600, 700] },
  { family: "Oxanium", label: "Oxanium", vibe: "Crisp squared sci-fi header", weights: [400, 600, 700] },
  { family: "Rajdhani", label: "Rajdhani", vibe: "Tall tight technical display", weights: [500, 600, 700] },
  { family: "Syncopate", label: "Syncopate", vibe: "Ultra-wide holographic banner caps", weights: [400, 700] },
  { family: "Russo One", label: "Russo One", vibe: "Heavy poster/stencil block title", weights: [400] },
  { family: "Cinzel", label: "Cinzel", vibe: "Mythic High Republic / Force serif", weights: [600, 700] },
] as const;

export const LABEL_FONT_OPTIONS: ReadonlyArray<FontOptionMeta<LabelFontFamily>> = [
  { family: "Chakra Petch", label: "Chakra Petch", vibe: "Chamfered tactical HUD tags (Recommended)", weights: [400, 600, 700] },
  { family: "Share Tech Mono", label: "Share Tech Mono", vibe: "Compact Aurebesh-ish tech mono", weights: [400] },
  { family: "JetBrains Mono", label: "JetBrains Mono", vibe: "Razor-sharp scanner readout mono", weights: [400, 600, 700] },
  { family: "Space Mono", label: "Space Mono", vibe: "Retro starship terminal mono", weights: [400, 700] },
  { family: "Aldrich", label: "Aldrich", vibe: "Squared geometric datapad label", weights: [400] },
  { family: "Oxanium", label: "Oxanium", vibe: "Clean geometric micro-headers", weights: [400, 600, 700] },
  { family: "Rajdhani", label: "Rajdhani", vibe: "Compact condensed uppercase tags", weights: [500, 600, 700] },
  { family: "Saira Condensed", label: "Saira Condensed", vibe: "High-density control panel labels", weights: [500, 600, 700] },
  { family: "Teko", label: "Teko", vibe: "Tall architectural callout tags", weights: [500, 600, 700] },
] as const;

export const BODY_FONT_OPTIONS: ReadonlyArray<FontOptionMeta<BodyFontFamily>> = [
  { family: "Exo 2", label: "Exo 2", vibe: "Clean technical curves, great at small sizes (Recommended)", weights: [400, 600, 700] },
  { family: "Space Grotesk", label: "Space Grotesk", vibe: "Modern eccentric galactic sans", weights: [400, 600, 700] },
  { family: "Jura", label: "Jura", vibe: "Sleek minimalist holo-glass sans", weights: [400, 600, 700] },
  { family: "Rajdhani", label: "Rajdhani", vibe: "Compact technical datapad text", weights: [500, 600, 700] },
  { family: "Chakra Petch", label: "Chakra Petch", vibe: "Squared tactical readout", weights: [400, 600, 700] },
  { family: "Titillium Web", label: "Titillium Web", vibe: "Sharp aerospace documentation sans", weights: [400, 600, 700] },
  { family: "Saira", label: "Saira", vibe: "Sturdy industrial HUD copy", weights: [400, 600, 700] },
  { family: "Quantico", label: "Quantico", vibe: "Bold military stencil-edge sans", weights: [400, 700] },
  { family: "Electrolize", label: "Electrolize", vibe: "Wide retro-futuristic datapad sans", weights: [400] },
] as const;

export const DEFAULT_FONT_SELECTION: FontSelection = {
  title: "Orbitron",
  label: "Chakra Petch",
  body: "Exo 2",
} as const;

export const FONT_PRESETS: readonly FontPreset[] = [
  {
    id: "holo-console",
    name: "Holo Console",
    description: "Wide starship Orbitron titles + chamfered Chakra Petch labels + sleek Exo 2 copy.",
    fonts: { title: "Orbitron", label: "Chakra Petch", body: "Exo 2" },
  },
  {
    id: "andor-imperial",
    name: "Imperial Bureau",
    description: "Sharp Michroma console headers + Share Tech Mono tags + minimalist Jura text.",
    fonts: { title: "Michroma", label: "Share Tech Mono", body: "Jura" },
  },
  {
    id: "datapad-classic",
    name: "Datapad Classic",
    description: "Bruno Ace SC titles + Aldrich labels + crisp Titillium Web body copy.",
    fonts: { title: "Bruno Ace SC", label: "Aldrich", body: "Titillium Web" },
  },
  {
    id: "rebel-tactical",
    name: "Rebel Tactical",
    description: "Squared Oxanium headers + condensed Saira tags + Space Grotesk copy.",
    fonts: { title: "Oxanium", label: "Saira Condensed", body: "Space Grotesk" },
  },
  {
    id: "outer-rim",
    name: "Outer Rim Cantina",
    description: "Retro Audiowide titles + Space Mono tags + Electrolize subtitles.",
    fonts: { title: "Audiowide", label: "Space Mono", body: "Electrolize" },
  },
  {
    id: "high-republic",
    name: "Mythic Order",
    description: "Monumental Cinzel serif headers + Rajdhani HUD tags + Exo 2 copy.",
    fonts: { title: "Cinzel", label: "Rajdhani", body: "Exo 2" },
  },
] as const;

const ALL_META_BY_FAMILY: ReadonlyMap<string, FontOptionMeta> = (() => {
  const map = new Map<string, FontOptionMeta>();
  for (const item of [...TITLE_FONT_OPTIONS, ...LABEL_FONT_OPTIONS, ...BODY_FONT_OPTIONS]) {
    if (!map.has(item.family)) map.set(item.family, item);
  }
  return map;
})();

function matchCatalogFamily<T extends string>(
  raw: unknown,
  options: ReadonlyArray<FontOptionMeta<T>>,
  fallback: T,
): T {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return fallback;
  const found = options.find((opt) => opt.family.toLowerCase() === cleaned);
  return found ? found.family : fallback;
}

/**
 * Normalize an arbitrary/partial font selection (or preset ID) into a valid `FontSelection`.
 * Implements Postel's Law: liberal on input casing/omissions, strictly valid on output.
 *
 * @param raw - Partial `{ title, label, body }` object or preset ID string.
 * @param base - Optional base selection when merging partial overrides.
 * @returns Normalized `FontSelection`.
 */
export function normalizeFontSelection(
  raw: unknown,
  base: FontSelection = DEFAULT_FONT_SELECTION,
): FontSelection {
  if (typeof raw === "string") {
    const key = raw.trim().toLowerCase();
    const preset = FONT_PRESETS.find((p) => p.id === key || p.name.toLowerCase() === key);
    return preset ? { ...preset.fonts } : { ...base };
  }
  if (typeof raw !== "object" || raw === null) {
    return { ...base };
  }
  const rec = raw as { title?: unknown; label?: unknown; body?: unknown };
  return {
    title: matchCatalogFamily(rec.title, TITLE_FONT_OPTIONS, base.title),
    label: matchCatalogFamily(rec.label, LABEL_FONT_OPTIONS, base.label),
    body: matchCatalogFamily(rec.body, BODY_FONT_OPTIONS, base.body),
  };
}

/**
 * Format a conservative CSS/PIXI `font-family` stack for a given role and chosen family.
 *
 * @param family - Primary Google Font family name.
 * @param role - Typography role (`"title" | "label" | "body"`).
 * @returns Quoted CSS/PIXI font-family stack string.
 */
export function buildFontStack(family: string, role: FontRole): string {
  const clean = family.replace(/["']/g, "").trim() || DEFAULT_FONT_SELECTION[role];
  if (role === "title") {
    return clean === "Cinzel"
      ? `"Cinzel", Georgia, serif`
      : `"${clean}", "Bruno Ace SC", sans-serif`;
  }
  if (role === "label") {
    return `"${clean}", ui-monospace, "SFMono-Regular", Consolas, monospace`;
  }
  return `"${clean}", "Signika", ui-sans-serif, sans-serif`;
}

/**
 * Build `FontStacks` for CSS variables and Pixi canvas text rendering.
 *
 * @param selection - Normalized font selection.
 * @returns `{ title, label, body }` font-family stack strings.
 */
export function buildFontStacks(selection: FontSelection): FontStacks {
  return {
    title: buildFontStack(selection.title, "title"),
    label: buildFontStack(selection.label, "label"),
    body: buildFontStack(selection.body, "body"),
  };
}

/**
 * Collect all unique curated font families across Title, Label, and Body catalogs.
 */
export function getAllCuratedFontFamilies(): string[] {
  return [...ALL_META_BY_FAMILY.keys()];
}

/**
 * Build a valid Google Fonts CSS2 stylesheet URL for the given list of font families.
 * Single-weight (400-only) fonts omit `:wght@...` because Google Fonts rejects multi-weight
 * requests for single-weight families.
 *
 * @param families - Array of Google Font family names.
 * @returns Fully formed `https://fonts.googleapis.com/css2?...` URL.
 */
export function buildGoogleFontsStylesheetUrl(families: readonly string[]): string {
  const seen = new Set<string>();
  const parts: string[] = [];

  for (const raw of families) {
    const fam = raw.trim();
    if (!fam || seen.has(fam)) continue;
    seen.add(fam);
    const meta = ALL_META_BY_FAMILY.get(fam);
    const weights = meta?.weights ?? [400, 700];
    const encoded = encodeURIComponent(fam).replace(/%20/g, "+");
    const isSingle400 = weights.length === 1 && weights[0] === 400;
    parts.push(isSingle400 ? `family=${encoded}` : `family=${encoded}:wght@${weights.join(";")}`);
  }

  return `https://fonts.googleapis.com/css2?${parts.join("&")}&display=swap`;
}

/**
 * Build Foundry `game.settings.register(..., { choices })` map for a font role.
 *
 * @param role - `"title" | "label" | "body"`.
 * @returns Map of `{ family: "Family — description" }`.
 */
export function getFontSettingChoices(role: FontRole): Record<string, string> {
  const list =
    role === "title"
      ? TITLE_FONT_OPTIONS
      : role === "label"
        ? LABEL_FONT_OPTIONS
        : BODY_FONT_OPTIONS;
  const choices: Record<string, string> = {};
  for (const item of list) {
    choices[item.family] = `${item.label} — ${item.vibe}`;
  }
  return choices;
}

/**
 * Get the explicit Google Fonts weights declared for a curated family (used for `document.fonts.load`).
 *
 * @param family - Curated font family name.
 * @returns Sorted array of weights, defaulting to `[400, 700]`.
 */
export function getFontWeights(family: string): readonly number[] {
  return ALL_META_BY_FAMILY.get(family)?.weights ?? [400, 700];
}

let activeFontSelection: FontSelection = { ...DEFAULT_FONT_SELECTION };

/**
 * Update the in-memory active font selection (called by `src/documents/fonts.ts`).
 *
 * @param next - Normalized font selection.
 */
export function setActiveFontSelection(next: FontSelection): void {
  activeFontSelection = { ...next };
}

/**
 * Read the current in-memory font selection.
 */
export function getActiveFontSelection(): FontSelection {
  return activeFontSelection;
}

/**
 * Read the active CSS / PixiJS `font-family` stacks for Titles, HUD Labels, and Body copy.
 */
export function getActiveFontStacks(): FontStacks {
  return buildFontStacks(activeFontSelection);
}
