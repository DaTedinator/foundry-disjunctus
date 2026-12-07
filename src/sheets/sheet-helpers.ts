import { matchesActorRef } from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { triggerUpgradeOptionsIfNeeded } from "../documents/events.js";
import {
  getClientCrossActorEditState,
  requestAdvanceClock,
  warnGmRequired,
} from "../documents/gm-queries.js";
import { recordLogNote } from "../logging/change-log.js";
import { toClockViewData, type ClockViewData } from "../logic/clocks.js";
import { isSupplyNpcUsableInActiveZone, type SupplyZoneSnapshot } from "../logic/supply.js";
import { escapeHtml, isRichTextEmpty } from "../logic/text.js";
import {
  getActiveUpgradeEffect,
  getActiveUpgradeLabel,
  getUnlockedEnhancements,
  type EnhancementEntry,
} from "../logic/upgrades.js";
import {
  getCharacterSystem,
  getClockSystem,
  getCrewSystem,
  getUpgradeSystem,
  getZoneSystem,
} from "../types/system.js";

/**
 * Prompt the user for a single trimmed text string via DialogV2.
 *
 * @param title - Dialog window title.
 * @param placeholder - Input placeholder text.
 * @returns Trimmed non-empty string, or `null` if cancelled/empty.
 */
export async function promptTextDialog(title: string, placeholder: string): Promise<string | null> {
  const result = (await foundry.applications.api.DialogV2.wait({
    window: { title },
    content: `<form><input type="text" name="value" placeholder="${escapeHtml(placeholder)}" /></form>`,
    buttons: [
      {
        action: "ok",
        label: "Add",
        default: true,
        callback: (_ev, _btn, dialog) =>
          dialog.element.querySelector<HTMLInputElement>('input[name="value"]')?.value.trim() ?? "",
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as string | null;

  if (!result || result === "cancel") return null;
  return result;
}

/**
 * Return a new array with element `index` transformed by `updater`, or `null`
 * if `index` is out of bounds.
 *
 * @param items - Source array.
 * @param index - Target index.
 * @param updater - Pure element transform.
 * @returns Updated array or `null` if out of bounds.
 */
export function updateArrayEntry<T>(
  items: readonly T[],
  index: number,
  updater: (item: T) => T,
): T[] | null {
  if (index < 0 || index >= items.length) return null;
  return items.map((item, i) => (i === index ? updater(item) : item));
}

/**
 * Clock view model enriched with whether editing currently requires an offline GM.
 */
export interface LinkedClockView extends ClockViewData {
  readonly gmOffline: boolean;
}

/**
 * Resolve an array of `clock` Actor UUIDs into normalized `LinkedClockView` entries,
 * silently ignoring dangling/missing clock UUIDs.
 *
 * @param clockUuids - Candidate `system.clocks` UUID array.
 * @returns Array of resolved `LinkedClockView` objects.
 */
export async function resolveLinkedClocks(clockUuids: unknown): Promise<LinkedClockView[]> {
  const uuids = Array.isArray(clockUuids)
    ? clockUuids.filter((u): u is string => typeof u === "string")
    : [];
  const resolved: LinkedClockView[] = [];
  for (const uuid of uuids) {
    const doc = await fromUuid(uuid);
    if (doc?.type === "clock") {
      const clockActor = doc as Actor;
      resolved.push({
        ...toClockViewData(clockActor),
        gmOffline: getClientCrossActorEditState(clockActor) === "gm-offline",
      });
    }
  }
  return resolved;
}

/**
 * Bind left-click (`+1`) and right-click (`-1`) handlers on all `.interactive-clock[data-clock-uuid]`
 * elements inside a sheet container, delegating non-owned clocks via GM query when online
 * or showing an explainer toast when GM is offline.
 *
 * @param root - Container HTMLElement containing clock graphics.
 */
export function bindInteractiveClockClicks(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>(".interactive-clock[data-clock-uuid]").forEach((el) => {
    if (el.dataset.clockBound === "true") return;
    el.dataset.clockBound = "true";
    el.addEventListener("click", async () => {
      const uuid = el.dataset.clockUuid;
      const doc = uuid ? await fromUuid(uuid) : null;
      if (doc?.type === "clock") {
        await requestAdvanceClock(doc as Actor, 1);
      }
    });
    el.addEventListener("contextmenu", async (ev) => {
      ev.preventDefault();
      const uuid = el.dataset.clockUuid;
      const doc = uuid ? await fromUuid(uuid) : null;
      if (doc?.type === "clock") {
        await requestAdvanceClock(doc as Actor, -1);
      }
    });
  });
}

/**
 * Prevent `<select class="gm-offline">` controls from opening their menu when clicked
 * or activated via keyboard, displaying the active-GM explainer toast instead.
 *
 * @param root - Rendered sheet root element.
 */
export function bindGmOfflineSelectGuards(root: HTMLElement): void {
  root.querySelectorAll<HTMLSelectElement>("select.gm-offline").forEach((selectEl) => {
    if (selectEl.dataset.gmOfflineBound === "true") return;
    selectEl.dataset.gmOfflineBound = "true";
    const blockWithToast = (ev: Event): void => {
      ev.preventDefault();
      ev.stopPropagation();
      warnGmRequired();
    };
    selectEl.addEventListener("mousedown", blockWithToast);
    selectEl.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (ev.key === "Enter" || ev.key === " " || ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        blockWithToast(ev);
      }
    });
  });
}

/**
 * Return a new array with element `index` removed, or `null` if `index` is out of bounds.
 *
 * @param items - Source array.
 * @param index - Target index.
 * @returns Filtered array or `null` if out of bounds.
 */
export function removeArrayEntry<T>(items: readonly T[], index: number): T[] | null {
  if (index < 0 || index >= items.length) return null;
  return items.filter((_, i) => i !== index);
}

/**
 * Prompt the user for a new string tag and append it to `doc.system[fieldName]` if absent.
 *
 * @param doc - Target Document with `system` and `update()`.
 * @param fieldName - Array field key under `system` (e.g., `"itemTags"` or `"contactTags"`).
 * @param title - Prompt dialog title.
 * @param placeholder - Input placeholder text.
 * @param validate - Optional validator returning an info message string to reject the tag.
 */
export async function addStringTag(
  doc: { system: Record<string, unknown>; update(data: Record<string, unknown>): Promise<unknown> },
  fieldName: string,
  title: string,
  placeholder: string,
  validate?: (tag: string) => string | null,
): Promise<void> {
  const tag = await promptTextDialog(title, placeholder);
  if (!tag) return;
  if (validate) {
    const rejectionMsg = validate(tag);
    if (rejectionMsg) {
      ui.notifications.info(rejectionMsg);
      return;
    }
  }
  const raw = doc.system[fieldName];
  const current = Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
  if (!current.includes(tag)) {
    await doc.update({ [`system.${fieldName}`]: [...current, tag] });
  }
}

/**
 * Remove the tag at `index` from `doc.system[fieldName]` cleanly via an immutable update.
 *
 * @param doc - Target Document with `system` and `update()`.
 * @param fieldName - Array field key under `system`.
 * @param index - Zero-based index to remove.
 */
export async function removeStringTag(
  doc: { system: Record<string, unknown>; update(data: Record<string, unknown>): Promise<unknown> },
  fieldName: string,
  index: number,
): Promise<void> {
  const raw = doc.system[fieldName];
  const current = Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
  const next = removeArrayEntry(current, index);
  if (next) {
    await doc.update({ [`system.${fieldName}`]: next });
  }
}

/**
 * Open the sheet of the linked `clock` Actor identified by `target`'s ancestor `[data-clock-uuid]`.
 *
 * @param target - Action target element inside a clock card row.
 */
export async function openLinkedClockFromTarget(target: HTMLElement): Promise<void> {
  const uuid = target.closest<HTMLElement>("[data-clock-uuid]")?.dataset.clockUuid;
  const doc = uuid ? await fromUuid(uuid) : null;
  doc?.sheet?.render(true);
}

/**
 * Unlink the `clock` Actor identified by `target`'s ancestor `[data-clock-uuid]` from `owner`.
 *
 * @param owner - Owning Character or NPC Actor.
 * @param target - Action target element inside a clock card row.
 */
export async function unlinkLinkedClockFromTarget(
  owner: DisjunctusActor,
  target: HTMLElement,
): Promise<void> {
  const uuid = target.closest<HTMLElement>("[data-clock-uuid]")?.dataset.clockUuid;
  if (uuid) {
    await owner.unlinkClock(uuid);
  }
}

/**
 * Delete the world `clock` Actor identified by `target`'s ancestor `[data-clock-uuid]`
 * (if owned), falling back to manual unlinking when no active GM is present.
 *
 * @param owner - Owning Character or NPC Actor.
 * @param target - Action target element inside a clock card row.
 */
export async function deleteLinkedClockFromTarget(
  owner: DisjunctusActor,
  target: HTMLElement,
): Promise<void> {
  const uuid = target.closest<HTMLElement>("[data-clock-uuid]")?.dataset.clockUuid;
  if (!uuid) return;
  const doc = await fromUuid(uuid);
  if (doc && "delete" in doc && doc.isOwner) {
    await (doc as Actor).delete();
    if (!game.users?.activeGM) {
      await owner.unlinkClock(uuid);
    }
  }
}

/**
 * Resolve a world `Item` document from either a Foundry UUID or a case-insensitive
 * item name fallback.
 *
 * @param rawRef - UUID (`Item.<id>`) or item name string.
 * @param allowedTypes - Optional allowlist of Item document types.
 * @returns Matched world `Item` document, or `null` if unresolved.
 */
export async function resolveWorldItem(
  rawRef: string,
  allowedTypes?: readonly string[],
): Promise<Item | null> {
  const trimmed = rawRef.trim();
  if (!trimmed) return null;

  if (trimmed.includes(".")) {
    const doc = await fromUuid(trimmed);
    if (doc && !("items" in doc) && (!allowedTypes || allowedTypes.includes(doc.type))) {
      return doc as Item;
    }
  }

  return (
    game.items.contents.find(
      (it) =>
        it.name.toLowerCase() === trimmed.toLowerCase() &&
        (!allowedTypes || allowedTypes.includes(it.type)),
    ) ?? null
  );
}

/**
 * Synchronize `.auto-size-input > input` widths dynamically with input values.
 *
 * @param root - Rendered sheet root element.
 * @param isEditable - Whether the sheet is editable by the user.
 */
export function bindAutoSizeInputs(root: HTMLElement, isEditable: boolean): void {
  root.querySelectorAll<HTMLInputElement>(".auto-size-input > input").forEach((input) => {
    const wrap = input.parentElement;
    if (!wrap) return;
    const syncWidth = (): void => {
      wrap.dataset.value = input.value || input.placeholder || "";
    };
    if (isEditable && input.dataset.autoSizeBound !== "true") {
      input.dataset.autoSizeBound = "true";
      input.addEventListener("input", syncWidth);
    }
    syncWidth();
  });
}

function updateInlineEditDisplay(
  container: HTMLElement,
  display: HTMLElement,
  rawValue: string,
  placeholder: string,
  formatDisplay?: (rawValue: string, container: HTMLElement) => string,
): void {
  const trimmed = rawValue.trim();
  const formatted = formatDisplay ? formatDisplay(trimmed, container) : trimmed;
  display.textContent = formatted || placeholder;
  display.classList.toggle("muted", !trimmed);
}

/**
 * Bind click-to-edit behavior to `.inline-click-edit` containers within `root`.
 *
 * Renders clean display text that swaps into an editable `<input>` on click (or
 * keyboard Enter/Space), commits via `blur` -> Foundry `submitOnChange`, and
 * cancels on Escape without firing a change event.
 *
 * When an input carries `data-sync-target="<fieldName>"` (without a `name` attribute),
 * changes on that mirror input are synchronized into the canonical `<input>`/`<textarea>`
 * with `name="<fieldName>"` inside `root` and dispatched as a bubbling `change` event
 * on the canonical control, avoiding duplicate `FormData` keys across multi-part sheets.
 * Edits committed on a canonical named input also mirror back to any matching
 * `[data-sync-target]` displays and inputs in `root`.
 *
 * @param root - Rendered sheet root element.
 * @param isEditable - Whether the sheet is currently editable by the user.
 * @param formatDisplay - Optional display formatter applied to committed input text.
 */
export function bindInlineClickEdits(
  root: HTMLElement,
  isEditable: boolean,
  formatDisplay?: (rawValue: string, container: HTMLElement) => string,
): void {
  root.querySelectorAll<HTMLElement>(".inline-click-edit").forEach((container) => {
    container.classList.toggle("is-editable", isEditable);
    const display = container.querySelector<HTMLElement>(".inline-click-display");
    const input = container.querySelector<HTMLInputElement>(".inline-click-input");
    if (!display || !input || !isEditable) return;
    if (container.dataset.inlineEditBound === "true") return;
    container.dataset.inlineEditBound = "true";

    const placeholder = container.dataset.placeholder ?? input.placeholder ?? "";
    const syncTarget = input.dataset.syncTarget?.trim() ?? "";
    let isEditing = false;
    let originalValue = input.value;

    const activate = (): void => {
      if (isEditing) return;
      isEditing = true;
      originalValue = input.value;
      display.hidden = true;
      input.hidden = false;
      input.focus();
      input.select();
    };

    const finish = (save: boolean): void => {
      if (!isEditing) return;
      isEditing = false;
      if (!save) {
        input.value = originalValue;
      }
      updateInlineEditDisplay(container, display, input.value, placeholder, formatDisplay);
      input.hidden = true;
      display.hidden = false;

      const fieldName = input.getAttribute("name")?.trim() ?? "";
      if (save && fieldName) {
        root.querySelectorAll<HTMLInputElement>(".inline-click-input[data-sync-target]").forEach(
          (mirror) => {
            if (mirror.dataset.syncTarget !== fieldName) return;
            mirror.value = input.value;
            const mirrorContainer = mirror.closest<HTMLElement>(".inline-click-edit");
            const mirrorDisplay = mirrorContainer?.querySelector<HTMLElement>(
              ".inline-click-display",
            );
            if (mirrorContainer && mirrorDisplay) {
              const mirrorPlaceholder = mirrorContainer.dataset.placeholder ?? mirror.placeholder ?? "";
              updateInlineEditDisplay(
                mirrorContainer,
                mirrorDisplay,
                mirror.value,
                mirrorPlaceholder,
                formatDisplay,
              );
            }
          },
        );
      }
    };

    if (syncTarget) {
      input.addEventListener("change", (event: Event) => {
        event.stopPropagation();
        const canonical = Array.from(
          root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
            "input[name], textarea[name]",
          ),
        ).find((el) => el.getAttribute("name") === syncTarget);
        if (!canonical) return;
        canonical.value = input.value;
        const canonicalContainer = canonical.closest<HTMLElement>(".inline-click-edit");
        const canonicalDisplay =
          canonicalContainer?.querySelector<HTMLElement>(".inline-click-display");
        if (canonicalContainer && canonicalDisplay) {
          const canonicalPlaceholder =
            canonicalContainer.dataset.placeholder ?? canonical.placeholder ?? "";
          updateInlineEditDisplay(
            canonicalContainer,
            canonicalDisplay,
            canonical.value,
            canonicalPlaceholder,
            formatDisplay,
          );
        }
        canonical.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }

    display.addEventListener("click", activate);
    display.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      }
    });

    input.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        input.blur();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
        input.blur();
      }
    });

    input.addEventListener("blur", () => {
      finish(true);
    });
  });
}

