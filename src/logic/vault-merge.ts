import type {
  EnhancementEntry,
  FactionSystem,
  NpcSystem,
  UpgradeImprovementTier,
  UpgradeOption,
  UpgradeSystem,
  ZoneSystem,
  ZoneTutorEntry,
} from "../types/system.js";

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null;
}

/**
 * Merge incoming vault `enhancements` into an existing document's `enhancements`,
 * preserving each entry's live `unlocked` flag by case-insensitive `label`, updating
 * vault `effect` text, and retaining any custom player/GM enhancements absent from the vault.
 *
 * @param existing - Existing document `enhancements` array.
 * @param incoming - Incoming vault `enhancements` array.
 * @returns Merged `EnhancementEntry[]` array.
 */
export function mergeEnhancements(
  existing: readonly EnhancementEntry[],
  incoming: readonly EnhancementEntry[],
): EnhancementEntry[] {
  const existingByLabel = new Map<string, EnhancementEntry>();
  for (const entry of existing) {
    const key = entry.label.trim().toLowerCase();
    if (key) existingByLabel.set(key, entry);
  }

  const incomingLabels = new Set<string>();
  const merged: EnhancementEntry[] = incoming.map((entry) => {
    const key = entry.label.trim().toLowerCase();
    if (key) incomingLabels.add(key);
    const prev = key ? existingByLabel.get(key) : undefined;
    return {
      label: entry.label,
      effect: entry.effect,
      unlocked: prev ? prev.unlocked : entry.unlocked,
    };
  });

  for (const entry of existing) {
    const key = entry.label.trim().toLowerCase();
    if (key && !incomingLabels.has(key)) {
      merged.push(entry);
    }
  }
  return merged;
}

function coerceIncomingEnhancements(raw: unknown): EnhancementEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((e): e is Record<string, unknown> => isRecord(e))
    .map((e) => ({
      label: typeof e.label === "string" ? e.label : "",
      effect: typeof e.effect === "string" ? e.effect : "",
      unlocked: e.unlocked === true,
    }));
}

function coerceIncomingImprovements(raw: unknown): UpgradeImprovementTier[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t): t is Record<string, unknown> => isRecord(t))
    .map((tier) => {
      const opts: UpgradeOption[] = Array.isArray(tier.options)
        ? tier.options
            .filter((o): o is Record<string, unknown> => isRecord(o))
            .map((o) => ({
              label: typeof o.label === "string" ? o.label : "",
              effect: typeof o.effect === "string" ? o.effect : "",
            }))
        : [];
      return {
        options: opts,
        selectedOption: typeof tier.selectedOption === "number" ? tier.selectedOption : -1,
        unlocked: tier.unlocked === true,
      };
    });
}

function mergeImprovements(
  existing: readonly UpgradeImprovementTier[],
  incoming: readonly UpgradeImprovementTier[],
): UpgradeImprovementTier[] {
  return incoming.map((tier, idx) => {
    const prev = existing[idx];
    if (!prev) return tier;
    const clampedSel =
      prev.selectedOption >= 0 && prev.selectedOption < tier.options.length
        ? prev.selectedOption
        : tier.selectedOption;
    return {
      options: tier.options,
      selectedOption: Math.max(-1, Math.min(tier.options.length - 1, clampedSel)),
      unlocked: prev.unlocked,
    };
  });
}

/**
 * Non-destructively merge an existing `ability` Item's live `enhancements`
 * unlock states into an incoming Vault Ability payload.
 *
 * @param existing - Normalized `AbilitySystem` from existing world/embedded Ability.
 * @param incomingSys - Incoming Vault `system` payload.
 * @returns Merged `system` payload preserving unlocked enhancements.
 */
export function mergeAbilityPlayState(
  existing: { readonly enhancements: readonly EnhancementEntry[] },
  incomingSys: Record<string, unknown>,
): Record<string, unknown> {
  const incomingEnhancements = coerceIncomingEnhancements(incomingSys.enhancements);
  return {
    ...incomingSys,
    enhancements: mergeEnhancements(existing.enhancements, incomingEnhancements),
  };
}

/**
 * Non-destructively merge an existing `upgrade` Item's live play state
 * (`unlocked`, `selectedOption`, per-tier `improvements`, and `enhancements`)
 * into an incoming Vault Upgrade payload.
 *
 * @param existing - Normalized `UpgradeSystem` from existing world/embedded Upgrade.
 * @param incomingSys - Incoming Vault `system` payload.
 * @returns Merged `system` payload preserving live play state.
 */
export function mergeUpgradePlayState(
  existing: UpgradeSystem,
  incomingSys: Record<string, unknown>,
): Record<string, unknown> {
  const incomingOpts = Array.isArray(incomingSys.options) ? incomingSys.options : [];
  const nextSelected =
    existing.selectedOption >= 0 && existing.selectedOption < incomingOpts.length
      ? existing.selectedOption
      : -1;
  const incomingImprovements = coerceIncomingImprovements(incomingSys.improvements);
  const incomingEnhancements = coerceIncomingEnhancements(incomingSys.enhancements);

  return {
    ...incomingSys,
    unlocked: existing.unlocked,
    selectedOption: nextSelected,
    improvements: mergeImprovements(existing.improvements, incomingImprovements),
    enhancements: mergeEnhancements(existing.enhancements, incomingEnhancements),
  };
}

/**
 * Non-destructively merge an existing `zone` Actor's live play state (`heat`, `known`,
 * `rep`, `pointOfContactUuid`, `factions`, `npcs`, `clocks`, `autoSortClocks`, `notes`,
 * and unlocked state of linked Tutors) into an incoming Vault Zone payload.
 *
 * @param existing - Normalized `ZoneSystem` from existing world Zone Actor.
 * @param incomingSys - Incoming Vault `system` payload.
 * @param incomingTutorUuids - Resolved Tutor NPC Actor UUIDs configured for this Zone in the vault.
 * @returns Merged `system` payload preserving live campaign state.
 */
