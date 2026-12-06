import { matchesActorRef } from "../data/constants.js";
import {
  getAbilitySystem,
  getClassSystem,
  getFactionSystem,
  getGearSystem,
  getHeritageSystem,
  getNpcSystem,
  getSkillSystem,
  getUpgradeSystem,
  getZoneSystem,
} from "../types/system.js";
import type { VaultDataBundle, VaultDocEntry } from "./vault-importer.js";

export type { VaultDataBundle, VaultDocEntry };

/**
 * Pure snapshot input for `buildVaultExportBundle`.
 */
export interface VaultExportWorldInput {
  readonly items: readonly Item[];
  readonly actors: readonly Actor[];
  readonly folders?: readonly Folder[];
}

function buildDocNameByRefMap<T extends { readonly id: string; readonly uuid: string; readonly name: string }>(
  docs: readonly T[],
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const doc of docs) {
    if (doc.uuid) map.set(doc.uuid.toLowerCase(), doc.name);
    if (doc.id) {
      map.set(doc.id.toLowerCase(), doc.name);
      map.set(`item.${doc.id.toLowerCase()}`, doc.name);
      map.set(`actor.${doc.id.toLowerCase()}`, doc.name);
    }
  }
  return map;
}

function resolveRefToName(rawRef: string, nameByRef: ReadonlyMap<string, string>): string {
  const trimmed = rawRef.trim();
  if (!trimmed) return "";
  return nameByRef.get(trimmed.toLowerCase()) ?? trimmed;
}

function stripItemEnhancementPlayState(
  enhancements: ReturnType<typeof getAbilitySystem>["enhancements"],
): Array<{
  readonly label: string;
  readonly effect: string;
  readonly unlocked: boolean;
}> {
  return enhancements.map((e) => ({
    label: e.label,
    effect: e.effect,
    unlocked: false,
  }));
}

function stripUpgradePlayState(sys: ReturnType<typeof getUpgradeSystem>): Record<string, unknown> {
  return {
    scope: sys.scope,
    upgradeType: sys.upgradeType,
    unlocked: false,
    fine: sys.fine,
    summary: sys.summary,
    description: sys.description,
    options: sys.options.map((opt) => ({ label: opt.label, effect: opt.effect })),
    selectedOption: -1,
    improvements: sys.improvements.map((tier) => ({
      unlocked: false,
      selectedOption: -1,
      options: tier.options.map((opt) => ({ label: opt.label, effect: opt.effect })),
    })),
    enhancements: stripItemEnhancementPlayState(sys.enhancements),
  };
}

/**
 * Reverse of `importVaultData()`: compile all authoring world Items (`ability`, `gear`, `skill`,
 * `upgrade`, `class`, `heritage`) and authoring world Actors (`faction`, `npc`, `zone`) into
 * a normalized `VaultDataBundle` JSON object suitable for `tools/export_to_obsidian.py`.
 *
 * Excludes Player Characters (`character`), Crews (`crew`), Clocks (`clock`), and embedded
 * PC/Crew documents, and normalizes live Foundry UUID references back into plain note names.
 *
 * @param world - Snapshot of world Items and Actors (plus optional Folders).
 * @returns Canonical `VaultDataBundle` ready to serialize to JSON.
 */
