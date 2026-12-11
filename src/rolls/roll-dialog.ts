import { ATTRIBUTE_KEYS, SYSTEM_ID } from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { sendRollDialogToOwner } from "../documents/gm-queries.js";
import {
  computeThreatDicePool,
  evaluatePushRoll,
  evaluateSingleThreatOutcome,
  groupDieResults,
  type RollDialogConfig,
  type RollOutcome,
} from "../logic/rolls.js";
import { escapeHtml } from "../logic/text.js";
import { getCharacterSystem } from "../types/system.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export type RollTab = "threat" | "push" | "fortune";

export interface RollStatOption {
  readonly value: string;
  readonly label: string;
  readonly group: "action" | "attribute" | "lifestyle";
  readonly normalPips: number;
  readonly forcePips: number;
}

const OUTCOME_LABELS: Record<RollOutcome, string> = {
  critical: "Critical Success!",
  success: "Full Success",
  partial: "Partial Success",
  failure: "Failure / Consequence",
};

/**
 * Build the selectable Stat / Action / Lifestyle options list for `actor`.
 *
 * @param actor - Character Actor preparing a Roll dialog.
 * @returns Ordered list of `RollStatOption` entries.
 */
export function buildActorRollStatOptions(actor: DisjunctusActor): RollStatOption[] {
  const options: RollStatOption[] = [];
  const sys = getCharacterSystem(actor);

  for (const attrKey of ATTRIBUTE_KEYS) {
    const displayName = actor.derived?.attributes[attrKey]?.displayName ?? attrKey;
    const rating = actor.derived?.attributes[attrKey]?.rating ?? 0;
    options.push({
      value: `attr:${attrKey}`,
      label: `${displayName} (${rating}d)`,
      group: "attribute",
      normalPips: rating,
      forcePips: 0,
    });
  }

  const isForceSensitive = sys.forceSensitive;
  for (const attrKey of ATTRIBUTE_KEYS) {
    const actions = sys.attributes[attrKey].actions;
    for (const [actionKey, state] of Object.entries(actions)) {
      const pips = state.pips;
      const forcePips = isForceSensitive ? state.forcePips : 0;
      const label = actionKey.charAt(0).toUpperCase() + actionKey.slice(1);
      options.push({
        value: `action:${attrKey}:${actionKey}`,
        label: `${label} (${pips}d${forcePips > 0 ? ` + ${forcePips}F` : ""})`,
        group: "action",
        normalPips: pips,
        forcePips,
      });
    }
  }

  const lifestyle = actor.derived?.lifestyle ?? 0;
  options.push({
    value: "lifestyle",
    label: `Lifestyle (${lifestyle}d)`,
    group: "lifestyle",
    normalPips: lifestyle,
    forcePips: 0,
  });

  return options;
}

/**
 * Evaluate a Foundry `Roll` formula and format its categorized dice groups HTML.
 *
 * @param formula - Foundry dice formula (e.g., `"3d6kh"`).
 * @param desperate - Whether 4–5 dice group under Consequence/Failure for Desperate Threat rolls.
 * @returns Raw die results and grouped dice HTML string.
 */
export async function evaluateAndFormatRollDice(
  formula: string,
  desperate = false,
): Promise<{
  readonly dieResults: number[];
  readonly diceGroupsHtml: string;
}> {
  const roll = await new Roll(formula).evaluate();
  const dieResults = (roll.terms[0]?.results ?? []).map((r) => r.result);
  const groups = groupDieResults(dieResults, desperate);
  const diceGroupsHtml = `<div class="disjunctus-dice-groups">${groups
    .map(
      (g) => `
          <div class="disjunctus-dice-group">
            <div class="disjunctus-dice-heading">${escapeHtml(g.heading)}</div>
            <div class="disjunctus-dice-row">
              ${g.dice.map((d) => `<span class="disjunctus-die die-${g.tier}">${d}</span>`).join(" ")}
            </div>
          </div>`,
    )
    .join("")}</div>`;
  return { dieResults, diceGroupsHtml };
}

