import {
  ATTRIBUTE_ACTIONS,
  ATTRIBUTE_KEYS,
  FLASHBACK_TIERS,
  SYSTEM_ID,
  type FlashbackTierKey,
} from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { createCategorizedClock, postSupplyClockTickPrompt } from "../documents/clock.js";
import {
  getClientCrossActorEditState,
  requestAdvanceClock,
  warnGmRequired,
} from "../documents/gm-queries.js";
import {
  buildEnterTemptationPublicLog,
  recordLogNote,
  recordSheetChange,
} from "../logging/change-log.js";
import { getWorldBooleanSetting } from "../logging/settings.js";
import {
  advanceClockValue,
  type ClockViewData,
} from "../logic/clocks.js";
import {
  applyRecoveryOutcome,
  computeAdjustedXp,
  computeCoinPayment,
  computeRecoveryPreview,
  computeWorkProjectTicks,
  resolveCharacterXpTriggers,
  resolveCrewXpTriggers,
} from "../logic/downtime.js";
import { computeStressChange } from "../logic/stress.js";
import { collectActorWhisperRecipients } from "../logic/rolls.js";
import { escapeHtml } from "../logic/text.js";
import {
  getAdvancementSystem,
  getCharacterSystem,
  getClassSystem,
  getClockSystem,
} from "../types/system.js";

/**
 * Consume one Downtime action slot or spend 1 Coin (2 Stash fallback) when
 * `system.downtime.spendCoin` is enabled. Auto-checks `spendCoin` after reaching 2 free actions.
 *
 * @param actor - Character Actor taking a Downtime action.
 * @returns `true` if affordable/recorded, `false` if blocked by insufficient Coin/Stash.
 */
export async function consumeDowntimeAction(actor: DisjunctusActor): Promise<boolean> {
  const sys = getCharacterSystem(actor);
  const { actionsTaken, extraCoinActions, spendCoin } = sys.downtime;

  if (spendCoin) {
    const { coin, stash } = sys;
    const payment = computeCoinPayment(coin, stash, 1);
    if (!payment.canAfford) {
      ui.notifications.warn("Not enough Coin or Stash to spend Coin on an extra Downtime action.");
      return false;
    }
    await actor.update({
      "system.coin": payment.nextCoin,
      "system.stash": payment.nextStash,
      "system.downtime.extraCoinActions": extraCoinActions + 1,
    });
    if (payment.coinSpent > 0) {
      await recordSheetChange(
        "coinStash",
        actor,
        `Coin: ${coin} → ${payment.nextCoin} (Downtime)`,
        "system.coin",
        coin,
        payment.nextCoin,
      );
    }
    if (payment.stashSpent > 0) {
      await recordSheetChange(
        "coinStash",
        actor,
        `Stash: ${stash} → ${payment.nextStash} (Downtime)`,
        "system.stash",
        stash,
        payment.nextStash,
      );
    }
    return true;
  }

  const nextActions = actionsTaken + 1;
  const shouldAutoCheckCoin = actionsTaken < 2 && nextActions >= 2;
  await actor.update({
    "system.downtime.actionsTaken": nextActions,
    ...(shouldAutoCheckCoin ? { "system.downtime.spendCoin": true } : {}),
  });
  return true;
}

/**
 * Prompt for a Flashback tier (`Obvious`..`Significant`), add Stress accordingly,
 * and log the Flashback in the chat change log.
 *
 * @param actor - Character Actor taking a Flashback.
 */
