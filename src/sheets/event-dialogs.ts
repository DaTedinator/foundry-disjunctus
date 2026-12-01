import {
  ATTRIBUTE_ACTIONS,
  ATTRIBUTE_KEYS,
  type AttributeKey,
} from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import {
  normalizeEventBlueprint,
  type EventBlueprint,
  type EventOption,
  type EventReward,
} from "../logic/events.js";
import { capitalizeLabel, escapeHtml } from "../logic/text.js";
import { getAbilitySystem, getSkillSystem, getUpgradeSystem } from "../types/system.js";

type BuilderRewardKind =
  | "customText"
  | "addXp"
  | "addStash"
  | "addCoin"
  | "addAbility"
  | "unlockEnhancement"
  | "addSkill"
  | "addActionPip";

interface OptionDraftRow {
  readonly title: string;
  readonly description: string;
  readonly rewardKind: BuilderRewardKind;
  readonly textValue: string;
  readonly amountValue: number;
  readonly itemUuid: string;
  readonly enhancementRef: string;
  readonly actionRef: string;
}

interface AbilityCatalogOption {
  readonly uuid: string;
  readonly name: string;
  readonly category: string;
  readonly rarity: string;
  readonly forcePower: boolean;
  readonly crewAbility: boolean;
  readonly summary: string;
}

