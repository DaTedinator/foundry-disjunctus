import { collectDocumentsInFolderTree } from "../../logic/folders.js";
import { transformItemSubmitData } from "../../logic/sheet-submit.js";
import { capitalizeLabel, isDefaultDocumentImage } from "../../logic/text.js";
import {
  getClassSystem,
  getHeritageSystem,
  type StartingItemEntry,
} from "../../types/system.js";
import {
  bindInlineClickEdits,
  bindInlineHtmlRows,
  injectHeaderImageControl,
  removeArrayEntry,
  resolveDroppedFolder,
  resolveWorldItem,
  updateArrayEntry,
} from "../sheet-helpers.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;

/**
 * View model for a linked Item chip in a list (starting abilities, powers, or items).
 */
export interface LinkedItemChip {
  readonly index: number;
  readonly raw: string;
  readonly name: string;
  readonly summary: string;
  readonly uuid: string | null;
  readonly fine?: boolean;
}

/**
 * View model for a single resolved Item reference slot (e.g., `dependsOn`, `fulfilmentAbility`).
 */
export interface ResolvedSingleLink {
  readonly raw: string;
  readonly name: string;
  readonly summary: string;
  readonly uuid: string | null;
}

/**
 * View model for `<select>` `<option>` entries with fallback support.
 */
export interface SelectOptionView {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

/**
 * Shared base class for all Disjunctus `ItemSheetV2` per-type sheets.
 *
 * Provides native `submitOnChange` form handling, unnamed `data-action` checkbox guards,
 * `prettyType` title formatting, linked-Item chip/slot resolution, and `openLinkedItem`.
 */
export abstract class BaseDisjunctusItemSheet extends HandlebarsApplicationMixin(ItemSheetV2) {
  static DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    classes: ["disjunctus", "sheet", "item"],
    position: { width: 580, height: 610 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      openLinkedItem: BaseDisjunctusItemSheet.prototype._onOpenLinkedItem,
    },
  };

  /**
   * Human-readable Item subtype label shown in the sheet corner and window titlebar.
   */
  get prettyType(): string {
    return capitalizeLabel(this.item.type);
  }

  /**
   * Window titlebar label formatted as `"<Type>: <Item Name>"`.
   */
  get title(): string {
    return `${this.prettyType}: ${this.item.name || this.item.id}`;
  }

  /**
   * Resolve the currently active Kit index for `class` sheets (`null` for other item types).
   */
  protected getActiveKitIndex(): number | null {
    return null;
  }

  /**
   * Prepare shared template context fields common to every Disjunctus Item sheet.
   */
  protected prepareBaseContext(): Record<string, unknown> {
    const isFine = (this.item.system as { fine?: unknown }).fine === true;
    return {
      item: this.item,
      type: this.item.type,
      prettyType: this.prettyType,
      system: this.item.system,
      titleClass: isFine ? "borderless-title item-fine" : "borderless-title",
      hasCustomImage: !isDefaultDocumentImage(this.item.img),
      isGM: game.user?.isGM === true,
      editable: this.isEditable,
    };
  }

  /**
   * Resolve a single raw UUID or name reference to its linked Item view model.
   */
  protected async resolveSingleLink(
    rawVal: unknown,
    fallbackTypes?: readonly string[],
  ): Promise<ResolvedSingleLink | null> {
    const raw = typeof rawVal === "string" ? rawVal.trim() : "";
    if (!raw) return null;
    const doc = await resolveWorldItem(raw, fallbackTypes);
    return {
      raw,
      name: doc?.name ?? raw,
      summary: doc && typeof doc.system.summary === "string" ? doc.system.summary : "",
      uuid: doc ? doc.uuid : null,
    };
  }

  /**
   * Resolve an array of string UUIDs/names into linked Item chip view models.
   */
  protected async resolveChipList(rawList: readonly string[]): Promise<LinkedItemChip[]> {
    const chips: LinkedItemChip[] = [];
    for (let i = 0; i < rawList.length; i++) {
      const link = await this.resolveSingleLink(rawList[i]);
      if (!link) continue;
      chips.push({ index: i, ...link });
    }
    return chips;
  }

