import { CLOCK_CATEGORY_META } from "../data/constants.js";
import { advanceWorldClock } from "../documents/clock.js";
import { CLOCK_STYLE_CONFIG, toClockViewData } from "../logic/clocks.js";
import { describeEventReward } from "../logic/events.js";
import { transformClockSubmitData } from "../logic/sheet-submit.js";
import { getClockSystem } from "../types/system.js";
import { openEventBuilderDialog } from "./event-dialogs.js";
import { enrichRichTextField } from "./sheet-helpers.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

/**
 * Standalone sheet for editing a `clock` Actor (`name`, `category`, `description`, `value`, `max`, `count`, `type`).
 * Left-click on the clock graphic increments it; right-click decrements it.
 */
export class ClockSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  #setupOpen = true;

  static DEFAULT_OPTIONS = {
    classes: ["disjunctus", "sheet", "clock"],
    position: { width: 450, height: 440 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      toggleSetup: ClockSheet.prototype._onToggleSetup,
      editCompletionEvent: ClockSheet.prototype._onEditCompletionEvent,
      clearCompletionEvent: ClockSheet.prototype._onClearCompletionEvent,
    },
  };

  static override PARTS = {
    sheet: {
      template: "systems/disjunctus/templates/clock-sheet.hbs",
    },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const view = toClockViewData(this.actor);
    const categories = Object.values(CLOCK_CATEGORY_META);
    const sys = getClockSystem(this.actor);
    const isGM = game.user?.isGM === true;
    const descriptionField = await enrichRichTextField(sys.description, this.actor, this.isEditable);

    // Strictly withhold completionEvent metadata from non-GM users until completion.
    const gmCompletionContext =
      isGM && sys.completionEvent
        ? {
            hasCompletionEvent: true,
            completionEventTitle: sys.completionEvent.title,
            completionEventOptionCount: sys.completionEvent.options.length,
            completionEventPreview: sys.completionEvent.dynamicCategoryDraw
              ? `Draw ${sys.completionEvent.dynamicCategoryDraw.count} from ${sys.completionEvent.dynamicCategoryDraw.category}`
              : sys.completionEvent.options
                  .map((o) =>
                    o.rewards.length > 0
                      ? `${o.title}: ${o.rewards.map(describeEventReward).join(", ")}`
                      : o.title,
                  )
                  .join(" | "),
            completionTriggered: sys.completionTriggered,
          }
        : isGM
          ? {
              hasCompletionEvent: false,
              completionEventTitle: "",
              completionEventOptionCount: 0,
              completionEventPreview: "",
              completionTriggered: sys.completionTriggered,
            }
          : {};

    return {
      actor: this.actor,
      system: sys,
      isGM,
      ...gmCompletionContext,
      descriptionField,
      isTrack: view.isTrack,
      totalMax: view.totalMax,
      subClocks: view.subClocks,
      category: view.category,
      categoryLabel: view.categoryLabel,
      missionCategories: categories
        .filter((c) => c.group === "Mission")
        .map((c) => ({ ...c, selected: c.key === view.category })),
      generalCategories: categories
        .filter((c) => c.group !== "Mission")
        .map((c) => ({ ...c, selected: c.key === view.category })),
      setupOpen: this.isEditable && this.#setupOpen,
      viewBoxSize: CLOCK_STYLE_CONFIG.viewBoxSize,
      center: CLOCK_STYLE_CONFIG.center,
      radius: CLOCK_STYLE_CONFIG.radius,
      previewSize: CLOCK_STYLE_CONFIG.sheetPreviewSize,
      editable: this.isEditable,
    };
  }

  override async _onRender(
    context: Record<string, unknown>,
    options: Record<string, unknown>,
  ): Promise<void> {
    await super._onRender(context, options);
    if (!this.isEditable) return;

    const visuals = this.element.querySelector<HTMLElement>(".clock-visuals");
    if (visuals) {
      visuals.addEventListener("click", () => void advanceWorldClock(this.actor, 1));
      visuals.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        void advanceWorldClock(this.actor, -1);
      });
    }
  }

  override _processFormData(
    event: Event | null,
    form: HTMLFormElement,
    formData: foundry.applications.ux.FormDataExtended,
  ): Record<string, unknown> {
    const expanded = super._processFormData(event, form, formData);
    return transformClockSubmitData(expanded, this.actor.system);
  }

  async _onToggleSetup(): Promise<void> {
    if (!this.isEditable) return;
    this.#setupOpen = !this.#setupOpen;
    await this.render();
  }

  async _onEditCompletionEvent(): Promise<void> {
    if (game.user?.isGM !== true) return;
    const current = getClockSystem(this.actor).completionEvent;
    const blueprint = await openEventBuilderDialog({
      dialogTitle: `On Completion Event: ${this.actor.name}`,
      submitLabel: "Save Event",
      initialBlueprint: current,
    });
    if (!blueprint) return;
    await this.actor.update({
      "system.completionEvent": blueprint,
      "system.completionTriggered": false,
    });
  }

  async _onClearCompletionEvent(): Promise<void> {
    if (game.user?.isGM !== true) return;
    await this.actor.update({
      "system.completionEvent": null,
      "system.completionTriggered": false,
    });
  }
}
