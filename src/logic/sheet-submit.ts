import {
  ABILITY_CATEGORIES,
  ACTUALIZED_STRESS_BONUS,
  BASE_MAX_STRESS,
  CREW_MAX_INFAMY_MOD,
  CREW_MIN_INFAMY_MOD,
  FORCE_POWER_CATEGORIES,
  UPGRADE_SCOPES,
  normalizeAbilityCategory,
  normalizeUpgradeTypeForScope,
  type ClockCount,
  type UpgradeScope,
} from "../data/constants.js";
import { clampClockSegments, clampClockValue } from "./clocks.js";
import type {
  EnhancementEntry,
  UpgradeImprovementTier,
  UpgradeOption,
} from "./upgrades.js";

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null;
}

/**
 * Transform expanded `FormDataExtended` submission data for a Character Actor
 * before Foundry schema validation runs:
 * - Keeps `name`, `system.trueName`, `system.alias`, and `system.useAliasAsName` synchronized.
 * - Adjusts `system.stress.max` (+3 / -3) and clears `system.tempted` when `actualized` toggles.
 *
 * Pure function: returns a new payload object without mutating inputs.
 *
 * @param submitData - Expanded form data object produced by `super._processFormData(...)`.
 * @param current - Current Character `name` and `system` fields prior to submission.
 * @returns Normalized, schema-valid submission payload.
 */
export function transformCharacterSubmitData(
  submitData: Record<string, unknown>,
  current: { readonly name: string; readonly system: Record<string, unknown> },
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...submitData };
  if ("trainTutor" in result) delete result.trainTutor;
  const sys: Record<string, unknown> = isRecord(submitData.system) ? { ...submitData.system } : {};
  let touchedSystem = isRecord(submitData.system);

  const curSys = current.system;
  const curUseAlias = curSys.useAliasAsName === true;
  const nextUseAlias =
    typeof sys.useAliasAsName === "boolean" ? sys.useAliasAsName : curUseAlias;
  const effectiveUseAlias = nextUseAlias;

  if (typeof result.name === "string" && result.name !== current.name) {
    const key = effectiveUseAlias ? "alias" : "trueName";
    sys[key] = result.name;
    touchedSystem = true;
  } else if (typeof sys.useAliasAsName === "boolean" && nextUseAlias !== curUseAlias) {
    const rawAlias = typeof sys.alias === "string" ? sys.alias : curSys.alias;
    const rawTrueName = typeof sys.trueName === "string" ? sys.trueName : curSys.trueName;
    const alias = typeof rawAlias === "string" ? rawAlias.trim() : "";
    const trueName = typeof rawTrueName === "string" ? rawTrueName.trim() : "";

    if (nextUseAlias) {
      if (!trueName && current.name && current.name !== alias) {
        sys.trueName = current.name;
        touchedSystem = true;
      }
      if (alias && current.name !== alias) {
        result.name = alias;
      }
    } else if (trueName && current.name !== trueName) {
      result.name = trueName;
    }
  } else if (effectiveUseAlias && typeof sys.alias === "string") {
    const curAlias = typeof curSys.alias === "string" ? curSys.alias.trim() : "";
    const nextAlias = sys.alias.trim();
    if (nextAlias !== curAlias && nextAlias && current.name !== nextAlias) {
      result.name = nextAlias;
    }
  }

  if (typeof sys.actualized === "boolean" && sys.actualized !== (curSys.actualized === true)) {
    const curStress = isRecord(curSys.stress) ? curSys.stress : {};
    const currentMax = typeof curStress.max === "number" ? curStress.max : BASE_MAX_STRESS;
    const nextMax = sys.actualized
      ? currentMax + ACTUALIZED_STRESS_BONUS
      : Math.max(BASE_MAX_STRESS, currentMax - ACTUALIZED_STRESS_BONUS);
    const submitStress = isRecord(sys.stress) ? { ...sys.stress } : {};
    submitStress.max = nextMax;
    sys.stress = submitStress;
    if (sys.actualized) {
      sys.tempted = false;
    }
    touchedSystem = true;
  }

  if (touchedSystem) {
    result.system = sys;
  }
  return result;
}

/**
 * Transform expanded `FormDataExtended` submission data for a Clock Actor,
 * clamping `system.max` to `1..12`, validating `system.count` to `1..4`, and
 * clamping `system.value` into the resulting capacity.
 *
 * Pure function: returns a new payload object without mutating inputs.
 *
 * @param submitData - Expanded form data object produced by `super._processFormData(...)`.
 * @param currentSystem - Current Clock `system` fields prior to submission.
 * @returns Normalized Clock submission payload.
 */
