import { matchesActorRef } from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import {
  applyEventOptions,
  assignCrewEventDecider,
  dismissPendingEvent,
  rollCrewEventDecider,
  type EventOptionSelection,
} from "../documents/events.js";
import { getGmPendingEvents } from "../logging/settings.js";
import { filterForcePipActionsForAttribute } from "../logic/event-builders.js";
import {
  describeEventReward,
  type EventInputField,
  type EventOption,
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
  readonly filterByPrefixInput: string;
  readonly emptyOptionLabel: string;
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
  readonly alwaysSelected: boolean;
  readonly isSelected: boolean;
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
      filterByPrefixInput: field.filterByPrefixInput ?? "",
      emptyOptionLabel: field.emptyOptionLabel ?? "None",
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
      filterByPrefixInput: "",
      emptyOptionLabel: "",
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
    filterByPrefixInput: "",
    emptyOptionLabel: "",
    options: [],
  };
}

async function formatEventHtml(raw: string, relativeTo?: Actor): Promise<string> {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/<[a-z][\s\S]*>/i.test(trimmed)) {
    const editor =
      foundry.applications.ux.TextEditor.implementation ?? foundry.applications.ux.TextEditor;
    return editor.enrichHTML(trimmed, {
      secrets: false,
      ...(relativeTo ? { relativeTo } : {}),
    });
  }
  return escapeHtml(trimmed).replace(/\r?\n/g, "<br/>");
}

const FULL_SELECT_OPTIONS = new WeakMap<
  HTMLSelectElement,
  ReadonlyArray<{ readonly value: string; readonly label: string }>
>();

/**
 * Floating modal/window presenting queued Level-Up draws, Clock completion events,
 * and GM ad-hoc Events for a Character, Crew, or the GM inbox.
 */
