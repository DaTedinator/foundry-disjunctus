import { ATTRIBUTE_KEYS, SYSTEM_ID, type AttributeKey } from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import {
  computeThreatDicePool,
  evaluatePushRoll,
  evaluateSingleThreatOutcome,
  groupDieResults,
  type RollOutcome,
} from "../logic/rolls.js";
import { escapeHtml } from "../logic/text.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export type RollTab = "threat" | "push" | "fortune";

interface RollStatOption {
  readonly value: string;
  readonly label: string;
  readonly group: "action" | "attribute" | "lifestyle";
  readonly normalPips: number;
  readonly forcePips: number;
  readonly pushBonus: number;
}

const OUTCOME_LABELS: Record<RollOutcome, string> = {
  critical: "Critical Success!",
  success: "Full Success",
  partial: "Partial Success",
  failure: "Failure / Consequence",
};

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

  static DEFAULT_OPTIONS = {
    classes: ["disjunctus", "roll-dialog"],
    position: { width: 460, height: "auto" as const },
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

  constructor(actor: DisjunctusActor, initialTab: RollTab, initialStat: string) {
    super({});
    this.#actor = actor;
    this.#activeTab = initialTab;
    this.#selectedStat = initialStat;
  }

  #buildStatOptions(): RollStatOption[] {
    const options: RollStatOption[] = [];
    const rawAttrs = (this.#actor.system.attributes ?? {}) as Record<
      AttributeKey,
      {
        pushBonus?: number;
        actions?: Record<string, { pips?: number; forcePips?: number }>;
      }
    >;

    for (const attrKey of ATTRIBUTE_KEYS) {
      const displayName = this.#actor.derived?.attributes[attrKey]?.displayName ?? attrKey;
      const rating = this.#actor.derived?.attributes[attrKey]?.rating ?? 0;
      const pushBonus = rawAttrs[attrKey]?.pushBonus ?? 0;
      options.push({
        value: `attr:${attrKey}`,
        label: `${displayName} (${rating}d${pushBonus > 0 ? ` +${pushBonus} push` : ""})`,
        group: "attribute",
        normalPips: rating,
        forcePips: 0,
        pushBonus,
      });
    }

    const isForceSensitive = this.#actor.system.forceSensitive === true;
    for (const attrKey of ATTRIBUTE_KEYS) {
      const actions = rawAttrs[attrKey]?.actions ?? {};
      for (const [actionKey, state] of Object.entries(actions)) {
        const pips = state.pips ?? 0;
        const forcePips = isForceSensitive ? (state.forcePips ?? 0) : 0;
        const label = actionKey.charAt(0).toUpperCase() + actionKey.slice(1);
        options.push({
          value: `action:${attrKey}:${actionKey}`,
          label: `${label} (${pips}d${forcePips > 0 ? ` + ${forcePips}F` : ""})`,
          group: "action",
          normalPips: pips,
          forcePips,
          pushBonus: 0,
        });
      }
    }

    const lifestyle = this.#actor.derived?.lifestyle ?? 0;
    options.push({
      value: "lifestyle",
      label: `Lifestyle (${lifestyle}d)`,
      group: "lifestyle",
      normalPips: lifestyle,
      forcePips: 0,
      pushBonus: 0,
    });

    return options;
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const statOptions = this.#buildStatOptions();
    const currentOpt = statOptions.find((o) => o.value === this.#selectedStat) ?? statOptions[0];
    const hasForcePips = (currentOpt?.forcePips ?? 0) > 0;
    const tempted = this.#actor.system.tempted === true;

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
  }

  async #evaluateAndFormatDice(
    formula: string,
    desperate = false,
  ): Promise<{
    dieResults: number[];
    diceGroupsHtml: string;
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

  async #runThreatRoll(opt: RollStatOption): Promise<boolean> {
    const pool = computeThreatDicePool(
      opt.normalPips,
      opt.forcePips,
      this.#dontUseForcePips,
      this.#extraDice,
      this.#extraThreats,
    );

    const tempted = this.#actor.system.tempted === true;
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
      outcomeHtml = `<p class="disjunctus-outcome outcome-${outcome}"><strong>${OUTCOME_LABELS[outcome]}</strong> (${pool.formula})</p>`;
    } else {
      outcomeHtml = `<p class="disjunctus-note">Multi-threat roll (${pool.formula}) — assign dice to threats above.</p>`;
    }

    const actionButtons: string[] = [];
    if (this.#desperate) {
      actionButtons.push(
        `<button type="button" class="disjunctus-chat-btn" data-action="grant-desperate-xp" data-actor-uuid="${this.#actor.uuid}">
           Gain +1 XP (Desperate)
         </button>`,
      );
    }
    if (tempted && pool.effectiveForcePips > 0) {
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

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.#actor }),
      ...(this.#desperate ? { flags: { [SYSTEM_ID]: { desperateXpClaimed: false } } } : {}),
      content: `
        <div class="disjunctus-chat-card">
          <h3>Threat Roll: ${escapeHtml(opt.label)}</h3>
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
    const baseDice = opt.normalPips + (opt.group === "attribute" ? opt.pushBonus : 0);
    const pool = computeThreatDicePool(baseDice, 0, true, this.#extraDice, 0);
    const { dieResults, diceGroupsHtml } = await this.#evaluateAndFormatDice(pool.formula, false);
    const { outcome, stressCost } = evaluatePushRoll(dieResults, pool.isZeroDice);

    const applyButtonHtml =
      stressCost > 0
        ? `<div class="disjunctus-chat-actions">
             <button type="button" class="disjunctus-chat-btn" data-action="apply-push-stress" data-actor-uuid="${this.#actor.uuid}" data-stress="${stressCost}">
               Apply ${stressCost} Stress
             </button>
           </div>`
        : "";

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.#actor }),
      content: `
        <div class="disjunctus-chat-card">
          <h3>Push Roll: ${escapeHtml(opt.label)}</h3>
          ${diceGroupsHtml}
          <p class="disjunctus-outcome outcome-${outcome}"><strong>${outcome.toUpperCase()}</strong> — Take <strong>${stressCost} Stress</strong></p>
          ${applyButtonHtml}
        </div>
      `,
    });
  }

  async #runFortuneRoll(): Promise<void> {
    const pool = computeThreatDicePool(0, 0, true, this.#extraDice, 0);
    const { dieResults, diceGroupsHtml } = await this.#evaluateAndFormatDice(pool.formula, false);
    const outcome = evaluateSingleThreatOutcome(dieResults, false, pool.isZeroDice);

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.#actor }),
      content: `
        <div class="disjunctus-chat-card">
          <h3>Fortune Roll (${pool.formula})</h3>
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
): Promise<void> {
  const dialog = new DisjunctusRollDialog(actor, initialTab, initialStat);
  await dialog.render(true);
}