export function transformClockSubmitData(
  submitData: Record<string, unknown>,
  currentSystem: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...submitData };
  if (!isRecord(submitData.system)) return result;

  const sys: Record<string, unknown> = { ...submitData.system };
  if (sys.max !== undefined || sys.count !== undefined) {
    const rawMax = sys.max !== undefined ? Number(sys.max) : Number(currentSystem.max ?? 4);
    const nextMax = clampClockSegments(rawMax);
    const rawCount =
      sys.count !== undefined ? Number(sys.count) : Number(currentSystem.count ?? 1);
    const nextCount = ([1, 2, 3, 4].includes(rawCount) ? rawCount : 1) as ClockCount;
    const currentVal = Number(currentSystem.value ?? 0);
    const nextVal = clampClockValue(currentVal, nextMax, nextCount);
    sys.max = nextMax;
    sys.count = nextCount;
    sys.value = nextVal;
  }

  if ("deleteOnComplete" in sys) {
    sys.deleteOnComplete = sys.deleteOnComplete === true;
  }

  result.system = sys;
  return result;
}

function parseIndexedOptions(
  result: Record<string, unknown>,
  rawExisting: unknown,
  prefix: string,
): { readonly options: UpgradeOption[]; readonly changed: boolean } {
  const baseOptions: UpgradeOption[] = Array.isArray(rawExisting)
    ? rawExisting.map((opt) => {
        const rec = isRecord(opt) ? opt : {};
        return {
          label: typeof rec.label === "string" ? rec.label : "",
          effect: typeof rec.effect === "string" ? rec.effect : "",
        };
      })
    : [];

  const fieldRegex = new RegExp(`^${prefix}_(label|effect)_(\\d+)$`);
  const fieldKeys = Object.keys(result).filter((k) => fieldRegex.test(k));
  if (fieldKeys.length === 0) {
    return { options: baseOptions, changed: false };
  }

  let maxIdx = baseOptions.length - 1;
  for (const key of fieldKeys) {
    const match = fieldRegex.exec(key);
    if (match) maxIdx = Math.max(maxIdx, Number(match[2]));
  }
  const padded = Array.from({ length: maxIdx + 1 }, (_, i) => ({
    label: baseOptions[i]?.label ?? "",
    effect: baseOptions[i]?.effect ?? "",
  }));
  for (const key of fieldKeys) {
    const match = fieldRegex.exec(key);
    if (!match) continue;
    const fieldName = match[1] as "label" | "effect";
    const idx = Number(match[2]);
    const existing = padded[idx];
    if (existing) {
      padded[idx] = { ...existing, [fieldName]: String(result[key] ?? "") };
    }
    delete result[key];
  }
  return { options: padded, changed: true };
}

function parseIndexedEnhancements(
  result: Record<string, unknown>,
  rawExisting: unknown,
): { readonly enhancements: EnhancementEntry[]; readonly changed: boolean } {
  const baseEnhancements: EnhancementEntry[] = Array.isArray(rawExisting)
    ? rawExisting.map((entry) => {
        const rec = isRecord(entry) ? entry : {};
        return {
          label: typeof rec.label === "string" ? rec.label : "",
          effect: typeof rec.effect === "string" ? rec.effect : "",
          unlocked: rec.unlocked === true,
        };
      })
    : [];

  const fieldKeys = Object.keys(result).filter((k) =>
    /^enhancement_(label|effect|unlocked)_(\d+)$/.test(k),
  );
  if (fieldKeys.length === 0) {
    return { enhancements: baseEnhancements, changed: false };
  }

  let maxIdx = baseEnhancements.length - 1;
  for (const key of fieldKeys) {
    const match = /^enhancement_(label|effect|unlocked)_(\d+)$/.exec(key);
    if (match) maxIdx = Math.max(maxIdx, Number(match[2]));
  }
  const padded = Array.from({ length: maxIdx + 1 }, (_, i) => ({
    label: baseEnhancements[i]?.label ?? "",
    effect: baseEnhancements[i]?.effect ?? "",
    unlocked: baseEnhancements[i]?.unlocked === true,
  }));
  for (const key of fieldKeys) {
    const match = /^enhancement_(label|effect|unlocked)_(\d+)$/.exec(key);
    if (!match) continue;
    const fieldName = match[1] as "label" | "effect" | "unlocked";
    const idx = Number(match[2]);
    const existing = padded[idx];
    if (existing) {
      if (fieldName === "unlocked") {
        padded[idx] = { ...existing, unlocked: result[key] === true };
      } else {
        padded[idx] = { ...existing, [fieldName]: String(result[key] ?? "") };
      }
    }
    delete result[key];
  }
  return { enhancements: padded, changed: true };
}

