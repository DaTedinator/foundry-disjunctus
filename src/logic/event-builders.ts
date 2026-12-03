import {
  ATTRIBUTE_KEYS,
  STANDARD_TRAUMA_CONDITIONS,
  TRADITION_ATTRIBUTES,
  type Alignment,
  type AttributeKey,
} from "../data/constants.js";
import type { EventBlueprint, EventInputField, EventOption } from "./events.js";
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

function getTraditionActionVerb(alignment: Alignment): {
  readonly verb: string;
  readonly pastVerb: string;
} {
  if (alignment === "light") return { verb: "Reinterpret", pastVerb: "Reinterpreted" };
  if (alignment === "dark") return { verb: "Reject", pastVerb: "Rejected" };
  return { verb: "Replace", pastVerb: "Replaced" };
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
 * @returns Normalized `EventBlueprint`.
 */
export function buildEnterTemptationEventBlueprint(actorName: string): EventBlueprint {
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
        description:
          "While Tempted, Stress gains move toward 0 instead of up. You may Break Temptation to ReX an intact Heritage Tenet or exit with a Trauma condition.",
        rewards: [{ kind: "noop", logMessage: "Entered Temptation" }],
      },
    ],
  };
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
      : [{ value: "none", label: "No Action Under Force Pip Cap" }];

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
      defaultValue: attrOptions[0]?.value ?? "none",
    },
    {
      kind: "select",
      name: "forcePipAction",
      label: "+1 Force Pip",
      options: forcePipOptions,
      defaultValue: forcePipOptions[0]?.value ?? "none",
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
      description: `Update your Heritage Tenet, reclaim one of ${Object.values(TRADITION_ATTRIBUTES[params.alignment]).join(" / ")}, and mark +1 Force pip.`,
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
    description: `${params.actorName} broke Temptation. ${verb} an intact Heritage Tenet (reclaiming an Attribute and gaining +1 Force pip) or take a Trauma condition.`,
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

/**
 * Build the **Overindulge** `EventBlueprint` triggered when Indulge Vice causes an overindulgence,
 * including a muted `"Don't Overindulge"` option for mitigating character/crew abilities.
 *
 * @param params - Character name, Stress before Indulge Vice, and Temptation state.
 * @returns Normalized `EventBlueprint`.
 */
export function buildOverindulgeEventBlueprint(params: {
  readonly actorName: string;
  readonly currentStress: number;
  readonly wasTempted: boolean;
}): EventBlueprint {
  const overindulgeChoices: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly subtitle: string;
    readonly desc: string;
  }> = [
    {
      id: "attract-trouble",
      title: "Attract Trouble",
      subtitle: "Entanglement",
      desc: "Select or roll an additional entanglement against the Crew.",
    },
    {
      id: "brag",
      title: "Brag",
      subtitle: "+2 Heat",
      desc: "Boast about your exploits, raising Heat by +2 in the active Zone.",
    },
    {
      id: "lost",
      title: "Lost",
      subtitle: "Out of Action",
      desc: "Vanish on a bender or obsession for weeks; play a different character or bring them back late.",
    },
    {
      id: "tapped",
      title: "Tapped",
      subtitle: "Cut Off",
      desc: "Your current purveyor, contact, or vice source cuts you off.",
    },
  ];

  const detailInput = (placeholder: string): EventInputField[] => [
    {
      kind: "text",
      name: "detail",
      label: "Notes (Optional)",
      placeholder,
    },
  ];

  const cards: EventOption[] = overindulgeChoices.map((choice) => ({
    id: choice.id,
    title: choice.title,
    subtitle: choice.subtitle,
    badge: "Overindulgence",
    tone: "default",
    description: params.wasTempted
      ? `${choice.desc} Also clears Tempted.`
      : choice.desc,
    inputs: detailInput(`Details for ${choice.title}...`),
    rewards: [
      { kind: "customText", text: `Overindulged: ${choice.title}` },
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
    description: `${params.actorName} overindulged while clearing Stress. Choose an overindulgence effect—or skip if mitigated by an ability.`,
    options: [...cards, skipCard],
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