/**
 * Bind inline HTML click-to-edit behavior to `.inline-html-row` containers.
 *
 * Displays rendered HTML (`.inline-html-display`) by default; clicking swaps in the
 * label `<input>` + effect `<textarea>` editor (`.inline-html-editor`). Leaving the
 * editor collapses back to formatted HTML while letting `submitOnChange` persist changes.
 *
 * @param root - Rendered sheet root element.
 * @param isEditable - Whether the sheet is currently editable by the user.
 */
export function bindInlineHtmlRows(root: HTMLElement, isEditable: boolean): void {
  root.querySelectorAll<HTMLElement>(".inline-html-row").forEach((container) => {
    container.classList.toggle("is-editable", isEditable);
    const display = container.querySelector<HTMLElement>(".inline-html-display");
    const editor = container.querySelector<HTMLElement>(".inline-html-editor");
    const labelInput = container.querySelector<HTMLInputElement>(".inline-html-label");
    const effectInput = container.querySelector<HTMLTextAreaElement>(".inline-html-effect");
    if (!display || !editor || !labelInput || !effectInput || !isEditable) return;
    if (container.dataset.inlineHtmlBound === "true") return;
    container.dataset.inlineHtmlBound = "true";

    let isEditing = !editor.hidden;
    let origLabel = labelInput.value;
    let origEffect = effectInput.value;

    const renderPreview = (): void => {
      const label = labelInput.value.trim();
      const effect = effectInput.value.trim();
      if (!label && !effect) {
        display.innerHTML = `<span class="muted">Click to edit...</span>`;
      } else if (label && effect) {
        display.innerHTML = `<strong>${escapeHtml(label)}</strong>: ${effect}`;
      } else if (label) {
        display.innerHTML = `<strong>${escapeHtml(label)}</strong>`;
      } else {
        display.innerHTML = effect;
      }
    };

    const activate = (): void => {
      if (isEditing) return;
      isEditing = true;
      origLabel = labelInput.value;
      origEffect = effectInput.value;
      display.hidden = true;
      editor.hidden = false;
      labelInput.focus();
      labelInput.select();
    };

    const finish = (save: boolean): void => {
      if (!isEditing) return;
      isEditing = false;
      if (!save) {
        labelInput.value = origLabel;
        effectInput.value = origEffect;
      }
      renderPreview();
      editor.hidden = true;
      display.hidden = false;
    };

    display.addEventListener("click", activate);
    display.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      }
    });

    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      }
    };
    labelInput.addEventListener("keydown", handleKey);
    effectInput.addEventListener("keydown", handleKey);

    const doneBtn = editor.querySelector<HTMLButtonElement>(".inline-html-done");
    doneBtn?.addEventListener("click", () => {
      finish(true);
    });

    editor.addEventListener("focusout", (event: FocusEvent) => {
      const related = event.relatedTarget as Node | null;
      if (related && editor.contains(related)) return;
      finish(true);
    });
  });
}