function parseIndexedImprovements(
  result: Record<string, unknown>,
  rawExisting: unknown,
): { readonly improvements: UpgradeImprovementTier[]; readonly changed: boolean } {
  const baseTiers: UpgradeImprovementTier[] = Array.isArray(rawExisting)
    ? rawExisting.map((tier) => {
        const rec = isRecord(tier) ? tier : {};
        const options = Array.isArray(rec.options)
          ? rec.options.map((o) => {
              const oRec = isRecord(o) ? o : {};
              return {
                label: typeof oRec.label === "string" ? oRec.label : "",
                effect: typeof oRec.effect === "string" ? oRec.effect : "",
              };
            })
          : [];
        const rawSel = Number(rec.selectedOption ?? -1);
        const selectedOption =
          Number.isFinite(rawSel) && rawSel >= 0 && rawSel < options.length
            ? Math.trunc(rawSel)
            : -1;
        return {
          options,
          selectedOption,
          unlocked: rec.unlocked === true,
        };
      })
    : [];

  const tierKeyRegex = /^improvement_(unlocked|selected)_(\d+)$/;
  const optKeyRegex = /^improvement_opt_(label|effect)_(\d+)_(\d+)$/;
  const matchedKeys = Object.keys(result).filter(
    (k) => tierKeyRegex.test(k) || optKeyRegex.test(k),
  );
  if (matchedKeys.length === 0) {
    return { improvements: baseTiers, changed: false };
  }

  let maxTierIdx = baseTiers.length - 1;
  for (const key of matchedKeys) {
    const mTier = tierKeyRegex.exec(key);
    if (mTier) maxTierIdx = Math.max(maxTierIdx, Number(mTier[2]));
    const mOpt = optKeyRegex.exec(key);
    if (mOpt) maxTierIdx = Math.max(maxTierIdx, Number(mOpt[2]));
  }

  const nextTiers: UpgradeImprovementTier[] = [];
  for (let t = 0; t <= maxTierIdx; t++) {
    const cur = baseTiers[t] ?? { options: [], selectedOption: -1, unlocked: false };
    const tierOptRegex = new RegExp(`^improvement_opt_(label|effect)_${t}_(\\d+)$`);
    const tierOptKeys = Object.keys(result).filter((k) => tierOptRegex.test(k));
    let tierOptions: UpgradeOption[] = [...cur.options];
    if (tierOptKeys.length > 0) {
      let maxOptIdx = cur.options.length - 1;
      for (const k of tierOptKeys) {
        const m = tierOptRegex.exec(k);
        if (m) maxOptIdx = Math.max(maxOptIdx, Number(m[2]));
      }
      const padded = Array.from({ length: maxOptIdx + 1 }, (_, i) => ({
        label: cur.options[i]?.label ?? "",
        effect: cur.options[i]?.effect ?? "",
      }));
      for (const k of tierOptKeys) {
        const m = tierOptRegex.exec(k);
        if (!m) continue;
        const fieldName = m[1] as "label" | "effect";
        const idx = Number(m[2]);
        const ex = padded[idx];
        if (ex) {
          padded[idx] = { ...ex, [fieldName]: String(result[k] ?? "") };
        }
        delete result[k];
      }
      tierOptions = padded;
    }

    let unlocked = cur.unlocked;
    const unlockedKey = `improvement_unlocked_${t}`;
    if (unlockedKey in result) {
      unlocked = result[unlockedKey] === true;
      delete result[unlockedKey];
    }
    let selectedOption = cur.selectedOption;
    const selectedKey = `improvement_selected_${t}`;
    if (selectedKey in result) {
      const candidate = Number(result[selectedKey]);
      selectedOption = Number.isFinite(candidate)
        ? Math.max(-1, Math.min(tierOptions.length - 1, Math.trunc(candidate)))
        : -1;
      delete result[selectedKey];
    } else {
      selectedOption = Math.max(-1, Math.min(tierOptions.length - 1, selectedOption));
    }
    nextTiers.push({
      options: tierOptions,
      selectedOption,
      unlocked,
    });
  }

  return { improvements: nextTiers, changed: true };
}

