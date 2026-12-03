import { ZONE_MAX_HEAT } from "../data/constants.js";
import { escapeHtml } from "./text.js";

export type EntanglementCategoryKey = "authorities" | "underworld" | "force";

export interface EntanglementDefinition {
  readonly id: string;
  readonly category: EntanglementCategoryKey;
  readonly categoryLabel: string;
  readonly name: string;
}

export interface EntanglementCategory {
  readonly key: EntanglementCategoryKey;
  readonly label: string;
  readonly items: readonly EntanglementDefinition[];
}

export const STORMTROOPER_TIERS: ReadonlyArray<{ readonly level: number; readonly html: string }> = [
  { level: 0, html: "Questioning, harassment, threats, observation." },
  {
    level: 1,
    html: "Demands for favors or <strong>coin</strong>, observation, with the threat of beatings (<strong>harm 1</strong>) if you resist.",
  },
  {
    level: 2,
    html: "Interrogation, seizure of assets (one or two upgrades or items), with the threat of serious beatings (<strong>harm 2</strong>) if you resist.",
  },
  {
    level: 3,
    html: "An arrest, destruction or seizure of assets (several upgrades, all of your banked <strong>cred</strong>), or the threat of severe beatings (<strong>harm 3</strong>) if you resist.",
  },
  {
    level: 4,
    html: "Arrest of the whole crew, destruction/seizure of lair and all assets within, or the threat of lethal force if you resist them.",
  },
  { level: 5, html: "Don't let level 5 happen." },
] as const;

export const FAVOR_TIERS: ReadonlyArray<{ readonly level: number; readonly html: string }> = [
  {
    level: 1,
    html: "A moderate favor, involving a small loan or some effort and trouble.",
  },
  {
    level: 2,
    html: "A serious favor, involving a large loan or some danger and effort — possibly a mission.",
  },
  {
    level: 3,
    html: "A major favor, involving a massive loan or danger, hardship, and effort — possibly even multiple missions.",
  },
] as const;

/**
 * Canonical Entanglement categories and entries displayed in the Crew Zone Entanglements dialog.
 */
export const ENTANGLEMENT_CATEGORIES: readonly EntanglementCategory[] = [
  {
    key: "authorities",
    label: "The Authorities",
    items: [
      {
        id: "stormtroopers",
        category: "authorities",
        categoryLabel: "The Authorities",
        name: "Stormtroopers",
      },
      {
        id: "under-their-thumb",
        category: "authorities",
        categoryLabel: "The Authorities",
        name: "Under Their Thumb",
      },
      {
        id: "the-usual-suspects",
        category: "authorities",
        categoryLabel: "The Authorities",
        name: "The Usual Suspects",
      },
    ],
  },
  {
    key: "underworld",
    label: "The Underworld",
    items: [
      {
        id: "favor",
        category: "underworld",
        categoryLabel: "The Underworld",
        name: "Favor",
      },
      {
        id: "flipped",
        category: "underworld",
        categoryLabel: "The Underworld",
        name: "Flipped",
      },
      {
        id: "rascals",
        category: "underworld",
        categoryLabel: "The Underworld",
        name: "Rascals",
      },
      {
        id: "show-of-force",
        category: "underworld",
        categoryLabel: "The Underworld",
        name: "Show of Force",
      },
    ],
  },
  {
    key: "force",
    label: "The Force",
    items: [
      {
        id: "disturbance",
        category: "force",
        categoryLabel: "The Force",
        name: "You Make a Disturbance",
      },
      {
        id: "dark-calls",
        category: "force",
        categoryLabel: "The Force",
        name: "The Dark Calls to You",
      },
    ],
  },
] as const;

/**
 * Compute Stormtrooper severity (`0..5`) from Crew Infamy and Zone Heat (`+1` when Heat is maxed at 8).
 *
 * @param crewInfamy - Current Crew Infamy (`0..4`).
 * @param zoneHeat - Current Heat in the triggering Zone (`0..8`).
 * @returns Effective Stormtrooper severity level (`0..5`).
 */