/**
 * View model for an embedded Ship or Zone `upgrade` Item displayed on a sheet.
 */
export interface UpgradeView {
  readonly id: string;
  readonly name: string;
  readonly scope: "ship" | "zone";
  readonly upgradeType: string;
  readonly unlocked: boolean;
  readonly fine: boolean;
  readonly summary: string;
  readonly activeEffect: string;
  readonly selectedOptionLabel: string;
  readonly unlockedEnhancements: readonly EnhancementEntry[];
  readonly canImprove: boolean;
  readonly nextImprovementLabel: string;
}

/**
 * Format an embedded `upgrade` Item document into a normalized `UpgradeView`.
 *
 * @param item - Embedded `upgrade` Item document.
 * @returns Normalized display view model with active improvement/option effect resolved.
 */
export function buildUpgradeView(item: Item): UpgradeView {
  const sys = getUpgradeSystem(item);
  const nextTierIdx = sys.improvements.findIndex((t) => !t.unlocked);
  const nextTier = nextTierIdx >= 0 ? sys.improvements[nextTierIdx] : undefined;
  const singleOptLabel =
    nextTier && nextTier.options.length === 1 ? nextTier.options[0]?.label.trim() : "";
  const nextImprovementLabel =
    nextTierIdx >= 0 ? singleOptLabel || `Improvement Tier ${nextTierIdx + 1}` : "";
  return {
    id: item.id,
    name: item.name,
    scope: sys.scope,
    upgradeType: sys.upgradeType,
    unlocked: sys.unlocked,
    fine: sys.fine,
    summary: sys.summary,
    activeEffect: getActiveUpgradeEffect(sys),
    selectedOptionLabel: getActiveUpgradeLabel(sys),
    unlockedEnhancements: getUnlockedEnhancements(sys.enhancements),
    canImprove: sys.unlocked && nextTierIdx >= 0,
    nextImprovementLabel,
  };
}

