import {
  ATTRIBUTE_ACTIONS,
  ATTRIBUTE_KEYS,
  DEFAULT_CREW_XP_TRIGGERS,
  DEFAULT_XP_TRIGGERS,
  FLASHBACK_TIERS,
  type AttributeKey,
  type FlashbackTierKey,
} from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { advanceWorldClock, createCategorizedClock } from "../documents/clock.js";
import { recordLogNote, recordSheetChange } from "../logging/change-log.js";
import type { ClockViewData } from "../logic/clocks.js";
import {
  applyRecoveryOutcome,
  computeCoinPayment,
  computeRecoveryPreview,
  computeWorkProjectTicks,
  type DowntimeHarmEntry,
} from "../logic/downtime.js";
import { computeStressChange } from "../logic/stress.js";
import { escapeHtml } from "../logic/text.js";

/**
 * Consume one Downtime action slot or spend 1 Coin (2 Stash fallback) when
 * `system.downtime.spendCoin` is enabled. Auto-checks `spendCoin` after reaching 2 free actions.
 *
 * @param actor - Character Actor taking a Downtime action.
 * @returns `true` if affordable/recorded, `false` if blocked by insufficient Coin/Stash.
 */
export async function consumeDowntimeAction(actor: DisjunctusActor): Promise<boolean> {
  const dt = (actor.system.downtime ?? {}) as { actionsTaken?: number; spendCoin?: boolean };
  const actionsTaken = typeof dt.actionsTaken === "number" ? dt.actionsTaken : 0;
  const spendCoin = dt.spendCoin === true;

  if (spendCoin) {
    const coin = typeof actor.system.coin === "number" ? actor.system.coin : 0;
    const stash = typeof actor.system.stash === "number" ? actor.system.stash : 0;
    const payment = computeCoinPayment(coin, stash, 1);
    if (!payment.canAfford) {
      ui.notifications.warn("Not enough Coin or Stash to spend Coin on an extra Downtime action.");
      return false;
    }
    await actor.update({
      "system.coin": payment.nextCoin,
      "system.stash": payment.nextStash,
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

  const stress = (actor.system.stress ?? {}) as { value?: number; max?: number };
  const currentVal = typeof stress.value === "number" ? stress.value : 0;
  const maxVal = typeof stress.max === "number" ? stress.max : 6;
  const tempted = actor.system.tempted === true;
  const actualized = actor.system.actualized === true;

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
    await recordSheetChange("stress", actor, "Tempted: No → Yes", "system.tempted", false, true);
    ui.notifications.warn(`${actor.name} has entered Temptation!`);
  } else if (stressRes.triggeredTrauma) {
    ui.notifications.error(`${actor.name} suffered a Trauma from Stress overflow!`);
  }
}

/**
 * Prompt the player to explain why they are invoking a Harm or Trauma condition,
 * granting `+1 XP` immediately upon confirmation.
 *
 * @param actor - Character Actor invoking Harm or Trauma.
 * @param kind - `"Harm"` or `"Trauma"`.
 * @param label - Name of the Harm or Trauma condition.
 */
export async function openInvokeDialog(
  actor: DisjunctusActor,
  kind: "Harm" | "Trauma",
  label: string,
): Promise<void> {
  const content = `
    <form class="disjunctus-roll-dialog">
      <p>Invoking <strong>${kind}: ${escapeHtml(label)}</strong> grants <strong>+1 XP</strong>.</p>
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
        label: "Confirm (+1 XP)",
        default: true,
        callback: (_ev, _btn, dialog) =>
          dialog.element.querySelector<HTMLTextAreaElement>('textarea[name="reason"]')?.value.trim() ?? "",
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as string | null;

  if (reason === null || reason === "cancel") return;

  const lvl = (actor.system.levelUp ?? {}) as { xp?: number };
  const currentXp = typeof lvl.xp === "number" ? lvl.xp : 0;
  const nextXp = currentXp + 1;
  const suffix = reason ? `: ${escapeHtml(reason)}` : "";
  await actor.updateLogged(
    "xp",
    `Invoked ${kind} (${escapeHtml(label)})${suffix} (+1 XP: ${currentXp} → ${nextXp})`,
    "system.levelUp.xp",
    nextXp,
  );
}

/**
 * Prompt to work on an existing or newly created Project Clock using an Attribute
 * or visible Action plus `-4..+4` bonus ticks.
 *
 * @param actor - Character Actor working on a project.
 * @param projectClocks - Currently linked Project clocks.
 */
export async function openWorkProjectDialog(
  actor: DisjunctusActor,
  projectClocks: ReadonlyArray<ClockViewData>,
): Promise<void> {
  const statOptions: Array<{ key: string; label: string; pips: number }> = [];
  const rawAttrs = (actor.system.attributes ?? {}) as Record<
    AttributeKey,
    {
      actions?: Record<string, { pips?: number; forcePips?: number; visible?: boolean }>;
    }
  >;

  const isForceSensitive = actor.system.forceSensitive === true;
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
      const actionState = rawAttrs[attrKey]?.actions?.[actionKey];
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

  const projectOptsHtml = [
    ...projectClocks.map(
      (c) => `<option value="${c.uuid}">${escapeHtml(c.name)} (${c.value}/${c.totalMax})</option>`,
    ),
    `<option value="__new__">+ New Project...</option>`,
  ].join("");

  const statOptsHtml = statOptions
    .map((s) => `<option value="${s.key}" data-pips="${s.pips}">${escapeHtml(s.label)}</option>`)
    .join("");

  const content = `
    <form class="disjunctus-roll-dialog">
      <div class="form-group">
        <label>Project Clock</label>
        <select name="clockUuid">${projectOptsHtml}</select>
      </div>
      <div class="form-group" data-new-project-group>
        <label>New Project Name</label>
        <input type="text" name="newProjectName" placeholder="e.g., Decode Sith Holocron" />
      </div>
      <div class="form-group">
        <label>Action or Attribute</label>
        <select name="stat">${statOptsHtml}</select>
      </div>
      <div class="form-group">
        <label>Bonus Ticks (-4 to +4)</label>
        <input type="number" name="bonusTicks" value="0" min="-4" max="4" />
      </div>
      <p class="muted" data-ticks-preview></p>
    </form>
  `;

  const result = (await foundry.applications.api.DialogV2.wait({
    window: { title: "Work on Project" },
    content,
    render: (_ev, dialog) => {
      const el = dialog.element;
      const clockSel = el.querySelector<HTMLSelectElement>('select[name="clockUuid"]');
      const newGroup = el.querySelector<HTMLElement>("[data-new-project-group]");
      const statSel = el.querySelector<HTMLSelectElement>('select[name="stat"]');
      const bonusInput = el.querySelector<HTMLInputElement>('input[name="bonusTicks"]');
      const previewEl = el.querySelector<HTMLElement>("[data-ticks-preview]");

      const sync = (): void => {
        if (newGroup && clockSel) {
          newGroup.style.display = clockSel.value === "__new__" ? "" : "none";
        }
        const selectedOpt = statSel?.selectedOptions[0];
        const statPips = Number(selectedOpt?.dataset.pips ?? 0);
        const bonus = Number(bonusInput?.value ?? 0);
        const ticks = computeWorkProjectTicks(statPips, bonus);
        if (previewEl) {
          previewEl.textContent = `Ticks to add: ${ticks}`;
        }
      };

      clockSel?.addEventListener("change", sync);
      statSel?.addEventListener("change", sync);
      bonusInput?.addEventListener("input", sync);
      sync();
    },
    buttons: [
      {
        action: "work",
        label: "Add Ticks",
        default: true,
        callback: (_ev, _btn, dialog) => {
          const clockUuid =
            dialog.element.querySelector<HTMLSelectElement>('select[name="clockUuid"]')?.value ?? "__new__";
          const newName =
            dialog.element.querySelector<HTMLInputElement>('input[name="newProjectName"]')?.value.trim() ??
            "New Project";
          const statSel = dialog.element.querySelector<HTMLSelectElement>('select[name="stat"]');
          const statPips = Number(statSel?.selectedOptions[0]?.dataset.pips ?? 0);
          const statLabel = statSel?.selectedOptions[0]?.textContent?.trim() ?? "Action";
          const bonus = Number(
            dialog.element.querySelector<HTMLInputElement>('input[name="bonusTicks"]')?.value ?? 0,
          );
          return {
            clockUuid,
            newName: newName || "New Project",
            statPips,
            statLabel,
            bonus,
          };
        },
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as
    | { clockUuid: string; newName: string; statPips: number; statLabel: string; bonus: number }
    | string
    | null;

  if (!result || typeof result === "string") return;

  if (!(await consumeDowntimeAction(actor))) return;

  let clockDoc: Actor | undefined | null = null;
  if (result.clockUuid === "__new__") {
    clockDoc = await createCategorizedClock("project", actor, result.newName);
  } else {
    const doc = await fromUuid(result.clockUuid);
    clockDoc = doc?.type === "clock" ? (doc as Actor) : null;
  }

  if (!clockDoc) {
    ui.notifications.warn("Could not resolve Project clock.");
    return;
  }

  const ticksToAdd = computeWorkProjectTicks(result.statPips, result.bonus);
  const beforeVal = typeof clockDoc.system.value === "number" ? clockDoc.system.value : 0;
  if (ticksToAdd > 0) {
    await advanceWorldClock(clockDoc, ticksToAdd);
  }
  const afterVal = typeof clockDoc.system.value === "number" ? clockDoc.system.value : beforeVal;

  await recordLogNote(
    "downtime",
    actor,
    `Worked on Project (${escapeHtml(clockDoc.name)}) with ${escapeHtml(result.statLabel)}: +${ticksToAdd} tick(s) (${beforeVal} → ${afterVal})`,
  );
}

/**
 * Prompt for Downtime Recovery: choose Healing ticks and Medic tier (`0..4`),
 * dynamically reveal Medic harm removal (`+1` tier if filling) and harm rename inputs
 * when filling the Healing clock, and apply the changes.
 *
 * @param actor - Character Actor recovering Harm.
 */
export async function openRecoverDialog(actor: DisjunctusActor): Promise<void> {
  const harmObj = (actor.system.harm ?? {}) as {
    entries?: DowntimeHarmEntry[];
    healingValue?: number;
  };
  const harms = Array.isArray(harmObj.entries) ? harmObj.entries : [];
  const currentHealing = typeof harmObj.healingValue === "number" ? harmObj.healingValue : 0;

  if (harms.length === 0) {
    ui.notifications.info("No Harm to recover.");
    return;
  }

  const content = `
    <form class="disjunctus-roll-dialog">
      <div class="form-group">
        <label>Healing Ticks to Add</label>
        <input type="number" name="ticks" value="1" min="0" max="8" />
      </div>
      <div class="form-group">
        <label>Medic Tier (0 = None)</label>
        <select name="medicTier">
          <option value="0" selected>0 — No Medic</option>
          <option value="1">Tier 1</option>
          <option value="2">Tier 2</option>
          <option value="3">Tier 3</option>
          <option value="4">Tier 4</option>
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
      const tierSelect = el.querySelector<HTMLSelectElement>('select[name="medicTier"]');
      const previewEl = el.querySelector<HTMLElement>("[data-recovery-preview]");
      const medicSection = el.querySelector<HTMLElement>("[data-medic-section]");
      const medicLabel = el.querySelector<HTMLElement>("[data-medic-label]");
      const medicSelect = el.querySelector<HTMLSelectElement>('select[name="medicHarmIndex"]');
      const renameSection = el.querySelector<HTMLElement>("[data-rename-section]");
      const renameList = el.querySelector<HTMLElement>("[data-rename-list]");

      const draftRenames = new Map<number, string>();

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
        const medicTier = Math.max(0, Number(tierSelect?.value ?? 0));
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
        const medicTier = Math.max(0, Number(tierSelect?.value ?? 0));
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
          const medicTier = Math.max(
            0,
            Number(el.querySelector<HTMLSelectElement>('select[name="medicTier"]')?.value ?? 0),
          );
          const medicRaw = el.querySelector<HTMLSelectElement>('select[name="medicHarmIndex"]')?.value ?? "";
          const medicRemovedIndex = medicRaw !== "" ? Number(medicRaw) : null;
          const renamedByIndex: Record<number, string> = {};
          el.querySelectorAll<HTMLInputElement>("input[data-rename-index]").forEach((inp) => {
            const idx = Number(inp.dataset.renameIndex ?? -1);
            if (idx >= 0) renamedByIndex[idx] = inp.value;
          });
          return { ticks, medicTier, medicRemovedIndex, renamedByIndex };
        },
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as
    | {
        ticks: number;
        medicTier: number;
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
  if (outcome.removedByMedic) parts.push(`Medic removed "${escapeHtml(outcome.removedByMedic)}"`);
  if (outcome.willFill) parts.push("Healing filled (remaining Harm stepped down)");
  await recordLogNote("downtime", actor, parts.join(" · "));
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
  const lvl = (actor.system.levelUp ?? {}) as {
    triggers?: Array<{ label: string; events: string[] }>;
  };
  const rawTriggers = Array.isArray(lvl.triggers) ? lvl.triggers : [];
  const triggers =
    rawTriggers.length > 0
      ? rawTriggers
      : (actor.type === "crew" ? DEFAULT_CREW_XP_TRIGGERS : DEFAULT_XP_TRIGGERS).map((label) => ({
          label,
          events: [] as string[],
        }));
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