export function computeStormtrooperSeverity(crewInfamy: number, zoneHeat: number): number {
  const base = Math.max(0, Math.trunc(crewInfamy));
  const heatBonus = zoneHeat >= ZONE_MAX_HEAT ? 1 : 0;
  return Math.max(0, Math.min(5, base + heatBonus));
}

/**
 * Resolve a concrete `EntanglementDefinition` from either `"random"` or a specific
 * category + entanglement selection (which itself may be `"random"`).
 *
 * @param params - Category (`EntanglementCategoryKey | "random"`), optional entry ID, and optional RNG.
 * @returns Chosen `EntanglementDefinition`.
 */
export function resolveEntanglementChoice(params: {
  readonly category: EntanglementCategoryKey | "random";
  readonly entanglementId?: string;
  readonly rng?: () => number;
}): EntanglementDefinition {
  const rng = params.rng ?? Math.random;
  const pickIndex = (len: number): number =>
    Math.min(len - 1, Math.max(0, Math.floor(rng() * len)));

  const categoryDef =
    params.category === "random"
      ? ENTANGLEMENT_CATEGORIES[pickIndex(ENTANGLEMENT_CATEGORIES.length)]!
      : ENTANGLEMENT_CATEGORIES.find((c) => c.key === params.category) ??
        ENTANGLEMENT_CATEGORIES[0]!;

  const wantedId = (params.entanglementId ?? "random").trim();
  if (wantedId && wantedId !== "random") {
    const exact = categoryDef.items.find((item) => item.id === wantedId);
    if (exact) return exact;
  }
  return categoryDef.items[pickIndex(categoryDef.items.length)]!;
}

/**
 * Render rich rules HTML for a triggered Entanglement, highlighting active Stormtrooper
 * severity and keeping the Actualized clause of *The Dark Calls to You* hidden until at least
 * one crewmember is fully actualized.
 *
 * @param params - Entanglement definition, Crew Infamy, Zone Heat, and crew Actualized flag.
 * @returns Safe HTML string for the chat card body.
 */