/**
 * Toggle the boolean `unlocked` flag on an embedded `upgrade` Item owned by `owner`.
 *
 * @param owner - Actor owning the embedded Upgrade Item.
 * @param itemId - Embedded Upgrade Item ID.
 */
export async function toggleEmbeddedUpgradeUnlocked(
  owner: Actor,
  itemId: string,
): Promise<void> {
  if (!owner.isOwner || !itemId) return;
  const item = owner.items.get(itemId);
  if (!item || item.type !== "upgrade") return;
  const { unlocked } = getUpgradeSystem(item);
  const nextUnlocked = !unlocked;
  await item.update({ "system.unlocked": nextUnlocked });
  await recordLogNote(
    "crew",
    owner,
    `${nextUnlocked ? "Unlocked" : "Locked"} Upgrade: ${item.name}`,
  );
  if (nextUnlocked) {
    await triggerUpgradeOptionsIfNeeded(owner, item);
  }
}

/**
 * Unlock the next un-unlocked Improvement tier on an embedded `upgrade` Item
 * owned by `owner`, auto-selecting single-option tiers or prompting `EventWindow`
 * when the tier has multiple choices.
 *
 * @param owner - Actor owning the embedded Upgrade Item.
 * @param itemId - Embedded Upgrade Item ID.
 */
