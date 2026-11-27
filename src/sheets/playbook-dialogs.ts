import { escapeHtml } from "../logic/text.js";
import { getAbilitySystem, getClassSystem, getHeritageSystem } from "../types/system.js";
import { resolveWorldItem } from "./sheet-helpers.js";

interface AbilityChoiceInfo {
  readonly ref: string;
  readonly name: string;
  readonly summary: string;
}

async function resolveAbilityChoiceInfo(rawRef: string): Promise<AbilityChoiceInfo> {
  const trimmed = rawRef.trim();
  const doc = await resolveWorldItem(trimmed, ["ability"]);
  return {
    ref: trimmed,
    name: doc?.name ?? (trimmed.includes(".") ? (trimmed.split(".").pop() ?? trimmed) : trimmed),
    summary: doc ? getAbilitySystem(doc).summary : "",
  };
}

function buildAbilityChoiceCardsHtml(
  choices: readonly AbilityChoiceInfo[],
  inputName: string,
): string {
  const cards = choices
    .map(
      (choice, idx) => `
        <label class="kit-choice-card">
          <input type="radio" name="${inputName}" value="${idx}" ${idx === 0 ? "checked" : ""} />
          <span>
            <strong>${escapeHtml(choice.name)}</strong>
            ${choice.summary ? `<div class="choice-summary">${choice.summary}</div>` : ""}
          </span>
        </label>
      `,
    )
    .join("");
  return `
    ${cards}
    <label class="kit-choice-card">
      <input type="radio" name="${inputName}" value="-1" />
      <span><strong>None</strong></span>
    </label>
  `;
}

/**
 * Result of the Class drop setup prompt (`kitIndex` + single chosen starting `abilityRef`).
 */
export interface ClassSetupSelection {
  readonly kitIndex: number | null;
  readonly abilityRef: string | null;
  readonly cancelled: boolean;
}

/**
 * Prompt the player to select a starting Kit and one starting Ability when
 * dropping a Class Item onto a Character sheet.
 *
 * @param classItem - Dropped `class` Item document.
 * @returns Selected kit index, chosen ability reference (or `null`), and cancellation state.
 */
