import {
  ATTRIBUTE_KEYS,
  STANDARD_TRAUMA_CONDITIONS,
  TRADITION_ATTRIBUTES,
  type Alignment,
  type AttributeKey,
  type TenetStatus,
} from "../data/constants.js";
import type { EventBlueprint, EventInputField, EventOption, EventReward } from "./events.js";
import { capitalizeLabel, escapeHtml } from "./text.js";
import type { UpgradeOption } from "./upgrades.js";
import type { ClassKitEntry, HeritageTenet, StartingItemEntry } from "../types/system.js";

function buildRemainingTraumaOptions(
  existingConditions: readonly string[],
): Array<{ readonly value: string; readonly label: string }> {
  const existingSet = new Set(existingConditions.map((c) => c.trim().toLowerCase()));
  return STANDARD_TRAUMA_CONDITIONS.filter((c) => !existingSet.has(c.toLowerCase())).map((c) => ({
    value: c,
    label: c,
  }));
}

/**
 * Map a Force Tradition alignment to its ReX Tenet action verb, past-tense verb,
 * and canonical `TenetStatus`.
 *
 * @param alignment - Tradition alignment (`"light" | "dark" | "gray"`).
 * @returns `{ verb, pastVerb, status }` metadata for the tradition.
 */
export function getTraditionActionVerb(alignment: Alignment): {
  readonly verb: string;
  readonly pastVerb: string;
  readonly status: Exclude<TenetStatus, "intact">;
} {
  if (alignment === "light") {
    return { verb: "Reinterpret", pastVerb: "Reinterpreted", status: "reinterpreted" };
  }
  if (alignment === "dark") {
    return { verb: "Reject", pastVerb: "Rejected", status: "rejected" };
  }
  return { verb: "Reforge", pastVerb: "Reforged", status: "reforged" };
}

/**
 * Return the alignment-specific HTML rules explainer for Breaking Temptation
 * (ReX-ing a Heritage Tenet and reclaiming an Attribute with +1 Force pip).
 *
 * @param alignment - Heritage Tradition alignment (`"light" | "dark" | "gray"`).
 * @returns Formatted `<p>...</p>` explainer HTML.
 */
export function getReXExplainerHtml(alignment: Alignment): string {
  switch (alignment) {
    case "dark":
      return (
        "<p><strong>Reject</strong> a tenet to <strong>break temptation.</strong> " +
        "To reject a tenet, replace it with a new tenet that negates it in some form, " +
        "and find a dramatic moment of gameplay to put that rejection into practice. " +
        "Then replace one of your attributes with Insight, Prowess, or Resolve, " +
        "and gain 1 Force pip to an action in that attribute.</p>"
      );
    case "light":
      return (
        "<p><strong>Reinterpret</strong> a tenet to <strong>break temptation.</strong> " +
        "To reinterpret a tenet, replace it with a new tenet that keeps the spirit but " +
        "makes more sense to your character, and find a dramatic moment of gameplay to " +
        "put that interpretation into practice. Then replace one of your attributes " +
        "with Insight, Prowess, or Resolve, and gain 1 Force pip to an action in that attribute.</p>"
      );
    case "gray":
      return (
        "<p><strong>Reforge</strong> a tenet to <strong>break temptation.</strong> " +
        "To reforge a tenet, replace it with a new tenet that is based on it in some form, " +
        "and find a dramatic moment of gameplay to put that reforging into practice. " +
        "Then replace one of your attributes with Insight, Prowess, or Resolve, " +
        "and gain 1 Force pip to an action in that attribute.</p>"
      );
  }
}

/**
 * Build an `EventBlueprint` prompting a Character to select a new Trauma condition
 * (via dropdown + custom condition combobox) when Stress overflows or maxes out.
 *
 * @param params - Character name, existing trauma conditions, trigger reason, and optional temptation exit flag.
 * @returns Normalized `EventBlueprint`.
 */