export function formatEntanglementHtml(params: {
  readonly entanglement: EntanglementDefinition;
  readonly crewInfamy: number;
  readonly zoneHeat: number;
  readonly hasActualizedMember: boolean;
}): string {
  const { entanglement, crewInfamy, zoneHeat, hasActualizedMember } = params;
  switch (entanglement.id) {
    case "stormtroopers": {
      const severity = computeStormtrooperSeverity(crewInfamy, zoneHeat);
      const maxNote = zoneHeat >= ZONE_MAX_HEAT ? " (including +1 for maxed Heat)" : "";
      const listHtml = STORMTROOPER_TIERS.map(
        (t) =>
          `<li class="${t.level === severity ? "entanglement-tier--active" : ""}"><strong>${t.level}.</strong> ${t.html}</li>`,
      ).join("");
      return `<p>Stormtroopers assail your crew, with a severity according to your current <strong>infamy</strong> (+1 if your Heat in this zone is maxed — <strong>Severity ${severity}</strong>${escapeHtml(maxNote)}):</p><ol class="entanglement-tiers" start="0">${listHtml}</ol>`;
    }
    case "under-their-thumb":
      return `<p>An authority (Stormtroopers, planetary government, former nobles, etc.) forces you to do their dirty work, simply because they can. Do what they demand (probably a mission that favors them) or else face reprisals as if your <strong>infamy</strong> was 1 higher.</p>`;
    case "the-usual-suspects":
      return `<p>The Imperials pick up one of your connections, contacts, or vice purveyors to question them. Make a Fortune roll based on their resilience and loyalty to see how they hold up. The crew suffers <strong>5 heat</strong> minus the highest die.</p>`;
    case "favor": {
      const listHtml = FAVOR_TIERS.map(
        (t) => `<li><strong>${t.level}.</strong> ${t.html}</li>`,
      ).join("");
      return `<p>A positive status faction asks you to do something for them. Agree to do it, or lose <strong>1 status</strong> with them. The maximum scope of the favor depends on the level of status (see below), but a faction might ask for a lower-level favor if that's all they need:</p><ol class="entanglement-tiers">${listHtml}</ol>`;
    }
    case "flipped":
      return `<p>One of the PC's <strong>rivals</strong> or an enemy convinces one of your clients, contacts, or patrons to switch allegiances. Remove them as an ally until you get things sorted out.</p>`;
    case "rascals":
      return `<p>A <strong>cohort</strong> or <strong>contact</strong> causes problems for the crew. Smooth things over with the aggrieved party or lose <strong>status</strong> with their faction.</p>`;
    case "show-of-force":
      return `<p>A negative status faction moves against you. Make them an offer to back off (<strong>coin</strong> or <strong>cred</strong> equal to twice their tier is an easy answer, but not the only possibility) or go to <strong>war</strong> (−3 status).</p>`;
    case "disturbance":
      return `<p>Your actions have caused enough of a disturbance in the Force that anyone Force sensitive notices something is up. All Force sensitive characters and factions in the Zone are aware you're here, even if they have trouble tying it directly to you.</p>`;
    case "dark-calls": {
      const base =
        `<p>Even if you're trying to escape it, your time at the secret Sith academy has left its marks on you. Every crewmember who isn't <strong>tempted</strong> becomes tempted and sets their stress to <strong>6</strong>. Every crewmember who is tempted sets their stress to <strong>1</strong>.</p>`;
      return hasActualizedMember
        ? `${base}<p>Fully Actualized characters instead set their stress to <strong>6</strong>, unless it's already higher.</p>`
        : base;
    }
    default:
      return "";
  }
}

export interface DarkCallsMemberInput {
  readonly uuid: string;
  readonly name: string;
  readonly stress: number;
  readonly maxStress: number;
  readonly tempted: boolean;
  readonly actualized: boolean;
}

export interface DarkCallsMemberUpdate {
  readonly uuid: string;
  readonly name: string;
  readonly nextStress: number;
  readonly nextTempted: boolean;
  readonly summary: string;
}

/**
 * Compute per-PC Stress and Temptation updates when **The Dark Calls to You** resolves.
 *
 * - Fully Actualized characters stay non-tempted and set Stress to `max(6, current)` (clamped to `maxStress`).
 * - Tempted characters remain tempted and set Stress to `1`.
 * - Non-tempted, non-actualized characters become tempted and set Stress to `min(6, maxStress)`.
 *
 * @param members - Linked PC crewmember state snapshots.
 * @returns Immutable update descriptors with human-readable summaries.
 */
export function computeDarkCallsToYouUpdates(
  members: readonly DarkCallsMemberInput[],
): DarkCallsMemberUpdate[] {
  return members.map((m) => {
    const cap = Math.max(1, Math.trunc(m.maxStress));
    const currentStress = Math.max(0, Math.trunc(m.stress));
    if (m.actualized) {
      const nextStress = Math.min(cap, Math.max(6, currentStress));
      return {
        uuid: m.uuid,
        name: m.name,
        nextStress,
        nextTempted: false,
        summary: `${m.name}: Actualized → Stress ${currentStress} → ${nextStress}`,
      };
    }
    if (m.tempted) {
      const nextStress = Math.min(cap, 1);
      return {
        uuid: m.uuid,
        name: m.name,
        nextStress,
        nextTempted: true,
        summary: `${m.name}: Tempted → Stress ${currentStress} → ${nextStress}`,
      };
    }
    const nextStress = Math.min(cap, 6);
    return {
      uuid: m.uuid,
      name: m.name,
      nextStress,
      nextTempted: true,
      summary: `${m.name}: Became Tempted, Stress ${currentStress} → ${nextStress}`,
    };
  });
}