export async function improveEmbeddedUpgrade(
  owner: Actor,
  itemId: string,
): Promise<void> {
  if (!owner.isOwner || !itemId) return;
  const item = owner.items.get(itemId);
  if (!item || item.type !== "upgrade") return;
  const sys = getUpgradeSystem(item);
  if (!sys.unlocked) return;
  const nextTierIdx = sys.improvements.findIndex((t) => !t.unlocked);
  if (nextTierIdx < 0) return;

  const nextImprovements = sys.improvements.map((tier, idx) =>
    idx === nextTierIdx
      ? {
          ...tier,
          unlocked: true,
          ...(tier.options.length === 1 && tier.selectedOption < 0 ? { selectedOption: 0 } : {}),
        }
      : tier,
  );
  await item.update({ "system.improvements": nextImprovements });
  await recordLogNote(
    "crew",
    owner,
    `Improved Upgrade: ${item.name} (Tier ${nextTierIdx + 1})`,
  );

  const unlockedTier = sys.improvements[nextTierIdx];
  if (unlockedTier && unlockedTier.options.length >= 2 && unlockedTier.selectedOption < 0) {
    await triggerUpgradeOptionsIfNeeded(owner, item, nextTierIdx);
  }
}

/**
 * Prepared template view model for an Actor/Item rich-text HTML field.
 */