export function buildTraumaEventBlueprint(params: {
  readonly actorName: string;
  readonly existingConditions: readonly string[];
  readonly reason: string;
  readonly exitTemptation?: boolean;
}): EventBlueprint {
  const options = buildRemainingTraumaOptions(params.existingConditions);
  return {
    title: "Suffer Trauma",
    sourceLabel: params.reason,
    tone: "consequence",
    layout: "form",
    dismissible: false,
    description: `${params.actorName} maxed out Stress (${params.reason}) and takes a new Trauma condition.`,
    options: [
      {
        id: "take-trauma",
        title: "Gain Trauma Condition",
        subtitle: "Clear Stress & choose Trauma",
        badge: "Trauma",
        tone: "danger",
        buttonLabel: "Take Trauma",
        description: "Select a standard Trauma condition or enter a custom one.",
        inputs: [
          {
            kind: "combobox",
            name: "condition",
            label: "Trauma Condition",
            options,
            placeholder: "Enter custom Trauma condition...",
            defaultValue: options[0]?.value ?? "",
          },
        ],
        rewards: [
          {
            kind: "takeTrauma",
            inputName: "condition",
            ...(params.exitTemptation ? { exitTemptation: true } : {}),
          },
        ],
      },
    ],
  };
}

/**
 * Build an informational warning `EventBlueprint` when a Force-sensitive Character
 * first enters Temptation by hitting max Stress.
 *
 * @param actorName - Character name.
 * @param alignment - Optional Heritage alignment used to embed the tradition's ReX explainer.
 * @returns Normalized `EventBlueprint`.
 */
export function buildEnterTemptationEventBlueprint(
  actorName: string,
  alignment?: Alignment | null,
): EventBlueprint {
  const baseIntro =
    "While Tempted, Stress gains move toward 0 instead of up. You may Break Temptation to ReX an intact Heritage Tenet or exit with a Trauma condition.";
  const cardDescription = alignment
    ? `<p>${baseIntro}</p>${getReXExplainerHtml(alignment)}`
    : baseIntro;

  return {
    title: "Entered Temptation",
    sourceLabel: "Max Stress",
    tone: "warning",
    layout: "form",
    dismissible: true,
    description: `${actorName} has entered Temptation. Positive Stress is now reversed toward 0; overflowing again triggers Break Temptation (ReX a Tenet or take a Trauma).`,
    options: [
      {
        id: "ack-temptation",
        title: "Embrace Temptation",
        subtitle: "Stress Reversal Active",
        badge: "Tempted",
        buttonLabel: "Acknowledge",
        description: cardDescription,
        rewards: [{ kind: "noop", logMessage: "Entered Temptation" }],
      },
    ],
  };
}

const EMPTY_FORCE_PIP_LABEL = "No Action Under Force Pip Cap";

/**
 * Filter `+1 Force Pip` select options to actions belonging to `reclaimAttr`.
 *
 * When `reclaimAttr` is `"none"` or empty (e.g. all Attributes are already reclaimed),
 * all non-`"none"` candidate actions are kept so the player still has a fallback choice.
 *
 * @param forcePipActions - Candidate `{ value, label }` entries (with `"<attr>::<action>"` values).
 * @param reclaimAttr - Selected `reclaimAttr` value (`"insight" | "prowess" | "resolve" | "none"`).
 * @param emptyLabel - Label used for the `"none"` fallback entry when no candidate matches.
 * @returns Filtered select options (or a single `"none"` fallback option).
 */
export function filterForcePipActionsForAttribute(
  forcePipActions: ReadonlyArray<{ readonly value: string; readonly label: string }>,
  reclaimAttr: string,
  emptyLabel = EMPTY_FORCE_PIP_LABEL,
): Array<{ readonly value: string; readonly label: string }> {
  const realOptions = forcePipActions.filter((opt) => opt.value !== "none");
  const isSpecificAttr = ATTRIBUTE_KEYS.includes(reclaimAttr as AttributeKey);
  const filtered = isSpecificAttr
    ? realOptions.filter((opt) => opt.value.startsWith(`${reclaimAttr}::`))
    : realOptions;
  return filtered.length > 0 ? [...filtered] : [{ value: "none", label: emptyLabel }];
}

