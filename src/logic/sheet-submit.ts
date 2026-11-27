import {
  ABILITY_CATEGORIES,
  ACTUALIZED_STRESS_BONUS,
  BASE_MAX_STRESS,
  FORCE_POWER_CATEGORIES,
  normalizeAbilityCategory,
  type ClockCount,
} from "../data/constants.js";
import { clampClockSegments, clampClockValue } from "./clocks.js";
import { clampUpgradeBoxes, type UpgradeOption } from "./upgrades.js";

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
 * - Converts virtual `natureText` (`"A & B"`) or split `nature0`/`nature1` fields to `system.nature`.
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

  if ("natureText" in result) {
    const rawNature = result.natureText;
    delete result.natureText;
    sys.nature = String(rawNature ?? "")
      .split("&")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    touchedSystem = true;
  }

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

  if (item.type === "gear" && sys.load !== undefined) {
    const parsedLoad = Number(sys.load);
    sys.load = Number.isFinite(parsedLoad) ? parsedLoad : 1;
    touchedSystem = true;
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
  }

  if (item.type === "upgrade") {
    if (sys.boxes !== undefined || sys.filledBoxes !== undefined) {
      const rawBoxes = sys.boxes !== undefined ? Number(sys.boxes) : Number(item.system.boxes ?? 1);
      const rawFilled =
        sys.filledBoxes !== undefined
          ? Number(sys.filledBoxes)
          : Number(item.system.filledBoxes ?? 0);
      const clamped = clampUpgradeBoxes(rawBoxes, rawFilled);
      sys.boxes = clamped.boxes;
      sys.filledBoxes = clamped.filledBoxes;
      touchedSystem = true;
    }

    const baseOptions: UpgradeOption[] = Array.isArray(item.system.options)
      ? item.system.options.map((opt) => {
          const rec = isRecord(opt) ? opt : {};
          return {
            label: typeof rec.label === "string" ? rec.label : "",
            effect: typeof rec.effect === "string" ? rec.effect : "",
          };
        })
      : [];

    const optionFieldKeys = Object.keys(result).filter((k) => /^option_(label|effect)_\d+$/.test(k));
    let nextOptions = baseOptions;
    if (optionFieldKeys.length > 0) {
      let maxIdx = baseOptions.length - 1;
      for (const key of optionFieldKeys) {
        const match = /^option_(label|effect)_(\d+)$/.exec(key);
        if (match) maxIdx = Math.max(maxIdx, Number(match[2]));
      }
      const padded = Array.from({ length: maxIdx + 1 }, (_, i) => ({
        label: baseOptions[i]?.label ?? "",
        effect: baseOptions[i]?.effect ?? "",
      }));
      for (const key of optionFieldKeys) {
        const match = /^option_(label|effect)_(\d+)$/.exec(key);
        if (!match) continue;
        const fieldName = match[1] as "label" | "effect";
        const idx = Number(match[2]);
        const existing = padded[idx];
        if (existing) {
          padded[idx] = { ...existing, [fieldName]: String(result[key] ?? "") };
        }
        delete result[key];
      }
      nextOptions = padded;
      sys.options = nextOptions;
      touchedSystem = true;
    }

    const hasTopSelected = "selectedOption" in result;
    const rawSelected = hasTopSelected ? result.selectedOption : sys.selectedOption;
    if (hasTopSelected) delete result.selectedOption;
    if (hasTopSelected || sys.selectedOption !== undefined || optionFieldKeys.length > 0) {
      const candidate =
        rawSelected !== undefined
          ? Number(rawSelected)
          : Number(item.system.selectedOption ?? -1);
      const maxOptionIdx = nextOptions.length - 1;
      const clampedSel = Number.isFinite(candidate)
        ? Math.max(-1, Math.min(maxOptionIdx, Math.trunc(candidate)))
        : -1;
      if (hasTopSelected || sys.selectedOption !== undefined || clampedSel !== candidate) {
        sys.selectedOption = clampedSel;
        touchedSystem = true;
      }
    }
  }

  if (touchedSystem) {
    result.system = sys;
  }
  return result;
}