export function mergeZonePlayState(
  existing: ZoneSystem,
  incomingSys: Record<string, unknown>,
  incomingTutorUuids: readonly string[],
): Record<string, unknown> {
  const existingTutorMap = new Map<string, ZoneTutorEntry>();
  for (const t of existing.tutors) {
    if (t.actorUuid) existingTutorMap.set(t.actorUuid, t);
  }
  const incomingSet = new Set(incomingTutorUuids.filter((u) => u.trim().length > 0));
  const mergedTutors: ZoneTutorEntry[] = [];
  for (const uuid of incomingSet) {
    const prev = existingTutorMap.get(uuid);
    mergedTutors.push({
      actorUuid: uuid,
      unlocked: prev?.unlocked === true,
    });
  }
  for (const prev of existing.tutors) {
    if (prev.actorUuid && !incomingSet.has(prev.actorUuid)) {
      mergedTutors.push(prev);
    }
  }

  const incomingDesc = typeof incomingSys.description === "string" ? incomingSys.description : "";
  const incomingLocation = typeof incomingSys.location === "string" ? incomingSys.location : "";
  const incomingSlug = typeof incomingSys.slug === "string" ? incomingSys.slug : "";

  return {
    ...incomingSys,
    slug: incomingSlug || existing.slug,
    location: incomingLocation || existing.location,
    heat: existing.heat,
    known: existing.known,
    rep: existing.rep,
    pointOfContactUuid: existing.pointOfContactUuid,
    factions: [...existing.factions],
    npcs: existing.npcs.map((n) => ({ ...n })),
    tutors: mergedTutors,
    merchants: existing.merchants.map((m) => ({ ...m })),
    medics: existing.medics.map((m) => ({ ...m })),
    clocks: [...existing.clocks],
    autoSortClocks: existing.autoSortClocks,
    description: incomingDesc.trim() ? incomingDesc : existing.description,
    notes: existing.notes,
  };
}

/**
 * Non-destructively merge an existing `npc` Actor's live play state (`clocks`, `notes`,
 * `isContact`, `showClocks`, `isCohort`, cohort harm/armor, and existing `contactTags`)
 * into an incoming Vault NPC/Tutor payload.
 *
 * @param existing - Normalized `NpcSystem` from existing world NPC Actor.
 * @param incomingSys - Incoming Vault `system` payload.
 * @returns Merged `system` payload preserving live play state.
 */
export function mergeNpcPlayState(
  existing: NpcSystem,
  incomingSys: Record<string, unknown>,
): Record<string, unknown> {
  const incomingTags = Array.isArray(incomingSys.contactTags) ? incomingSys.contactTags : [];
  const incomingTutorActions = Array.isArray(incomingSys.tutorActions)
    ? incomingSys.tutorActions
    : [];
  const incomingDesc = typeof incomingSys.description === "string" ? incomingSys.description : "";

  return {
    ...incomingSys,
    description: incomingDesc.trim() ? incomingDesc : existing.description,
    gender: existing.gender,
    homeworld: existing.homeworld,
    height: existing.height,
    skinLabel: existing.skinLabel,
    skinColor: existing.skinColor,
    featureLabel: existing.featureLabel,
    featureDesc: existing.featureDesc,
    eyeColor: existing.eyeColor,
    firstLook: existing.firstLook,
    demeanor: existing.demeanor,
    showTraits: existing.showTraits,
    isContact: existing.isContact,
    showClocks: existing.showClocks,
    isCohort: existing.isCohort,
    isMerchant: existing.isMerchant || incomingSys.isMerchant === true,
    isMedic: existing.isMedic || incomingSys.isMedic === true,
    medicTier: existing.medicTier,
    isVicePurveyor: existing.isVicePurveyor || incomingSys.isVicePurveyor === true,
    vicePurveyorType: existing.vicePurveyorType,
    cohortKind: existing.cohortKind,
    cohortType: existing.cohortType,
    cohortHarm: existing.cohortHarm,
    cohortArmor: existing.cohortArmor,
    tutorActions:
      incomingTutorActions.length > 0 ? incomingTutorActions : [...existing.tutorActions],
    contactTags: incomingTags.length > 0 ? incomingTags : [...existing.contactTags],
    clocks: [...existing.clocks],
    autoSortClocks: existing.autoSortClocks,
    notes: existing.notes,
  };
}

/**
 * Non-destructively merge an existing `faction` Actor's live play state (`clocks`,
 * `autoSortClocks`, `relations`, `notes`) into an incoming Vault Faction payload.
 *
 * @param existing - Normalized `FactionSystem` from existing world Faction Actor.
 * @param incomingSys - Incoming Vault `system` payload.
 * @returns Merged `system` payload preserving live play state.
 */
export function mergeFactionPlayState(
  existing: FactionSystem,
  incomingSys: Record<string, unknown>,
): Record<string, unknown> {
  const incomingDesc = typeof incomingSys.description === "string" ? incomingSys.description : "";
  const incomingSlug = typeof incomingSys.slug === "string" ? incomingSys.slug : "";
  return {
    ...incomingSys,
    slug: incomingSlug || existing.slug,
    description: incomingDesc.trim() ? incomingDesc : existing.description,
    clocks: [...existing.clocks],
    autoSortClocks: existing.autoSortClocks,
    relations: existing.relations.map((r) => ({ ...r })),
    notes: existing.notes,
  };
}
