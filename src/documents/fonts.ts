import { refreshStatusCardTokensByType } from "../canvas/token.js";
import { SYSTEM_ID } from "../data/constants.js";
import {
  BODY_FONT_OPTIONS,
  DEFAULT_FONT_SELECTION,
  FONT_PRESETS,
  LABEL_FONT_OPTIONS,
  TITLE_FONT_OPTIONS,
  buildFontStacks,
  buildGoogleFontsStylesheetUrl,
  getActiveFontSelection,
  getAllCuratedFontFamilies,
  getFontWeights,
  normalizeFontSelection,
  setActiveFontSelection,
  type FontSelection,
} from "../logic/fonts.js";
import { escapeHtml } from "../logic/text.js";
import { STATUS_CARD_ACTOR_TYPES } from "../logic/tokens.js";

const GOOGLE_FONTS_LINK_ID = "disjunctus-google-fonts";
let preloadedAllFonts = false;

/**
 * Inject or verify the shared Google Fonts stylesheet link containing all curated Disjunctus
 * display, label, and body families so live switching has zero stylesheet reload lag.
 */
export function ensureGoogleFontsLink(): void {
  if (typeof document === "undefined" || !document.head) return;
  const href = buildGoogleFontsStylesheetUrl(getAllCuratedFontFamilies());
  const existing = document.getElementById(GOOGLE_FONTS_LINK_ID) as HTMLLinkElement | null;
  if (existing) {
    if (existing.href !== href) existing.href = href;
    preloadedAllFonts = true;
    return;
  }
  const link = document.createElement("link");
  link.id = GOOGLE_FONTS_LINK_ID;
  link.rel = "stylesheet";
  link.href = href;
  document.head.appendChild(link);
  preloadedAllFonts = true;
}

async function waitForSelectionFonts(selection: FontSelection): Promise<void> {
  if (typeof document === "undefined") return;
  const fonts = (document as unknown as {
    fonts?: { load?: (font: string) => Promise<unknown> };
  }).fonts;
  if (typeof fonts?.load !== "function") return;

  const families = new Set([selection.title, selection.label, selection.body]);
  const loads: Array<Promise<unknown>> = [];
  for (const family of families) {
    const weights = getFontWeights(family);
    const primaryWeight = weights.includes(700) ? 700 : (weights[weights.length - 1] ?? 400);
    loads.push(fonts.load(`${primaryWeight} 24px "${family}"`));
    if (!weights.includes(400) && weights[0] !== undefined) {
      loads.push(fonts.load(`${weights[0]} 16px "${family}"`));
    } else if (primaryWeight !== 400) {
      loads.push(fonts.load(`400 16px "${family}"`));
    }
  }
  await Promise.allSettled(loads);
}

/**
 * Apply `selection` live to `--dj-font-display`, `--dj-font-mono`, and `--dj-font-body`
 * on `:root`, ensure the webfonts are loaded, and redraw every active Status Card token.
 *
 * @param rawSelection - Preset ID string, partial override, or full `FontSelection`.
 */
export async function applyFontSelection(rawSelection: unknown): Promise<FontSelection> {
  const normalized = normalizeFontSelection(rawSelection, getActiveFontSelection());
  setActiveFontSelection(normalized);
  const stacks = buildFontStacks(normalized);

  if (typeof document !== "undefined" && document.documentElement) {
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--dj-font-display", stacks.title);
    rootStyle.setProperty("--dj-font-mono", stacks.label);
    rootStyle.setProperty("--dj-font-body", stacks.body);
  }

  ensureGoogleFontsLink();
  await waitForSelectionFonts(normalized);
  refreshStatusCardTokensByType(STATUS_CARD_ACTOR_TYPES);
  return normalized;
}

/**
 * Read the saved world `fontTitle`, `fontLabel`, and `fontBody` settings and apply them live.
 */