/**
 * Check whether a selected `+1 Force Pip` action (`"<attr>::<action>"` or `"none"`) is valid
 * for the selected reclaimed Attribute (`reclaimAttr`).
 *
 * Enforces the rule that when reclaiming an Attribute, the Force pip must go to an action
 * belonging to that reclaimed Attribute. When `forcePipValue` is empty/`"none"` or all
 * Attributes are already reclaimed (`reclaimAttr` is `"none"` or empty), returns `true`.
 *
 * @param forcePipValue - Selected `forcePipAction` value.
 * @param reclaimAttr - Selected `reclaimAttr` value.
 * @returns `true` if the pairing obeys the Break Temptation Force pip rule.
 */
export function isForcePipActionValidForReclaim(
  forcePipValue: string,
  reclaimAttr: string,
): boolean {
  const trimmedForce = forcePipValue.trim();
  if (!trimmedForce || trimmedForce === "none") return true;
  const trimmedReclaim = reclaimAttr.trim();
  if (!ATTRIBUTE_KEYS.includes(trimmedReclaim as AttributeKey)) return true;
  return trimmedForce.startsWith(`${trimmedReclaim}::`);
}

function buildTenetOptionInputs(params: {
  readonly currentText: string;
  readonly alignment: Alignment;
  readonly unreclaimedAttributes: ReadonlyArray<{ readonly key: AttributeKey; readonly displayName: string }>;
  readonly forcePipActions: ReadonlyArray<{
    readonly value: string;
    readonly label: string;
  }>;
}): EventInputField[] {
  const attrOptions =
    params.unreclaimedAttributes.length > 0
      ? params.unreclaimedAttributes.map((a) => ({
          value: a.key,
          label: `${a.displayName} → ${capitalizeLabel(a.key)}`,
        }))
      : [{ value: "none", label: "All Attributes Already Reclaimed" }];

  const forcePipOptions =
    params.forcePipActions.length > 0
      ? params.forcePipActions
      : [{ value: "none", label: EMPTY_FORCE_PIP_LABEL }];

  const defaultReclaimAttr = attrOptions[0]?.value ?? "none";
  const initialForcePipDefault =
    filterForcePipActionsForAttribute(forcePipOptions, defaultReclaimAttr, EMPTY_FORCE_PIP_LABEL)[0]
      ?.value ?? "none";

  const { verb } = getTraditionActionVerb(params.alignment);
  return [
    {
      kind: "textarea",
      name: "tenetText",
      label: `${verb} Tenet Text`,
      defaultValue: params.currentText,
      rows: 3,
      required: true,
    },
    {
      kind: "select",
      name: "reclaimAttr",
      label: "Reclaim Attribute",
      options: attrOptions,
      defaultValue: defaultReclaimAttr,
    },
    {
      kind: "select",
      name: "forcePipAction",
      label: "+1 Force Pip",
      options: forcePipOptions,
      defaultValue: initialForcePipDefault,
      filterByPrefixInput: "reclaimAttr",
      emptyOptionLabel: EMPTY_FORCE_PIP_LABEL,
    },
  ];
}

/**
 * Build either a single-Tenet ReX Event (when `singleTenetIndex` is specified) or a unified
 * **Break Temptation** Event offering every intact Tenet alongside "Take a Trauma Instead".
 *
 * @param params - Character & Heritage context for ReXing tenets or taking Trauma.
 * @returns Normalized `EventBlueprint`.
 */