/**
 * Transform expanded `FormDataExtended` submission data for a Crew Actor,
 * clamping `system.infamyModifier` to `-4..+4`.
 *
 * @param submitData - Expanded form data object produced by `super._processFormData(...)`.
 * @returns Normalized Crew submission payload.
 */
export function transformCrewSubmitData(submitData: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = { ...submitData };
  if (!isRecord(submitData.system)) return result;

  const sys: Record<string, unknown> = { ...submitData.system };
  if (sys.infamyModifier !== undefined) {
    const parsed = Number(sys.infamyModifier);
    sys.infamyModifier = Number.isFinite(parsed)
      ? Math.max(CREW_MIN_INFAMY_MOD, Math.min(CREW_MAX_INFAMY_MOD, Math.trunc(parsed)))
      : 0;
  }

  result.system = sys;
  return result;
}

interface NormalizedKit {
  readonly name: string;
  readonly actions: ReadonlyArray<{ readonly action: string; readonly pips: number }>;
  readonly startingItems: ReadonlyArray<{ readonly item: string; readonly fine: boolean }>;
}

function cloneKits(rawKits: unknown): NormalizedKit[] {
  if (!Array.isArray(rawKits)) return [];
  return rawKits.map((raw) => {
    const kit = isRecord(raw) ? raw : {};
    return {
      name: typeof kit.name === "string" ? kit.name : "Kit",
      actions: Array.isArray(kit.actions)
        ? kit.actions.map((a) => {
            const act = isRecord(a) ? a : {};
            return {
              action: typeof act.action === "string" ? act.action : "",
              pips: typeof act.pips === "number" ? act.pips : 0,
            };
          })
        : [],
      startingItems: Array.isArray(kit.startingItems)
        ? kit.startingItems.map((s) => {
            const st = isRecord(s) ? s : {};
            return {
              item: typeof st.item === "string" ? st.item : "",
              fine: st.fine === true,
            };
          })
        : [],
    };
  });
}

/**
 * Transform expanded `FormDataExtended` submission data for an Item Document:
 * - Converts split `nature0`/`nature1` fields to `system.nature`.
 * - Converts virtual `kitName` into an immutable update on `system.kits[activeKitIndex]`.
 * - Coerces `system.load` to a finite number on `gear` items.
 * - Normalizes/switches `system.category` when `system.forcePower` toggles on `ability` items.
 *
 * Pure function: returns a new payload object without mutating inputs.
 *
 * @param submitData - Expanded form data object produced by `super._processFormData(...)`.
 * @param item - Current Item `type` and `system` fields prior to submission.
 * @param activeKitIndex - Active Class Kit index (`null` when editing Main or non-Class items).
 * @returns Normalized Item submission payload.
 */