export function buildVaultExportBundle(world: VaultExportWorldInput): VaultDataBundle {
  const worldItems = world.items.filter((i) => !i.parent);
  const worldActors = world.actors;

  const itemNameByRef = buildDocNameByRefMap(worldItems);
  const factionDocs = worldActors.filter((a) => a.type === "faction");
  const npcDocs = worldActors.filter((a) => a.type === "npc");
  const zoneDocs = worldActors.filter((a) => a.type === "zone");

  const factionNameByRef = buildDocNameByRefMap(factionDocs);
  const npcNameByRef = buildDocNameByRefMap(npcDocs);

  const byName = (a: { readonly name: string }, b: { readonly name: string }): number =>
    a.name.localeCompare(b.name);

  const abilities: VaultDocEntry[] = [];
  const forcePowers: VaultDocEntry[] = [];
  const crewAbilities: VaultDocEntry[] = [];
  const shipUpgrades: VaultDocEntry[] = [];
  const zoneUpgrades: VaultDocEntry[] = [];
  const gear: VaultDocEntry[] = [];
  const skills: VaultDocEntry[] = [];
  const classes: VaultDocEntry[] = [];
  const heritages: VaultDocEntry[] = [];

  for (const item of [...worldItems].sort(byName)) {
    if (item.type === "ability") {
      const sys = getAbilitySystem(item);
      const entry: VaultDocEntry = {
        name: item.name,
        type: "ability",
        img: item.img,
        ...(sys.category ? { subfolder: sys.category } : {}),
        system: {
          forcePower: sys.forcePower,
          crewAbility: sys.crewAbility,
          category: sys.category,
          rarity: sys.rarity,
          summary: sys.summary,
          longDesc: sys.longDesc,
          enhancements: stripItemEnhancementPlayState(sys.enhancements),
        },
      };
      if (sys.crewAbility) crewAbilities.push(entry);
      else if (sys.forcePower) forcePowers.push(entry);
      else abilities.push(entry);
    } else if (item.type === "upgrade") {
      const sys = getUpgradeSystem(item);
      const entry: VaultDocEntry = {
        name: item.name,
        type: "upgrade",
        img: item.img,
        system: stripUpgradePlayState(sys),
      };
      if (sys.scope === "zone") zoneUpgrades.push(entry);
      else shipUpgrades.push(entry);
    } else if (item.type === "gear") {
      const sys = getGearSystem(item);
      gear.push({
        name: item.name,
        type: "gear",
        img: item.img,
        system: {
          fine: sys.fine,
          load: sys.load,
          summary: sys.summary,
          longDesc: sys.longDesc,
          dependsOn: resolveRefToName(sys.dependsOn, itemNameByRef),
          itemTags: [...sys.itemTags],
          rarity: sys.rarity,
          ...(sys.cost !== null ? { cost: sys.cost } : {}),
          carried: false,
        },
      });
    } else if (item.type === "skill") {
      const sys = getSkillSystem(item);
      skills.push({
        name: item.name,
        type: "skill",
        img: item.img,
        system: {
          forceSkill: sys.forceSkill,
          fine: sys.fine,
          summary: sys.summary,
          longDesc: sys.longDesc,
          itemTags: [...sys.itemTags],
          rarity: sys.rarity,
        },
      });
    } else if (item.type === "class") {
      const sys = getClassSystem(item);
      classes.push({
        name: item.name,
        type: "class",
        img: item.img,
        system: {
          insight: sys.insight.map((a) => ({ action: a.action, pips: a.pips })),
          prowess: sys.prowess.map((a) => ({ action: a.action, pips: a.pips })),
          resolve: sys.resolve.map((a) => ({ action: a.action, pips: a.pips })),
          nature: [...sys.nature],
          startingAbilities: sys.startingAbilities.map((ref) => resolveRefToName(ref, itemNameByRef)),
          startingItems: sys.startingItems.map((entry) => ({
            item: resolveRefToName(entry.item, itemNameByRef),
            fine: entry.fine,
          })),
          contactTags: [...sys.contactTags],
          kits: sys.kits.map((kit) => ({
            name: kit.name,
            actions: kit.actions.map((a) => ({ action: a.action, pips: a.pips })),
            startingItems: kit.startingItems.map((entry) => ({
              item: resolveRefToName(entry.item, itemNameByRef),
              fine: entry.fine,
            })),
          })),
        },
      });
    } else if (item.type === "heritage") {
      const sys = getHeritageSystem(item);
      heritages.push({
        name: item.name,
        type: "heritage",
        img: item.img,
        system: {
          alignment: sys.alignment,
          tenets: sys.tenets.map((t) => ({
            original: t.original,
            current: t.original || t.current,
            status: "intact",
          })),
          startingPowers: sys.startingPowers.map((ref) => resolveRefToName(ref, itemNameByRef)),
          startingItems: sys.startingItems.map((entry) => ({
            item: resolveRefToName(entry.item, itemNameByRef),
            fine: entry.fine,
          })),
          fulfilmentAbility: resolveRefToName(sys.fulfilmentAbility, itemNameByRef),
        },
      });
    }
  }

  const factions: VaultDocEntry[] = [...factionDocs].sort(byName).map((actor) => {
    const sys = getFactionSystem(actor);
    const parentName = sys.parentUuid ? resolveRefToName(sys.parentUuid, factionNameByRef) : "";
    return {
      name: actor.name,
      type: "faction",
      img: actor.img,
      ...(parentName && parentName !== sys.parentUuid ? { parentFactionName: parentName } : {}),
      system: {
        slug: sys.slug,
        tier: sys.tier,
        category: sys.category,
        parentUuid: "",
        clocks: [],
        autoSortClocks: true,
        relations: [],
        description: sys.description,
        notes: "",
      },
    };
  });

  const generalNpcs: VaultDocEntry[] = [];
  const tutors: VaultDocEntry[] = [];
  for (const actor of [...npcDocs].sort(byName)) {
    const sys = getNpcSystem(actor);
    if (sys.isTutor) {
      tutors.push({
        name: actor.name,
        type: "npc",
        img: actor.img,
        system: {
          slug: sys.slug,
          species: sys.species,
          gender: sys.gender,
          homeworld: sys.homeworld,
          height: sys.height,
          skinLabel: sys.skinLabel,
          skinColor: sys.skinColor,
          featureLabel: sys.featureLabel,
          featureDesc: sys.featureDesc,
          eyeColor: sys.eyeColor,
          firstLook: sys.firstLook,
          demeanor: sys.demeanor,
          showTraits: sys.showTraits,
          factionName: "",
          factionUuid: "",
          factionRole: "",
          isContact: false,
          showClocks: true,
          isCohort: false,
          isTutor: true,
          isMerchant: sys.isMerchant,
          isMedic: sys.isMedic,
          medicTier: sys.medicTier,
          isVicePurveyor: sys.isVicePurveyor,
          vicePurveyorType: sys.vicePurveyorType,
          tutorAbilities: sys.tutorAbilities.map((ref) => resolveRefToName(ref, itemNameByRef)),
          tutorActions: [...sys.tutorActions],
          description: sys.description,
          contactTags: [],
          clocks: [],
          autoSortClocks: true,
          notes: "",
        },
      });
    } else if (!sys.isCohort) {
      const resolvedFaction = sys.factionUuid
        ? (factionDocs.find((f) => matchesActorRef(sys.factionUuid, f))?.name ?? sys.factionName)
        : sys.factionName;
      generalNpcs.push({
        name: actor.name,
        type: "npc",
        img: actor.img,
        system: {
          slug: sys.slug,
          species: sys.species,
          gender: sys.gender,
          homeworld: sys.homeworld,
          height: sys.height,
          skinLabel: sys.skinLabel,
          skinColor: sys.skinColor,
          featureLabel: sys.featureLabel,
          featureDesc: sys.featureDesc,
          eyeColor: sys.eyeColor,
          firstLook: sys.firstLook,
          demeanor: sys.demeanor,
          showTraits: sys.showTraits,
          factionName: resolvedFaction,
          factionUuid: "",
          factionRole: sys.factionRole,
          isContact: sys.isContact,
          showClocks: true,
          isCohort: false,
          isTutor: false,
          isMerchant: sys.isMerchant,
          isMedic: sys.isMedic,
          medicTier: sys.medicTier,
          isVicePurveyor: sys.isVicePurveyor,
          vicePurveyorType: sys.vicePurveyorType,
          tutorAbilities: [],
          description: sys.description,
          contactTags: [...sys.contactTags],
          clocks: [],
          autoSortClocks: true,
          notes: "",
        },
      });
    }
  }

  const zones: VaultDocEntry[] = [...zoneDocs].sort(byName).map((actor) => {
    const sys = getZoneSystem(actor);
    const zoneUpgradeNames = actor.items.contents
      .filter((i) => i.type === "upgrade")
      .map((i) => i.name)
      .sort((a, b) => a.localeCompare(b));
    const zoneTutorNames = sys.tutors
      .map((t) => resolveRefToName(t.actorUuid, npcNameByRef))
      .filter((name) => name.length > 0 && !name.startsWith("Actor."));
    return {
      name: actor.name,
      type: "zone",
      img: actor.img,
      zoneUpgrades: zoneUpgradeNames,
      zoneTutors: zoneTutorNames,
      system: {
        slug: sys.slug,
        location: sys.location,
        heat: 0,
        known: false,
        rep: 0,
        pointOfContactUuid: "",
        factions: [],
        npcs: [],
        tutors: [],
        merchants: [],
        medics: [],
        clocks: [],
        autoSortClocks: true,
        description: sys.description,
        notes: "",
      },
    };
  });

  return {
    abilities,
    forcePowers,
    crewAbilities,
    shipUpgrades,
    zoneUpgrades,
    classes,
    heritages,
    gear,
    skills,
    factions,
    generalNpcs,
    tutors,
    zones,
    contacts: [],
  };
}