export function buildBreakTemptationEventBlueprint(params: {
  readonly actorName: string;
  readonly heritageItemId: string;
  readonly alignment: Alignment;
  readonly tenets: readonly HeritageTenet[];
  readonly unreclaimedAttributes: ReadonlyArray<{ readonly key: AttributeKey; readonly displayName: string }>;
  readonly forcePipActions: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly existingTraumas: readonly string[];
  readonly singleTenetIndex?: number;
}): EventBlueprint {
  const { verb } = getTraditionActionVerb(params.alignment);
  const isSingleTenet = params.singleTenetIndex !== undefined;

  const tenetOptions: EventOption[] = [];
  params.tenets.forEach((tenet, idx) => {
    if (isSingleTenet && idx !== params.singleTenetIndex) return;
    if (!isSingleTenet && tenet.status !== "intact") return;
    tenetOptions.push({
      id: `rex-tenet-${idx}`,
      title: `${verb} Tenet #${idx + 1}`,
      subtitle: `${capitalizeLabel(params.alignment)} Tradition`,
      badge: "ReX Tenet",
      buttonLabel: `${verb} Tenet`,
      description: `<p><strong>Original:</strong> ${escapeHtml(tenet.original)}</p>`,
      inputs: buildTenetOptionInputs({
        currentText: tenet.current,
        alignment: params.alignment,
        unreclaimedAttributes: params.unreclaimedAttributes,
        forcePipActions: params.forcePipActions,
      }),
      rewards: [
        {
          kind: "rexTenet",
          heritageItemId: params.heritageItemId,
          tenetIndex: idx,
          textInputName: "tenetText",
          reclaimInputName: "reclaimAttr",
          forcePipInputName: "forcePipAction",
        },
      ],
    });
  });

  if (isSingleTenet) {
    return {
      title: `${verb} Heritage Tenet`,
      sourceLabel: "Break Temptation",
      tone: "warning",
      layout: "form",
      dismissible: true,
      description: `Update your Heritage Tenet, reclaim one of ${Object.values(TRADITION_ATTRIBUTES[params.alignment]).join(" / ")}, and mark +1 Force pip to an action in that attribute.`,
      options: tenetOptions,
    };
  }

  const traumaChoices = buildRemainingTraumaOptions(params.existingTraumas);
  const traumaCard: EventOption = {
    id: "exit-trauma",
    title: "Take a Trauma Instead",
    subtitle: "Exit Temptation without ReXing a Tenet",
    badge: "Trauma",
    tone: "danger",
    buttonLabel: "Take Trauma",
    description:
      "Clear Stress and exit Temptation by taking a permanent Trauma condition instead of breaking a Heritage Tenet.",
    inputs: [
      {
        kind: "combobox",
        name: "condition",
        label: "Trauma Condition",
        options: traumaChoices,
        placeholder: "Enter custom Trauma condition...",
        defaultValue: traumaChoices[0]?.value ?? "",
      },
    ],
    rewards: [
      {
        kind: "takeTrauma",
        inputName: "condition",
        exitTemptation: true,
      },
    ],
  };

  return {
    title: "Break Temptation",
    sourceLabel: params.actorName,
    tone: "warning",
    layout: "cards",
    dismissible: true,
    description: `${params.actorName} broke Temptation. ${verb} an intact Heritage Tenet (reclaiming an Attribute and gaining +1 Force pip to an action in that attribute) or take a Trauma condition.`,
    options: [...tenetOptions, traumaCard],
  };
}

/**
 * Build the chained **Final Full Actualization** `EventBlueprint` triggered after all 3
 * Heritage Tenets have been ReX'd.
 *
 * @param params - Heritage identity and fulfilment ability metadata.
 * @returns Normalized `EventBlueprint`.
 */