interface SkillCatalogOption {
  readonly uuid: string;
  readonly name: string;
  readonly forceSkill: boolean;
  readonly summary: string;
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

function collectAbilityCatalog(): AbilityCatalogOption[] {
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
        crewAbility: sys.crewAbility,
        summary: sys.summary,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function collectSkillCatalog(): SkillCatalogOption[] {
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

function collectEnhancementChoices(targetActor?: DisjunctusActor | null): EnhancementChoice[] {
  const choices: EnhancementChoice[] = [];
  const seenKeys = new Set<string>();
  const sourceItems = targetActor
    ? [...targetActor.items.contents, ...game.items.contents]
    : [...game.items.contents];

  for (const item of sourceItems) {
    if (item.type !== "ability" && item.type !== "upgrade") continue;
    const isEmbedded = Boolean(targetActor && targetActor.items.get(item.id) === item);
    const enhs =
      item.type === "upgrade"
        ? getUpgradeSystem(item).enhancements
        : getAbilitySystem(item).enhancements;

    enhs.forEach((enh, idx) => {
      if (isEmbedded && enh.unlocked) return;
      const enhLabel = enh.label || `Enhancement ${idx + 1}`;
      const dedupeKey = `${item.name.trim().toLowerCase()}::${idx}`;
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);
      choices.push({
        ref: `${isEmbedded ? item.id : ""}::${item.name}::${idx}`,
        label: `${item.name} — ${enhLabel}${isEmbedded ? " (Owned)" : ""}`,
        itemId: isEmbedded ? item.id : "",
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
      actionRef: "insight::doctor",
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
        actionRef: "insight::doctor",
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
        actionRef: "insight::doctor",
      };
    case "unlockEnhancement":
      return {
        title: opt.title,
        description: opt.description,
        rewardKind: "unlockEnhancement",
        textValue: "",
        amountValue: 1,
        itemUuid: "",
        enhancementRef: `${first.itemId ?? ""}::${first.itemName}::${first.enhancementIndex}`,
        actionRef: "insight::doctor",
      };
    case "addActionPip":
      return {
        title: opt.title,
        description: opt.description,
        rewardKind: "addActionPip",
        textValue: "",
        amountValue: 1,
        itemUuid: "",
        enhancementRef: "",
        actionRef: `${first.attribute}::${first.action}`,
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
        actionRef: "insight::doctor",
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
        actionRef: "insight::doctor",
      };
  }
}

function buildGroupedAbilityOptions(
  abilities: readonly AbilityCatalogOption[],
  selectedUuid: string,
  preferCrewFirst: boolean,
): string {
  const charAbs = abilities.filter((a) => !a.forcePower && !a.crewAbility);
  const forceAbs = abilities.filter((a) => a.forcePower && !a.crewAbility);
  const crewAbs = abilities.filter((a) => a.crewAbility);

  const renderGroup = (label: string, items: readonly AbilityCatalogOption[]): string => {
    if (items.length === 0) return "";
    const opts = items
      .map((a) => {
        const catSuffix = a.category ? ` (${a.category})` : "";
        return `<option value="${escapeHtml(a.uuid)}" ${selectedUuid === a.uuid ? "selected" : ""}>${escapeHtml(a.name + catSuffix)}</option>`;
      })
      .join("");
    return `<optgroup label="${label}">${opts}</optgroup>`;
  };

  const groups = preferCrewFirst
    ? [
        renderGroup("Crew Abilities", crewAbs),
        renderGroup("Character Abilities", charAbs),
        renderGroup("Force Powers", forceAbs),
      ]
    : [
        renderGroup("Character Abilities", charAbs),
        renderGroup("Force Powers", forceAbs),
        renderGroup("Crew Abilities", crewAbs),
      ];

  const html = groups.filter(Boolean).join("");
  return html || '<option value="">(No Abilities in World)</option>';
}

function buildGroupedSkillOptions(
  skills: readonly SkillCatalogOption[],
  selectedUuid: string,
): string {
  const normal = skills.filter((s) => !s.forceSkill);
  const force = skills.filter((s) => s.forceSkill);
  const renderGroup = (label: string, items: readonly SkillCatalogOption[]): string => {
    if (items.length === 0) return "";
    return `<optgroup label="${label}">${items
      .map(
        (s) =>
          `<option value="${escapeHtml(s.uuid)}" ${selectedUuid === s.uuid ? "selected" : ""}>${escapeHtml(s.name)}</option>`,
      )
      .join("")}</optgroup>`;
  };
  const html = [renderGroup("Skills", normal), renderGroup("Force Talents", force)]
    .filter(Boolean)
    .join("");
  return html || '<option value="">(No Skills in World)</option>';
}

function buildActionPipOptions(selectedRef: string): string {
  return ATTRIBUTE_KEYS.map((attrKey) => {
    const opts = ATTRIBUTE_ACTIONS[attrKey]
      .map((actKey) => {
        const ref = `${attrKey}::${actKey}`;
        return `<option value="${ref}" ${selectedRef === ref ? "selected" : ""}>${capitalizeLabel(actKey)}</option>`;
      })
      .join("");
    return `<optgroup label="${capitalizeLabel(attrKey)}">${opts}</optgroup>`;
  }).join("");
}

function renderOptionRowHtml(
  row: OptionDraftRow,
  index: number,
  abilities: readonly AbilityCatalogOption[],
  skills: readonly SkillCatalogOption[],
  enhancements: readonly EnhancementChoice[],
  preferCrewFirst: boolean,
): string {
  const abilityOpts = buildGroupedAbilityOptions(abilities, row.itemUuid, preferCrewFirst);
  const skillOpts = buildGroupedSkillOptions(skills, row.itemUuid);
  const enhOpts = enhancements
    .map(
      (e) =>
        `<option value="${escapeHtml(e.ref)}" ${row.enhancementRef === e.ref ? "selected" : ""}>${escapeHtml(e.label)}</option>`,
    )
    .join("");
  const actionOpts = buildActionPipOptions(row.actionRef);

  const kindOptions: Array<{ key: BuilderRewardKind; label: string }> = [
    { key: "customText", label: "Custom Text / Narrative Reward" },
    { key: "addAbility", label: "Grant Ability / Force Power / Crew Ability" },
    { key: "unlockEnhancement", label: "Unlock Enhancement" },
    { key: "addActionPip", label: "+1 Action Pip" },
    { key: "addSkill", label: "Grant Skill / Force Talent" },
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
  const isAction = row.rewardKind === "addActionPip";
  const showFilter = isAbility || isSkill || isEnh;

  return `
    <fieldset class="event-builder-option" data-opt-index="${index}">
      <legend>
        <span>Option ${index + 1}</span>
        <button type="button" class="subtle-x event-builder-remove" title="Remove Option">×</button>
      </legend>
      <div class="form-group">
        <label>Reward Type</label>
        <select data-field="rewardKind">
          ${kindOptions.map((o) => `<option value="${o.key}" ${row.rewardKind === o.key ? "selected" : ""}>${o.label}</option>`).join("")}
        </select>
      </div>
      <div class="form-group event-builder-sub" data-for="filter" ${showFilter ? "" : "hidden"}>
        <label>Filter</label>
        <input type="search" class="event-builder-filter" data-field="optionFilter" placeholder="Type to filter list..." />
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
        <label>Ability / Power</label>
        <select data-field="abilityUuid">${abilityOpts}</select>
      </div>
      <div class="form-group event-builder-sub" data-for="addSkill" ${isSkill ? "" : "hidden"}>
        <label>Skill</label>
        <select data-field="skillUuid">${skillOpts}</select>
      </div>
      <div class="form-group event-builder-sub" data-for="unlockEnhancement" ${isEnh ? "" : "hidden"}>
        <label>Enhancement</label>
        <select data-field="enhancementRef">${enhOpts || '<option value="">(No Enhancements Found)</option>'}</select>
      </div>
      <div class="form-group event-builder-sub" data-for="addActionPip" ${isAction ? "" : "hidden"}>
        <label>Action</label>
        <select data-field="actionRef">${actionOpts}</select>
      </div>
      <div class="form-group">
        <label>Option Title</label>
        <input type="text" data-field="optTitle" value="${escapeHtml(row.title)}" placeholder="Auto-filled from reward if left blank" />
      </div>
      <div class="form-group">
        <label>Description</label>
        <input type="text" data-field="optDesc" value="${escapeHtml(row.description)}" placeholder="Optional custom override..." />
      </div>
    </fieldset>
  `;
}

function syncSubFieldVisibility(rowEl: HTMLElement): void {
  const kind = rowEl.querySelector<HTMLSelectElement>('[data-field="rewardKind"]')?.value as BuilderRewardKind;
  rowEl.querySelectorAll<HTMLElement>(".event-builder-sub").forEach((sub) => {
    const target = sub.dataset.for;
    const visible =
      (target === "filter" && (kind === "addAbility" || kind === "addSkill" || kind === "unlockEnhancement")) ||
      (target === "customText" && kind === "customText") ||
      (target === "amount" && (kind === "addXp" || kind === "addStash" || kind === "addCoin")) ||
      (target === "addAbility" && kind === "addAbility") ||
      (target === "addSkill" && kind === "addSkill") ||
      (target === "unlockEnhancement" && kind === "unlockEnhancement") ||
      (target === "addActionPip" && kind === "addActionPip");
    sub.hidden = !visible;
  });
}

function applySelectFilter(rowEl: HTMLElement, query: string): void {
  const kind = rowEl.querySelector<HTMLSelectElement>('[data-field="rewardKind"]')?.value;
  const selectField =
    kind === "addAbility"
      ? "abilityUuid"
      : kind === "addSkill"
        ? "skillUuid"
        : kind === "unlockEnhancement"
          ? "enhancementRef"
          : "";
  if (!selectField) return;
  const selectEl = rowEl.querySelector<HTMLSelectElement>(`[data-field="${selectField}"]`);
  if (!selectEl) return;

  const needle = query.trim().toLowerCase();
  let firstVisible: HTMLOptionElement | null = null;
  Array.from(selectEl.options).forEach((opt) => {
    const match = !needle || opt.textContent?.toLowerCase().includes(needle) === true;
    opt.hidden = !match;
    if (match && !firstVisible) firstVisible = opt;
  });

  if (selectEl.selectedOptions[0]?.hidden && firstVisible) {
    (firstVisible as HTMLOptionElement).selected = true;
    selectEl.dispatchEvent(new Event("change"));
  }
}

function isDefaultOrBlankTitle(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed === "" || trimmed === "Accept Reward" || /^Option \d+$/i.test(trimmed);
}

function bindOptionRowEvents(
  container: HTMLElement,
  abilities: readonly AbilityCatalogOption[],
  skills: readonly SkillCatalogOption[],
  enhancements: readonly EnhancementChoice[],
  preferCrewFirst: boolean,
): void {
  container.querySelectorAll<HTMLElement>(".event-builder-option").forEach((rowEl) => {
    if (rowEl.dataset.bound === "true") return;
    rowEl.dataset.bound = "true";

    const kindSelect = rowEl.querySelector<HTMLSelectElement>('[data-field="rewardKind"]');
    const titleInput = rowEl.querySelector<HTMLInputElement>('[data-field="optTitle"]');
    const filterInput = rowEl.querySelector<HTMLInputElement>('[data-field="optionFilter"]');

    const autoFillTitleFromSelection = () => {
      if (!titleInput || !isDefaultOrBlankTitle(titleInput.value)) return;
      const kind = kindSelect?.value as BuilderRewardKind;
      if (kind === "addAbility") {
        const uuid = rowEl.querySelector<HTMLSelectElement>('[data-field="abilityUuid"]')?.value ?? "";
        const ab = abilities.find((a) => a.uuid === uuid);
        if (ab) titleInput.value = ab.name;
      } else if (kind === "addSkill") {
        const uuid = rowEl.querySelector<HTMLSelectElement>('[data-field="skillUuid"]')?.value ?? "";
        const sk = skills.find((s) => s.uuid === uuid);
        if (sk) titleInput.value = sk.name;
      } else if (kind === "unlockEnhancement") {
        const ref = rowEl.querySelector<HTMLSelectElement>('[data-field="enhancementRef"]')?.value ?? "";
        const enh = enhancements.find((e) => e.ref === ref);
        if (enh) titleInput.value = `${enh.itemName}: ${enh.enhancementLabel}`;
      } else if (kind === "addActionPip") {
        const ref = rowEl.querySelector<HTMLSelectElement>('[data-field="actionRef"]')?.value ?? "";
        const actKey = ref.split("::")[1] ?? "";
        if (actKey) titleInput.value = `+1 Pip: ${capitalizeLabel(actKey)}`;
      }
    };

    kindSelect?.addEventListener("change", () => {
      syncSubFieldVisibility(rowEl);
      if (filterInput) {
        filterInput.value = "";
        applySelectFilter(rowEl, "");
      }
      autoFillTitleFromSelection();
    });

    filterInput?.addEventListener("input", () => {
      applySelectFilter(rowEl, filterInput.value);
    });

    for (const field of ["abilityUuid", "skillUuid", "enhancementRef", "actionRef"]) {
      rowEl.querySelector<HTMLSelectElement>(`[data-field="${field}"]`)?.addEventListener("change", () => {
        if (titleInput && titleInput.dataset.autoManaged === "true") {
          titleInput.value = "";
        }
        autoFillTitleFromSelection();
      });
    }

    if (titleInput) {
      if (isDefaultOrBlankTitle(titleInput.value)) titleInput.dataset.autoManaged = "true";
      titleInput.addEventListener("input", () => {
        titleInput.dataset.autoManaged = isDefaultOrBlankTitle(titleInput.value) ? "true" : "false";
      });
    }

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
        actionRef: "insight::doctor",
      };
      container.insertAdjacentHTML(
        "beforeend",
        renderOptionRowHtml(blank, nextIdx, abilities, skills, enhancements, preferCrewFirst),
      );
      bindOptionRowEvents(container, abilities, skills, enhancements, preferCrewFirst);
    });
  }
}

/**
 * Open a dynamic Foundry `DialogV2` modal to author a 1–N option `EventBlueprint`
 * for either an ad-hoc Character/Crew/GM Event or a Clock's `completionEvent`.
 *
 * @param config - Dialog title, submit label, optional initial blueprint, optional target Actor, and clock delete toggle.
 * @returns Normalized `EventBlueprint`, or `null` if cancelled.
 */
export async function openEventBuilderDialog(config: {
  readonly dialogTitle: string;
  readonly submitLabel: string;
  readonly initialBlueprint?: EventBlueprint | null;
  readonly targetActor?: DisjunctusActor | null;
  readonly showDeleteClockOption?: boolean;
}): Promise<EventBlueprint | null> {
  const abilities = collectAbilityCatalog();
  const skills = collectSkillCatalog();
  const enhancements = collectEnhancementChoices(config.targetActor);
  const preferCrewFirst = config.targetActor?.type === "crew";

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
            actionRef: "insight::doctor",
          },
        ];

  const rowsHtml = rows
    .map((r, i) => renderOptionRowHtml(r, i, abilities, skills, enhancements, preferCrewFirst))
    .join("");

  const deleteClockHtml = config.showDeleteClockOption
    ? `<label class="event-builder-checkbox">
         <input type="checkbox" name="deleteSourceClock" ${init?.deleteSourceClock ? "checked" : ""} />
         <span>Delete clock when this event is resolved</span>
       </label>`
    : "";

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
      ${deleteClockHtml}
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
        bindOptionRowEvents(wrap, abilities, skills, enhancements, preferCrewFirst);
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
          const deleteClockEl = dialog.element.querySelector<HTMLInputElement>('[name="deleteSourceClock"]');
          const optionEls = Array.from(
            dialog.element.querySelectorAll<HTMLElement>(".event-builder-option"),
          );

          const options: EventOption[] = optionEls.map((el, idx) => {
            const rawTitle =
              el.querySelector<HTMLInputElement>('[data-field="optTitle"]')?.value.trim() ?? "";
            let optTitle = rawTitle;
            let optDesc =
              el.querySelector<HTMLInputElement>('[data-field="optDesc"]')?.value.trim() ?? "";
            const rewardKind =
              (el.querySelector<HTMLSelectElement>('[data-field="rewardKind"]')
                ?.value as BuilderRewardKind) ?? "customText";

            const rewards: EventReward[] = [];
            if (rewardKind === "customText") {
              const txt =
                el.querySelector<HTMLInputElement>('[data-field="textValue"]')?.value.trim() ||
                optDesc ||
                optTitle ||
                `Option ${idx + 1}`;
              if (!optTitle) optTitle = `Option ${idx + 1}`;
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
              const label = rewardKind === "addXp" ? "XP" : rewardKind === "addStash" ? "Stash" : "Coin";
              if (isDefaultOrBlankTitle(optTitle)) optTitle = `+${amount} ${label}`;
              rewards.push({ kind: rewardKind, amount });
            } else if (rewardKind === "addAbility") {
              const uuid =
                el.querySelector<HTMLSelectElement>('[data-field="abilityUuid"]')?.value ?? "";
              const ab = abilities.find((a) => a.uuid === uuid);
              if (ab) {
                if (isDefaultOrBlankTitle(optTitle)) optTitle = ab.name;
                if (!optDesc && ab.summary) optDesc = ab.summary;
                rewards.push({
                  kind: "addAbility",
                  itemUuid: ab.uuid,
                  itemName: ab.name,
                  category: ab.category,
                  rarity: (ab.rarity as EventReward extends { kind: "addAbility"; rarity: infer R } ? R : never) ?? "common",
                  forcePower: ab.forcePower,
                  ...(ab.crewAbility ? { crewAbility: true } : {}),
                  ...(ab.summary ? { summary: ab.summary } : {}),
                });
              }
            } else if (rewardKind === "addSkill") {
              const uuid =
                el.querySelector<HTMLSelectElement>('[data-field="skillUuid"]')?.value ?? "";
              const sk = skills.find((s) => s.uuid === uuid);
              if (sk) {
                if (isDefaultOrBlankTitle(optTitle)) optTitle = sk.name;
                if (!optDesc && sk.summary) optDesc = sk.summary;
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
                if (isDefaultOrBlankTitle(optTitle)) {
                  optTitle = `${enh.itemName}: ${enh.enhancementLabel}`;
                }
                if (!optDesc && enh.enhancementEffect) optDesc = enh.enhancementEffect;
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
            } else if (rewardKind === "addActionPip") {
              const ref =
                el.querySelector<HTMLSelectElement>('[data-field="actionRef"]')?.value ?? "";
              const [attrRaw, actRaw] = ref.split("::");
              const attribute = (ATTRIBUTE_KEYS.includes(attrRaw as AttributeKey)
                ? attrRaw
                : "insight") as AttributeKey;
              const action = actRaw || "doctor";
              const actionLabel = capitalizeLabel(action);
              if (isDefaultOrBlankTitle(optTitle)) optTitle = `+1 Pip: ${actionLabel}`;
              rewards.push({
                kind: "addActionPip",
                attribute,
                action,
                actionLabel,
                setVisible: true,
              });
            }

            return {
              id: `opt-${idx + 1}`,
              title: optTitle || `Option ${idx + 1}`,
              description: optDesc,
              rewards,
            };
          });

          return normalizeEventBlueprint({
            title: titleEl?.value.trim() || "Event",
            description: descEl?.value.trim() || "",
            deleteSourceClock: deleteClockEl?.checked === true,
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
