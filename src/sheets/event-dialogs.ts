import {
  ATTRIBUTE_ACTIONS,
  ATTRIBUTE_KEYS,
  matchesActorRef,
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
import {
  getAbilitySystem,
  getCharacterSystem,
  getCrewSystem,
  getGearSystem,
  getSkillSystem,
  getUpgradeSystem,
} from "../types/system.js";

type BuilderRewardKind =
  | "customText"
  | "addXp"
  | "addStash"
  | "addCoin"
  | "addAbility"
  | "unlockEnhancement"
  | "addSkill"
  | "addGear"
  | "addActionPip"
  | "unlockUpgrade"
  | "unlockUpgradeImprovement";

interface OptionDraftRow {
  readonly title: string;
  readonly description: string;
  readonly alwaysSelected: boolean;
  readonly rewardKind: BuilderRewardKind;
  readonly textValue: string;
  readonly amountValue: number;
  readonly itemUuid: string;
  readonly gearFine: boolean;
  readonly enhancementRef: string;
  readonly actionRef: string;
  readonly upgradeRef: string;
  readonly improvementRef: string;
}

interface TargetActorOption {
  readonly uuid: string;
  readonly label: string;
  readonly actor: DisjunctusActor | null;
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

interface GearCatalogOption {
  readonly uuid: string;
  readonly name: string;
  readonly fine: boolean;
  readonly summary: string;
}

interface UpgradeChoice {
  readonly ref: string;
  readonly label: string;
  readonly actorUuid: string;
  readonly itemId: string;
  readonly itemName: string;
}

interface ImprovementChoice {
  readonly ref: string;
  readonly label: string;
  readonly actorUuid: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly tierIndex: number;
}

interface EnhancementChoice {
  readonly ref: string;
  readonly label: string;
  readonly targetActorUuid: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly itemType: "ability" | "upgrade";
  readonly enhancementIndex: number;
  readonly enhancementLabel: string;
  readonly enhancementEffect: string;
}

interface BuilderCatalogs {
  readonly abilities: readonly AbilityCatalogOption[];
  readonly skills: readonly SkillCatalogOption[];
  readonly gear: readonly GearCatalogOption[];
  readonly upgrades: readonly UpgradeChoice[];
  readonly improvements: readonly ImprovementChoice[];
  readonly enhancements: readonly EnhancementChoice[];
  readonly targetActor: DisjunctusActor | null;
}

function collectTargetActorOptions(initialTarget?: DisjunctusActor | null): TargetActorOption[] {
  const seen = new Set<string>();
  const out: TargetActorOption[] = [];

  const pushActor = (actor: Actor | undefined | null, roleLabel?: string): void => {
    if (!actor || !actor.uuid || seen.has(actor.uuid)) return;
    seen.add(actor.uuid);
    out.push({
      uuid: actor.uuid,
      label: roleLabel ? `${actor.name} (${roleLabel})` : actor.name,
      actor: actor as DisjunctusActor,
    });
  };

  if (initialTarget) {
    pushActor(initialTarget, capitalizeLabel(initialTarget.type));
    if (initialTarget.type === "character") {
      const crewUuid = getCharacterSystem(initialTarget).crewUuid;
      const crew = crewUuid
        ? game.actors.contents.find((a) => a.type === "crew" && matchesActorRef(crewUuid, a))
        : undefined;
      if (crew) {
        pushActor(crew, "Crew");
        for (const zRef of getCrewSystem(crew).zones) {
          const z = game.actors.contents.find((a) => a.type === "zone" && matchesActorRef(zRef, a));
          pushActor(z, "Zone");
        }
      }
    } else if (initialTarget.type === "crew") {
      for (const zRef of getCrewSystem(initialTarget).zones) {
        const z = game.actors.contents.find((a) => a.type === "zone" && matchesActorRef(zRef, a));
        pushActor(z, "Zone");
      }
    }
  }

  for (const a of game.actors.contents) {
    if (a.type === "crew" || a.type === "zone" || a.type === "character") {
      pushActor(a, capitalizeLabel(a.type));
    }
  }

  out.push({ uuid: "", label: "World / Any Target", actor: null });
  return out;
}

function collectBuilderCatalogs(targetActor: DisjunctusActor | null): BuilderCatalogs {
  const ownedAbilityNames = new Set(
    targetActor
      ? targetActor.items.contents
          .filter((i) => i.type === "ability")
          .map((i) => i.name.trim().toLowerCase())
      : [],
  );

  const abilities = game.items.contents
    .filter((i) => {
      if (i.type !== "ability") return false;
      const abSys = getAbilitySystem(i);
      if (targetActor?.type === "crew" && !abSys.crewAbility) return false;
      if (targetActor && ownedAbilityNames.has(i.name.trim().toLowerCase())) return false;
      return true;
    })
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

  const ownedSkillNames = new Set(
    targetActor
      ? targetActor.items.contents
          .filter((i) => i.type === "skill")
          .map((i) => i.name.trim().toLowerCase())
      : [],
  );

  const skills = game.items.contents
    .filter((i) => i.type === "skill" && !ownedSkillNames.has(i.name.trim().toLowerCase()))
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

  const gear = game.items.contents
    .filter((i) => i.type === "gear")
    .map((i) => {
      const sys = getGearSystem(i);
      return {
        uuid: i.uuid,
        name: i.name,
        fine: sys.fine,
        summary: sys.summary,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  // Collect Upgrades & Improvements from targetActor (or Crew + linked Zones, or all Crews/Zones)
  const upgradeOwners: Actor[] = [];
  if (targetActor && (targetActor.type === "crew" || targetActor.type === "zone")) {
    upgradeOwners.push(targetActor);
  }
  if (targetActor?.type === "character") {
    const crewUuid = getCharacterSystem(targetActor).crewUuid;
    const crew = crewUuid
      ? game.actors.contents.find((a) => a.type === "crew" && matchesActorRef(crewUuid, a))
      : undefined;
    if (crew) {
      upgradeOwners.push(crew);
      for (const zRef of getCrewSystem(crew).zones) {
        const z = game.actors.contents.find((a) => a.type === "zone" && matchesActorRef(zRef, a));
        if (z) upgradeOwners.push(z);
      }
    }
  } else if (targetActor?.type === "crew") {
    for (const zRef of getCrewSystem(targetActor).zones) {
      const z = game.actors.contents.find((a) => a.type === "zone" && matchesActorRef(zRef, a));
      if (z) upgradeOwners.push(z);
    }
  } else if (!targetActor) {
    for (const a of game.actors.contents) {
      if (a.type === "crew" || a.type === "zone") upgradeOwners.push(a);
    }
  }

  const seenOwners = new Set<string>();
  const uniqueUpgradeOwners = upgradeOwners.filter((o) => {
    if (seenOwners.has(o.uuid)) return false;
    seenOwners.add(o.uuid);
    return true;
  });

  const upgrades: UpgradeChoice[] = [];
  const improvements: ImprovementChoice[] = [];
  const enhancements: EnhancementChoice[] = [];
  const seenEnhKeys = new Set<string>();

  for (const owner of uniqueUpgradeOwners) {
    for (const item of owner.items.contents) {
      if (item.type !== "upgrade") continue;
      const sys = getUpgradeSystem(item);
      if (!sys.unlocked) {
        upgrades.push({
          ref: `${owner.uuid}::${item.id}`,
          label: `${item.name} (${owner.name})`,
          actorUuid: owner.uuid,
          itemId: item.id,
          itemName: item.name,
        });
      }
      sys.improvements.forEach((tier, idx) => {
        if (tier.unlocked) return;
        improvements.push({
          ref: `${owner.uuid}::${item.id}::${idx}`,
          label: `${item.name} — Tier ${idx + 1} (${owner.name})`,
          actorUuid: owner.uuid,
          itemId: item.id,
          itemName: item.name,
          tierIndex: idx,
        });
      });
      sys.enhancements.forEach((enh, idx) => {
        if (enh.unlocked) return;
        const enhLabel = enh.label || `Enhancement ${idx + 1}`;
        enhancements.push({
          ref: `${owner.uuid}::${item.id}::${item.name}::${idx}`,
          label: `${item.name} — ${enhLabel} (${owner.name})`,
          targetActorUuid: owner.uuid,
          itemId: item.id,
          itemName: item.name,
          itemType: "upgrade",
          enhancementIndex: idx,
          enhancementLabel: enhLabel,
          enhancementEffect: enh.effect,
        });
        seenEnhKeys.add(`${owner.uuid}::${item.id}::${idx}`);
      });
    }
  }

  const abilitySources: Array<{ readonly actorUuid: string; readonly item: Item; readonly embedded: boolean }> =
    targetActor
      ? [
          ...targetActor.items.contents.map((item) => ({
            actorUuid: targetActor.uuid,
            item,
            embedded: true,
          })),
          ...game.items.contents.map((item) => ({
            actorUuid: "",
            item,
            embedded: false,
          })),
        ]
      : game.items.contents.map((item) => ({ actorUuid: "", item, embedded: false }));

  for (const entry of abilitySources) {
    if (entry.item.type !== "ability") continue;
    const abSys = getAbilitySystem(entry.item);
    abSys.enhancements.forEach((enh, idx) => {
      if (entry.embedded && enh.unlocked) return;
      const dedupeKey = `ab::${entry.item.name.trim().toLowerCase()}::${idx}`;
      if (seenEnhKeys.has(dedupeKey)) return;
      seenEnhKeys.add(dedupeKey);
      const enhLabel = enh.label || `Enhancement ${idx + 1}`;
      enhancements.push({
        ref: `${entry.actorUuid}::${entry.embedded ? entry.item.id : ""}::${entry.item.name}::${idx}`,
        label: `${entry.item.name} — ${enhLabel}${entry.embedded ? " (Owned)" : ""}`,
        targetActorUuid: entry.actorUuid,
        itemId: entry.embedded ? entry.item.id : "",
        itemName: entry.item.name,
        itemType: "ability",
        enhancementIndex: idx,
        enhancementLabel: enhLabel,
        enhancementEffect: enh.effect,
      });
    });
  }

  return {
    abilities,
    skills,
    gear,
    upgrades,
    improvements,
    enhancements,
    targetActor,
  };
}

function toDraftRow(opt: EventOption): OptionDraftRow {
  const first = opt.rewards[0];
  const base: OptionDraftRow = {
    title: opt.title,
    description: opt.description,
    alwaysSelected: opt.alwaysSelected === true,
    rewardKind: "customText",
    textValue: opt.description || opt.title,
    amountValue: 1,
    itemUuid: "",
    gearFine: false,
    enhancementRef: "",
    actionRef: "insight::doctor",
    upgradeRef: "",
    improvementRef: "",
  };
  if (!first) return base;

  switch (first.kind) {
    case "addXp":
    case "addStash":
    case "addCoin":
      return { ...base, rewardKind: first.kind, textValue: "", amountValue: first.amount };
    case "addAbility":
    case "addSkill":
      return { ...base, rewardKind: first.kind, textValue: "", itemUuid: first.itemUuid };
    case "addGear":
      return {
        ...base,
        rewardKind: "addGear",
        textValue: "",
        itemUuid: first.itemUuid,
        gearFine: first.fine === true,
      };
    case "unlockEnhancement":
      return {
        ...base,
        rewardKind: "unlockEnhancement",
        textValue: "",
        enhancementRef: `${first.targetActorUuid ?? ""}::${first.itemId ?? ""}::${first.itemName}::${first.enhancementIndex}`,
      };
    case "addActionPip":
      return {
        ...base,
        rewardKind: "addActionPip",
        textValue: "",
        actionRef: `${first.attribute}::${first.action}`,
      };
    case "unlockUpgrade":
      return {
        ...base,
        rewardKind: "unlockUpgrade",
        textValue: "",
        upgradeRef: `${first.targetActorUuid}::${first.itemId}`,
      };
    case "unlockUpgradeImprovement":
      return {
        ...base,
        rewardKind: "unlockUpgradeImprovement",
        textValue: "",
        improvementRef: `${first.targetActorUuid}::${first.itemId}::${first.tierIndex}`,
      };
    case "customText":
      return { ...base, rewardKind: "customText", textValue: first.text };
    default:
      return base;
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
  return html || '<option value="">(No Eligible Abilities)</option>';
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
  return html || '<option value="">(No Eligible Skills)</option>';
}

function buildGearOptions(
  gear: readonly GearCatalogOption[],
  selectedUuid: string,
): string {
  const html = gear
    .map(
      (g) =>
        `<option value="${escapeHtml(g.uuid)}" ${selectedUuid === g.uuid ? "selected" : ""}>${escapeHtml(g.name)}${g.fine ? " (Fine)" : ""}</option>`,
    )
    .join("");
  return html || '<option value="">(No World Gear Items Found)</option>';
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

function populateCatalogSelectsOnRow(rowEl: HTMLElement, catalogs: BuilderCatalogs): void {
  const preferCrewFirst = catalogs.targetActor?.type === "crew";

  const abSel = rowEl.querySelector<HTMLSelectElement>('[data-field="abilityUuid"]');
  if (abSel) {
    abSel.innerHTML = buildGroupedAbilityOptions(catalogs.abilities, abSel.value, preferCrewFirst);
  }

  const skSel = rowEl.querySelector<HTMLSelectElement>('[data-field="skillUuid"]');
  if (skSel) {
    skSel.innerHTML = buildGroupedSkillOptions(catalogs.skills, skSel.value);
  }

  const gearSel = rowEl.querySelector<HTMLSelectElement>('[data-field="gearUuid"]');
  if (gearSel) {
    gearSel.innerHTML = buildGearOptions(catalogs.gear, gearSel.value);
  }

  const enhSel = rowEl.querySelector<HTMLSelectElement>('[data-field="enhancementRef"]');
  if (enhSel) {
    const prev = enhSel.value;
    enhSel.innerHTML =
      catalogs.enhancements
        .map(
          (e) =>
            `<option value="${escapeHtml(e.ref)}" ${prev === e.ref ? "selected" : ""}>${escapeHtml(e.label)}</option>`,
        )
        .join("") || '<option value="">(No Locked Enhancements Found)</option>';
  }

  const upgSel = rowEl.querySelector<HTMLSelectElement>('[data-field="upgradeRef"]');
  if (upgSel) {
    const prev = upgSel.value;
    upgSel.innerHTML =
      catalogs.upgrades
        .map(
          (u) =>
            `<option value="${escapeHtml(u.ref)}" ${prev === u.ref ? "selected" : ""}>${escapeHtml(u.label)}</option>`,
        )
        .join("") || '<option value="">(No Locked Upgrades Found)</option>';
  }

  const impSel = rowEl.querySelector<HTMLSelectElement>('[data-field="improvementRef"]');
  if (impSel) {
    const prev = impSel.value;
    impSel.innerHTML =
      catalogs.improvements
        .map(
          (t) =>
            `<option value="${escapeHtml(t.ref)}" ${prev === t.ref ? "selected" : ""}>${escapeHtml(t.label)}</option>`,
        )
        .join("") || '<option value="">(No Locked Improvement Tiers Found)</option>';
  }
}

function renderOptionRowHtml(
  row: OptionDraftRow,
  index: number,
  catalogs: BuilderCatalogs,
): string {
  const preferCrewFirst = catalogs.targetActor?.type === "crew";
  const abilityOpts = buildGroupedAbilityOptions(catalogs.abilities, row.itemUuid, preferCrewFirst);
  const skillOpts = buildGroupedSkillOptions(catalogs.skills, row.itemUuid);
  const gearOpts = buildGearOptions(catalogs.gear, row.itemUuid);
  const enhOpts =
    catalogs.enhancements
      .map(
        (e) =>
          `<option value="${escapeHtml(e.ref)}" ${row.enhancementRef === e.ref ? "selected" : ""}>${escapeHtml(e.label)}</option>`,
      )
      .join("") || '<option value="">(No Locked Enhancements Found)</option>';
  const upgOpts =
    catalogs.upgrades
      .map(
        (u) =>
          `<option value="${escapeHtml(u.ref)}" ${row.upgradeRef === u.ref ? "selected" : ""}>${escapeHtml(u.label)}</option>`,
      )
      .join("") || '<option value="">(No Locked Upgrades Found)</option>';
  const impOpts =
    catalogs.improvements
      .map(
        (t) =>
          `<option value="${escapeHtml(t.ref)}" ${row.improvementRef === t.ref ? "selected" : ""}>${escapeHtml(t.label)}</option>`,
      )
      .join("") || '<option value="">(No Locked Improvement Tiers Found)</option>';
  const actionOpts = buildActionPipOptions(row.actionRef);

  const kindOptions: Array<{ key: BuilderRewardKind; label: string }> = [
    { key: "customText", label: "Custom Text / Narrative Reward" },
    { key: "addAbility", label: "Grant Ability / Force Power / Crew Ability" },
    { key: "unlockEnhancement", label: "Unlock Enhancement" },
    { key: "unlockUpgrade", label: "Unlock Ship / Zone Upgrade" },
    { key: "unlockUpgradeImprovement", label: "Unlock Upgrade Improvement Tier" },
    { key: "addActionPip", label: "+1 Action Pip" },
    { key: "addSkill", label: "Grant Skill / Force Talent" },
    { key: "addGear", label: "Grant Gear" },
    { key: "addXp", label: "Add XP" },
    { key: "addStash", label: "Add Stash" },
    { key: "addCoin", label: "Add Coin" },
  ];

  const isText = row.rewardKind === "customText";
  const isAmount =
    row.rewardKind === "addXp" || row.rewardKind === "addStash" || row.rewardKind === "addCoin";
  const isAbility = row.rewardKind === "addAbility";
  const isSkill = row.rewardKind === "addSkill";
  const isGear = row.rewardKind === "addGear";
  const isEnh = row.rewardKind === "unlockEnhancement";
  const isUpg = row.rewardKind === "unlockUpgrade";
  const isImp = row.rewardKind === "unlockUpgradeImprovement";
  const isAction = row.rewardKind === "addActionPip";
  const showFilter = isAbility || isSkill || isGear || isEnh || isUpg || isImp;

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
      <div class="form-group event-builder-sub" data-for="addGear" ${isGear ? "" : "hidden"}>
        <label>Gear</label>
        <select data-field="gearUuid">${gearOpts}</select>
      </div>
      <div class="form-group event-builder-sub" data-for="addGear" ${isGear ? "" : "hidden"}>
        <label class="event-builder-checkbox">
          <input type="checkbox" data-field="gearFine" ${row.gearFine ? "checked" : ""} />
          <span>Fine Gear</span>
        </label>
      </div>
      <div class="form-group event-builder-sub" data-for="unlockEnhancement" ${isEnh ? "" : "hidden"}>
        <label>Enhancement</label>
        <select data-field="enhancementRef">${enhOpts}</select>
      </div>
      <div class="form-group event-builder-sub" data-for="unlockUpgrade" ${isUpg ? "" : "hidden"}>
        <label>Upgrade</label>
        <select data-field="upgradeRef">${upgOpts}</select>
      </div>
      <div class="form-group event-builder-sub" data-for="unlockUpgradeImprovement" ${isImp ? "" : "hidden"}>
        <label>Improvement Tier</label>
        <select data-field="improvementRef">${impOpts}</select>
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
      <label class="event-builder-checkbox">
        <input type="checkbox" data-field="alwaysSelected" ${row.alwaysSelected ? "checked" : ""} />
        <span>Always Included (granted automatically as first bonus card)</span>
      </label>
    </fieldset>
  `;
}

function syncSubFieldVisibility(rowEl: HTMLElement): void {
  const kind = rowEl.querySelector<HTMLSelectElement>('[data-field="rewardKind"]')?.value as BuilderRewardKind;
  rowEl.querySelectorAll<HTMLElement>(".event-builder-sub").forEach((sub) => {
    const target = sub.dataset.for;
    const visible =
      (target === "filter" &&
        (kind === "addAbility" ||
          kind === "addSkill" ||
          kind === "addGear" ||
          kind === "unlockEnhancement" ||
          kind === "unlockUpgrade" ||
          kind === "unlockUpgradeImprovement")) ||
      (target === "customText" && kind === "customText") ||
      (target === "amount" && (kind === "addXp" || kind === "addStash" || kind === "addCoin")) ||
      (target === "addAbility" && kind === "addAbility") ||
      (target === "addSkill" && kind === "addSkill") ||
      (target === "addGear" && kind === "addGear") ||
      (target === "unlockEnhancement" && kind === "unlockEnhancement") ||
      (target === "unlockUpgrade" && kind === "unlockUpgrade") ||
      (target === "unlockUpgradeImprovement" && kind === "unlockUpgradeImprovement") ||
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
        : kind === "addGear"
          ? "gearUuid"
          : kind === "unlockEnhancement"
          ? "enhancementRef"
          : kind === "unlockUpgrade"
            ? "upgradeRef"
            : kind === "unlockUpgradeImprovement"
              ? "improvementRef"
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
  getCatalogs: () => BuilderCatalogs,
): void {
  container.querySelectorAll<HTMLElement>(".event-builder-option").forEach((rowEl) => {
    if (rowEl.dataset.bound === "true") return;
    rowEl.dataset.bound = "true";

    const kindSelect = rowEl.querySelector<HTMLSelectElement>('[data-field="rewardKind"]');
    const titleInput = rowEl.querySelector<HTMLInputElement>('[data-field="optTitle"]');
    const filterInput = rowEl.querySelector<HTMLInputElement>('[data-field="optionFilter"]');

    const autoFillTitleFromSelection = () => {
      if (!titleInput || !isDefaultOrBlankTitle(titleInput.value)) return;
      const catalogs = getCatalogs();
      const kind = kindSelect?.value as BuilderRewardKind;
      if (kind === "addAbility") {
        const uuid = rowEl.querySelector<HTMLSelectElement>('[data-field="abilityUuid"]')?.value ?? "";
        const ab = catalogs.abilities.find((a) => a.uuid === uuid);
        if (ab) titleInput.value = ab.name;
      } else if (kind === "addSkill") {
        const uuid = rowEl.querySelector<HTMLSelectElement>('[data-field="skillUuid"]')?.value ?? "";
        const sk = catalogs.skills.find((s) => s.uuid === uuid);
        if (sk) titleInput.value = sk.name;
      } else if (kind === "addGear") {
        const uuid = rowEl.querySelector<HTMLSelectElement>('[data-field="gearUuid"]')?.value ?? "";
        const gearItem = catalogs.gear.find((g) => g.uuid === uuid);
        if (gearItem) {
          titleInput.value = gearItem.name;
          const fineChk = rowEl.querySelector<HTMLInputElement>('[data-field="gearFine"]');
          if (fineChk) fineChk.checked = gearItem.fine;
        }
      } else if (kind === "unlockEnhancement") {
        const ref = rowEl.querySelector<HTMLSelectElement>('[data-field="enhancementRef"]')?.value ?? "";
        const enh = catalogs.enhancements.find((e) => e.ref === ref);
        if (enh) titleInput.value = `${enh.itemName}: ${enh.enhancementLabel}`;
      } else if (kind === "unlockUpgrade") {
        const ref = rowEl.querySelector<HTMLSelectElement>('[data-field="upgradeRef"]')?.value ?? "";
        const upg = catalogs.upgrades.find((u) => u.ref === ref);
        if (upg) titleInput.value = `Unlock ${upg.itemName}`;
      } else if (kind === "unlockUpgradeImprovement") {
        const ref = rowEl.querySelector<HTMLSelectElement>('[data-field="improvementRef"]')?.value ?? "";
        const imp = catalogs.improvements.find((t) => t.ref === ref);
        if (imp) titleInput.value = `${imp.itemName} Tier ${imp.tierIndex + 1}`;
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

    for (const field of [
      "abilityUuid",
      "skillUuid",
      "gearUuid",
      "enhancementRef",
      "upgradeRef",
      "improvementRef",
      "actionRef",
    ]) {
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
        alwaysSelected: false,
        rewardKind: "customText",
        textValue: "",
        amountValue: 1,
        itemUuid: "",
        gearFine: false,
        enhancementRef: "",
        actionRef: "insight::doctor",
        upgradeRef: "",
        improvementRef: "",
      };
      container.insertAdjacentHTML(
        "beforeend",
        renderOptionRowHtml(blank, nextIdx, getCatalogs()),
      );
      bindOptionRowEvents(container, getCatalogs);
    });
  }
}

/**
 * Open a dynamic Foundry `DialogV2` modal to author a 1–N option `EventBlueprint`
 * for either an ad-hoc Character/Crew/GM Event or a Clock's `completionEvent`.
 *
 * Includes a Target Actor filter (PC / Crew / Zone / World) that scopes available Abilities,
 * Skills, Ship/Zone Upgrades, Improvement tiers, and Enhancements dynamically.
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
  const targetOptions = collectTargetActorOptions(config.targetActor);
  let activeCatalogs = collectBuilderCatalogs(
    config.targetActor ?? targetOptions[0]?.actor ?? null,
  );
  const initialTargetUuid = config.targetActor?.uuid ?? targetOptions[0]?.uuid ?? "";

  const init = config.initialBlueprint;
  const rows: OptionDraftRow[] =
    init && init.options.length > 0
      ? init.options.map(toDraftRow)
      : [
          {
            title: "Accept Reward",
            description: "",
            alwaysSelected: false,
            rewardKind: "customText",
            textValue: "",
            amountValue: 1,
            itemUuid: activeCatalogs.abilities[0]?.uuid ?? "",
            gearFine: false,
            enhancementRef: activeCatalogs.enhancements[0]?.ref ?? "",
            actionRef: "insight::doctor",
            upgradeRef: activeCatalogs.upgrades[0]?.ref ?? "",
            improvementRef: activeCatalogs.improvements[0]?.ref ?? "",
          },
        ];

  const rowsHtml = rows.map((r, i) => renderOptionRowHtml(r, i, activeCatalogs)).join("");
  const targetOptsHtml = targetOptions
    .map(
      (o) =>
        `<option value="${escapeHtml(o.uuid)}" ${o.uuid === initialTargetUuid ? "selected" : ""}>${escapeHtml(o.label)}</option>`,
    )
    .join("");

  const content = `
    <form class="disjunctus-roll-dialog event-builder-form">
      <div class="form-group">
        <label>Filter Rewards For Target</label>
        <select name="targetActorUuid">${targetOptsHtml}</select>
      </div>
      <div class="form-group">
        <label>Event Title</label>
        <input type="text" name="eventTitle" value="${escapeHtml(init?.title ?? "")}" placeholder="e.g., Force Breakthrough" />
      </div>
      <div class="form-group">
        <label>Event Prompt / Description</label>
        <textarea name="eventDesc" rows="2" placeholder="Optional intro text shown at top of the event window...">${escapeHtml(init?.description ?? "")}</textarea>
      </div>
      <div class="form-group">
        <label>Choices to Pick</label>
        <input type="number" name="pickCount" value="${init?.pickCount ?? 1}" min="1" />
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
      const targetSel = dialog.element.querySelector<HTMLSelectElement>('[name="targetActorUuid"]');
      if (targetSel && wrap) {
        targetSel.addEventListener("change", () => {
          const pickedOpt = targetOptions.find((o) => o.uuid === targetSel.value);
          activeCatalogs = collectBuilderCatalogs(pickedOpt?.actor ?? null);
          wrap.querySelectorAll<HTMLElement>(".event-builder-option").forEach((rowEl) => {
            populateCatalogSelectsOnRow(rowEl, activeCatalogs);
          });
        });
      }
      if (wrap) {
        bindOptionRowEvents(wrap, () => activeCatalogs);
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
          const pickCountRaw = Number(
            dialog.element.querySelector<HTMLInputElement>('[name="pickCount"]')?.value ?? 1,
          );
          const pickCount =
            Number.isFinite(pickCountRaw) && pickCountRaw > 1 ? Math.trunc(pickCountRaw) : 1;
          const optionEls = Array.from(
            dialog.element.querySelectorAll<HTMLElement>(".event-builder-option"),
          );

          const options: EventOption[] = optionEls.map((el, idx) => {
            let optTitle =
              el.querySelector<HTMLInputElement>('[data-field="optTitle"]')?.value.trim() ?? "";
            let optDesc =
              el.querySelector<HTMLInputElement>('[data-field="optDesc"]')?.value.trim() ?? "";
            const rewardKind =
              (el.querySelector<HTMLSelectElement>('[data-field="rewardKind"]')
                ?.value as BuilderRewardKind) ?? "customText";
            const alwaysSelected =
              el.querySelector<HTMLInputElement>('[data-field="alwaysSelected"]')?.checked === true;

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
              const ab = activeCatalogs.abilities.find((a) => a.uuid === uuid);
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
              const sk = activeCatalogs.skills.find((s) => s.uuid === uuid);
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
            } else if (rewardKind === "addGear") {
              const uuid =
                el.querySelector<HTMLSelectElement>('[data-field="gearUuid"]')?.value ?? "";
              const gearItem = activeCatalogs.gear.find((g) => g.uuid === uuid);
              const gearFine =
                el.querySelector<HTMLInputElement>('[data-field="gearFine"]')?.checked === true;
              if (gearItem) {
                if (isDefaultOrBlankTitle(optTitle)) optTitle = gearItem.name;
                if (!optDesc && gearItem.summary) optDesc = gearItem.summary;
                rewards.push({
                  kind: "addGear",
                  itemUuid: gearItem.uuid,
                  itemName: gearItem.name,
                  ...(gearFine ? { fine: true } : {}),
                  ...(gearItem.summary ? { summary: gearItem.summary } : {}),
                });
              }
            } else if (rewardKind === "unlockEnhancement") {
              const ref =
                el.querySelector<HTMLSelectElement>('[data-field="enhancementRef"]')?.value ?? "";
              const enh = activeCatalogs.enhancements.find((e) => e.ref === ref);
              if (enh) {
                if (isDefaultOrBlankTitle(optTitle)) {
                  optTitle = `${enh.itemName}: ${enh.enhancementLabel}`;
                }
                if (!optDesc && enh.enhancementEffect) optDesc = enh.enhancementEffect;
                rewards.push({
                  kind: "unlockEnhancement",
                  ...(enh.targetActorUuid ? { targetActorUuid: enh.targetActorUuid } : {}),
                  ...(enh.itemId ? { itemId: enh.itemId } : {}),
                  itemName: enh.itemName,
                  enhancementIndex: enh.enhancementIndex,
                  enhancementLabel: enh.enhancementLabel,
                  enhancementEffect: enh.enhancementEffect,
                  targetItemType: enh.itemType,
                });
              }
            } else if (rewardKind === "unlockUpgrade") {
              const ref =
                el.querySelector<HTMLSelectElement>('[data-field="upgradeRef"]')?.value ?? "";
              const upg = activeCatalogs.upgrades.find((u) => u.ref === ref);
              if (upg) {
                if (isDefaultOrBlankTitle(optTitle)) optTitle = `Unlock ${upg.itemName}`;
                rewards.push({
                  kind: "unlockUpgrade",
                  targetActorUuid: upg.actorUuid,
                  itemId: upg.itemId,
                  itemName: upg.itemName,
                  triggerOptionsEvent: true,
                });
              }
            } else if (rewardKind === "unlockUpgradeImprovement") {
              const ref =
                el.querySelector<HTMLSelectElement>('[data-field="improvementRef"]')?.value ?? "";
              const imp = activeCatalogs.improvements.find((t) => t.ref === ref);
              if (imp) {
                if (isDefaultOrBlankTitle(optTitle)) {
                  optTitle = `${imp.itemName} (Tier ${imp.tierIndex + 1})`;
                }
                rewards.push({
                  kind: "unlockUpgradeImprovement",
                  targetActorUuid: imp.actorUuid,
                  itemId: imp.itemId,
                  itemName: imp.itemName,
                  tierIndex: imp.tierIndex,
                  triggerOptionsEvent: true,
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
              ...(alwaysSelected ? { alwaysSelected: true } : {}),
              rewards,
            };
          });

          return normalizeEventBlueprint({
            title: titleEl?.value.trim() || "Event",
            description: descEl?.value.trim() || "",
            ...(pickCount > 1 ? { pickCount } : {}),
            ...(init?.deleteSourceClock ? { deleteSourceClock: true } : {}),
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