export interface RichTextFieldView {
  readonly raw: string;
  readonly enriched: string;
  readonly hasContent: boolean;
}

/**
 * Enrich an HTML field via Foundry's `TextEditor.enrichHTML` (respecting `secrets`
 * visibility) and normalize empty markup (`<p></p>`, `&nbsp;`) to `""` so
 * ProseMirror displays empty placeholder text and read-only sheets hide empty fields.
 *
 * @param rawHtml - Stored HTML field value.
 * @param relativeTo - Owning `Actor` or `Item` document for UUID link resolution.
 * @param secrets - Whether GM/owner `<section class="secret">` blocks are visible.
 * @returns Normalized `RichTextFieldView`.
 */
export async function enrichRichTextField(
  rawHtml: string,
  relativeTo: Actor | Item,
  secrets: boolean,
): Promise<RichTextFieldView> {
  const editor = (
    foundry.applications.ux.TextEditor.implementation ?? foundry.applications.ux.TextEditor
  ) as {
    enrichHTML?: (
      content: string,
      options?: { secrets?: boolean; relativeTo?: Actor | Item },
    ) => Promise<string>;
  };
  const enrichedRaw =
    typeof editor?.enrichHTML === "function"
      ? await editor.enrichHTML(rawHtml, { secrets, relativeTo })
      : rawHtml;
  const hasContent = !isRichTextEmpty(enrichedRaw);
  return {
    raw: rawHtml,
    enriched: hasContent ? enrichedRaw : "",
    hasContent,
  };
}

function getTokenizerActorFn(): ((actor: Actor) => unknown) | null {
  const winTok = (globalThis as { Tokenizer?: { tokenizeActor?: unknown } }).Tokenizer;
  if (typeof winTok?.tokenizeActor === "function") {
    return (winTok.tokenizeActor as (actor: Actor) => unknown).bind(winTok);
  }
  const mod = game.modules?.get?.("vtta-tokenizer");
  const modApi = mod?.active !== false ? mod?.api : undefined;
  if (typeof modApi?.tokenizeActor === "function") {
    return (modApi.tokenizeActor as (actor: Actor) => unknown).bind(modApi);
  }
  return null;
}

/**
 * Inject compact image-picker and Tokenizer control buttons into the sheet's `.window-header`
 * (next to Foundry's UUID/config buttons) so documents with hidden default portraits
 * remain 1-click editable.
 *
 * @param root - Rendered ApplicationV2 element or inner content container.
 * @param doc - Target `Actor` or `Item` document whose `img` field will be updated.
 * @param isEditable - Whether the current user can edit the document.
 */
