import type { DisjunctusActor } from "../documents/actor.js";
import {
  applyEventOption,
  dismissPendingEvent,
  rollCrewEventDecider,
} from "../documents/events.js";
import { getGmPendingEvents } from "../logging/settings.js";
import {
  describeEventReward,
  type EventInputField,
  type PendingEvent,
} from "../logic/events.js";
import { escapeHtml } from "../logic/text.js";
import { getCharacterSystem, getCrewSystem } from "../types/system.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export type EventWindowTarget = DisjunctusActor | "gm";

export interface EventWindowOptions extends Record<string, unknown> {
  readonly target?: EventWindowTarget;
  readonly selectedEventId?: string;
}

interface EventInputView {
  readonly name: string;
  readonly label: string;
  readonly isSelect: boolean;
  readonly isCombobox: boolean;
  readonly isText: boolean;
  readonly isTextarea: boolean;
  readonly defaultValue: string;
  readonly placeholder: string;
  readonly rows: number;
  readonly required: boolean;
  readonly customInitiallyVisible: boolean;
  readonly options: ReadonlyArray<{
    readonly value: string;
    readonly label: string;
    readonly selected: boolean;
  }>;
}

interface BonusGrantView {
  readonly label: string;
  readonly detailHtml: string;
}

interface EventOptionView {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly descriptionHtml: string;
  readonly badge: string;
  readonly isRare: boolean;
  readonly isMythic: boolean;
  readonly toneClass: string;
  readonly buttonLabel: string;
  readonly bonusItems: readonly string[];
  readonly disabled: boolean;
  readonly disabledReason: string;
  readonly rewardSummaries: readonly string[];
  readonly inputs: readonly EventInputView[];
}

function toEventInputView(field: EventInputField): EventInputView {
  const defaultValue = field.defaultValue ?? "";
  if (field.kind === "select") {
    const picked = defaultValue || field.options[0]?.value || "";
    return {
      name: field.name,
      label: field.label,
      isSelect: true,
      isCombobox: false,
      isText: false,
      isTextarea: false,
      defaultValue: picked,
      placeholder: "",
      rows: 2,
      required: false,
      customInitiallyVisible: false,
      options: field.options.map((o) => ({
        value: o.value,
        label: o.label,
        selected: o.value === picked,
      })),
    };
  }
  if (field.kind === "combobox") {
    const useCustom = field.options.length === 0;
    const picked = useCustom ? "__custom__" : defaultValue || field.options[0]!.value;
    return {
      name: field.name,
      label: field.label,
      isSelect: false,
      isCombobox: true,
      isText: false,
      isTextarea: false,
      defaultValue: picked,
      placeholder: field.placeholder ?? "Enter custom value...",
      rows: 2,
      required: true,
      customInitiallyVisible: useCustom,
      options: field.options.map((o) => ({
        value: o.value,
        label: o.label,
        selected: !useCustom && o.value === picked,
      })),
    };
  }
  return {
    name: field.name,
    label: field.label,
    isSelect: false,
    isCombobox: false,
    isText: field.kind === "text",
    isTextarea: field.kind === "textarea",
    defaultValue,
    placeholder: field.placeholder ?? "",
    rows: field.kind === "textarea" ? (field.rows ?? 3) : 2,
    required: field.required === true,
    customInitiallyVisible: false,
    options: [],
  };
}

async function formatEventHtml(raw: string, relativeTo?: Actor): Promise<string> {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/<[a-z][\s\S]*>/i.test(trimmed)) {
    return foundry.applications.ux.TextEditor.enrichHTML(trimmed, {
      secrets: false,
      ...(relativeTo ? { relativeTo } : {}),
    });
  }
  return escapeHtml(trimmed).replace(/\r?\n/g, "<br/>");
}

/**
 * Floating modal/window presenting queued Level-Up draws, Clock completion events,
 * and GM ad-hoc Events for a Character, Crew, or the GM inbox.
 */