export function transformItemSubmitData(
  submitData: Record<string, unknown>,
  item: { readonly type: string; readonly system: Record<string, unknown> },
  activeKitIndex: number | null,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...submitData };
  const sys: Record<string, unknown> = isRecord(submitData.system) ? { ...submitData.system } : {};
  let touchedSystem = isRecord(submitData.system);

  if ("nature0" in result || "nature1" in result) {
    const existing = Array.isArray(item.system.nature)
      ? item.system.nature.map((v) => String(v ?? "").trim())
      : [];
    const first =
      "nature0" in result ? String(result.nature0 ?? "").trim() : (existing[0] ?? "");
    const second =
      "nature1" in result ? String(result.nature1 ?? "").trim() : (existing[1] ?? "");
    delete result.nature0;
    delete result.nature1;
    sys.nature = [first, second].filter((s) => s.length > 0);
    touchedSystem = true;
  }

  if ("kitName" in result) {
    const rawKitName = result.kitName;
    delete result.kitName;
    const kits = cloneKits(item.system.kits);
    if (activeKitIndex !== null && activeKitIndex >= 0 && activeKitIndex < kits.length) {
      sys.kits = kits.map((k, i) =>
        i === activeKitIndex ? { ...k, name: String(rawKitName ?? "").trim() } : k,
      );
      touchedSystem = true;
    }
  }

  if (item.type === "gear") {
    if (sys.load !== undefined) {
      const parsedLoad = Number(sys.load);
      sys.load = Number.isFinite(parsedLoad) ? parsedLoad : 1;
      touchedSystem = true;
    }
    if ("cost" in sys) {
      const rawCost = sys.cost;
      if (rawCost === "" || rawCost === null || rawCost === undefined) {
        sys.cost = null;
      } else {
        const parsedCost = Number(rawCost);
        sys.cost = Number.isFinite(parsedCost) && parsedCost >= 0 ? Math.trunc(parsedCost) : null;
      }
      touchedSystem = true;
    }
  }

  if (item.type === "ability") {
    if ("abilityScope" in result) {
      const scope = String(result.abilityScope ?? "").trim();
      delete result.abilityScope;
      if (scope === "crew") {
        sys.forcePower = false;
        sys.crewAbility = true;
      } else if (scope === "force") {
        sys.forcePower = true;
        sys.crewAbility = false;
      } else {
        sys.forcePower = false;
        sys.crewAbility = false;
      }
      touchedSystem = true;
    }

    const isCrewAbility =
      typeof sys.crewAbility === "boolean" ? sys.crewAbility : item.system.crewAbility === true;
    const nextForce =
      typeof sys.forcePower === "boolean" ? sys.forcePower : item.system.forcePower === true;

    if (!isCrewAbility && nextForce !== (item.system.forcePower === true)) {
      const validCats = nextForce ? FORCE_POWER_CATEGORIES : ABILITY_CATEGORIES;
      const rawCat =
        typeof sys.category === "string"
          ? sys.category.trim()
          : typeof item.system.category === "string"
            ? item.system.category.trim()
            : "";
      const normalizedCat = nextForce ? rawCat : normalizeAbilityCategory(rawCat);
      const isCatValid = validCats.some((c) => c.toLowerCase() === normalizedCat.toLowerCase());
      if (isCatValid) {
        if (normalizedCat !== rawCat) {
          sys.category = normalizedCat;
          touchedSystem = true;
        }
      } else {
        sys.category = validCats[0] ?? "";
        touchedSystem = true;
      }
    }

    const enhRes = parseIndexedEnhancements(result, item.system.enhancements);
    if (enhRes.changed) {
      sys.enhancements = enhRes.enhancements;
      touchedSystem = true;
    }
  }

  if (item.type === "upgrade") {
    const rawScope = typeof sys.scope === "string" ? sys.scope : item.system.scope;
    const nextScope: UpgradeScope = (UPGRADE_SCOPES as readonly string[]).includes(String(rawScope))
      ? (String(rawScope) as UpgradeScope)
      : "ship";
    if (sys.scope !== undefined || sys.upgradeType !== undefined) {
      const rawType =
        sys.upgradeType !== undefined ? sys.upgradeType : item.system.upgradeType;
      sys.upgradeType = normalizeUpgradeTypeForScope(nextScope, rawType);
      touchedSystem = true;
    }

    const optRes = parseIndexedOptions(result, item.system.options, "option");
    if (optRes.changed) {
      sys.options = optRes.options;
      touchedSystem = true;
    }

    const hasTopSelected = "selectedOption" in result;
    const rawSelected = hasTopSelected ? result.selectedOption : sys.selectedOption;
    if (hasTopSelected) delete result.selectedOption;
    if (hasTopSelected || sys.selectedOption !== undefined || optRes.changed) {
      const candidate =
        rawSelected !== undefined
          ? Number(rawSelected)
          : Number(item.system.selectedOption ?? -1);
      const maxOptionIdx = optRes.options.length - 1;
      const clampedSel = Number.isFinite(candidate)
        ? Math.max(-1, Math.min(maxOptionIdx, Math.trunc(candidate)))
        : -1;
      if (hasTopSelected || sys.selectedOption !== undefined || clampedSel !== candidate) {
        sys.selectedOption = clampedSel;
        touchedSystem = true;
      }
    }

    const impRes = parseIndexedImprovements(result, item.system.improvements);
    if (impRes.changed) {
      sys.improvements = impRes.improvements;
      touchedSystem = true;
    }

    const enhRes = parseIndexedEnhancements(result, item.system.enhancements);
    if (enhRes.changed) {
      sys.enhancements = enhRes.enhancements;
      touchedSystem = true;
    }
  }

  if (touchedSystem) {
    result.system = sys;
  }
  return result;
}