export async function openFlashbackDialog(actor: DisjunctusActor): Promise<void> {
  const optionsHtml = FLASHBACK_TIERS.map(
    (t) => `<option value="${t.key}">${escapeHtml(t.label)}</option>`,
  ).join("");

  const content = `
    <form class="disjunctus-roll-dialog">
      <div class="form-group">
        <label>Flashback Tier</label>
        <select name="tier">${optionsHtml}</select>
      </div>
      <div class="form-group">
        <label>What happened?</label>
        <input type="text" name="note" placeholder="Optional flashback note..." />
      </div>
    </form>
  `;

  const res = (await foundry.applications.api.DialogV2.wait({
    window: { title: "Flashback" },
    content,
    buttons: [
      {
        action: "confirm",
        label: "Apply Flashback",
        default: true,
        callback: (_ev, _btn, dialog) => {
          const tierKey =
            dialog.element.querySelector<HTMLSelectElement>('select[name="tier"]')?.value ?? "obvious";
          const note =
            dialog.element.querySelector<HTMLInputElement>('input[name="note"]')?.value.trim() ?? "";
          return { tierKey: tierKey as FlashbackTierKey, note };
        },
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as { tierKey: FlashbackTierKey; note: string } | string | null;

  if (!res || typeof res === "string") return;

  const tier = FLASHBACK_TIERS.find((t) => t.key === res.tierKey) ?? FLASHBACK_TIERS[0];
  if (!tier) return;

  const sys = getCharacterSystem(actor);
  const currentVal = sys.stress.value;
  const maxVal = sys.stress.max;
  const tempted = sys.tempted;
  const actualized = sys.actualized;

  const stressRes = computeStressChange(
    { value: currentVal, max: maxVal, tempted, actualized },
    tier.stressCost,
  );

  await actor.update({
    "system.stress.value": stressRes.nextValue,
    "system.tempted": stressRes.nextTempted,
  });

  const noteSuffix = res.note ? ` — ${escapeHtml(res.note)}` : "";
  if (stressRes.nextValue !== currentVal) {
    await recordSheetChange(
      "downtime",
      actor,
      `Flashback (${tier.label}): Stress ${currentVal} → ${stressRes.nextValue}${noteSuffix}`,
      "system.stress.value",
      currentVal,
      stressRes.nextValue,
    );
  } else {
    await recordLogNote("downtime", actor, `Flashback (${tier.label})${noteSuffix}`);
  }

  if (stressRes.triggeredTemptation) {
    await recordSheetChange(
      "stress",
      actor,
      "Tempted: No → Yes",
      "system.tempted",
      false,
      true,
      undefined,
      { publicLog: buildEnterTemptationPublicLog(actor, `Flashback (${tier.label})`) },
    );
    ui.notifications.warn(`${actor.name} has entered Temptation!`);
  } else if (stressRes.triggeredTrauma) {
    ui.notifications.error(`${actor.name} suffered a Trauma from Stress overflow!`);
  }
}

/**
 * Prompt to invoke a Harm or Trauma condition.
 *
 * - For players: immediately applies `+1 XP` on confirmation.
 * - For the GM: whispers a private ChatMessage prompt to the GM and owning player(s)
 *   offering **Accept Invoke (+1 XP)** or **Tough Out**, posting a full group message
 *   once the player resolves it.
 *
 * @param actor - Character Actor invoking Harm or Trauma.
 * @param kind - `"Harm"` or `"Trauma"`.
 * @param label - Name of the Harm or Trauma condition.
 * @param options - Optional metadata such as `harmIndex` for Harm entries.
 */
export async function openInvokeDialog(
  actor: DisjunctusActor,
  kind: "Harm" | "Trauma",
  label: string,
  options: { readonly harmIndex?: number } = {},
): Promise<void> {
  const isGM = game.user?.isGM === true;
  const content = `
    <form class="disjunctus-roll-dialog">
      <p>${
        isGM
          ? `Send an invoke prompt for <strong>${kind}: ${escapeHtml(label)}</strong> to <strong>${escapeHtml(actor.name)}</strong>'s player.`
          : `Invoking <strong>${kind}: ${escapeHtml(label)}</strong> grants <strong>+1 XP</strong>.`
      }</p>
      <div class="form-group">
        <label>How did this affect the scene?</label>
        <textarea name="reason" rows="3" placeholder="Explain the complication or hindrance..."></textarea>
      </div>
    </form>
  `;

  const reason = (await foundry.applications.api.DialogV2.wait({
    window: { title: `Invoke ${kind}` },
    content,
    buttons: [
      {
        action: "invoke",
        label: isGM ? "Send Invoke Prompt" : "Confirm (+1 XP)",
        default: true,
        callback: (_ev, _btn, dialog) =>
          dialog.element.querySelector<HTMLTextAreaElement>('textarea[name="reason"]')?.value.trim() ?? "",
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as string | null;

  if (reason === null || reason === "cancel") return;

  if (isGM) {
    const users = game.users?.contents ?? [];
    const whisperIds = collectActorWhisperRecipients(actor, users, game.user?.id);
    const reasonHtml = reason ? `<p>${escapeHtml(reason)}</p>` : "";
    await ChatMessage.create({
      whisper: whisperIds,
      speaker: ChatMessage.getSpeaker({ actor }),
      flags: {
        [SYSTEM_ID]: {
          invokePrompt: {
            actorUuid: actor.uuid,
            kind,
            label,
            harmIndex: typeof options.harmIndex === "number" ? options.harmIndex : null,
            reason,
            resolved: false,
            resolution: null,
          },
        },
      },
      content: `
        <div class="disjunctus-chat-card">
          <h3>GM Invoke — ${kind}: ${escapeHtml(label)}</h3>
          ${reasonHtml}
          <p class="muted">Respond below to accept the complication (+1 XP) or tough it out.</p>
          <div class="disjunctus-chat-actions">
            <button type="button" class="disjunctus-chat-btn" data-action="accept-invoke-prompt">
              Accept Invoke (+1 XP)
            </button>
            <button type="button" class="disjunctus-chat-btn" data-action="tough-out-invoke-prompt">
              Tough Out
            </button>
          </div>
        </div>
      `,
    });
    return;
  }

  const currentXp = getAdvancementSystem(actor).xp;
  const nextXp = currentXp + 1;
  const suffix = reason ? `: ${escapeHtml(reason)}` : "";
  await actor.updateLogged(
    "xp",
    `Invoked ${kind} (${escapeHtml(label)})${suffix} (+1 XP: ${currentXp} → ${nextXp})`,
    "system.levelUp.xp",
    nextXp,
  );
}

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export type WorkDowntimeTab = "project" | "coin";

interface WorkStatOption {
  readonly key: string;
  readonly label: string;
  readonly pips: number;
}

function buildWorkStatOptions(actor: DisjunctusActor): WorkStatOption[] {
  const statOptions: WorkStatOption[] = [];
  const charSys = getCharacterSystem(actor);
  const isForceSensitive = charSys.forceSensitive;
  for (const attrKey of ATTRIBUTE_KEYS) {
    const attrDerived = actor.derived?.attributes[attrKey];
    const attrName = attrDerived?.displayName ?? attrKey;
    const attrRating = attrDerived?.rating ?? 0;
    statOptions.push({
      key: `attr:${attrKey}`,
      label: `${attrName} (Attribute: ${attrRating})`,
      pips: attrRating,
    });

    for (const actionKey of ATTRIBUTE_ACTIONS[attrKey]) {
      const actionState = charSys.attributes[attrKey].actions[actionKey];
      const pips =
        (actionState?.pips ?? 0) + (isForceSensitive ? (actionState?.forcePips ?? 0) : 0);
      if (actionState?.visible === true || pips > 0) {
        const capAction = actionKey.charAt(0).toUpperCase() + actionKey.slice(1);
        statOptions.push({
          key: `action:${attrKey}:${actionKey}`,
          label: `${capAction} (${pips} pips)`,
          pips,
        });
      }
    }
  }
  return statOptions;
}

/**
 * Consume a Downtime action and grant +1 Coin (or +2 Stash when Coin is at max 4) to `actor`.
 *
 * @param actor - Character Actor working for Coin.
 */
export async function applyWorkForCoin(actor: DisjunctusActor): Promise<boolean> {
  if (!(await consumeDowntimeAction(actor))) return false;
  const { coin, stash } = getCharacterSystem(actor);
  if (coin < 4) {
    const nextCoin = coin + 1;
    await actor.update({ "system.coin": nextCoin });
    await recordSheetChange(
      "downtime",
      actor,
      `Work — For Coin: Coin ${coin} → ${nextCoin}`,
      "system.coin",
      coin,
      nextCoin,
    );
  } else {
    const nextStash = Math.min(40, stash + 2);
    await actor.update({ "system.stash": nextStash });
    await recordSheetChange(
      "downtime",
      actor,
      `Work — For Coin: Stash ${stash} → ${nextStash} (Coin full)`,
      "system.stash",
      stash,
      nextStash,
    );
  }
  return true;
}

async function applyWorkOnProject(
  actor: DisjunctusActor,
  choice: {
    readonly clockUuid: string;
    readonly newName: string;
    readonly statPips: number;
    readonly statLabel: string;
    readonly bonus: number;
  },
): Promise<boolean> {
  const ticksToAdd = computeWorkProjectTicks(choice.statPips, choice.bonus);
  let clockDoc: Actor | undefined | null = null;
  if (choice.clockUuid === "__new__") {
    if (game.user?.isGM !== true && getWorldBooleanSetting("restrictPlayerClocks")) {
      ui.notifications.warn("Only the GM can create new Clocks.");
      return false;
    }
    const canCreateActor =
      game.user?.isGM === true ||
      (typeof game.user?.hasPermission === "function"
        ? game.user.hasPermission("ACTOR_CREATE")
        : true);
    if (!canCreateActor && getClientCrossActorEditState({ isOwner: false }) === "gm-offline") {
      warnGmRequired();
      return false;
    }
  } else {
    const doc = await fromUuid(choice.clockUuid);
    clockDoc = doc?.type === "clock" ? (doc as Actor) : null;
    if (!clockDoc) {
      ui.notifications.warn("Could not resolve Project clock.");
      return false;
    }
    if (ticksToAdd > 0 && getClientCrossActorEditState(clockDoc) === "gm-offline") {
      warnGmRequired();
      return false;
    }
  }

  if (!(await consumeDowntimeAction(actor))) return false;

  if (choice.clockUuid === "__new__") {
    clockDoc = await createCategorizedClock("project", actor, choice.newName);
  }

  if (!clockDoc) {
    ui.notifications.warn("Could not resolve Project clock.");
    return false;
  }

  const clkSys = getClockSystem(clockDoc);
  const beforeVal = clkSys.value;
  if (ticksToAdd > 0) {
    const ok = await requestAdvanceClock(clockDoc, ticksToAdd);
    if (!ok) return false;
  }
  const expectedAfter = advanceClockValue(
    { value: beforeVal, max: clkSys.max, count: clkSys.count },
    ticksToAdd,
  );
  const syncedVal = getClockSystem(clockDoc).value;
  const afterVal =
    ticksToAdd > 0 && syncedVal === beforeVal && expectedAfter !== beforeVal
      ? expectedAfter
      : syncedVal;

  await recordLogNote(
    "downtime",
    actor,
    `Worked on Project (${escapeHtml(clockDoc.name)}) with ${escapeHtml(choice.statLabel)}: +${ticksToAdd} tick(s) (${beforeVal} → ${afterVal})`,
  );
  return true;
}

/**
 * Tabbed Downtime Work dialog with **Project** (default) and **Coin** tabs.
 */
export class WorkDowntimeDialog extends HandlebarsApplicationMixin(ApplicationV2) {
  #actor: DisjunctusActor;
  #projectClocks: ReadonlyArray<ClockViewData>;
  #activeTab: WorkDowntimeTab = "project";
  #selectedClockUuid: string;
  #newProjectName = "";
  #selectedStatKey: string;
  #bonusTicks = 0;
  #submitting = false;

  static DEFAULT_OPTIONS = {
    classes: ["disjunctus", "roll-dialog", "work-dialog"],
    position: { width: 480, height: "auto" as const },
    window: { title: "Work (Downtime)", resizable: true },
    actions: {
      switchTab: WorkDowntimeDialog.prototype._onSwitchTab,
      cancel: WorkDowntimeDialog.prototype._onCancel,
    },
  };

  static override PARTS = {
    dialog: {
      template: "systems/disjunctus/templates/work-dialog.hbs",
    },
  };

  constructor(
    actor: DisjunctusActor,
    projectClocks: ReadonlyArray<ClockViewData>,
    initialTab: WorkDowntimeTab = "project",
  ) {
    super({});
    this.#actor = actor;
    this.#projectClocks = projectClocks;
    this.#activeTab = initialTab;
    this.#selectedClockUuid = projectClocks[0]?.uuid ?? "__new__";
    const stats = buildWorkStatOptions(actor);
    this.#selectedStatKey = stats[0]?.key ?? "attr:insight";
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const statOptions = buildWorkStatOptions(this.#actor);
    const currentStat =
      statOptions.find((s) => s.key === this.#selectedStatKey) ?? statOptions[0];
    const sys = getCharacterSystem(this.#actor);

    const projectOptions = [
      ...this.#projectClocks.map((c) => ({
        value: c.uuid,
        label: `${c.name} (${c.value}/${c.totalMax})`,
        selected: c.uuid === this.#selectedClockUuid,
      })),
      {
        value: "__new__",
        label: "+ New Project...",
        selected: this.#selectedClockUuid === "__new__",
      },
    ];

    return {
      isProject: this.#activeTab === "project",
      isCoin: this.#activeTab === "coin",
      projectOptions,
      isNewProject: this.#selectedClockUuid === "__new__",
      newProjectName: this.#newProjectName,
      statOptions: statOptions.map((s) => ({
        ...s,
        selected: s.key === (currentStat?.key ?? ""),
      })),
      bonusTicks: this.#bonusTicks,
      previewTicks: computeWorkProjectTicks(currentStat?.pips ?? 0, this.#bonusTicks),
      coin: sys.coin,
      stash: sys.stash,
    };
  }

  #captureFormState(): void {
    const form = this.element?.querySelector("form");
    if (!form) return;
    const clockSel = form.querySelector<HTMLSelectElement>('select[name="clockUuid"]');
    if (clockSel) this.#selectedClockUuid = clockSel.value;
    const nameInput = form.querySelector<HTMLInputElement>('input[name="newProjectName"]');
    if (nameInput) this.#newProjectName = nameInput.value;
    const statSel = form.querySelector<HTMLSelectElement>('select[name="stat"]');
    if (statSel) this.#selectedStatKey = statSel.value;
    const bonusInp = form.querySelector<HTMLInputElement>('input[name="bonusTicks"]');
    if (bonusInp) this.#bonusTicks = Number(bonusInp.value ?? 0);
  }

  override _onRender(_context: Record<string, unknown>, _options: Record<string, unknown>): void {
    const el = this.element;
    const clockSel = el.querySelector<HTMLSelectElement>('select[name="clockUuid"]');
    const statSel = el.querySelector<HTMLSelectElement>('select[name="stat"]');
    const bonusInput = el.querySelector<HTMLInputElement>('input[name="bonusTicks"]');
    const previewEl = el.querySelector<HTMLElement>("[data-ticks-preview]");

    const syncPreview = (): void => {
      const selectedOpt = statSel?.selectedOptions[0];
      const statPips = Number(selectedOpt?.dataset.pips ?? 0);
      const bonus = Number(bonusInput?.value ?? 0);
      if (previewEl) {
        previewEl.textContent = `Ticks to add: ${computeWorkProjectTicks(statPips, bonus)}`;
      }
    };

    clockSel?.addEventListener("change", () => {
      this.#captureFormState();
      void this.render();
    });
    statSel?.addEventListener("change", syncPreview);
    bonusInput?.addEventListener("input", syncPreview);

    const form = el.querySelector("form");
    form?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (this.#activeTab === "coin") {
        void this._onWorkCoin();
      } else {
        void this._onWorkProject();
      }
    });
  }

  async _onSwitchTab(_event: Event, target: HTMLElement): Promise<void> {
    const nextTab = target.dataset.tab as WorkDowntimeTab | undefined;
    if (!nextTab || nextTab === this.#activeTab) return;
    this.#captureFormState();
    this.#activeTab = nextTab;
    await this.render();
  }

  async _onWorkProject(): Promise<void> {
    if (this.#submitting) return;
    this.#submitting = true;
    try {
      this.#captureFormState();
      const statOptions = buildWorkStatOptions(this.#actor);
      const chosenStat =
        statOptions.find((s) => s.key === this.#selectedStatKey) ?? statOptions[0];
      const ok = await applyWorkOnProject(this.#actor, {
        clockUuid: this.#selectedClockUuid,
        newName: this.#newProjectName.trim() || "New Project",
        statPips: chosenStat?.pips ?? 0,
        statLabel: chosenStat?.label ?? "Action",
        bonus: this.#bonusTicks,
      });
      if (ok) await this.close();
    } finally {
      this.#submitting = false;
    }
  }

  async _onWorkCoin(): Promise<void> {
    if (this.#submitting) return;
    this.#submitting = true;
    try {
      const ok = await applyWorkForCoin(this.#actor);
      if (ok) await this.close();
    } finally {
      this.#submitting = false;
    }
  }

  async _onCancel(): Promise<void> {
    await this.close();
  }
}

/**
 * Open the tabbed Work Downtime dialog (`Project` tab first by default).
 *
 * @param actor - Character Actor taking the Work downtime action.
 * @param projectClocks - Currently linked Project clocks.
 * @param initialTab - Initial tab (`"project"` or `"coin"`).
 */
export async function openWorkDialog(
  actor: DisjunctusActor,
  projectClocks: ReadonlyArray<ClockViewData>,
  initialTab: WorkDowntimeTab = "project",
): Promise<WorkDowntimeDialog> {
  const dialog = new WorkDowntimeDialog(actor, projectClocks, initialTab);
  await dialog.render(true);
  return dialog;
}

/**
 * Prompt to work on an existing or newly created Project Clock using the Work dialog.
 *
 * @param actor - Character Actor working on a project.
 * @param projectClocks - Currently linked Project clocks.
 */
export async function openWorkProjectDialog(
  actor: DisjunctusActor,
  projectClocks: ReadonlyArray<ClockViewData>,
): Promise<void> {
  await openWorkDialog(actor, projectClocks, "project");
}

/**
 * Selectable Medic option passed to `openRecoverDialog` from active Zone Upgrades
 * or usable Supply Clocks.
 */
export interface AvailableMedicOption {
  readonly uuid: string;
  readonly name: string;
  readonly tier: number;
  readonly sourceLabel: string;
  readonly supplyClockUuid?: string;
  readonly supplyClockName?: string;
}

/**
 * Prompt for Downtime Recovery: choose Healing ticks and a Medic (from available Zone/Supply
 * Medics or an ad-hoc tier `0..4`), dynamically reveal Medic harm removal (`+1` tier if filling)
 * and harm rename inputs when filling the Healing clock, and apply the changes.
 *
 * @param actor - Character Actor recovering Harm.
 * @param availableMedics - Unlocked Zone Medics and usable Supply Clock Medics for `actor`.
 */
export async function openRecoverDialog(
  actor: DisjunctusActor,
  availableMedics: ReadonlyArray<AvailableMedicOption> = [],
): Promise<void> {
  const { entries: harms, healingValue: currentHealing } = getCharacterSystem(actor).harm;

  if (harms.length === 0) {
    ui.notifications.info("No Harm to recover.");
    return;
  }

  const medicGroupHtml =
    availableMedics.length > 0
      ? `<optgroup label="Available Medics">
          ${availableMedics
            .map((m) => {
              const sourceSuffix = m.sourceLabel ? ` (${m.sourceLabel})` : "";
              return `<option value="npc:${escapeHtml(m.uuid)}" data-tier="${m.tier}" data-medic-name="${escapeHtml(m.name)}" data-supply-clock-uuid="${escapeHtml(m.supplyClockUuid ?? "")}">${escapeHtml(m.name)} — Tier ${m.tier}${escapeHtml(sourceSuffix)}</option>`;
            })
            .join("")}
         </optgroup>`
      : "";

  const adHocOptionsHtml = [1, 2, 3, 4]
    .map((tier) => `<option value="tier:${tier}" data-tier="${tier}">Tier ${tier}</option>`)
    .join("");

  const content = `
    <form class="disjunctus-roll-dialog">
      <div class="form-group">
        <label>Healing Ticks to Add</label>
        <input type="number" name="ticks" value="1" min="0" max="8" />
      </div>
      <div class="form-group">
        <label>Medic</label>
        <select name="medicSelection">
          <option value="none" data-tier="0" selected>None (No Medic)</option>
          ${medicGroupHtml}
          <optgroup label="Other / Ad-Hoc Tier">
            ${adHocOptionsHtml}
          </optgroup>
        </select>
      </div>
      <p class="muted" data-recovery-preview></p>
      <div class="form-group" data-medic-section style="display:none;">
        <label data-medic-label>Medic Removes Harm</label>
        <select name="medicHarmIndex"></select>
      </div>
      <div class="form-group" data-rename-section style="display:none;">
        <label>Harm Step-Down (Rename Remaining Harm)</label>
        <div class="recovery-rename-list" data-rename-list></div>
      </div>
    </form>
  `;

  const result = (await foundry.applications.api.DialogV2.wait({
    window: { title: "Recover" },
    content,
    render: (_ev, dialog) => {
      const el = dialog.element;
      const ticksInput = el.querySelector<HTMLInputElement>('input[name="ticks"]');
      const tierSelect = el.querySelector<HTMLSelectElement>('select[name="medicSelection"]');
      const previewEl = el.querySelector<HTMLElement>("[data-recovery-preview]");
      const medicSection = el.querySelector<HTMLElement>("[data-medic-section]");
      const medicLabel = el.querySelector<HTMLElement>("[data-medic-label]");
      const medicSelect = el.querySelector<HTMLSelectElement>('select[name="medicHarmIndex"]');
      const renameSection = el.querySelector<HTMLElement>("[data-rename-section]");
      const renameList = el.querySelector<HTMLElement>("[data-rename-list]");

      const draftRenames = new Map<number, string>();

      const getSelectedTier = (): number => {
        const opt = tierSelect?.selectedOptions[0];
        return Math.max(0, Number(opt?.dataset.tier ?? 0));
      };

      const renderRenameList = (willFill: boolean, removedIdx: number | null): void => {
        if (!renameSection || !renameList) return;
        if (!willFill) {
          renameSection.style.display = "none";
          renameList.innerHTML = "";
          return;
        }
        renameSection.style.display = "";
        renameList.innerHTML = "";

        harms.forEach((h, idx) => {
          if (idx === removedIdx) return;
          const row = document.createElement("div");
          row.className = "recovery-rename-row";
          if (h.level <= 1) {
            row.innerHTML = `<span class="muted">L1 ${escapeHtml(h.label)} → Healed</span>`;
          } else {
            const labelSpan = document.createElement("span");
            labelSpan.textContent = `L${h.level} → L${h.level - 1}`;
            const input = document.createElement("input");
            input.type = "text";
            input.dataset.renameIndex = String(idx);
            input.value = draftRenames.get(idx) ?? h.label;
            input.placeholder = h.label;
            input.addEventListener("input", () => draftRenames.set(idx, input.value));
            row.appendChild(labelSpan);
            row.appendChild(input);
          }
          renameList.appendChild(row);
        });
      };

      const syncAll = (): void => {
        const ticks = Math.max(0, Number(ticksInput?.value ?? 0));
        const medicTier = getSelectedTier();
        const preview = computeRecoveryPreview(currentHealing, ticks, medicTier);

        if (previewEl) {
          previewEl.textContent = preview.willFill
            ? `Healing: ${currentHealing}/4 + ${ticks} → FILLS! (${preview.nextHealing}/4 overflow)`
            : `Healing: ${currentHealing}/4 → ${preview.nextHealing}/4`;
        }

        if (medicSection && medicSelect) {
          if (preview.effectiveMedicTier <= 0) {
            medicSection.style.display = "none";
            medicSelect.innerHTML = `<option value="">None</option>`;
          } else {
            medicSection.style.display = "";
            if (medicLabel) {
              const boostNote = preview.willFill && medicTier > 0 ? " (includes +1 fill boost)" : "";
              medicLabel.textContent = `Medic Removes Harm (up to L${preview.effectiveMedicTier}${boostNote})`;
            }
            const prevChoice = medicSelect.value;
            medicSelect.innerHTML = `<option value="">— Do not remove —</option>`;
            harms.forEach((h, idx) => {
              if (h.level <= preview.effectiveMedicTier) {
                const opt = document.createElement("option");
                opt.value = String(idx);
                opt.textContent = `L${h.level}: ${h.label}`;
                if (prevChoice === String(idx)) opt.selected = true;
                medicSelect.appendChild(opt);
              }
            });
          }
        }

        const removedIdx =
          medicSelect && medicSelect.value !== "" ? Number(medicSelect.value) : null;
        renderRenameList(preview.willFill, removedIdx);
      };

      ticksInput?.addEventListener("input", syncAll);
      tierSelect?.addEventListener("change", syncAll);
      medicSelect?.addEventListener("change", () => {
        const ticks = Math.max(0, Number(ticksInput?.value ?? 0));
        const medicTier = getSelectedTier();
        const preview = computeRecoveryPreview(currentHealing, ticks, medicTier);
        const removedIdx = medicSelect.value !== "" ? Number(medicSelect.value) : null;
        renderRenameList(preview.willFill, removedIdx);
      });
      syncAll();
    },
    buttons: [
      {
        action: "confirm",
        label: "Confirm Recovery",
        default: true,
        callback: (_ev, _btn, dialog) => {
          const el = dialog.element;
          const ticks = Math.max(
            0,
            Number(el.querySelector<HTMLInputElement>('input[name="ticks"]')?.value ?? 0),
          );
          const tierSelect = el.querySelector<HTMLSelectElement>('select[name="medicSelection"]');
          const selectedOpt = tierSelect?.selectedOptions[0];
          const medicTier = Math.max(0, Number(selectedOpt?.dataset.tier ?? 0));
          const medicName = selectedOpt?.dataset.medicName ?? "";
          const supplyClockUuid = selectedOpt?.dataset.supplyClockUuid ?? "";
          const medicRaw = el.querySelector<HTMLSelectElement>('select[name="medicHarmIndex"]')?.value ?? "";
          const medicRemovedIndex = medicRaw !== "" ? Number(medicRaw) : null;
          const renamedByIndex: Record<number, string> = {};
          el.querySelectorAll<HTMLInputElement>("input[data-rename-index]").forEach((inp) => {
            const idx = Number(inp.dataset.renameIndex ?? -1);
            if (idx >= 0) renamedByIndex[idx] = inp.value;
          });
          return { ticks, medicTier, medicName, supplyClockUuid, medicRemovedIndex, renamedByIndex };
        },
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as
    | {
        ticks: number;
        medicTier: number;
        medicName: string;
        supplyClockUuid: string;
        medicRemovedIndex: number | null;
        renamedByIndex: Record<number, string>;
      }
    | string
    | null;

  if (!result || typeof result === "string") return;
  if (!(await consumeDowntimeAction(actor))) return;

  const outcome = applyRecoveryOutcome(
    harms,
    currentHealing,
    result.ticks,
    result.medicTier,
    result.medicRemovedIndex,
    result.renamedByIndex,
  );

  await actor.update({
    "system.harm.entries": outcome.nextHarms,
    "system.harm.healingValue": outcome.nextHealing,
  });

  const parts: string[] = [`Recover: +${result.ticks} Healing tick(s)`];
  if (result.medicName) parts.push(`Medic: ${escapeHtml(result.medicName)} (Tier ${result.medicTier})`);
  if (outcome.removedByMedic) parts.push(`Medic removed "${escapeHtml(outcome.removedByMedic)}"`);
  if (outcome.willFill) parts.push("Healing filled (remaining Harm stepped down)");
  await recordLogNote("downtime", actor, parts.join(" · "));

  if (result.supplyClockUuid) {
    const supplyClockDoc = await fromUuid(result.supplyClockUuid);
    if (supplyClockDoc && "items" in supplyClockDoc && supplyClockDoc.type === "clock") {
      await postSupplyClockTickPrompt(
        supplyClockDoc,
        actor,
        `Recovered with Supply Medic: ${result.medicName || "Medic"}`,
      );
    }
  }
}

/**
 * Prompt to log a scene event against one of the Character's XP Triggers.
 *
 * @param actor - Character Actor logging XP.
 * @param triggerIndex - Index of the trigger in `system.levelUp.triggers`.
 */
export async function openXpTriggerEventDialog(
  actor: DisjunctusActor,
  triggerIndex: number,
): Promise<void> {
  const rawTriggers = getAdvancementSystem(actor).triggers;
  const triggers =
    actor.type === "crew"
      ? resolveCrewXpTriggers(rawTriggers)
      : resolveCharacterXpTriggers(
          rawTriggers,
          (() => {
            const cls = actor.items.contents.find((i) => i.type === "class");
            return cls ? getClassSystem(cls).nature : [];
          })(),
        );
  const target = triggers[triggerIndex];
  if (!target) return;

  const content = `
    <form class="disjunctus-roll-dialog">
      <p><strong>${escapeHtml(target.label)}</strong></p>
      <div class="form-group">
        <label>What did you do?</label>
        <textarea name="eventText" rows="3" placeholder="Describe the event..."></textarea>
      </div>
    </form>
  `;

  const eventText = (await foundry.applications.api.DialogV2.wait({
    window: { title: "Log XP Trigger Event" },
    content,
    buttons: [
      {
        action: "log",
        label: "Log Event",
        default: true,
        callback: (_ev, _btn, dialog) =>
          dialog.element.querySelector<HTMLTextAreaElement>('textarea[name="eventText"]')?.value.trim() ??
          "",
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as string | null;

  if (!eventText || eventText === "cancel") return;

  const nextTriggers = triggers.map((t, i) =>
    i === triggerIndex ? { ...t, events: [...t.events, eventText] } : t,
  );
  await actor.update({ "system.levelUp.triggers": nextTriggers });
  await recordLogNote(
    "xp",
    actor,
    `XP Trigger (#${triggerIndex + 1}): ${escapeHtml(eventText)}`,
  );
}

/**
 * Prompt the GM to award or adjust XP directly on a Character or Crew Actor.
 * Strictly guarded so non-GM clients cannot invoke it.
 *
 * @param actor - Target Character or Crew Actor.
 */
export async function openGrantXpDialog(actor: DisjunctusActor): Promise<void> {
  if (game.user?.isGM !== true) return;

  const { xp: currentXp } = getAdvancementSystem(actor);
  const presets = [1, 2, 4, 6];
  const presetsHtml = presets
    .map(
      (val) =>
        `<button type="button" class="gm-xp-preset-btn" data-xp-preset="${val}">+${val}</button>`,
    )
    .join("");

  const content = `
    <form class="disjunctus-roll-dialog">
      <p><strong>${escapeHtml(actor.name)}</strong> — Current XP: <strong>${currentXp}</strong></p>
      <div class="form-group">
        <label>Quick Presets</label>
        <div class="gm-xp-presets">${presetsHtml}</div>
      </div>
      <div class="form-group">
        <label>XP Amount</label>
        <input type="number" name="amount" value="1" step="1" />
      </div>
      <div class="form-group">
        <label>Reason (Optional)</label>
        <input type="text" name="reason" placeholder="e.g., Great RP, Quest milestone..." />
      </div>
    </form>
  `;

  interface GrantXpResult {
    readonly delta: number;
    readonly reason: string;
  }

  const result = (await foundry.applications.api.DialogV2.wait({
    window: { title: `Award XP: ${actor.name}` },
    content,
    render: (_ev, dialog) => {
      const amountInput = dialog.element.querySelector<HTMLInputElement>('input[name="amount"]');
      dialog.element.querySelectorAll<HTMLButtonElement>("[data-xp-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (!amountInput) return;
          amountInput.value = btn.dataset.xpPreset ?? "1";
          amountInput.focus();
        });
      });
    },
    buttons: [
      {
        action: "award",
        label: "Award XP",
        default: true,
        callback: (_ev, _btn, dialog): GrantXpResult | null => {
          const rawAmount = Number(
            dialog.element.querySelector<HTMLInputElement>('input[name="amount"]')?.value ?? "0",
          );
          if (!Number.isFinite(rawAmount) || Math.trunc(rawAmount) === 0) return null;
          const reason =
            dialog.element.querySelector<HTMLInputElement>('input[name="reason"]')?.value.trim() ??
            "";
          return { delta: Math.trunc(rawAmount), reason };
        },
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as GrantXpResult | string | null;

  if (!result || typeof result !== "object") return;

  const nextXp = computeAdjustedXp(currentXp, result.delta);
  await actor.update({ "system.levelUp.xp": nextXp });

  const actionLabel =
    result.delta > 0 ? `GM awarded +${result.delta} XP` : `GM adjusted XP by ${result.delta}`;
  const reasonSuffix = result.reason ? ` — ${escapeHtml(result.reason)}` : "";
  await recordLogNote(
    "xp",
    actor,
    `${actionLabel} (${currentXp} → ${nextXp})${reasonSuffix}`,
  );
}