export function buildFinalActualizationEventBlueprint(params: {
  readonly actorName: string;
  readonly heritageName: string;
  readonly heritageItemId: string;
  readonly fulfilmentAbilityRef: string;
  readonly fulfilmentAbilityName: string;
  readonly fulfilmentAbilitySummary: string;
}): EventBlueprint {
  const preview = params.fulfilmentAbilitySummary
    ? `<div class="event-ability-preview">${params.fulfilmentAbilitySummary}</div>`
    : "";
  const hasAbility = Boolean(params.fulfilmentAbilityName.trim());
  const desc = hasAbility
    ? `<p>All three Tenets of <strong>${escapeHtml(params.heritageName)}</strong> are actualized. Your Force pip cap increases to 2, you are immune to Temptation, and you gain <strong>${escapeHtml(params.fulfilmentAbilityName)}</strong>.</p>${preview}`
    : `<p>All three Tenets of <strong>${escapeHtml(params.heritageName)}</strong> are actualized. Your Force pip cap increases to 2 and you are immune to Temptation.</p>`;

  return {
    title: "Full Actualization",
    sourceLabel: params.heritageName,
    tone: "reward",
    layout: "form",
    dismissible: false,
    description: `${params.actorName} has fully actualized their Force heritage.`,
    options: [
      {
        id: "actualize-confirm",
        title: hasAbility ? params.fulfilmentAbilityName : "Actualize Heritage",
        subtitle: "Actualization Complete • +1 Force Pip Cap",
        badge: "Actualized",
        highlightRarity: "mythic",
        buttonLabel: "Complete Actualization",
        description: desc,
        rewards: [
          {
            kind: "actualize",
            heritageItemId: params.heritageItemId,
            ...(params.fulfilmentAbilityRef
              ? { fulfilmentAbilityRef: params.fulfilmentAbilityRef }
              : {}),
            ...(params.fulfilmentAbilityName
              ? { fulfilmentAbilityName: params.fulfilmentAbilityName }
              : {}),
          },
        ],
      },
    ],
  };
}

export interface DeepCutsOverindulgeChoice {
  readonly id:
    | "lucky-break"
    | "loose-lips"
    | "big-spender"
    | "wander-off"
    | "get-wild"
    | "attract-trouble";
  readonly title: string;
  readonly subtitle: string;
  readonly desc: string;
  readonly reward: EventReward;
}

/**
 * Canonical Deep Cuts Overindulgence outcomes (used both for individual GM choice cards
 * and for the default `"Random"` roll).
 */
export const DEEP_CUTS_OVERINDULGE_CHOICES: readonly DeepCutsOverindulgeChoice[] = [
  {
    id: "lucky-break",
    title: "Lucky Break",
    subtitle: "No Extra Penalty",
    desc: "You don't embarrass yourself; no extra penalties.",
    reward: { kind: "customText", text: "Overindulged: Lucky Break (no extra penalty)" },
  },
  {
    id: "loose-lips",
    title: "Loose Lips",
    subtitle: "+1 Heat",
    desc: "+1 Heat in the current Zone.",
    reward: { kind: "adjustZoneHeat", delta: 1 },
  },
  {
    id: "big-spender",
    title: "Big Spender",
    subtitle: "-1 Coin / In Debt",
    desc: "Lose 1 Coin. If you have no Coin, start or advance an In Debt clock (Other category 8-clock) with 2 ticks. Reversing the clock costs 1 Coin per tick. If it fills, face some real trouble.",
    reward: { kind: "bigSpender" },
  },
  {
    id: "wander-off",
    title: "Wander Off",
    subtitle: "-1 Downtime",
    desc: "Lose 1 Downtime action.",
    reward: { kind: "loseDowntimeAction", amount: 1 },
  },
  {
    id: "get-wild",
    title: "Get Wild",
    subtitle: "-1 Faction Status",
    desc: "Lose 1 Status with a Faction (GM's choice).",
    reward: { kind: "adjustFactionStatus", delta: -1, factionInputName: "factionUuid" },
  },
  {
    id: "attract-trouble",
    title: "Attract Trouble",
    subtitle: "Entanglement",
    desc: "Face an Entanglement.",
    reward: { kind: "openEntanglements" },
  },
] as const;

/**
 * Build the GM-decided **Overindulge** `EventBlueprint` (Deep Cuts rules) triggered when Indulge
 * Vice causes an overindulgence. **Random** is placed first as the default option, followed by all
 * six Deep Cuts outcomes and a muted `"Don't Overindulge"` override for mitigating abilities.
 *
 * @param params - Character name, Stress before Indulge Vice, Temptation state, and optional world Factions.
 * @returns Normalized `EventBlueprint` flagged `gmOnly: true`.
 */
