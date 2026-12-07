import type { DisjunctusActor } from "../documents/actor.js";
import { getWorldBooleanSetting } from "../logging/settings.js";
import { CLOCK_STYLE_CONFIG } from "../logic/clocks.js";
import { collectDocumentsInFolderTree } from "../logic/folders.js";
import {
  bindAutoSizeInputs,
  bindGmOfflineSelectGuards,
  bindInlineClickEdits,
  bindInteractiveClockClicks,
  deleteLinkedClockFromTarget,
  injectHeaderImageControl,
  openLinkedClockFromTarget,
  resolveDroppedFolder,
  unlinkLinkedClockFromTarget,
} from "./sheet-helpers.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

/**
 * Canonical Handlebars partial template map loaded on Foundry `init`.
 */
export const DISJUNCTUS_PARTIAL_TEMPLATES = {
  "disjunctus-clock-graphic": "systems/disjunctus/templates/partials/clock-graphic.hbs",
  "disjunctus-sheet-tabs": "systems/disjunctus/templates/partials/sheet-tabs.hbs",
  "disjunctus-clock-list": "systems/disjunctus/templates/partials/clock-list.hbs",
  "disjunctus-upgrade-card": "systems/disjunctus/templates/partials/upgrade-card.hbs",
  "disjunctus-relation-row": "systems/disjunctus/templates/partials/relation-row.hbs",
  "disjunctus-zone-tracks": "systems/disjunctus/templates/partials/zone-tracks.hbs",
  "disjunctus-rich-text": "systems/disjunctus/templates/partials/rich-text.hbs",
  "disjunctus-inline-edit": "systems/disjunctus/templates/partials/inline-edit.hbs",
} as const;

/**
 * Options controlling shared post-render enhancements in `bindCommonEnhancements`.
 */
export interface CommonSheetEnhancementsOptions {
  readonly bindInlineEdits?: boolean;
  readonly formatInlineDisplay?: (rawValue: string, container: HTMLElement) => string;
  readonly bindItemContextMenu?: boolean;
  readonly bindGmOfflineSelects?: boolean;
}

/**
 * Shared base class for interactive Disjunctus `ActorSheetV2` sheets
 * (`CharacterSheet`, `ContactSheet`, `FactionSheet`, `ZoneSheet`, `CrewSheet`).
 *
 * Centralizes common `DEFAULT_OPTIONS` (`classes`, `window`, `form`, shared actions),
 * unnamed control `_onChangeForm` guarding, clock style context helpers, post-render
 * enhancement wiring, and linked Actor / Item / Clock action handlers.
 */
export abstract class BaseDisjunctusActorSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    classes: ["disjunctus", "sheet"],
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      openActor: BaseDisjunctusActorSheet.prototype._onOpenActor,
      openItem: BaseDisjunctusActorSheet.prototype._onOpenItem,
      deleteItem: BaseDisjunctusActorSheet.prototype._onDeleteItem,
      openLinkedClock: BaseDisjunctusActorSheet.prototype._onOpenLinkedClock,
      unlinkClock: BaseDisjunctusActorSheet.prototype._onUnlinkClock,
      deleteLinkedClock: BaseDisjunctusActorSheet.prototype._onDeleteLinkedClock,
    },
  };

  /**
   * Typed accessor for this sheet's underlying `DisjunctusActor` document.
   */
  get disjunctusActor(): DisjunctusActor {
    return this.actor as unknown as DisjunctusActor;
  }

  /**
   * Return shared SVG clock sizing dimensions and world creation permission state
   * consumed by the `disjunctus-clock-list` and `disjunctus-clock-graphic` partials.
   */
  protected prepareClockStyleContext(): {
    readonly canCreateClock: boolean;
    readonly viewBoxSize: number;
    readonly center: number;
    readonly radius: number;
    readonly previewSize: number;
  } {
    const isGM = game.user?.isGM === true;
    return {
      canCreateClock: this.isEditable && (isGM || !getWorldBooleanSetting("restrictPlayerClocks")),
      viewBoxSize: CLOCK_STYLE_CONFIG.viewBoxSize,
      center: CLOCK_STYLE_CONFIG.center,
      radius: CLOCK_STYLE_CONFIG.radius,
      previewSize: CLOCK_STYLE_CONFIG.listPreviewSize,
    };
  }

  /**
   * Bind right-click (`contextmenu`) handlers on embedded `[data-item-id]` elements
   * to open that embedded Item's sheet cleanly without duplicate listener registration.
   */
  protected bindItemContextMenus(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>("[data-item-id]").forEach((el) => {
      if (el.closest("[data-zone-upgrade-id]")) return;
      if (el.dataset.itemContextBound === "true") return;
      el.dataset.itemContextBound = "true";
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        const itemId = el.dataset.itemId;
        if (itemId) this.actor.items.get(itemId)?.sheet?.render(true);
      });
    });
  }

  /**
   * Apply common idempotent post-render behaviors (auto-sized inline inputs,
   * click-to-edit displays, embedded item context menus, interactive clock clicks,
   * and `.gm-offline` `<select>` guards) onto the rendered sheet root.
   */
  protected bindCommonEnhancements(
    root: HTMLElement,
    options?: CommonSheetEnhancementsOptions,
  ): void {
    injectHeaderImageControl(this.element, this.actor, this.isEditable);
    bindAutoSizeInputs(root, this.isEditable);
    if (options?.bindInlineEdits !== false) {
      bindInlineClickEdits(root, this.isEditable, options?.formatInlineDisplay);
    }
    if (options?.bindItemContextMenu) {
      this.bindItemContextMenus(root);
    }

    if (!this.isEditable) return;

    bindInteractiveClockClicks(root);
    if (options?.bindGmOfflineSelects) {
      bindGmOfflineSelectGuards(root);
    }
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
          await this._onDropActor(event, actor);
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
          await this._onDropItem(event, item);
        }
        return droppedItems;
      }
      return null;
    }
    return super._onDrop(event);
  }

  override _onChangeForm(formConfig: unknown, event: Event): void {
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (!target.getAttribute("name") || target.dataset.noFormSubmit === "true")
    ) {
      return;
    }
    super._onChangeForm(formConfig, event);
  }

  async _onOpenActor(_event: Event, target: HTMLElement): Promise<void> {
    const uuid =
      target.dataset.uuid ??
      target.closest<HTMLElement>("[data-actor-uuid]")?.dataset.actorUuid ??
      target.closest<HTMLElement>("[data-contact-uuid]")?.dataset.contactUuid ??
      target.closest<HTMLElement>("[data-zone-uuid]")?.dataset.zoneUuid;
    if (!uuid) return;
    const doc = await fromUuid(uuid);
    doc?.sheet?.render(true);
  }

  async _onOpenItem(_event: Event, target: HTMLElement): Promise<void> {
    const itemId = target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    this.actor.items.get(itemId ?? "")?.sheet?.render(true);
  }

  async _onDeleteItem(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const itemId = target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    if (itemId) await this.actor.deleteEmbeddedDocuments("Item", [itemId]);
  }

  async _onOpenLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    await openLinkedClockFromTarget(target);
  }

  async _onUnlinkClock(_event: Event, target: HTMLElement): Promise<void> {
    await unlinkLinkedClockFromTarget(this.disjunctusActor, target);
  }

  async _onDeleteLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    await deleteLinkedClockFromTarget(this.disjunctusActor, target);
  }
}
