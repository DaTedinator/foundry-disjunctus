import {
  ATTRIBUTE_ACTIONS,
  ATTRIBUTE_KEYS,
  STANDARD_TRAUMA_CONDITIONS,
  type AttributeKey,
} from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { recordCompoundSheetChange } from "../logging/change-log.js";
import { getTraditionActionVerb } from "../logic/event-builders.js";
import type { PublicLogPayload } from "../logic/public-logs.js";
import { escapeHtml } from "../logic/text.js";
import {
  getCharacterSystem,
  getHeritageSystem,
  type ArmorEntry,
  type HarmEntry,
} from "../types/system.js";

export type { ArmorEntry, HarmEntry };

/**
 * Open the Edit Attribute dialog to configure name mode, custom label, bonus,
 * and which actions are visible on the sheet.
 *
 * @param actor - Target Character Actor.
 * @param attrKey - Attribute key to edit.
 */
export async function openEditAttributeDialog(
  actor: DisjunctusActor,
  attrKey: AttributeKey,
): Promise<void> {
  const attr = getCharacterSystem(actor).attributes[attrKey];
  const mode = attr.labelMode;
  const customLabel = attr.customLabel;
  const bonus = attr.bonus;

  const actionCheckboxes = ATTRIBUTE_ACTIONS[attrKey]
    .map((aKey) => {
      const checked = attr.actions[aKey]?.visible === true ? "checked" : "";
      const label = aKey.charAt(0).toUpperCase() + aKey.slice(1);
      return `<label><input type="checkbox" name="act_${aKey}" ${checked} /> ${label}</label>`;
    })
    .join("<br/>");

  const content = `
    <form class="disjunctus-roll-dialog">
      <div class="form-group">
        <label>Name Mode</label>
        <select name="labelMode">
          <option value="heritage" ${mode === "heritage" ? "selected" : ""}>Heritage-Determined</option>
          <option value="original" ${mode === "original" ? "selected" : ""}>Original (${attrKey})</option>
          <option value="custom" ${mode === "custom" ? "selected" : ""}>Custom</option>
        </select>
      </div>
      <div class="form-group">
        <label>Custom Name</label>
        <input type="text" name="customLabel" value="${escapeHtml(customLabel)}" />
      </div>
      <div class="form-group">
        <label>Attribute Bonus (0–2)</label>
        <input type="number" name="bonus" value="${bonus}" min="0" max="2" />
      </div>
      <div class="form-group">
        <strong>Actions on Sheet:</strong><br/>
        ${actionCheckboxes}
      </div>
    </form>
  `;

  const saved = (await foundry.applications.api.DialogV2.wait({
    window: { title: `Edit Attribute — ${attrKey}` },
    content,
    buttons: [
      {
        action: "save",
        label: "Save",
        default: true,
        callback: (_ev, _btn, dialog) => {
          const form = dialog.element.querySelector("form");
          const labelMode =
            form?.querySelector<HTMLSelectElement>('select[name="labelMode"]')?.value ?? "heritage";
          const custom = form?.querySelector<HTMLInputElement>('input[name="customLabel"]')?.value ?? "";
          const nextBonus = Math.max(
            0,
            Math.min(2, Number(form?.querySelector<HTMLInputElement>('input[name="bonus"]')?.value ?? 0)),
          );
          const updates: Record<string, unknown> = {
            [`system.attributes.${attrKey}.labelMode`]: labelMode,
            [`system.attributes.${attrKey}.customLabel`]: custom,
            [`system.attributes.${attrKey}.bonus`]: nextBonus,
          };
          for (const aKey of ATTRIBUTE_ACTIONS[attrKey]) {
            const cb = form?.querySelector<HTMLInputElement>(`input[name="act_${aKey}"]`);
            updates[`system.attributes.${attrKey}.actions.${aKey}.visible`] = cb?.checked === true;
          }
          return updates;
        },
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as Record<string, unknown> | string | null;

  if (saved && typeof saved === "object") {
    await actor.update(saved);
  }
}

/**
 * Prompt to add or remove a Trauma condition (standard or custom) in `trauma.conditions`.
 *
 * @param actor - Target Character Actor.
 */
export async function openAddTraumaDialog(actor: DisjunctusActor): Promise<void> {
  const current = getCharacterSystem(actor).trauma.conditions;

  const activeChipsHtml =
    current.length > 0
      ? `<div class="form-group">
           <label>Current Traumas (click × to remove)</label>
           <div class="tags-row" data-active-traumas>
             ${current
               .map(
                 (c) =>
                   `<span class="tag">${escapeHtml(c)} <button type="button" class="subtle-x" data-remove-trauma="${escapeHtml(c)}" title="Remove Trauma">×</button></span>`,
               )
               .join("")}
           </div>
         </div>`
      : "";

  const availablePresets = STANDARD_TRAUMA_CONDITIONS.filter((c) => !current.includes(c));
  const options = availablePresets.map((c) => `<option value="${c}">${c}</option>`).join("");
  const content = `
    <form class="disjunctus-roll-dialog">
      ${activeChipsHtml}
      <div class="form-group">
        <label>Add Trauma Condition</label>
        <select name="preset">
          ${options || `<option value="">— All standard conditions active —</option>`}
        </select>
      </div>
      <div class="form-group">
        <label>Or Custom</label>
        <input type="text" name="custom" placeholder="Optional custom condition..." />
      </div>
    </form>
  `;
  const chosen = (await foundry.applications.api.DialogV2.wait({
    window: { title: "Manage Trauma Conditions" },
    content,
    render: (_ev, dialog) => {
      dialog.element.querySelectorAll<HTMLButtonElement>("[data-remove-trauma]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const condition = btn.dataset.removeTrauma;
          if (!condition) return;
          const latest = getCharacterSystem(actor).trauma.conditions;
          const next = latest.filter((c) => c !== condition);
          await actor.updateLogged(
            "trauma",
            `Removed Trauma: ${condition}`,
            "system.trauma.conditions",
            next,
          );
          btn.closest(".tag")?.remove();
        });
      });
    },
    buttons: [
      {
        action: "add",
        label: "Add",
        default: true,
        callback: (_ev, _btn, dialog) => {
          const custom = dialog.element.querySelector<HTMLInputElement>('input[name="custom"]')?.value.trim();
          const preset = dialog.element.querySelector<HTMLSelectElement>('select[name="preset"]')?.value ?? "";
          return custom || preset;
        },
      },
      { action: "cancel", label: "Close" },
    ],
    rejectClose: false,
  })) as string | null;

  if (!chosen || chosen === "cancel") return;
  const latestTrauma = getCharacterSystem(actor).trauma.conditions;
  if (latestTrauma.includes(chosen)) return;

  const next = [...latestTrauma, chosen];
  const traumaMax = getCharacterSystem(actor).trauma.max;
  const publicLog: PublicLogPayload = {
    kind: "trauma",
    actorName: actor.name,
    condition: chosen,
    totalTraumas: next.length,
    maxTrauma: traumaMax,
    allConditions: next,
  };
  await actor.updateLogged(
    "trauma",
    `Added Trauma: ${chosen}`,
    "system.trauma.conditions",
    next,
    undefined,
    { publicLog },
  );
}

async function promptHarmForm(
  title: string,
  submitLabel: string,
  initial?: Partial<HarmEntry>,
): Promise<HarmEntry | null> {
  const initialLevel = initial?.level ?? 1;
  const initialLabel = escapeHtml(initial?.label ?? "");
  const showTough = initial !== undefined;
  const content = `
    <form class="disjunctus-roll-dialog">
      <div class="form-group">
        <label>Harm Level</label>
        <select name="level">
          <option value="1" ${initialLevel === 1 ? "selected" : ""}>1 (Lesser)</option>
          <option value="2" ${initialLevel === 2 ? "selected" : ""}>2 (Moderate)</option>
          <option value="3" ${initialLevel === 3 ? "selected" : ""}>3 (Severe)</option>
          <option value="4" ${initialLevel === 4 ? "selected" : ""}>4 (Fatal)</option>
        </select>
      </div>
      <div class="form-group">
        <label>Descriptor</label>
        <input type="text" name="label" value="${initialLabel}" placeholder="e.g., Blaster Burn" />
      </div>
      ${
        showTough
          ? `<div class="form-group">
               <label><input type="checkbox" name="toughedOut" ${initial?.toughedOut ? "checked" : ""} /> Toughed Out</label>
             </div>`
          : ""
      }
    </form>
  `;

  const result = (await foundry.applications.api.DialogV2.wait({
    window: { title },
    content,
    buttons: [
      {
        action: "confirm",
        label: submitLabel,
        default: true,
        callback: (_ev, _btn, dialog): HarmEntry => {
          const form = dialog.element.querySelector("form");
          const level = Number(form?.querySelector<HTMLSelectElement>('select[name="level"]')?.value ?? 1);
          const label = form?.querySelector<HTMLInputElement>('input[name="label"]')?.value.trim() ?? "";
          const toughInput = form?.querySelector<HTMLInputElement>('input[name="toughedOut"]');
          return {
            level: ([1, 2, 3, 4].includes(level) ? level : 1) as 1 | 2 | 3 | 4,
            label: label || `Level ${level} Harm`,
            toughedOut: toughInput ? toughInput.checked : (initial?.toughedOut ?? false),
          };
        },
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as HarmEntry | string | null;

  return result && typeof result === "object" ? result : null;
}

/**
 * Prompt to add a Harm entry (level `1..4` and descriptor).
 *
 * @param actor - Target Character Actor.
 */
export async function openAddHarmDialog(actor: DisjunctusActor): Promise<void> {
  const result = await promptHarmForm("Add Harm", "Add");
  if (!result) return;
  const harmSys = getCharacterSystem(actor).harm;
  const nextEntries = [...harmSys.entries, result];
  const publicLog: PublicLogPayload = {
    kind: "harm",
    actorName: actor.name,
    harmLabel: result.label,
    harmLevel: result.level,
    ...(harmSys.healingValue > 0 ? { clearedHealingFrom: harmSys.healingValue } : {}),
  };

  if (harmSys.healingValue > 0) {
    await actor.update({
      "system.harm.entries": nextEntries,
      "system.harm.healingValue": 0,
    });
    await recordCompoundSheetChange(
      "harm",
      actor,
      `Added Harm (${result.level}): ${result.label} (Healing ${harmSys.healingValue} → 0)`,
      [
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: "system.harm.entries",
          before: harmSys.entries,
          after: nextEntries,
        },
        {
          kind: "updateField",
          actorUuid: actor.uuid,
          path: "system.harm.healingValue",
          before: harmSys.healingValue,
          after: 0,
        },
      ],
      { publicLog },
    );
    return;
  }

  await actor.updateLogged(
    "harm",
    `Added Harm (${result.level}): ${result.label}`,
    "system.harm.entries",
    nextEntries,
    undefined,
    { publicLog },
  );
}

/**
 * Prompt to edit an existing Harm entry (`level`, `label`, `toughedOut`) by array index.
 *
 * @param actor - Target Character Actor.
 * @param index - Index inside `system.harm.entries`.
 */
export async function openEditHarmDialog(actor: DisjunctusActor, index: number): Promise<void> {
  const current = getCharacterSystem(actor).harm.entries;
  const existing = current[index];
  if (!existing) return;

  const result = await promptHarmForm("Edit Harm", "Save", existing);
  if (!result) return;

  const next = current.map((entry, i) => (i === index ? result : entry));
  await actor.updateLogged(
    "harm",
    `Edited Harm (${result.level}): ${result.label}`,
    "system.harm.entries",
    next,
  );
}

/**
 * Prompt to add a custom Armor box.
 *
 * @param actor - Target Character Actor.
 */
export async function openAddArmorDialog(actor: DisjunctusActor): Promise<void> {
  const label = (await foundry.applications.api.DialogV2.wait({
    window: { title: "Add Armor Box" },
    content: `<form class="disjunctus-roll-dialog"><div class="form-group"><label>Armor Label</label><input type="text" name="label" value="Armor" /></div></form>`,
    buttons: [
      {
        action: "add",
        label: "Add",
        default: true,
        callback: (_ev, _btn, dialog) =>
          dialog.element.querySelector<HTMLInputElement>('input[name="label"]')?.value.trim() || "Armor",
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as string | null;

  if (!label || label === "cancel") return;
  const current = getCharacterSystem(actor).armor.entries;
  await actor.updateLogged("armor", `Added Armor: ${label}`, "system.armor.entries", [
    ...current,
    { label, used: false },
  ]);
}

/**
 * Prompt to Reinterpret/Reject/Reforge or Edit a Heritage Tenet and optionally
 * reclaim an Attribute.
 *
 * @param actor - Target Character Actor.
 * @param tenetIndex - Index (`0..2`) of the tenet on the embedded Heritage.
 * @param isEditMode - `true` for Edit mode (shows actualized checkbox and `"none"` option).
 */
export async function openTenetDialog(
  actor: DisjunctusActor,
  tenetIndex: number,
  isEditMode: boolean,
): Promise<void> {
  const heritage = actor.items.contents.find((i) => i.type === "heritage");
  if (!heritage) return;

  const { tenets, alignment } = getHeritageSystem(heritage);
  const tenet = tenets[tenetIndex];
  if (!tenet) return;

  const {
    verb: actionVerb,
    pastVerb,
    status: nextStatus,
  } = getTraditionActionVerb(alignment);

  const actualizedCheckbox = isEditMode
    ? `<div class="form-group">
         <label><input type="checkbox" name="actualized" ${tenet.status !== "intact" ? "checked" : ""} /> Tenet Actualized</label>
       </div>`
    : "";

  const noneOption = isEditMode ? `<option value="none">None</option>` : "";
  const attrOptions = ATTRIBUTE_KEYS.map((k) => {
    const label = actor.derived?.attributes[k]?.displayName ?? k;
    return `<option value="${k}">${escapeHtml(label)} → ${k.charAt(0).toUpperCase() + k.slice(1)}</option>`;
  }).join("");

  const content = `
    <form class="disjunctus-roll-dialog">
      <p><strong>Original:</strong> ${escapeHtml(tenet.original)}</p>
      <div class="form-group">
        <label>Tenet Text</label>
        <textarea name="current" rows="3">${escapeHtml(tenet.current)}</textarea>
      </div>
      <div class="form-group">
        <label>Reclaim Attribute</label>
        <select name="reclaimAttr">${noneOption}${attrOptions}</select>
      </div>
      ${actualizedCheckbox}
    </form>
  `;

  const result = (await foundry.applications.api.DialogV2.wait({
    window: { title: isEditMode ? "Edit Tenet" : `${actionVerb} Tenet` },
    content,
    buttons: [
      {
        action: "save",
        label: "Save",
        default: true,
        callback: (_ev, _btn, dialog) => {
          const form = dialog.element.querySelector("form");
          const current =
            form?.querySelector<HTMLTextAreaElement>('textarea[name="current"]')?.value.trim() ?? tenet.current;
          const reclaimAttr = form?.querySelector<HTMLSelectElement>('select[name="reclaimAttr"]')?.value ?? "none";
          const actualizedCb = form?.querySelector<HTMLInputElement>('input[name="actualized"]');
          const markActualized = isEditMode ? actualizedCb?.checked === true : true;
          return { current, reclaimAttr, markActualized };
        },
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  })) as { current: string; reclaimAttr: string; markActualized: boolean } | string | null;

  if (!result || typeof result === "string") return;

  const nextTenets = tenets.map((t, i) =>
    i === tenetIndex
      ? { ...t, current: result.current, status: result.markActualized ? nextStatus : "intact" }
      : t,
  );
  const logLabel = isEditMode
    ? `Updated Tenet #${tenetIndex + 1}`
    : `${pastVerb} Tenet #${tenetIndex + 1}`;

  await actor.updateLogged("tenets", logLabel, "system.tenets", nextTenets, heritage.id);

  if (!isEditMode) {
    // Breaking Temptation exits Temptation and clears Stress under the single ReX log entry.
    await actor.update({
      "system.tempted": false,
      "system.stress.value": 0,
    });
  }

  if (result.reclaimAttr !== "none") {
    await actor.update({ [`system.attributes.${result.reclaimAttr}.reclaimed`]: true });
  }

  const allActualized = nextTenets.length >= 3 && nextTenets.every((t) => t.status !== "intact");
  const actorSys = getCharacterSystem(actor);
  if (allActualized && !actorSys.actualized) {
    const confirmActualize = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Fully Actualize?" },
      content:
        "<p>All three Heritage tenets have been changed. Do you wish to <strong>Fully Actualize</strong> now? (+3 Max Stress, Temptation disabled)</p>",
      rejectClose: false,
    });
    if (confirmActualize === true) {
      const currentMax = actorSys.stress.max;
      await actor.update({
        "system.actualized": true,
        "system.tempted": false,
        "system.stress.max": currentMax + 3,
      });
    }
  }
}
