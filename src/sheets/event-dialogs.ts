import type { DisjunctusActor } from "../documents/actor.js";
import {
  normalizeEventBlueprint,
  type EventBlueprint,
  type EventOption,
  type EventReward,
} from "../logic/events.js";
import { escapeHtml } from "../logic/text.js";
import { getAbilitySystem, getUpgradeSystem } from "../types/system.js";

type BuilderRewardKind =
  | "customText"
  | "addXp"
  | "addStash"
  | "addCoin"
  | "addAbility"
  | "unlockEnhancement"
  | "addSkill";

interface OptionDraftRow {
  readonly title: string;
  readonly description: string;
  readonly rewardKind: BuilderRewardKind;
  readonly textValue: string;
  readonly amountValue: number;
  readonly itemUuid: string;
  readonly enhancementRef: string;
}

interface EnhancementChoice {
  readonly ref: string;
  readonly label: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly itemType: "ability" | "upgrade";
  readonly enhancementIndex: number;
  readonly enhancementLabel: string;
  readonly enhancementEffect: string;
}

function collectAbilityCatalog(): ReadonlyArray<{ readonly uuid: string; readonly name: string; readonly category: string; readonly rarity: string; readonly forcePower: boolean; readonly summary: string }> {
  return game.items.contents
    .filter((i) => i.type === "ability")
    .map((i) => {
      const sys = getAbilitySystem(i);
      return {
        uuid: i.uuid,
        name: i.name,
        category: sys.category,
        rarity: sys.rarity,
        forcePower: sys.forcePower,
        summary: sys.summary,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function collectSkillCatalog(): ReadonlyArray<{ readonly uuid: string; readonly name: string; readonly forceSkill: boolean; readonly summary: string }> {
  return game.items.contents
    .filter((i) => i.type === "skill")
    .map((i) => {
      const sys = getSkillSystem(i);
      return {
        uuid: i.uuid,
        name: i.name,
        forceSkill: sys.forceSkill,
        summary: sys.summary,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function getSkillSystem(item: Item): { forceSkill: boolean; summary: string } {
  const sys = item.system as { forceSkill?: unknown; summary?: unknown };
  return {
    forceSkill: sys.forceSkill === true,
    summary: typeof sys.summary === "string" ? sys.summary : "",
  };
}

function collectEnhancementChoices(targetActor?: DisjunctusActor | null): EnhancementChoice[] {
  const choices: EnhancementChoice[] = [];
  const sourceItems = targetActor ? targetActor.items.contents : game.items.contents;
  for (const item of sourceItems) {
    if (item.type !== "ability" && item.type !== "upgrade") continue;
    const enhs =
      item.type === "upgrade"
        ? getUpgradeSystem(item).enhancements
        : getAbilitySystem(item).enhancements;
    enhs.forEach((enh, idx) => {
      if (targetActor && enh.unlocked) return;
      const enhLabel = enh.label || `Enhancement ${idx + 1}`;
      choices.push({
        ref: `${item.id}::${idx}`,
        label: `${item.name} — ${enhLabel}`,
        itemId: targetActor ? item.id : "",
        itemName: item.name,
        itemType: item.type as "ability" | "upgrade",
        enhancementIndex: idx,
        enhancementLabel: enhLabel,
        enhancementEffect: enh.effect,
      });
    });
  }
  return choices;
}

function toDraftRow(opt: EventOption): OptionDraftRow {
  const first = opt.rewards[0];
  if (!first) {
    return {
      title: opt.title,
      description: opt.description,
      rewardKind: "customText",
      textValue: opt.description || opt.title,
      amountValue: 1,
      itemUuid: "",
      enhancementRef: "",
    };
  }
  switch (first.kind) {
    case "addXp":
    case "addStash":
    case "addCoin":
      return {
        title: opt.title,
        description: opt.description,
        rewardKind: first.kind,
        textValue: "",
        amountValue: first.amount,
        itemUuid: "",
        enhancementRef: "",
      };
    case "addAbility":
    case "addSkill":
      return {
        title: opt.title,
        description: opt.description,
        rewardKind: first.kind,
        textValue: "",
        amountValue: 1,
        itemUuid: first.itemUuid,
        enhancementRef: "",
      };
    case "unlockEnhancement":
      return {
        title: opt.title,
        description: opt.description,
        rewardKind: "unlockEnhancement",
        textValue: "",
        amountValue: 1,
        itemUuid: "",
        enhancementRef: `${first.itemId ?? ""}::${first.enhancementIndex}`,
      };
    case "customText":
      return {
        title: opt.title,
        description: opt.description,
        rewardKind: "customText",
        textValue: first.text,
        amountValue: 1,
        itemUuid: "",
        enhancementRef: "",
      };
    default:
      return {
        title: opt.title,
        description: opt.description,
        rewardKind: "customText",
        textValue: opt.description || opt.title,
        amountValue: 1,
        itemUuid: "",
        enhancementRef: "",
      };
  }
}

function renderOptionRowHtml(
  row: OptionDraftRow,
  index: number,
  abilities: ReturnType<typeof collectAbilityCatalog>,
  skills: ReturnType<typeof collectSkillCatalog>,
  enhancements: readonly EnhancementChoice[],
): string {
  const abilityOpts = abilities
    .map((a) => `<option value="${escapeHtml(a.uuid)}" ${row.itemUuid === a.uuid ? "selected" : ""}>${escapeHtml(a.name)}</option>`)
    .join("");
  const skillOpts = skills
    .map((s) => `<option value="${escapeHtml(s.uuid)}" ${row.itemUuid === s.uuid ? "selected" : ""}>${escapeHtml(s.name)}</option>`)
    .join("");
  const enhOpts = enhancements
    .map((e) => `<option value="${escapeHtml(e.ref)}" ${row.enhancementRef === e.ref ? "selected" : ""}>${escapeHtml(e.label)}</option>`)
    .join("");

  const kindOptions: Array<{ key: BuilderRewardKind; label: string }> = [
    { key: "customText", label: "Custom Text / Arbitrary Reward" },
    { key: "addAbility", label: "Grant Ability / Force Power" },
    { key: "unlockEnhancement", label: "Unlock Enhancement" },
    { key: "addSkill", label: "Grant Skill" },
    { key: "addXp", label: "Add XP" },
    { key: "addStash", label: "Add Stash" },
    { key: "addCoin", label: "Add Coin" },
  ];

  const isText = row.rewardKind === "customText";
  const isAmount =
    row.rewardKind === "addXp" || row.rewardKind === "addStash" || row.rewardKind === "addCoin";
  const isAbility = row.rewardKind === "addAbility";
  const isSkill = row.rewardKind === "addSkill";
  const isEnh = row.rewardKind === "unlockEnhancement";

  return `
    <fieldset class="event-builder-option" data-opt-index="${index}">
      <legend>
        <span>Option ${index + 1}</span>
        <button type="button" class="subtle-x event-builder-remove" title="Remove Option">×</button>
      </legend>
      <div class="form-group">
        <label>Option Title</label>
        <input type="text" data-field="optTitle" value="${escapeHtml(row.title)}" placeholder="e.g., Gain Force Resonance" />
      </div>
      <div class="form-group">
        <label>Description</label>
        <input type="text" data-field="optDesc" value="${escapeHtml(row.description)}" placeholder="Optional flavor or instruction..." />
      </div>
      <div class="form-group">
        <label>Reward Type</label>
        <select data-field="rewardKind">
          ${kindOptions.map((o) => `<option value="${o.key}" ${row.rewardKind === o.key ? "selected" : ""}>${o.label}</option>`).join("")}
        </select>
      </div>
      <div class="form-group event-builder-sub" data-for="customText" ${isText ? "" : "hidden"}>
        <label>Effect / Reward Text</label>
        <input type="text" data-field="textValue" value="${escapeHtml(row.textValue)}" placeholder="e.g., Add 2 ticks to Syndicate Clock" />
      </div>
      <div class="form-group event-builder-sub" data-for="amount" ${isAmount ? "" : "hidden"}>
        <label>Amount</label>
        <input type="number" data-field="amountValue" value="${row.amountValue}" min="1" />
      </div>
      <div class="form-group event-builder-sub" data-for="addAbility" ${isAbility ? "" : "hidden"}>
        <label>Ability / Force Power</label>
        <select data-field="abilityUuid">${abilityOpts || '<option value="">(No Abilities in World)</option>'}</select>
      </div>
      <div class="form-group event-builder-sub" data-for="addSkill" ${isSkill ? "" : "hidden"}>
        <label>Skill</label>
        <select data-field="skillUuid">${skillOpts || '<option value="">(No Skills in World)</option>'}</select>
      </div>
      <div class="form-group event-builder-sub" data-for="unlockEnhancement" ${isEnh ? "" : "hidden"}>
        <label>Enhancement</label>
        <select data-field="enhancementRef">${enhOpts || '<option value="">(No Locked Enhancements Found)</option>'}</select>
      </div>
    </fieldset>
  `;
}

function syncSubFieldVisibility(rowEl: HTMLElement): void {
  const kind = rowEl.querySelector<HTMLSelectElement>('[data-field="rewardKind"]')?.value as BuilderRewardKind;
  rowEl.querySelectorAll<HTMLElement>(".event-builder-sub").forEach((sub) => {
    const target = sub.dataset.for;
    const visible =
      (target === "customText" && kind === "customText") ||
      (target === "amount" && (kind === "addXp" || kind === "addStash" || kind === "addCoin")) ||
      (target === "addAbility" && kind === "addAbility") ||
      (target === "addSkill" && kind === "addSkill") ||
      (target === "unlockEnhancement" && kind === "unlockEnhancement");
    sub.hidden = !visible;
  });
}

function bindOptionRowEvents(
  container: HTMLElement,
  abilities: ReturnType<typeof collectAbilityCatalog>,
  skills: ReturnType<typeof collectSkillCatalog>,
  enhancements: readonly EnhancementChoice[],
): void {
  container.querySelectorAll<HTMLElement>(".event-builder-option").forEach((rowEl) => {
    if (rowEl.dataset.bound === "true") return;
    rowEl.dataset.bound = "true";

    const kindSelect = rowEl.querySelector<HTMLSelectElement>('[data-field="rewardKind"]');
    kindSelect?.addEventListener("change", () => syncSubFieldVisibility(rowEl));

    const removeBtn = rowEl.querySelector<HTMLButtonElement>(".event-builder-remove");
    removeBtn?.addEventListener("click", () => {
      if (container.querySelectorAll(".event-builder-option").length <= 1) return;
      rowEl.remove();
      container.querySelectorAll<HTMLElement>(".event-builder-option legend span").forEach((sp, i) => {
        sp.textContent = `Option ${i + 1}`;
      });
    });
  });

  const addBtn = container.closest("form")?.querySelector<HTMLButtonElement>('[data-builder-add="option"]');
  if (addBtn && addBtn.dataset.bound !== "true") {
    addBtn.dataset.bound = "true";
    addBtn.addEventListener("click", () => {
      const nextIdx = container.querySelectorAll(".event-builder-option").length;
      const blank: OptionDraftRow = {
        title: `Option ${nextIdx + 1}`,
        description: "",
        rewardKind: "customText",
        textValue: "",
        amountValue: 1,
        itemUuid: "",
        enhancementRef: "",
      };
      container.insertAdjacentHTML(
        "beforeend",
        renderOptionRowHtml(blank, nextIdx, abilities, skills, enhancements),
      );
      bindOptionRowEvents(container, abilities, skills, enhancements);
    });
  }
}

/**
 * Open a dynamic Foundry `DialogV2` modal to author a 1–N option `EventBlueprint`
 * for either an ad-hoc Character/Crew/GM Event or a Clock's `completionEvent`.
 *
 * @param config - Dialog title, submit label, optional initial blueprint, and optional target Actor.
 * @returns Normalized `EventBlueprint`, or `null` if cancelled.
 */
export async function openEventBuilderDialog(config: {
  readonly dialogTitle: string;
  readonly submitLabel: string;
  readonly initialBlueprint?: EventBlueprint | null;
  readonly targetActor?: DisjunctusActor | null;
}): Promise<EventBlueprint | null> {
  const abilities = collectAbilityCatalog();
  const skills = collectSkillCatalog();
  const enhancements = collectEnhancementChoices(config.targetActor);

  const init = config.initialBlueprint;
  const rows: OptionDraftRow[] =
    init && init.options.length > 0
      ? init.options.map(toDraftRow)
      : [
          {
            title: "Accept Reward",
            description: "",
            rewardKind: "customText",
            textValue: "",
            amountValue: 1,
            itemUuid: abilities[0]?.uuid ?? "",
            enhancementRef: enhancements[0]?.ref ?? "",
          },
        ];

  const rowsHtml = rows
    .map((r, i) => renderOptionRowHtml(r, i, abilities, skills, enhancements))
    .join("");

  const content = `
    <form class="disjunctus-roll-dialog event-builder-form">
      <div class="form-group">
        <label>Event Title</label>
        <input type="text" name="eventTitle" value="${escapeHtml(init?.title ?? "")}" placeholder="e.g., Force Breakthrough" />
      </div>
      <div class="form-group">
        <label>Event Prompt / Description</label>
        <textarea name="eventDesc" rows="2" placeholder="Optional intro text shown at top of the event window...">${escapeHtml(init?.description ?? "")}</textarea>
      </div>
      <div class="event-builder-options-wrap">
        ${rowsHtml}
      </div>
      <div class="event-builder-toolbar">
        <button type="button" class="dt-text-action" data-builder-add="option">+ Add Option</button>
      </div>
    </form>
  `;

  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: config.dialogTitle },
    content,
    render: (_event, dialog) => {
      const wrap = dialog.element.querySelector<HTMLElement>(".event-builder-options-wrap");
      if (wrap) {
        bindOptionRowEvents(wrap, abilities, skills, enhancements);
      }
    },
    buttons: [
      {
        action: "save",
        label: config.submitLabel,
        default: true,
        callback: (_event, _button, dialog) => {
          const titleEl = dialog.element.querySelector<HTMLInputElement>('[name="eventTitle"]');
          const descEl = dialog.element.querySelector<HTMLTextAreaElement>('[name="eventDesc"]');
          const optionEls = Array.from(
            dialog.element.querySelectorAll<HTMLElement>(".event-builder-option"),
          );

          const options: EventOption[] = optionEls.map((el, idx) => {
            const optTitle =
              el.querySelector<HTMLInputElement>('[data-field="optTitle"]')?.value.trim() ||
              `Option ${idx + 1}`;
            const optDesc =
              el.querySelector<HTMLInputElement>('[data-field="optDesc"]')?.value.trim() || "";
            const rewardKind =
              (el.querySelector<HTMLSelectElement>('[data-field="rewardKind"]')
                ?.value as BuilderRewardKind) ?? "customText";

            const rewards: EventReward[] = [];
            if (rewardKind === "customText") {
              const txt =
                el.querySelector<HTMLInputElement>('[data-field="textValue"]')?.value.trim() ||
                optDesc ||
                optTitle;
              rewards.push({ kind: "customText", text: txt });
            } else if (
              rewardKind === "addXp" ||
              rewardKind === "addStash" ||
              rewardKind === "addCoin"
            ) {
              const amount = Math.max(
                1,
                Math.trunc(
                  Number(
                    el.querySelector<HTMLInputElement>('[data-field="amountValue"]')?.value ?? 1,
                  ) || 1,
                ),
              );
              rewards.push({ kind: rewardKind, amount });
            } else if (rewardKind === "addAbility") {
              const uuid =
                el.querySelector<HTMLSelectElement>('[data-field="abilityUuid"]')?.value ?? "";
              const ab = abilities.find((a) => a.uuid === uuid);
              if (ab) {
                rewards.push({
                  kind: "addAbility",
                  itemUuid: ab.uuid,
                  itemName: ab.name,
                  category: ab.category,
                  rarity: (ab.rarity as EventReward extends { kind: "addAbility"; rarity: infer R } ? R : never) ?? "common",
                  forcePower: ab.forcePower,
                  ...(ab.summary ? { summary: ab.summary } : {}),
                });
              }
            } else if (rewardKind === "addSkill") {
              const uuid =
                el.querySelector<HTMLSelectElement>('[data-field="skillUuid"]')?.value ?? "";
              const sk = skills.find((s) => s.uuid === uuid);
              if (sk) {
                rewards.push({
                  kind: "addSkill",
                  itemUuid: sk.uuid,
                  itemName: sk.name,
                  forceSkill: sk.forceSkill,
                  ...(sk.summary ? { summary: sk.summary } : {}),
                });
              }
            } else if (rewardKind === "unlockEnhancement") {
              const ref =
                el.querySelector<HTMLSelectElement>('[data-field="enhancementRef"]')?.value ?? "";
              const enh = enhancements.find((e) => e.ref === ref);
              if (enh) {
                rewards.push({
                  kind: "unlockEnhancement",
                  ...(enh.itemId ? { itemId: enh.itemId } : {}),
                  itemName: enh.itemName,
                  enhancementIndex: enh.enhancementIndex,
                  enhancementLabel: enh.enhancementLabel,
                  enhancementEffect: enh.enhancementEffect,
                  targetItemType: enh.itemType,
                });
              }
            }

            return {
              id: `opt-${idx + 1}`,
              title: optTitle,
              description: optDesc,
              rewards,
            };
          });

          return normalizeEventBlueprint({
            title: titleEl?.value.trim() || "Event",
            description: descEl?.value.trim() || "",
            options,
          });
        },
      },
      {
        action: "cancel",
        label: "Cancel",
      },
    ],
  });

  return result ? normalizeEventBlueprint(result) : null;
}