  /**
   * Resolve an array of `{ item, fine }` (or legacy string) starting item entries into chips.
   */
  protected async resolveStartingItemChips(
    rawList: ReadonlyArray<string | StartingItemEntry>,
  ): Promise<LinkedItemChip[]> {
    const chips: LinkedItemChip[] = [];
    for (let i = 0; i < rawList.length; i++) {
      const entry = rawList[i];
      if (!entry) continue;
      const itemRef = typeof entry === "string" ? entry : entry.item;
      const fine = typeof entry !== "string" && entry.fine;
      const link = await this.resolveSingleLink(itemRef, ["gear", "skill"]);
      if (!link) continue;
      chips.push({ index: i, ...link, fine });
    }
    return chips;
  }

  /**
   * Toggle the `fine` boolean flag on `system.startingItems[index]`.
   */
  protected async toggleStartingItemFineAt(index: number): Promise<void> {
    const current =
      this.item.type === "class"
        ? getClassSystem(this.item).startingItems
        : getHeritageSystem(this.item).startingItems;
    const next = updateArrayEntry(current, index, (entry) => ({ ...entry, fine: !entry.fine }));
    if (next) await this.item.update({ "system.startingItems": next });
  }

  /**
   * Remove an entry at `index` from array field `system[field]`.
   */
  protected async removeLinkedItemAt(field: string, index: number): Promise<void> {
    const raw = this.item.system[field];
    const current: readonly unknown[] = Array.isArray(raw) ? raw : [];
    const next = removeArrayEntry(current, index);
    if (next) await this.item.update({ [`system.${field}`]: next });
  }

  override _onChangeForm(formConfig: unknown, event: Event): void {
    const target = event.target;
    if (target instanceof HTMLElement && !target.getAttribute("name") && target.dataset.action) {
      return;
    }
    super._onChangeForm(formConfig, event);
  }

  override async _onRender(
    context: Record<string, unknown>,
    options: Record<string, unknown>,
  ): Promise<void> {
    await super._onRender(context, options);
    injectHeaderImageControl(this.element, this.item, this.isEditable);
    bindInlineClickEdits(this.element, this.isEditable);
    bindInlineHtmlRows(this.element, this.isEditable);
  }

  override async _onDrop(event: DragEvent): Promise<unknown> {
    const editor =
      foundry.applications.ux.TextEditor.implementation ?? foundry.applications.ux.TextEditor;
    const data = editor.getDragEventData(event);
    if (data?.type === "Folder") {
      if (!this.isEditable) return null;
      const folder = await resolveDroppedFolder(data);
      if (!folder) return null;
      if (folder.type === "Actor") {
        const droppedActors = collectDocumentsInFolderTree(
          folder.id,
          game.folders.contents,
          game.actors.contents,
        );
        for (const actor of droppedActors) {
          await this._onDropDocument?.(event, actor);
        }
        return droppedActors;
      }
      if (folder.type === "Item") {
        const droppedItems = collectDocumentsInFolderTree(
          folder.id,
          game.folders.contents,
          game.items.contents,
        );
        for (const item of droppedItems) {
          await this._onDropDocument?.(event, item);
        }
        return droppedItems;
      }
      return null;
    }
    return super._onDrop?.(event);
  }

  override _processFormData(
    event: Event | null,
    form: HTMLFormElement,
    formData: foundry.applications.ux.FormDataExtended,
  ): Record<string, unknown> {
    const expanded = super._processFormData(event, form, formData);
    return transformItemSubmitData(expanded, this.item, this.getActiveKitIndex());
  }

  /**
   * Open the sheet for a linked Item chip/slot referenced by `target.dataset.uuid`.
   */
  async _onOpenLinkedItem(_event: Event, target: HTMLElement): Promise<void> {
    const uuid = target.dataset.uuid;
    if (!uuid) return;
    const doc = await fromUuid(uuid);
    doc?.sheet?.render(true);
  }
}