export function buildOverindulgeEventBlueprint(params: {
  readonly actorName: string;
  readonly currentStress: number;
  readonly wasTempted: boolean;
  readonly factions?: ReadonlyArray<{ readonly uuid: string; readonly name: string }>;
}): EventBlueprint {
  const detailInput = (placeholder: string): EventInputField[] => [
    {
      kind: "text",
      name: "detail",
      label: "Notes (Optional)",
      placeholder,
    },
  ];

  const factionOptions = (params.factions ?? []).map((f) => ({ value: f.uuid, label: f.name }));
  const factionSelectInput = (): EventInputField[] =>
    factionOptions.length > 0
      ? [
          {
            kind: "select",
            name: "factionUuid",
            label: "Faction (for Get Wild)",
            options: [{ value: "", label: "— Choose / Resolve Later —" }, ...factionOptions],
            defaultValue: "",
          },
        ]
      : [];

  const temptedSuffix = params.wasTempted ? " Also clears Tempted." : "";

  const randomCard: EventOption = {
    id: "random",
    title: "Random Overindulgence",
    subtitle: "GM Default",
    badge: "Default",
    tone: "default",
    buttonLabel: "Roll Random Effect",
    description: `Roll randomly among Lucky Break, Loose Lips, Big Spender, Wander Off, Get Wild, or Attract Trouble.${temptedSuffix}`,
    inputs: [...factionSelectInput(), ...detailInput("Optional notes...")],
    rewards: [
      { kind: "randomOverindulge", ...(factionOptions.length > 0 ? { factionInputName: "factionUuid" } : {}) },
      ...(params.wasTempted ? ([{ kind: "clearTempted" }] as const) : []),
    ],
  };

  const cards: EventOption[] = DEEP_CUTS_OVERINDULGE_CHOICES.map((choice) => ({
    id: choice.id,
    title: choice.title,
    subtitle: choice.subtitle,
    badge: "GM Choice",
    tone: "default",
    description: `${choice.desc}${temptedSuffix}`,
    inputs:
      choice.id === "get-wild"
        ? [...factionSelectInput(), ...detailInput(`Details for ${choice.title}...`)]
        : detailInput(`Details for ${choice.title}...`),
    rewards: [
      choice.reward,
      ...(params.wasTempted ? ([{ kind: "clearTempted" }] as const) : []),
    ],
  }));

  const skipCard: EventOption = {
    id: "skip-overindulge",
    title: "Don't Overindulge",
    subtitle: "Mitigating Ability or Circumstance",
    tone: "muted",
    buttonLabel: "Skip Overindulgence",
    description:
      "Use when an ability (such as Functioning Vice, Responsibility, or Paranoid) or GM ruling prevents a normal overindulgence.",
    inputs: detailInput("Which ability or mitigating factor applied?"),
    rewards: [
      {
        kind: "noop",
        logMessage: "Skipped Overindulgence",
        noteInputName: "detail",
      },
    ],
  };

  return {
    title: "Overindulged!",
    sourceLabel: params.wasTempted ? `Stress ${params.currentStress} (Tempted)` : `Stress ${params.currentStress}`,
    tone: "warning",
    layout: "compact",
    dismissible: false,
    gmOnly: true,
    description: `${params.actorName} overindulged while clearing Stress. GM chooses the outcome (Random is the default).`,
    options: [randomCard, ...cards, skipCard],
  };
}

/**
 * Build an `EventBlueprint` prompting players to select one mutually exclusive option
 * when unlocking a Ship or Zone Upgrade (or multi-option Improvement tier).
 *
 * @param params - Target actor, upgrade item ID/name, options array, and optional Improvement tier index.
 * @returns Normalized `EventBlueprint`.
 */