export async function syncFontsFromSettings(): Promise<FontSelection> {
  const readSetting = (key: string): unknown => {
    try {
      return typeof game !== "undefined" ? game.settings?.get(SYSTEM_ID, key) : undefined;
    } catch {
      return undefined;
    }
  };
  const saved = normalizeFontSelection(
    {
      title: readSetting("fontTitle"),
      label: readSetting("fontLabel"),
      body: readSetting("fontBody"),
    },
    DEFAULT_FONT_SELECTION,
  );
  if (!preloadedAllFonts) {
    ensureGoogleFontsLink();
  }
  return applyFontSelection(saved);
}

/**
 * Live-preview a preset or partial `{ title, label, body }` combination across open sheets
 * and canvas Status Card tokens (exposed on `game.disjunctus.setFonts`).
 *
 * @param input - Preset ID (e.g. `"andor-imperial"`) or partial `{ title, label, body }`.
 */
export async function setLiveFonts(
  input: string | Partial<FontSelection>,
): Promise<FontSelection> {
  return applyFontSelection(input);
}

function renderSelectOptions<T extends string>(
  options: ReadonlyArray<{ readonly family: T; readonly label: string; readonly vibe: string }>,
  selected: T,
): string {
  return options
    .map(
      (opt) =>
        `<option value="${escapeHtml(opt.family)}"${opt.family === selected ? " selected" : ""}>${escapeHtml(opt.label)} — ${escapeHtml(opt.vibe)}</option>`,
    )
    .join("");
}

/**
 * Open an interactive live Font Picker dialog (`game.disjunctus.openFontPicker()`).
 * Changing presets or dropdowns immediately updates all open sheets and tabletop Status Card
 * tokens; GMs can persist the chosen combo for the entire world or cancel to revert.
 */