export function injectHeaderImageControl(
  root: HTMLElement | null | undefined,
  doc: Actor | Item,
  isEditable: boolean,
): void {
  if (!root || typeof root.querySelector !== "function") return;
  const header =
    root.querySelector<HTMLElement>(".window-header") ??
    root.closest?.<HTMLElement>(".application")?.querySelector<HTMLElement>(".window-header") ??
    null;
  if (!header) return;

  const existingImg = header.querySelector<HTMLButtonElement>(".disjunctus-header-image-btn");
  const existingTok = header.querySelector<HTMLButtonElement>(".disjunctus-header-tokenizer-btn");
  if (!isEditable) {
    existingImg?.remove();
    existingTok?.remove();
    return;
  }

  const insertBeforeTarget =
    header.querySelector<HTMLElement>('[data-action="copyUuid"]')?.nextSibling ??
    header.querySelector<HTMLElement>('[data-action="close"]');

  if (!existingTok && "items" in doc && doc.type !== "clock") {
    const tokenizeActor = getTokenizerActorFn();
    const nativeTokPresent =
      header.querySelector('[data-action="tokenizer"], .vtta-tokenizer-button') !== null;
    if (tokenizeActor && !nativeTokPresent) {
      const tokBtn = document.createElement("button");
      tokBtn.type = "button";
      tokBtn.className = "header-control icon fa-solid fa-user-circle disjunctus-header-tokenizer-btn";
      tokBtn.title = "Tokenizer";
      tokBtn.setAttribute("data-tooltip", "Tokenizer");
      tokBtn.setAttribute("aria-label", "Tokenizer");
      tokBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        tokenizeActor(doc);
      });
      if (insertBeforeTarget) {
        header.insertBefore(tokBtn, insertBeforeTarget);
      } else {
        header.appendChild(tokBtn);
      }
    }
  }

  if (existingImg) return;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "header-control icon fa-solid fa-image disjunctus-header-image-btn";
  btn.title = "Set Image";
  btn.setAttribute("data-tooltip", "Set Image");
  btn.setAttribute("aria-label", "Set Image");
  btn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const Picker =
      foundry.applications.apps.FilePicker.implementation ?? foundry.applications.apps.FilePicker;
    const fp = new Picker({
      type: "image",
      current: doc.img,
      callback: async (path: string) => {
        if (path && path !== doc.img) {
          await doc.update({ img: path });
        }
      },
    });
    void fp.browse();
  });

  if (insertBeforeTarget) {
    header.insertBefore(btn, insertBeforeTarget);
  } else {
    header.appendChild(btn);
  }
}

/**
 * Resolve a Foundry `Folder` document from `TextEditor.getDragEventData` drag payload
 * (supporting both `uuid` and `id` formats).
 *
 * @param data - Parsed drag payload where `data.type === "Folder"`.
 * @returns Matched `Folder` instance, or `null` if unavailable.
 */
export async function resolveDroppedFolder(
  data: Record<string, unknown>,
): Promise<Folder | null> {
  const rawUuid = typeof data.uuid === "string" ? data.uuid.trim() : "";
  const rawId =
    typeof data.id === "string" && data.id.trim()
      ? data.id.trim()
      : rawUuid.split(".").pop()?.trim() ?? "";

  const localMatch = game.folders.contents.find(
    (f) => (rawId && f.id === rawId) || (rawUuid && f.uuid === rawUuid),
  );
  if (localMatch) return localMatch;

  if (rawUuid) {
    const resolved = await fromUuid(rawUuid);
    if (resolved && "type" in resolved && (resolved.type === "Actor" || resolved.type === "Item")) {
      return resolved as unknown as Folder;
    }
  }
  return null;
}

/**
 * Snapshot all world `zone` Actors for Supply Clock Zone-restriction checks.
 *
 * @returns Array of `SupplyZoneSnapshot` entries.
 */
export function buildSupplyZoneSnapshots(): SupplyZoneSnapshot[] {
  return game.actors
    .filter((a) => a.type === "zone")
    .map((z) => {
      const zSys = getZoneSystem(z);
      return {
        uuid: z.uuid,
        id: z.id,
        name: z.name,
        pointOfContactUuid: zSys.pointOfContactUuid,
        npcs: zSys.npcs,
        tutors: zSys.tutors,
        merchants: zSys.merchants,
        medics: zSys.medics,
      };
    });
}