/**
 * Roll a Push Roll for `actor` on `opt` with `extraDice` and post the ChatMessage card.
 *
 * @param actor - Character Actor pushing a stat/action.
 * @param opt - Selected stat/action/lifestyle option.
 * @param extraDice - Bonus/penalty dice (`-5..+5`).
 * @param useTheForce - When `true`, styles the card with the Force highlight/font and labels it Use the Force.
 */
export async function executeAndPostPushRoll(
  actor: DisjunctusActor,
  opt: RollStatOption,
  extraDice: number,
  useTheForce = false,
): Promise<void> {
  const baseDice = opt.normalPips;
  const pool = computeThreatDicePool(baseDice, 0, true, extraDice, 0);
  const { dieResults, diceGroupsHtml } = await evaluateAndFormatRollDice(pool.formula, false);
  const { outcome, stressCost } = evaluatePushRoll(dieResults, pool.isZeroDice);

  const applyButtonHtml =
    stressCost > 0
      ? `<div class="disjunctus-chat-actions">
             <button type="button" class="disjunctus-chat-btn" data-action="apply-push-stress" data-actor-uuid="${actor.uuid}" data-stress="${stressCost}">
               Apply ${stressCost} Stress
             </button>
           </div>`
      : "";

  const cardClass = useTheForce ? "disjunctus-chat-card is-force-roll" : "disjunctus-chat-card";
  const headingHtml = useTheForce
    ? `<h3><span class="force-serif force-roll-action">Use the Force</span> — Push Roll: <span class="force-serif force-roll-action">${escapeHtml(opt.label)}</span></h3>`
    : `<h3>Push Roll: ${escapeHtml(opt.label)}</h3>`;

  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `
        <div class="${cardClass}">
          ${headingHtml}
          ${diceGroupsHtml}
          <p class="disjunctus-outcome outcome-${outcome}"><strong>${outcome.toUpperCase()}</strong> — Take <strong>${stressCost} Stress</strong></p>
          ${applyButtonHtml}
        </div>
      `,
  });
}

/**
 * Unified tabbed Roll Dialog supporting Threat Rolls, Push Rolls, and Fortune Rolls
 * while preserving shared state across tab switches within a single roll setup.
 */
export class DisjunctusRollDialog extends HandlebarsApplicationMixin(ApplicationV2) {
  #actor: DisjunctusActor;
  #activeTab: RollTab;
  #selectedStat: string;
  #extraDice = 0;
  #desperate = false;
  #dontUseForcePips = false;
  #threatText = "";
  #extraThreats = 0;
  #extraThreatTexts: string[] = [];
  #submitting = false;

  static DEFAULT_OPTIONS = {
    classes: ["disjunctus", "roll-dialog"],
    position: { width: 520, height: "auto" as const },
    window: { title: "Disjunctus — Roll", resizable: true },
    actions: {
      switchTab: DisjunctusRollDialog.prototype._onSwitchTab,
      executeRoll: DisjunctusRollDialog.prototype._onExecuteRoll,
      cancel: DisjunctusRollDialog.prototype._onCancel,
    },
  };

  static override PARTS = {
    dialog: {
      template: "systems/disjunctus/templates/roll-dialog.hbs",
    },
  };

  constructor(
    actor: DisjunctusActor,
    initialTab: RollTab,
    initialStat: string,
    initialConfig?: Partial<RollDialogConfig>,
  ) {
    super({});
    this.#actor = actor;
    this.#activeTab = initialConfig?.tab ?? initialTab;
    this.#selectedStat = initialConfig?.selectedStat ?? initialStat;
    if (initialConfig) {
      if (typeof initialConfig.extraDice === "number") this.#extraDice = initialConfig.extraDice;
      if (typeof initialConfig.desperate === "boolean") this.#desperate = initialConfig.desperate;
      if (typeof initialConfig.dontUseForcePips === "boolean") {
        this.#dontUseForcePips = initialConfig.dontUseForcePips;
      }
      if (typeof initialConfig.threatText === "string") this.#threatText = initialConfig.threatText;
      if (typeof initialConfig.extraThreats === "number") {
        this.#extraThreats = initialConfig.extraThreats;
      }
      if (Array.isArray(initialConfig.extraThreatTexts)) {
        this.#extraThreatTexts = [...initialConfig.extraThreatTexts];
      }
    }
  }