export function buildUpgradeOptionsEventBlueprint(params: {
  readonly targetActorUuid: string;
  readonly upgradeItemId: string;
  readonly upgradeName: string;
  readonly options: readonly UpgradeOption[];
  readonly tierIndex?: number;
}): EventBlueprint {
  const isTier = params.tierIndex !== undefined;
  const heading = isTier
    ? `${params.upgradeName} (Tier ${params.tierIndex! + 1})`
    : params.upgradeName;

  return {
    title: `Configure ${heading}`,
    sourceLabel: "Upgrade Unlocked",
    tone: "reward",
    layout: "cards",
    dismissible: false,
    description: `Choose which option to activate for <strong>${escapeHtml(heading)}</strong>.`,
    options: params.options.map((opt, idx) => {
      const label = opt.label.trim() || `Option ${idx + 1}`;
      return {
        id: `upg-opt-${idx}`,
        title: label,
        subtitle: isTier ? `Improvement Tier ${params.tierIndex! + 1}` : "Base Upgrade Option",
        description: opt.effect || `Select ${label}.`,
        rewards: [
          isTier
            ? {
                kind: "unlockUpgradeImprovement",
                targetActorUuid: params.targetActorUuid,
                itemId: params.upgradeItemId,
                itemName: params.upgradeName,
                tierIndex: params.tierIndex!,
                selectedOption: idx,
                triggerOptionsEvent: false,
              }
            : {
                kind: "selectUpgradeOption",
                targetActorUuid: params.targetActorUuid,
                itemId: params.upgradeItemId,
                itemName: params.upgradeName,
                optionIndex: idx,
                optionLabel: label,
              },
        ],
      };
    }),
  };
}

function summarizeStartingItemsListHtml(
  items: readonly StartingItemEntry[],
  itemNamesByRef?: Readonly<Record<string, string>>,
): string {
  if (items.length === 0) return "";
  return items
    .map((entry) => {
      const ref = entry.item.trim();
      const displayName = itemNamesByRef?.[ref]?.trim() || ref;
      if (!displayName) return "";
      const escaped = escapeHtml(displayName);
      return entry.fine ? `<strong>${escaped}</strong>` : escaped;
    })
    .filter(Boolean)
    .join(", ");
}

/**
 * Build an `EventBlueprint` allowing a player to finish Class setup (pick a starting Kit and
 * optional starting Ability) inside `EventWindow`.
 *
 * @param params - Dropped Class UUID/name, kit definitions, resolved item names by ref, and starting Ability choices.
 * @returns Normalized `EventBlueprint`.
 */