export async function openFontPicker(): Promise<FontSelection> {
  ensureGoogleFontsLink();
  const initialSelection = { ...getActiveFontSelection() };
  let workingSelection: FontSelection = { ...initialSelection };

  const presetButtonsHtml = FONT_PRESETS.map(
    (preset) =>
      `<button type="button" data-font-preset="${escapeHtml(preset.id)}" title="${escapeHtml(preset.description)}" style="text-align:left;padding:0.45rem 0.6rem;border:1px solid var(--dj-border-subtle);border-radius:4px;background:var(--dj-btn-bg);color:var(--dj-text);cursor:pointer;">
        <div style="font-weight:700;font-size:0.9rem;">${escapeHtml(preset.name)}</div>
        <div style="font-size:0.75rem;color:var(--dj-text-muted);">${escapeHtml(preset.fonts.title)} / ${escapeHtml(preset.fonts.label)} / ${escapeHtml(preset.fonts.body)}</div>
      </button>`,
  ).join("");

  const content = `
    <div class="disjunctus-font-picker" style="display:flex;flex-direction:column;gap:0.75rem;min-width:460px;">
      <div>
        <div style="font-size:0.8rem;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:var(--dj-text-muted);margin-bottom:0.35rem;">Curated Presets (Instant Live Preview)</div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0.4rem;">
          ${presetButtonsHtml}
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1fr;gap:0.5rem;">
        <label style="display:flex;flex-direction:column;gap:0.2rem;font-size:0.85rem;">
          <span style="font-weight:700;">Title / Display (Names & Sheet Headers)</span>
          <select name="fontTitle">${renderSelectOptions(TITLE_FONT_OPTIONS, workingSelection.title)}</select>
        </label>
        <label style="display:flex;flex-direction:column;gap:0.2rem;font-size:0.85rem;">
          <span style="font-weight:700;">HUD Labels &amp; Tags (STRESS / TIER / L3 / Faction)</span>
          <select name="fontLabel">${renderSelectOptions(LABEL_FONT_OPTIONS, workingSelection.label)}</select>
        </label>
        <label style="display:flex;flex-direction:column;gap:0.2rem;font-size:0.85rem;">
          <span style="font-weight:700;">Subtitles &amp; Body (Species, Slugs, Descriptions)</span>
          <select name="fontBody">${renderSelectOptions(BODY_FONT_OPTIONS, workingSelection.body)}</select>
        </label>
      </div>

      <div data-font-preview style="padding:0.75rem 0.9rem;border-radius:6px;border:1px solid var(--dj-border);background:var(--dj-clock-bg);color:var(--dj-bar-text);display:flex;flex-direction:column;gap:0.3rem;">
        <div data-preview-title style="font-size:1.35rem;font-weight:700;line-height:1.1;">SERRA VEX &bull; KESTREL CREW</div>
        <div style="display:flex;gap:1rem;align-items:center;">
          <span data-preview-label style="font-size:0.85rem;font-weight:700;letter-spacing:0.06em;">STRESS &bull; HARM L3 &bull; TIER 4</span>
          <span data-preview-body style="font-size:0.9rem;opacity:0.9;">Togruta &bull; Crimson Dawn Enforcer &bull; Outer Rim Smuggler</span>
        </div>
      </div>
    </div>
  `;

  const isGm = typeof game !== "undefined" && game.user?.isGM === true;

  const result = (await foundry.applications.api.DialogV2.wait({
    window: { title: "Disjunctus Live Typography Switcher" },
    content,
    render: (_ev, dialog) => {
      const root = dialog.element;
      const titleSel = root.querySelector<HTMLSelectElement>('select[name="fontTitle"]');
      const labelSel = root.querySelector<HTMLSelectElement>('select[name="fontLabel"]');
      const bodySel = root.querySelector<HTMLSelectElement>('select[name="fontBody"]');
      const prevTitle = root.querySelector<HTMLElement>("[data-preview-title]");
      const prevLabel = root.querySelector<HTMLElement>("[data-preview-label]");
      const prevBody = root.querySelector<HTMLElement>("[data-preview-body]");

      const syncPreview = (sel: FontSelection): void => {
        const stacks = buildFontStacks(sel);
        if (prevTitle) prevTitle.style.fontFamily = stacks.title;
        if (prevLabel) prevLabel.style.fontFamily = stacks.label;
        if (prevBody) prevBody.style.fontFamily = stacks.body;
        if (titleSel && titleSel.value !== sel.title) titleSel.value = sel.title;
        if (labelSel && labelSel.value !== sel.label) labelSel.value = sel.label;
        if (bodySel && bodySel.value !== sel.body) bodySel.value = sel.body;
      };

      const applyFromSelects = (): void => {
        workingSelection = normalizeFontSelection({
          title: titleSel?.value,
          label: labelSel?.value,
          body: bodySel?.value,
        });
        syncPreview(workingSelection);
        void applyFontSelection(workingSelection);
      };

      titleSel?.addEventListener("change", applyFromSelects);
      labelSel?.addEventListener("change", applyFromSelects);
      bodySel?.addEventListener("change", applyFromSelects);

      root.querySelectorAll<HTMLButtonElement>("[data-font-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const presetId = btn.dataset.fontPreset;
          if (!presetId) return;
          workingSelection = normalizeFontSelection(presetId);
          syncPreview(workingSelection);
          void applyFontSelection(workingSelection);
        });
      });

      syncPreview(workingSelection);
    },
    buttons: [
      {
        action: "save",
        label: isGm ? "Save for World" : "Keep Preview",
        default: true,
        callback: () => "save",
      },
      {
        action: "revert",
        label: "Cancel / Revert",
        callback: () => "revert",
      },
    ],
    rejectClose: false,
  })) as string | null;

  if (result === "save") {
    if (isGm) {
      await game.settings.set(SYSTEM_ID, "fontTitle", workingSelection.title);
      await game.settings.set(SYSTEM_ID, "fontLabel", workingSelection.label);
      await game.settings.set(SYSTEM_ID, "fontBody", workingSelection.body);
      ui.notifications.info(
        `Saved Disjunctus fonts: ${workingSelection.title} / ${workingSelection.label} / ${workingSelection.body}`,
      );
    }
    return workingSelection;
  }

  return syncFontsFromSettings();
}