/**
 * Download the current Foundry world's authoring documents as `disjunctus-vault-export.json`
 * (the exact inverse of `importVaultData()`), ready to feed into `npm run packs:export`.
 *
 * @returns Serialized `VaultDataBundle` object.
 */
export async function exportVaultData(): Promise<VaultDataBundle> {
  const bundle = buildVaultExportBundle({
    items: game.items.contents,
    actors: game.actors.contents,
    folders: game.folders?.contents ?? [],
  });
  const jsonText = `${JSON.stringify(bundle, null, 2)}\n`;
  const filename = "disjunctus-vault-export.json";

  const saver = typeof foundry !== "undefined" ? foundry.utils?.saveDataToFile : undefined;
  if (typeof saver === "function") {
    saver(jsonText, "application/json", filename);
  } else if (typeof document !== "undefined" && typeof Blob !== "undefined") {
    const blob = new Blob([jsonText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body?.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const totalCount =
    bundle.abilities.length +
    bundle.forcePowers.length +
    (bundle.crewAbilities?.length ?? 0) +
    (bundle.shipUpgrades?.length ?? 0) +
    (bundle.zoneUpgrades?.length ?? 0) +
    bundle.classes.length +
    bundle.heritages.length +
    bundle.gear.length +
    (bundle.skills?.length ?? 0) +
    (bundle.factions?.length ?? 0) +
    (bundle.generalNpcs?.length ?? 0) +
    (bundle.tutors?.length ?? 0) +
    (bundle.zones?.length ?? 0);

  ui.notifications.info(
    `Exported ${totalCount} Disjunctus documents to ${filename}. Run: npm run packs:export -- --in ${filename}`,
  );
  return bundle;
}