  #buildStatOptions(): RollStatOption[] {
    return buildActorRollStatOptions(this.#actor);
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const statOptions = this.#buildStatOptions();
    const currentOpt = statOptions.find((o) => o.value === this.#selectedStat) ?? statOptions[0];
    const hasForcePips = (currentOpt?.forcePips ?? 0) > 0;
    const tempted = getCharacterSystem(this.#actor).tempted;

    const extraDiceOptions = Array.from({ length: 11 }, (_, idx) => {
      const val = idx - 5;
      return {
        value: val,
        label: val > 0 ? `+${val}` : `${val}`,
        selected: val === this.#extraDice,
      };
    });

    const extraThreatOptions = Array.from({ length: 6 }, (_, val) => ({
      value: val,
      label: `${val}`,
      selected: val === this.#extraThreats,
    }));

    const extraThreatInputs = Array.from({ length: this.#extraThreats }, (_, idx) => ({
      index: idx,
      number: idx + 2,
      value: this.#extraThreatTexts[idx] ?? "",
    }));

    return {
      isGM: game.user?.isGM === true,
      activeTab: this.#activeTab,
      isThreat: this.#activeTab === "threat",
      isPush: this.#activeTab === "push",
      isFortune: this.#activeTab === "fortune",
      attributeOptions: statOptions
        .filter((o) => o.group === "attribute")
        .map((o) => ({ ...o, selected: o.value === this.#selectedStat })),
      actionOptions: statOptions
        .filter((o) => o.group === "action")
        .map((o) => ({ ...o, selected: o.value === this.#selectedStat })),
      lifestyleOption: {
        ...statOptions.find((o) => o.group === "lifestyle"),
        selected: this.#selectedStat === "lifestyle",
      },
      extraDiceOptions,
      desperate: this.#desperate,
      hasForcePips,
      dontUseForcePips: this.#dontUseForcePips,
      temptationWarning: tempted && hasForcePips && !this.#dontUseForcePips,
      threatText: this.#threatText,
      extraThreatOptions,
      extraThreatInputs,
    };
  }

  #captureFormState(): void {
    const form = this.element?.querySelector("form");
    if (!form) return;

    const statSelect = form.querySelector<HTMLSelectElement>('select[name="selectedStat"]');
    if (statSelect) this.#selectedStat = statSelect.value;

    const extraSelect = form.querySelector<HTMLSelectElement>('select[name="extraDice"]');
    if (extraSelect) this.#extraDice = Number(extraSelect.value);

    const desperateInput = form.querySelector<HTMLInputElement>('input[name="desperate"]');
    if (desperateInput) this.#desperate = desperateInput.checked;

    const forceInput = form.querySelector<HTMLInputElement>('input[name="dontUseForcePips"]');
    if (forceInput) this.#dontUseForcePips = forceInput.checked;

    const threatInput = form.querySelector<HTMLInputElement>('input[name="threatText"]');
    if (threatInput) this.#threatText = threatInput.value;

    const extraThreatsSelect = form.querySelector<HTMLSelectElement>('select[name="extraThreats"]');
    if (extraThreatsSelect) this.#extraThreats = Number(extraThreatsSelect.value);

    const extraInputs = form.querySelectorAll<HTMLInputElement>('input[name^="extraThreatText_"]');
    extraInputs.forEach((inp) => {
      const idx = Number(inp.dataset.index ?? -1);
      if (idx >= 0) this.#extraThreatTexts[idx] = inp.value;
    });
  }

  override _onRender(_context: Record<string, unknown>, _options: Record<string, unknown>): void {
    const statSelect = this.element.querySelector<HTMLSelectElement>('select[name="selectedStat"]');
    statSelect?.addEventListener("change", () => {
      this.#captureFormState();
      void this.render();
    });

    const extraThreatsSelect = this.element.querySelector<HTMLSelectElement>('select[name="extraThreats"]');
    extraThreatsSelect?.addEventListener("change", () => {
      this.#captureFormState();
      void this.render();
    });

    const forceCheckbox = this.element.querySelector<HTMLInputElement>('input[name="dontUseForcePips"]');
    forceCheckbox?.addEventListener("change", () => {
      this.#captureFormState();
      void this.render();
    });

    const form = this.element.querySelector("form");
    form?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (game.user?.isGM === true) {
        void this._onSendToPlayer();
      } else {
        void this._onExecuteRoll();
      }
    });
  }

  #buildConfigSnapshot(): RollDialogConfig {
    return {
      tab: this.#activeTab,
      selectedStat: this.#selectedStat,
      extraDice: this.#extraDice,
      desperate: this.#desperate,
      dontUseForcePips: this.#dontUseForcePips,
      threatText: this.#threatText,
      extraThreats: this.#extraThreats,
      extraThreatTexts: this.#extraThreatTexts.slice(0, this.#extraThreats),
    };
  }

  async _onSendToPlayer(): Promise<void> {
    if (game.user?.isGM !== true || this.#submitting) return;
    this.#submitting = true;
    try {
      this.#captureFormState();
      const sent = await sendRollDialogToOwner(this.#actor, this.#buildConfigSnapshot());
      if (sent) await this.close();
    } finally {
      this.#submitting = false;
    }
  }

  async _onSwitchTab(_event: Event, target: HTMLElement): Promise<void> {
    const nextTab = target.dataset.tab as RollTab | undefined;
    if (!nextTab || nextTab === this.#activeTab) return;
    this.#captureFormState();
    this.#activeTab = nextTab;
    await this.render();
  }

  async _onCancel(): Promise<void> {
    await this.close();
  }

  async _onExecuteRoll(): Promise<void> {
    if (this.#submitting) return;
    this.#submitting = true;
    try {
      this.#captureFormState();
      const statOptions = this.#buildStatOptions();
      const opt = statOptions.find((o) => o.value === this.#selectedStat) ?? statOptions[0];
      if (!opt) return;

      if (this.#activeTab === "fortune") {
        await this.#runFortuneRoll();
        await this.close();
        return;
      }

      if (this.#activeTab === "push") {
        await this.#runPushRoll(opt);
        await this.close();
        return;
      }

      const didRun = await this.#runThreatRoll(opt);
      if (didRun) await this.close();
    } finally {
      this.#submitting = false;
    }
  }

  async #evaluateAndFormatDice(
    formula: string,
    desperate = false,
  ): Promise<{
    readonly dieResults: number[];
    readonly diceGroupsHtml: string;
  }> {
    return evaluateAndFormatRollDice(formula, desperate);
  }

  async #runThreatRoll(opt: RollStatOption): Promise<boolean> {
    const pool = computeThreatDicePool(
      opt.normalPips,
      opt.forcePips,
      this.#dontUseForcePips,
      this.#extraDice,
      this.#extraThreats,
    );

    const tempted = getCharacterSystem(this.#actor).tempted;
    if (tempted && pool.effectiveForcePips > 0) {
      const confirmed = await foundry.applications.api.DialogV2.confirm({
        window: { title: "Temptation Warning" },
        content: `<p>You are <strong>Tempted</strong> and about to roll with <strong>${pool.effectiveForcePips} Force pip(s)</strong>. Continue anyway?</p>`,
        rejectClose: false,
      });
      if (confirmed !== true) return false;
    }

    const { dieResults, diceGroupsHtml } = await this.#evaluateAndFormatDice(
      pool.formula,
      this.#desperate,
    );

    const threats: string[] = [];
    if (this.#threatText.trim()) threats.push(this.#threatText.trim());
    for (let i = 0; i < this.#extraThreats; i++) {
      const t = this.#extraThreatTexts[i]?.trim();
      threats.push(t || `Extra Threat #${i + 2}`);
    }

    const threatsHtml =
      threats.length > 0
        ? `<ul class="disjunctus-threats-list">${threats.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>`
        : "";

    let outcomeHtml = "";
    if (this.#extraThreats === 0) {
      const outcome = evaluateSingleThreatOutcome(dieResults, this.#desperate, pool.isZeroDice);
      outcomeHtml = `<p class="disjunctus-outcome outcome-${outcome}"><strong>${OUTCOME_LABELS[outcome]}</strong></p>`;
    } else {
      outcomeHtml = `<p class="disjunctus-note">Multi-threat roll — assign dice to threats above.</p>`;
    }

    const isCrit = !pool.isZeroDice && dieResults.filter((d) => d === 6).length >= 2;
    const usedForce = pool.effectiveForcePips > 0;

    const actionButtons: string[] = [];
    if (isCrit) {
      actionButtons.push(
        `<button type="button" class="disjunctus-chat-btn" data-action="grant-crit-edge" data-actor-uuid="${this.#actor.uuid}">
           Gain +1 Edge (Crit)
         </button>`,
      );
    }
    if (this.#desperate) {
      actionButtons.push(
        `<button type="button" class="disjunctus-chat-btn" data-action="grant-desperate-xp" data-actor-uuid="${this.#actor.uuid}">
           Gain +1 XP (Desperate)
         </button>`,
      );
    }
    if (tempted && usedForce) {
      actionButtons.push(
        `<button type="button" class="disjunctus-chat-btn" data-action="exit-temptation-trauma" data-actor-uuid="${this.#actor.uuid}">
           Exit Temptation &amp; Add Trauma
         </button>`,
      );
    }
    const actionsHtml =
      actionButtons.length > 0
        ? `<div class="disjunctus-chat-actions">${actionButtons.join("")}</div>`
        : "";

    const msgFlags: Record<string, unknown> = {};
    if (this.#desperate) msgFlags.desperateXpClaimed = false;
    if (isCrit) msgFlags.critEdgeClaimed = false;

    const cardClass = usedForce ? "disjunctus-chat-card is-force-roll" : "disjunctus-chat-card";
    const statLabelHtml = usedForce
      ? `<span class="force-serif force-roll-action">${escapeHtml(opt.label)}</span>`
      : escapeHtml(opt.label);

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.#actor }),
      ...(Object.keys(msgFlags).length > 0 ? { flags: { [SYSTEM_ID]: msgFlags } } : {}),
      content: `
        <div class="${cardClass}">
          <h3>Threat Roll: ${statLabelHtml}</h3>
          ${threatsHtml}
          ${diceGroupsHtml}
          ${outcomeHtml}
          ${actionsHtml}
        </div>
      `,
    });

    return true;
  }

  async #runPushRoll(opt: RollStatOption): Promise<void> {
    await executeAndPostPushRoll(this.#actor, opt, this.#extraDice, false);
  }

  async #runFortuneRoll(): Promise<void> {
    const pool = computeThreatDicePool(0, 0, true, this.#extraDice, 0);
    const { dieResults, diceGroupsHtml } = await this.#evaluateAndFormatDice(pool.formula, false);
    const outcome = evaluateSingleThreatOutcome(dieResults, false, pool.isZeroDice);

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.#actor }),
      content: `
        <div class="disjunctus-chat-card">
          <h3>Fortune Roll</h3>
          ${diceGroupsHtml}
          <p class="disjunctus-outcome outcome-${outcome}"><strong>${OUTCOME_LABELS[outcome]}</strong></p>
        </div>
      `,
    });
  }
}

/**
 * Open the unified tabbed Roll Dialog preselected to the requested tab and stat.
 *
 * @param actor - Rolling Character Actor.
 * @param initialTab - Initial tab (`"threat" | "push" | "fortune"`).
 * @param initialStat - Initial stat key (`"attr:resolve"`, `"action:insight:slice"`, or `"lifestyle"`).
 */
export async function openRollDialog(
  actor: DisjunctusActor,
  initialTab: RollTab = "threat",
  initialStat = "attr:resolve",
  initialConfig?: Partial<RollDialogConfig>,
): Promise<void> {
  const dialog = new DisjunctusRollDialog(actor, initialTab, initialStat, initialConfig);
  await dialog.render(true);
}