/**
 * Resolve the active Zone UUID for a Character (via linked Crew) or Crew Actor.
 *
 * @param actor - Character or Crew Actor.
 * @returns Trimmed active Zone UUID, or empty string if none is selected.
 */
export async function resolveActorActiveZoneUuid(actor: Actor): Promise<string> {
  if (actor.type === "crew") {
    return getCrewSystem(actor).activeZoneUuid.trim();
  }
  if (actor.type === "character") {
    const crewUuid = getCharacterSystem(actor).crewUuid.trim();
    if (!crewUuid) return "";
    const crewDoc = await fromUuid(crewUuid);
    if (crewDoc && "items" in crewDoc && crewDoc.type === "crew") {
      return getCrewSystem(crewDoc).activeZoneUuid.trim();
    }
  }
  return "";
}

/**
 * Resolved Supply Clock entry paired with its attached Gear items and Zone-filtered usable NPCs.
 */
export interface ResolvedSupplyClockBundle {
  readonly clock: Actor;
  readonly gearItems: readonly Item[];
  readonly usableNpcs: readonly Actor[];
}

/**
 * Resolve every linked `category === "supply"` Clock on `clockUuids` along with its
 * attached Gear items and NPCs usable in `activeZoneUuid`.
 *
 * @param clockUuids - Clock UUID list (e.g., `character.system.clocks`).
 * @param activeZoneUuid - Currently active Zone UUID (empty string if unconstrained).
 * @param zoneSnapshots - Prebuilt world Zone snapshots (defaults to `buildSupplyZoneSnapshots()`).
 * @returns Array of `ResolvedSupplyClockBundle` objects in link order.
 */
export async function resolveSupplyClockBundles(
  clockUuids: readonly string[],
  activeZoneUuid: string,
  zoneSnapshots: readonly SupplyZoneSnapshot[] = buildSupplyZoneSnapshots(),
): Promise<ResolvedSupplyClockBundle[]> {
  const bundles: ResolvedSupplyClockBundle[] = [];
  const seenClocks = new Set<string>();

  for (const rawUuid of clockUuids) {
    const trimmed = rawUuid.trim();
    if (!trimmed) continue;
    const clockDoc = await fromUuid(trimmed);
    if (!clockDoc || !("items" in clockDoc) || clockDoc.type !== "clock") continue;
    if (seenClocks.has(clockDoc.uuid)) continue;
    const cSys = getClockSystem(clockDoc);
    if (cSys.category !== "supply") continue;
    seenClocks.add(clockDoc.uuid);

    const gearItems = clockDoc.items.contents.filter((i) => i.type === "gear");
    const usableNpcs: Actor[] = [];
    for (const npcUuid of cSys.supplyNpcs) {
      if (!npcUuid.trim()) continue;
      const npcDoc = await fromUuid(npcUuid.trim());
      if (!npcDoc || !("items" in npcDoc) || npcDoc.type !== "npc") continue;
      const check = isSupplyNpcUsableInActiveZone(npcDoc, activeZoneUuid, zoneSnapshots);
      if (check.usable) usableNpcs.push(npcDoc);
    }
    bundles.push({ clock: clockDoc, gearItems, usableNpcs });
  }
  return bundles;
}

/**
 * Find the first usable linked Supply Clock bundle on `character` containing `npcRef`.
 *
 * @param character - Target Character Actor.
 * @param npcRef - Target NPC Actor `uuid` and `id`.
 * @param preferredClockUuid - Optional Supply Clock UUID preferred when explicitly opened from a sheet link.
 * @returns Matching Supply Clock `Actor` or `null`.
 */
export async function findUsableSupplyClockForNpc(
  character: Actor,
  npcRef: { readonly uuid: string; readonly id: string },
  preferredClockUuid?: string,
): Promise<Actor | null> {
  const sys = getCharacterSystem(character);
  const activeZoneUuid = await resolveActorActiveZoneUuid(character);
  const bundles = await resolveSupplyClockBundles(sys.clocks, activeZoneUuid);
  const matching = bundles.filter((b) =>
    b.usableNpcs.some((n) => matchesActorRef(n.uuid, npcRef)),
  );
  if (matching.length === 0) return null;
  if (preferredClockUuid?.trim()) {
    const preferred = matching.find((b) => b.clock.uuid === preferredClockUuid.trim());
    if (preferred) return preferred.clock;
  }
  return matching[0]?.clock ?? null;
}