export function buildClassSetupEventBlueprint(params: {
  readonly classItemUuid: string;
  readonly classItemName: string;
  readonly kits: readonly ClassKitEntry[];
  readonly itemNamesByRef?: Readonly<Record<string, string>>;
  readonly abilityChoices: ReadonlyArray<{
    readonly ref: string;
    readonly name: string;
    readonly summary: string;
  }>;
}): EventBlueprint {
  const abilitySelect: EventInputField[] =
    params.abilityChoices.length > 0
      ? [
          {
            kind: "select",
            name: "abilityRef",
            label: "Starting Ability",
            options: [
              ...params.abilityChoices.map((ab) => ({
                value: ab.ref,
                label: ab.name,
              })),
              { value: "", label: "None" },
            ],
            defaultValue: params.abilityChoices[0]?.ref ?? "",
          },
        ]
      : [];

  const abilityPreviewsHtml =
    params.abilityChoices.length > 0
      ? `<div class="event-ability-preview">${params.abilityChoices
          .map(
            (ab) =>
              `<p><strong>${escapeHtml(ab.name)}:</strong> ${ab.summary || "No summary."}</p>`,
          )
          .join("")}</div>`
      : "";

  const kitOptions: EventOption[] =
    params.kits.length > 0
      ? params.kits.map((kit, idx) => {
          const actLine = kit.actions
            .map((a) => `${capitalizeLabel(a.action)} +${a.pips}`)
            .join(", ");
          const itemsLineHtml = summarizeStartingItemsListHtml(
            kit.startingItems,
            params.itemNamesByRef,
          );
          const descParts = [
            actLine ? `<p><strong>Actions:</strong> ${escapeHtml(actLine)}</p>` : "",
            itemsLineHtml ? `<p><strong>Items:</strong> ${itemsLineHtml}</p>` : "",
            abilityPreviewsHtml,
          ]
            .filter(Boolean)
            .join("");

          return {
            id: `class-kit-${idx}`,
            title: kit.name,
            subtitle: `${params.classItemName} Kit`,
            badge: "Starting Kit",
            buttonLabel: "Select Kit",
            description: descParts || `Start with the ${kit.name} kit.`,
            ...(abilitySelect.length > 0 ? { inputs: abilitySelect } : {}),
            rewards: [
              {
                kind: "applyClassSetup",
                classItemUuid: params.classItemUuid,
                classItemName: params.classItemName,
                kitIndex: idx,
                ...(abilitySelect.length > 0 ? { abilityInputName: "abilityRef" } : {}),
              },
            ],
          };
        })
      : [
          {
            id: "class-no-kit",
            title: params.classItemName,
            subtitle: "Class Setup",
            buttonLabel: "Apply Class",
            description: abilityPreviewsHtml || `Apply ${params.classItemName} actions and starting items.`,
            ...(abilitySelect.length > 0 ? { inputs: abilitySelect } : {}),
            rewards: [
              {
                kind: "applyClassSetup",
                classItemUuid: params.classItemUuid,
                classItemName: params.classItemName,
                kitIndex: null,
                ...(abilitySelect.length > 0 ? { abilityInputName: "abilityRef" } : {}),
              },
            ],
          },
        ];

  return {
    title: `Class Setup: ${params.classItemName}`,
    sourceLabel: "Character Creation",
    tone: "reward",
    layout: "cards",
    dismissible: true,
    description: `Choose your starting Kit and starting Ability for <strong>${escapeHtml(params.classItemName)}</strong>.`,
    options: kitOptions,
  };
}

/**
 * Build an `EventBlueprint` allowing a player to select a starting Force Power when
 * dropping a Force Heritage onto a Character sheet.
 *
 * @param params - Dropped Heritage UUID/name, alignment, and resolved starting Power choices.
 * @returns Normalized `EventBlueprint`.
 */
export function buildHeritageSetupEventBlueprint(params: {
  readonly heritageItemUuid: string;
  readonly heritageItemName: string;
  readonly alignment: Alignment;
  readonly powerChoices: ReadonlyArray<{
    readonly ref: string;
    readonly name: string;
    readonly summary: string;
  }>;
}): EventBlueprint {
  const powerCards: EventOption[] = params.powerChoices.map((power, idx) => ({
    id: `heritage-power-${idx}`,
    title: power.name,
    subtitle: `${capitalizeLabel(params.alignment)} Starting Power`,
    badge: "Force Power",
    description: power.summary || `Gain ${power.name} as your starting Force Power.`,
    rewards: [
      {
        kind: "applyHeritageSetup",
        heritageItemUuid: params.heritageItemUuid,
        heritageItemName: params.heritageItemName,
        powerRef: power.ref,
        powerName: power.name,
      },
    ],
  }));

  const noneCard: EventOption = {
    id: "heritage-no-power",
    title: "No Starting Power",
    subtitle: params.heritageItemName,
    tone: "muted",
    buttonLabel: "Skip Starting Power",
    description: `Apply ${params.heritageItemName} alignment, tenets, and starting items without adding a starting Force Power.`,
    rewards: [
      {
        kind: "applyHeritageSetup",
        heritageItemUuid: params.heritageItemUuid,
        heritageItemName: params.heritageItemName,
      },
    ],
  };

  return {
    title: `Heritage Setup: ${params.heritageItemName}`,
    sourceLabel: "Force Heritage",
    tone: "reward",
    layout: "cards",
    dismissible: true,
    description: `Choose your starting Force Power for <strong>${escapeHtml(params.heritageItemName)}</strong>.`,
    options: [...powerCards, noneCard],
  };
}

export { ATTRIBUTE_KEYS };