export async function openChooseClassSetupDialog(classItem: Item): Promise<ClassSetupSelection> {
  const classSys = getClassSystem(classItem);
  const rawKits = classSys.kits;
  const rawAbilities = classSys.startingAbilities.filter((s) => s.trim().length > 0);

  if (rawKits.length === 0 && rawAbilities.length === 0) {
    return { kitIndex: null, abilityRef: null, cancelled: false };
  }

  const abilityChoices = await Promise.all(rawAbilities.map((ref) => resolveAbilityChoiceInfo(ref)));

  const kitCardsHtml = rawKits
    .map((kit, idx) => {
      const name = kit.name || `Kit ${idx + 1}`;
      const actions = kit.actions
        .filter((a) => a.pips > 0 && a.action)
        .map((a) => `${a.action} ${a.pips}`)
        .join(", ");
      const items = kit.startingItems
        .map((s) => {
          const found = s.item.includes(".") ? game.items.get(s.item.split(".").pop() ?? "") : null;
          const label = found?.name ?? s.item;
          return s.fine ? `Fine ${label}` : label;
        })
        .filter(Boolean)
        .join(", ");
      return `
        <label class="kit-choice-card">
          <input type="radio" name="kitIndex" value="${idx}" ${idx === 0 ? "checked" : ""} />
          <span>
            <strong>${escapeHtml(name)}</strong>
            ${actions ? `<small class="muted"> (${escapeHtml(actions)})</small>` : ""}
            ${items ? `<br/><small>${escapeHtml(items)}</small>` : ""}
          </span>
        </label>
      `;
    })
    .join("");

  const kitsSectionHtml =
    rawKits.length > 0
      ? `
        <p>Choose a starting kit for <strong>${escapeHtml(classItem.name)}</strong>:</p>
        <div class="kit-choices-list">
          ${kitCardsHtml}
          <label class="kit-choice-card">
            <input type="radio" name="kitIndex" value="-1" />
            <span><strong>None (No Kit)</strong></span>
          </label>
        </div>
      `
      : "";

  const abilitiesSectionHtml =
    abilityChoices.length > 0
      ? `
        <p>Choose <strong>1 starting ability</strong>:</p>
        <div class="kit-choices-list">
          ${buildAbilityChoiceCardsHtml(abilityChoices, "abilityIndex")}
        </div>
      `
      : "";

  const content = `
    <form class="disjunctus-roll-dialog">
      ${kitsSectionHtml}
      ${abilitiesSectionHtml}
    </form>
  `;

  const picked = (await foundry.applications.api.DialogV2.wait({
    window: { title: `Setup Class — ${classItem.name}` },
    content,
    buttons: [
      {
        action: "choose",
        label: "Confirm",
        default: true,
        callback: (_ev, _btn, dialog) => {
          const kitVal = Number(
            dialog.element.querySelector<HTMLInputElement>('input[name="kitIndex"]:checked')?.value ?? -1,
          );
          const abilityVal = Number(
            dialog.element.querySelector<HTMLInputElement>('input[name="abilityIndex"]:checked')?.value ?? -1,
          );
          return { kitVal, abilityVal };
        },
      },
      {
        action: "skip",
        label: "Class Only",
        callback: () => ({ kitVal: -1, abilityVal: -1 }),
      },
    ],
    rejectClose: false,
  })) as { kitVal: number; abilityVal: number } | string | null;

  if (!picked || typeof picked === "string") {
    return { kitIndex: null, abilityRef: null, cancelled: true };
  }

  return {
    kitIndex: picked.kitVal >= 0 && picked.kitVal < rawKits.length ? picked.kitVal : null,
    abilityRef:
      picked.abilityVal >= 0 && picked.abilityVal < abilityChoices.length
        ? (abilityChoices[picked.abilityVal]?.ref ?? null)
        : null,
    cancelled: false,
  };
}

/**
 * Prompt the player to select one starting Force Power when dropping a Heritage
 * Item onto a Character sheet.
 *
 * @param heritageItem - Dropped `heritage` Item document.
 * @returns Chosen starting Force Power reference (or `null`) and cancellation state.
 */
export async function openChooseHeritagePowerDialog(
  heritageItem: Item,
): Promise<{ readonly powerRef: string | null; readonly cancelled: boolean }> {
  const rawPowers = getHeritageSystem(heritageItem).startingPowers.filter((s) => s.trim().length > 0);
  if (rawPowers.length === 0) {
    return { powerRef: null, cancelled: false };
  }

  const powerChoices = await Promise.all(rawPowers.map((ref) => resolveAbilityChoiceInfo(ref)));
  const content = `
    <form class="disjunctus-roll-dialog">
      <p>Choose <strong>1 starting Force Power</strong> for <strong>${escapeHtml(heritageItem.name)}</strong>:</p>
      <div class="kit-choices-list">
        ${buildAbilityChoiceCardsHtml(powerChoices, "powerIndex")}
      </div>
    </form>
  `;

  const picked = (await foundry.applications.api.DialogV2.wait({
    window: { title: `Setup Heritage — ${heritageItem.name}` },
    content,
    buttons: [
      {
        action: "choose",
        label: "Confirm",
        default: true,
        callback: (_ev, _btn, dialog) =>
          Number(
            dialog.element.querySelector<HTMLInputElement>('input[name="powerIndex"]:checked')?.value ?? -1,
          ),
      },
      { action: "skip", label: "Heritage Only", callback: () => -1 },
    ],
    rejectClose: false,
  })) as number | string | null;

  if (typeof picked !== "number") {
    return { powerRef: null, cancelled: true };
  }
  return {
    powerRef: picked >= 0 && picked < powerChoices.length ? (powerChoices[picked]?.ref ?? null) : null,
    cancelled: false,
  };
}