export class EventWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static readonly #openWindows = new Map<string, EventWindow>();

  readonly #target: EventWindowTarget;
  readonly #selectedOptionIds = new Map<string, Set<string>>();
  #selectedEventId: string;

  static DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    classes: ["disjunctus", "event-window"],
    position: { width: 760, height: "auto" },
    window: { resizable: true, title: "Pending Events" },
    actions: {
      selectEventTab: EventWindow.prototype._onSelectEventTab,
      rollDecider: EventWindow.prototype._onRollDecider,
      assignDecider: EventWindow.prototype._onAssignDecider,
      selectOption: EventWindow.prototype._onSelectOption,
      toggleOptionSelection: EventWindow.prototype._onToggleOptionSelection,
      confirmMultiSelection: EventWindow.prototype._onConfirmMultiSelection,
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

    const isGM = game.user?.isGM === true;
    const isGmTarget = this.#target === "gm";
    const isCrewEvent = !isGmTarget && this.#target.type === "crew";
    const crewRefTarget = isCrewEvent ? (this.#target as DisjunctusActor) : null;
    const crewMembers =
      crewRefTarget && typeof game !== "undefined" && Array.isArray(game.actors?.contents)
        ? game.actors.contents
            .filter(
              (a) =>
                a.type === "character" &&
                matchesActorRef(getCharacterSystem(a).crewUuid, crewRefTarget),
            )
            .map((a) => ({
              uuid: a.uuid,
              name: a.name,
              selected: activeEvent?.deciderActorUuid
                ? matchesActorRef(activeEvent.deciderActorUuid, a)
                : false,
            }))
        : [];
    const canAct =
      isGmTarget || activeEvent?.gmOnly === true ? isGM : this.#target.isOwner === true;
    const canDismiss = isGM || (canAct && activeEvent?.dismissible !== false);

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
            : r.kind === "addAbility" || r.kind === "addSkill" || r.kind === "addGear"
              ? r.summary ?? ""
              : "";
        return {
          label: describeEventReward(r),
          detailHtml: rawDetail ? await formatEventHtml(rawDetail, relativeActor) : "",
        };
      }),
    );

    const rawList = activeEvent?.options ?? [];
    const hasNativeAlwaysSelected = rawList.some((o) => o.alwaysSelected === true);
    const synthesizedBonusOption: EventOption | null =
      activeEvent && !hasNativeAlwaysSelected && (activeEvent.bonusGrants?.length ?? 0) > 0
        ? {
            id: "__bonus_grant__",
            title: "Bonus Grant",
            subtitle: "Included automatically",
            badge: "Always Included",
            alwaysSelected: true,
            description: bonusGrants
              .map((b) =>
                b.detailHtml
                  ? `<p><strong>${escapeHtml(b.label)}</strong></p>${b.detailHtml}`
                  : `<p><strong>${escapeHtml(b.label)}</strong></p>`,
              )
              .join(""),
            rewards: [],
          }
        : null;

    const orderedRawOptions: EventOption[] = [
      ...(synthesizedBonusOption ? [synthesizedBonusOption] : []),
      ...rawList.filter((o) => o.alwaysSelected === true),
      ...rawList.filter((o) => o.alwaysSelected !== true),
    ];

    const selectableEnabled = orderedRawOptions.filter((o) => !o.alwaysSelected && !o.disabled);
    const effectivePickCount =
      activeEvent && selectableEnabled.length > 0
        ? Math.min(Math.max(1, activeEvent.pickCount ?? 1), selectableEnabled.length)
        : 0;
    const isMultiSelect = effectivePickCount > 1;
    const activeSelections = activeEvent
      ? (this.#selectedOptionIds.get(activeEvent.id) ?? new Set<string>())
      : new Set<string>();
    const hasAlwaysSelected = orderedRawOptions.some((o) => o.alwaysSelected === true && !o.disabled);
    const isSingleGrant =
      orderedRawOptions.length === 1 && !orderedRawOptions[0]?.disabled;

    const options: EventOptionView[] = await Promise.all(
      orderedRawOptions.map(async (opt) => {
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
            reward.kind === "chooseAbilityEnhancement" ||
            reward.kind === "addSkill" ||
            reward.kind === "addGear" ||
            reward.kind === "noop" ||
            reward.kind === "takeTrauma" ||
            reward.kind === "rexTenet" ||
            reward.kind === "actualize" ||
            reward.kind === "unlockUpgrade" ||
            reward.kind === "selectUpgradeOption" ||
            reward.kind === "unlockUpgradeImprovement" ||
            reward.kind === "addCrewMembersStash" ||
            reward.kind === "addCrewMembersXp" ||
            (reward.kind === "addXp" && opt.rewards.length === 1 && opt.title.includes("XP")) ||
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
        const alwaysSelected = opt.alwaysSelected === true;
        const isSelected = alwaysSelected || (isMultiSelect && activeSelections.has(opt.id));

        return {
          id: opt.id,
          title: opt.title,
          subtitle: opt.subtitle ?? "",
          descriptionHtml: await formatEventHtml(opt.description, relativeActor),
          badge: opt.badge ?? (alwaysSelected ? "Always Included" : ""),
          isRare: opt.highlightRarity === "rare",
          isMythic: opt.highlightRarity === "mythic",
          alwaysSelected,
          isSelected,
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
    const selectedCount = selectableEnabled.filter((o) => activeSelections.has(o.id)).length;
    const acceptAlwaysOnly = selectableEnabled.length === 0 && hasAlwaysSelected;

    return {
      targetName: isGmTarget ? "GM Event Inbox" : this.#target.name,
      isGM,
      isGmTarget,
      isCrewEvent,
      crewMembers,
      canAct,
      canDismiss,
      hasEvents: events.length > 0,
      hasMultipleEvents: events.length > 1,
      eventTabs,
      activeEvent,
      activeEventDescriptionHtml,
      toneClass: `event-tone-${tone}`,
      layoutClass: `event-layout-${layout}`,
      hasBonusGrants: false,
      bonusGrants,
      options,
      isSingleGrant,
      isMultiSelect,
      effectivePickCount,
      selectedCount,
      canConfirmMulti: selectedCount === effectivePickCount,
      acceptAlwaysOnly,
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

    this.element
      .querySelectorAll<HTMLSelectElement>("select[data-filter-by-prefix-input]")
      .forEach((dependentSelect) => {
        const controllerName = dependentSelect.dataset.filterByPrefixInput?.trim() ?? "";
        if (!controllerName) return;
        const card = dependentSelect.closest<HTMLElement>(".event-card");
        const controller = card?.querySelector<HTMLSelectElement>(
          `select[data-card-input-name="${controllerName}"]`,
        );
        if (!controller) return;

        let allOptions = FULL_SELECT_OPTIONS.get(dependentSelect);
        if (!allOptions) {
          allOptions = Array.from(dependentSelect.options).map((opt) => ({
            value: opt.value,
            label: opt.textContent?.trim() || opt.value,
          }));
          FULL_SELECT_OPTIONS.set(dependentSelect, allOptions);
        }

        const emptyLabel = dependentSelect.dataset.emptyOptionLabel?.trim() || "None";
        const sync = (): void => {
          const filtered = filterForcePipActionsForAttribute(
            allOptions,
            controller.value,
            emptyLabel,
          );
          const previous = dependentSelect.value;
          dependentSelect.replaceChildren(
            ...filtered.map((opt) => {
              const optionEl = document.createElement("option");
              optionEl.value = opt.value;
              optionEl.textContent = opt.label;
              return optionEl;
            }),
          );
          dependentSelect.value = filtered.some((opt) => opt.value === previous)
            ? previous
            : (filtered[0]?.value ?? "");
        };

        if (dependentSelect.dataset.filterBound !== "true") {
          dependentSelect.dataset.filterBound = "true";
          controller.addEventListener("change", sync);
        }
        sync();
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

  async _onAssignDecider(): Promise<void> {
    if (game.user?.isGM !== true) return;
    if (this.#target === "gm" || this.#target.type !== "crew") return;
    const activeEvent = this.#readEvents().find((e) => e.id === this.#selectedEventId);
    if (!activeEvent) return;
    const select = this.element?.querySelector<HTMLSelectElement>(".event-decider-select");
    const chosenUuid = select?.value.trim() ?? "";
    if (!chosenUuid) return;
    const actor = game.actors.contents.find((a) => a.uuid === chosenUuid);
    if (!actor) return;
    await assignCrewEventDecider(this.#target, activeEvent.id, {
      actorUuid: actor.uuid,
      name: actor.name,
    });
    await this.render();
  }

  #readCardInputValues(card: HTMLElement | null): Record<string, string> | null {
    const inputValues: Record<string, string> = {};
    if (!card) return inputValues;

    for (const wrap of Array.from(card.querySelectorAll<HTMLElement>(".event-combobox-wrap"))) {
      const name = wrap.dataset.inputName ?? "";
      if (!name) continue;
      const sel = wrap.querySelector<HTMLSelectElement>(".event-combobox-select");
      const custom = wrap.querySelector<HTMLInputElement>(".event-combobox-custom");
      const val =
        sel?.value === "__custom__" ? (custom?.value.trim() ?? "") : (sel?.value.trim() ?? "");
      if (!val) {
        ui.notifications.warn("Please enter or choose a value before confirming.");
        return null;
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
        return null;
      }
      inputValues[name] = val;
    }
    return inputValues;
  }

  #collectAlwaysSelectedSelections(activeEvent: PendingEvent): EventOptionSelection[] | null {
    const out: EventOptionSelection[] = [];
    for (const opt of activeEvent.options) {
      if (!opt.alwaysSelected || opt.disabled) continue;
      const card =
        this.element?.querySelector<HTMLElement>(`.event-card[data-option-id="${opt.id}"]`) ??
        null;
      const inputs = this.#readCardInputValues(card);
      if (!inputs) return null;
      out.push({ optionId: opt.id, inputValues: inputs });
    }
    return out;
  }

  async _onSelectOption(_event: Event, target: HTMLElement): Promise<void> {
    const optionId = target.dataset.optionId ?? "";
    const activeEvent = this.#readEvents().find((e) => e.id === this.#selectedEventId);
    if (!optionId || !activeEvent) return;

    const card = target.closest<HTMLElement>(".event-card");
    const inputValues = this.#readCardInputValues(card);
    if (!inputValues) return;

    const alwaysSelections = this.#collectAlwaysSelectedSelections(activeEvent);
    if (!alwaysSelections) return;

    const applied = await applyEventOptions(this.#target, activeEvent.id, [
      ...alwaysSelections,
      { optionId, inputValues },
    ]);
    if (!applied) return;

    this.#selectedOptionIds.delete(activeEvent.id);
    const remaining = this.#readEvents();
    if (remaining.length === 0) {
      await this.close();
      return;
    }
    this.#selectedEventId = remaining[0]!.id;
    await this.render();
  }

  async _onToggleOptionSelection(_event: Event, target: HTMLElement): Promise<void> {
    const optionId = target.dataset.optionId ?? "";
    const activeEvent = this.#readEvents().find((e) => e.id === this.#selectedEventId);
    if (!optionId || !activeEvent) return;

    const selectableEnabled = activeEvent.options.filter((o) => !o.alwaysSelected && !o.disabled);
    const maxPicks = Math.min(Math.max(1, activeEvent.pickCount ?? 1), selectableEnabled.length);
    const currentSet = new Set(this.#selectedOptionIds.get(activeEvent.id) ?? []);

    if (currentSet.has(optionId)) {
      currentSet.delete(optionId);
    } else {
      if (currentSet.size >= maxPicks) {
        ui.notifications.info(`You can choose at most ${maxPicks} option(s). Unselect one first.`);
        return;
      }
      currentSet.add(optionId);
    }

    this.#selectedOptionIds.set(activeEvent.id, currentSet);
    await this.render();
  }

  async _onConfirmMultiSelection(): Promise<void> {
    const activeEvent = this.#readEvents().find((e) => e.id === this.#selectedEventId);
    if (!activeEvent) return;

    const alwaysSelections = this.#collectAlwaysSelectedSelections(activeEvent);
    if (!alwaysSelections) return;

    const chosenIds = Array.from(this.#selectedOptionIds.get(activeEvent.id) ?? []);
    const chosenSelections: EventOptionSelection[] = [];
    for (const id of chosenIds) {
      const card =
        this.element?.querySelector<HTMLElement>(`.event-card[data-option-id="${id}"]`) ?? null;
      const inputs = this.#readCardInputValues(card);
      if (!inputs) return;
      chosenSelections.push({ optionId: id, inputValues: inputs });
    }

    const applied = await applyEventOptions(this.#target, activeEvent.id, [
      ...alwaysSelections,
      ...chosenSelections,
    ]);
    if (!applied) return;

    this.#selectedOptionIds.delete(activeEvent.id);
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
    this.#selectedOptionIds.delete(activeEvent.id);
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