export class EventWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static readonly #openWindows = new Map<string, EventWindow>();

  readonly #target: EventWindowTarget;
  #selectedEventId: string;

  static DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    classes: ["disjunctus", "event-window"],
    position: { width: 760, height: "auto" },
    window: { resizable: true, title: "Pending Events" },
    actions: {
      selectEventTab: EventWindow.prototype._onSelectEventTab,
      rollDecider: EventWindow.prototype._onRollDecider,
      selectOption: EventWindow.prototype._onSelectOption,
      dismissEvent: EventWindow.prototype._onDismissEvent,
    },
  };

  static override PARTS = {
    main: {
      template: "systems/disjunctus/templates/event-window.hbs",
    },
  };

  constructor(options: EventWindowOptions = {}) {
    const target: EventWindowTarget = options.target ?? "gm";
    const idKey = EventWindow.#getTargetKey(target);
    super({
      ...options,
      id: `disjunctus-events-${idKey.replace(/[^a-zA-Z0-9_-]/g, "-")}`,
      window: {
        resizable: true,
        title:
          target === "gm"
            ? "GM Pending Events"
            : `Pending Events: ${target.name}`,
      },
    });
    this.#target = target;
    this.#selectedEventId = options.selectedEventId ?? "";
    EventWindow.#openWindows.set(idKey, this);
  }

  static #getTargetKey(target: EventWindowTarget): string {
    return target === "gm" ? "gm" : `actor:${target.uuid || target.id}`;
  }

  /**
   * Open (or focus and refresh) the `EventWindow` for a Character or Crew Actor.
   *
   * @param actor - Character or Crew Actor holding pending events.
   * @param eventId - Optional event ID to focus immediately.
   * @returns Rendered `EventWindow` instance.
   */
  static async openForActor(actor: DisjunctusActor, eventId?: string): Promise<EventWindow> {
    const key = EventWindow.#getTargetKey(actor);
    const existing = EventWindow.#openWindows.get(key);
    if (existing && existing.rendered) {
      if (eventId) existing.#selectedEventId = eventId;
      await existing.render(true);
      existing.bringToTop?.();
      return existing;
    }
    const win = new EventWindow({
      target: actor,
      ...(eventId ? { selectedEventId: eventId } : {}),
    });
    await win.render(true);
    return win;
  }

  /**
   * Open (or focus and refresh) the GM Pending Events inbox window.
   *
   * @param eventId - Optional event ID to focus immediately.
   * @returns Rendered `EventWindow` instance.
   */
  static async openForGm(eventId?: string): Promise<EventWindow> {
    const key = EventWindow.#getTargetKey("gm");
    const existing = EventWindow.#openWindows.get(key);
    if (existing && existing.rendered) {
      if (eventId) existing.#selectedEventId = eventId;
      await existing.render(true);
      existing.bringToTop?.();
      return existing;
    }
    const win = new EventWindow({
      target: "gm",
      ...(eventId ? { selectedEventId: eventId } : {}),
    });
    await win.render(true);
    return win;
  }

  /**
   * Re-render an open `EventWindow` if one exists for `target`.
   *
   * @param target - Actor or `"gm"`.
   */
  static refreshIfOpen(target: EventWindowTarget): void {
    const existing = EventWindow.#openWindows.get(EventWindow.#getTargetKey(target));
    if (existing && existing.rendered) {
      void existing.render();
    }
  }

  #readEvents(): readonly PendingEvent[] {
    if (this.#target === "gm") return getGmPendingEvents();
    if (this.#target.type === "crew") return getCrewSystem(this.#target).pendingEvents;
    return getCharacterSystem(this.#target).pendingEvents;
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const events = this.#readEvents();
    const activeEvent =
      events.find((e) => e.id === this.#selectedEventId) ?? events[0] ?? null;
    if (activeEvent) {
      this.#selectedEventId = activeEvent.id;
    }

    const isGmTarget = this.#target === "gm";
    const isCrewEvent = !isGmTarget && this.#target.type === "crew";
    const canAct = isGmTarget ? game.user?.isGM === true : this.#target.isOwner === true;
    const canDismiss = game.user?.isGM === true || (canAct && activeEvent?.dismissible !== false);

    const eventTabs = events.map((ev) => ({
      id: ev.id,
      title: ev.title,
      active: activeEvent?.id === ev.id,
    }));

    const relativeActor = isGmTarget ? undefined : this.#target;
    const activeEventDescriptionHtml = activeEvent?.description
      ? await formatEventHtml(activeEvent.description, relativeActor)
      : "";

    const bonusGrants: BonusGrantView[] = await Promise.all(
      (activeEvent?.bonusGrants ?? []).map(async (r) => {
        const rawDetail =
          r.kind === "unlockEnhancement"
            ? r.enhancementEffect
            : r.kind === "addAbility" || r.kind === "addSkill"
              ? r.summary ?? ""
              : "";
        return {
          label: describeEventReward(r),
          detailHtml: rawDetail ? await formatEventHtml(rawDetail, relativeActor) : "",
        };
      }),
    );

    const rawOptions = activeEvent?.options ?? [];
    const isSingleGrant = rawOptions.length === 1 && !rawOptions[0]?.disabled;

    const options: EventOptionView[] = await Promise.all(
      rawOptions.map(async (opt) => {
        const inputFields: EventInputField[] = [...(opt.inputs ?? [])];
        const bonusSet = new Set(opt.bonusItems ?? []);
        const rewardSummaries: string[] = [];
        for (const reward of opt.rewards) {
          if (
            reward.kind === "chooseFirstActionPip" &&
            !inputFields.some((f) => f.name === "actionKey")
          ) {
            inputFields.push({
              kind: "select",
              name: "actionKey",
              label: `Choose ${reward.attributeLabel} Action`,
              options: reward.candidates.map((c) => ({ value: c.action, label: c.label })),
              defaultValue: reward.candidates[0]?.action ?? "",
            });
          }
          const summary = describeEventReward(reward);
          if (bonusSet.has(summary)) continue;
          if (reward.kind === "customText" && summary === opt.description.trim()) continue;
          if (
            reward.kind === "addAbility" ||
            reward.kind === "unlockEnhancement" ||
            reward.kind === "addSkill" ||
            reward.kind === "noop" ||
            reward.kind === "takeTrauma" ||
            reward.kind === "rexTenet" ||
            reward.kind === "actualize" ||
            reward.kind === "selectUpgradeOption" ||
            reward.kind === "unlockUpgradeImprovement" ||
            reward.kind === "applyClassSetup" ||
            reward.kind === "applyHeritageSetup"
          ) {
            continue;
          }
          rewardSummaries.push(summary);
        }

        const toneClass =
          opt.tone === "muted"
            ? "event-card--muted"
            : opt.tone === "danger"
              ? "event-card--danger"
              : "";

        return {
          id: opt.id,
          title: opt.title,
          subtitle: opt.subtitle ?? "",
          descriptionHtml: await formatEventHtml(opt.description, relativeActor),
          badge: opt.badge ?? "",
          isRare: opt.highlightRarity === "rare",
          isMythic: opt.highlightRarity === "mythic",
          toneClass,
          buttonLabel: opt.buttonLabel || (isSingleGrant ? "Accept" : "Choose"),
          bonusItems: opt.bonusItems ?? [],
          disabled: opt.disabled === true,
          disabledReason: opt.disabledReason ?? "",
          rewardSummaries,
          inputs: inputFields.map(toEventInputView),
        };
      }),
    );

    const tone = activeEvent?.tone ?? "reward";
    const layout = activeEvent?.layout ?? "cards";

    return {
      targetName: isGmTarget ? "GM Event Inbox" : this.#target.name,
      isGmTarget,
      isCrewEvent,
      canAct,
      canDismiss,
      hasEvents: events.length > 0,
      hasMultipleEvents: events.length > 1,
      eventTabs,
      activeEvent,
      activeEventDescriptionHtml,
      toneClass: `event-tone-${tone}`,
      layoutClass: `event-layout-${layout}`,
      hasBonusGrants: bonusGrants.length > 0,
      bonusGrants,
      options,
      isSingleGrant,
      hasDecider: Boolean(activeEvent?.deciderName),
      deciderName: activeEvent?.deciderName ?? "",
    };
  }

  override async _onRender(
    context: Record<string, unknown>,
    options: Record<string, unknown>,
  ): Promise<void> {
    await super._onRender(context, options);
    this.element.querySelectorAll<HTMLElement>(".event-combobox-wrap").forEach((wrap) => {
      if (wrap.dataset.bound === "true") return;
      wrap.dataset.bound = "true";
      const sel = wrap.querySelector<HTMLSelectElement>(".event-combobox-select");
      const custom = wrap.querySelector<HTMLInputElement>(".event-combobox-custom");
      if (!sel || !custom) return;
      sel.addEventListener("change", () => {
        const isCustom = sel.value === "__custom__";
        custom.hidden = !isCustom;
        if (isCustom) custom.focus();
      });
    });
  }

  async _onSelectEventTab(_event: Event, target: HTMLElement): Promise<void> {
    const id = target.dataset.eventId ?? "";
    if (!id) return;
    this.#selectedEventId = id;
    await this.render();
  }

  async _onRollDecider(): Promise<void> {
    if (this.#target === "gm" || this.#target.type !== "crew") return;
    const activeEvent = this.#readEvents().find((e) => e.id === this.#selectedEventId);
    if (!activeEvent) return;
    await rollCrewEventDecider(this.#target, activeEvent.id);
    await this.render();
  }

  async _onSelectOption(_event: Event, target: HTMLElement): Promise<void> {
    const optionId = target.dataset.optionId ?? "";
    const activeEvent = this.#readEvents().find((e) => e.id === this.#selectedEventId);
    if (!optionId || !activeEvent) return;

    const card = target.closest<HTMLElement>(".event-card");
    const inputValues: Record<string, string> = {};

    if (card) {
      for (const wrap of Array.from(card.querySelectorAll<HTMLElement>(".event-combobox-wrap"))) {
        const name = wrap.dataset.inputName ?? "";
        if (!name) continue;
        const sel = wrap.querySelector<HTMLSelectElement>(".event-combobox-select");
        const custom = wrap.querySelector<HTMLInputElement>(".event-combobox-custom");
        const val =
          sel?.value === "__custom__" ? (custom?.value.trim() ?? "") : (sel?.value.trim() ?? "");
        if (!val) {
          ui.notifications.warn("Please enter or choose a value before confirming.");
          return;
        }
        inputValues[name] = val;
      }

      for (const el of Array.from(
        card.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
          "[data-card-input-name]",
        ),
      )) {
        const name = el.dataset.cardInputName ?? "";
        if (!name) continue;
        const val = el.value.trim();
        if (el.dataset.required === "true" && !val) {
          ui.notifications.warn("Please fill in the required field before confirming.");
          return;
        }
        inputValues[name] = val;
      }
    }

    const applied = await applyEventOption(
      this.#target,
      activeEvent.id,
      optionId,
      inputValues,
    );
    if (!applied) return;

    const remaining = this.#readEvents();
    if (remaining.length === 0) {
      await this.close();
      return;
    }
    this.#selectedEventId = remaining[0]!.id;
    await this.render();
  }

  async _onDismissEvent(): Promise<void> {
    const activeEvent = this.#readEvents().find((e) => e.id === this.#selectedEventId);
    if (!activeEvent) return;
    await dismissPendingEvent(this.#target, activeEvent.id);
    const remaining = this.#readEvents();
    if (remaining.length === 0) {
      await this.close();
      return;
    }
    this.#selectedEventId = remaining[0]!.id;
    await this.render();
  }
}
