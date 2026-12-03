import {
  CANONICAL_TAGS,
  buildNpcActorCreateData,
  buildNpcPortraitPrompt,
  createNpcGenerator,
  translateContactTagsToGeneratorOverrides,
  type GeneratedNpc,
  type NpcGenerationOverrides,
  type NpcGeneratorInstance,
} from "../logic/npc-generator/index.js";
import { escapeHtml } from "../logic/text.js";
import type { DisjunctusActor } from "./actor.js";
import { resolveAutoContactFolder } from "./folders.js";

let cachedGenerator: NpcGeneratorInstance | null = null;

/**
 * Return the singleton cached NPC generator backed by
 * `systems/disjunctus/data/npc_generator/`.
 *
 * @returns System `NpcGeneratorInstance`.
 */
export function getSystemNpcGenerator(): NpcGeneratorInstance {
  if (!cachedGenerator) {
    cachedGenerator = createNpcGenerator({
      basePath: "systems/disjunctus/data/npc_generator",
    });
  }
  return cachedGenerator;
}

/**
 * Options for `generateAndCreateNpcActor`.
 */
export interface GenerateAndCreateNpcOptions {
  readonly overrides?: NpcGenerationOverrides;
  readonly contactTags?: readonly string[];
  readonly isContact?: boolean;
  readonly folderId?: string | null;
  readonly grantObserver?: boolean;
}

/**
 * Generate a fresh Star Wars NPC (translating any Disjunctus `contactTags` such as
 * `"droid"`, `"core"`, or `"outer_rim"` into species/region overrides), build its
 * portrait prompt into `flags.disjunctus.portraitPrompt`, and create the world `npc` Actor.
 *
 * @param options - Generation constraints and Foundry Actor creation options.
 * @returns Newly created `Actor`, or `null` if creation failed.
 */
export async function generateAndCreateNpcActor(
  options: GenerateAndCreateNpcOptions = {},
): Promise<Actor | null> {
  const gen = getSystemNpcGenerator();
  const translated = options.contactTags?.length
    ? translateContactTagsToGeneratorOverrides(options.contactTags)
    : null;

  const mergedOverrides: NpcGenerationOverrides = {
    ...(translated?.overrides ?? {}),
    ...(options.overrides ?? {}),
  };

  const npc = await gen.generateCharacter(mergedOverrides);
  const createData = buildNpcActorCreateData(npc, {
    ...(options.isContact !== undefined ? { isContact: options.isContact } : {}),
    ...(options.folderId !== undefined ? { folderId: options.folderId } : {}),
    ...(translated?.actorTags ? { extraTags: translated.actorTags } : {}),
    ...(options.grantObserver !== undefined ? { grantObserver: options.grantObserver } : {}),
  });

  const created = await Actor.create(createData);
  return created ?? null;
}

function renderNpcDialogPreviewHtml(npc: GeneratedNpc): string {
  const prompt = buildNpcPortraitPrompt(npc);
  const hairText = npc.appearance.hairOrFeature
    ? `, ${npc.appearance.hairOrFeature.type}: ${npc.appearance.hairOrFeature.color} (${npc.appearance.hairOrFeature.length})`
    : "";
  const desc = npc.appearance.descriptors.join(", ") || "—";
  const demeanor = npc.personality.demeanor.join(", ") || "—";

  return `
    <div class="dj-npc-preview-card">
      <div class="dj-npc-preview-head">
        <strong>${escapeHtml(npc.name.full)}</strong>
        <span class="muted">${escapeHtml(npc.identity.species)} • ${escapeHtml(npc.identity.gender)} • ${escapeHtml(npc.identity.homeworld)}</span>
      </div>
      <div class="dj-npc-preview-line">
        <strong>Slug:</strong> <em>${escapeHtml(npc.identity.slug)}</em>
      </div>
      <div class="dj-npc-preview-meta">
        <span><strong>Profession:</strong> ${escapeHtml(npc.identity.profession)}</span>
        <span><strong>Tags:</strong> ${escapeHtml(npc.identity.tags.join(", ") || "none")}</span>
      </div>
      <div class="dj-npc-preview-line">
        <strong>Appearance:</strong> ${npc.appearance.heightCm} cm, ${escapeHtml(npc.appearance.skinOrCovering.type)}: ${escapeHtml(npc.appearance.skinOrCovering.color)}${escapeHtml(hairText)}, Eyes: ${escapeHtml(npc.appearance.eyeColor)} (${escapeHtml(desc)})
      </div>
      <div class="dj-npc-preview-line"><strong>Demeanor:</strong> ${escapeHtml(demeanor)}</div>
      <div class="dj-npc-preview-line">
        <strong>Portrait Prompt (saved to flags):</strong>
        <div class="dj-npc-preview-prompt">${escapeHtml(prompt)}</div>
      </div>
    </div>
  `;
}

/**
 * Open the interactive Disjunctus NPC / Contact Generator `DialogV2` modal.
 * Allows picking optional Species, Tags, Contact toggle, and Seed, previewing
 * rolled results and portrait prompts, and creating (plus optionally linking) the Actor.
 *
 * @param options - Optional receiving Character to link as a Contact, defaults, and initial tags.
 * @returns Newly created `Actor`, or `null` if cancelled.
 */
export async function openGenerateNpcDialog(options: {
  readonly linkToCharacter?: DisjunctusActor | null;
  readonly defaultIsContact?: boolean;
  readonly defaultTags?: readonly string[];
} = {}): Promise<Actor | null> {
  if (game.user?.isGM !== true) {
    ui.notifications.warn("Only the GM can generate new NPCs.");
    return null;
  }

  const gen = getSystemNpcGenerator();
  const ref = await gen.getReferenceData();
  const defaultTags = new Set((options.defaultTags ?? []).map((t) => t.trim().toLowerCase()));
  const defaultIsContact = options.defaultIsContact ?? Boolean(options.linkToCharacter);

  const speciesOptions = [
    `<option value="">Random Species</option>`,
    ...ref.species.map(
      (s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`,
    ),
  ].join("");

  const allChoiceTags: readonly string[] = [...CANONICAL_TAGS, "outer_rim", "core"];
  const tagCheckboxes = allChoiceTags
    .map(
      (tag) => `
        <label class="dj-npc-tag-check">
          <input type="checkbox" name="npcTag" value="${escapeHtml(tag)}" ${defaultTags.has(tag) ? "checked" : ""} />
          <span>${escapeHtml(tag)}</span>
        </label>
      `,
    )
    .join("");

  let activeActorTags: readonly string[] = Array.from(defaultTags);
  let lastNpc = await gen.generateCharacter(
    activeActorTags.length > 0
      ? translateContactTagsToGeneratorOverrides(activeActorTags).overrides
      : {},
  );

  const readFormOverrides = (
    root: HTMLElement,
  ): {
    readonly overrides: NpcGenerationOverrides;
    readonly extraTags: readonly string[];
    readonly isContact: boolean;
  } => {
    const species = root.querySelector<HTMLSelectElement>('select[name="species"]')?.value.trim() || undefined;
    const seed = root.querySelector<HTMLInputElement>('input[name="seed"]')?.value.trim() || undefined;
    const checkedTags = Array.from(
      root.querySelectorAll<HTMLInputElement>('input[name="npcTag"]:checked'),
    ).map((el) => el.value);
    const isContact =
      root.querySelector<HTMLInputElement>('input[name="isContact"]')?.checked === true;

    const translated =
      checkedTags.length > 0
        ? translateContactTagsToGeneratorOverrides(checkedTags)
        : null;
    const overrides: NpcGenerationOverrides = {
      ...(translated?.overrides ?? {}),
      ...(species ? { species } : {}),
      ...(seed ? { seed } : {}),
    };
    return {
      overrides,
      extraTags: translated?.actorTags ?? [],
      isContact,
    };
  };

  const title = options.linkToCharacter
    ? `Generate Contact for ${options.linkToCharacter.name}`
    : "Generate Star Wars NPC";

  const content = `
    <form class="disjunctus-roll-dialog dj-npc-gen-dialog">
      <div class="dj-npc-gen-controls">
        <div class="form-group">
          <label>Species</label>
          <select name="species">${speciesOptions}</select>
        </div>
        <div class="form-group">
          <label>Seed (optional)</label>
          <input type="text" name="seed" placeholder="Auto-generated if blank" />
        </div>
      </div>
      <div class="form-group">
        <label>Tags</label>
        <div class="dj-npc-tag-grid">${tagCheckboxes}</div>
      </div>
      <label class="event-builder-checkbox">
        <input type="checkbox" name="isContact" ${defaultIsContact ? "checked" : ""} />
        <span>Contact (show PC Standings &amp; Observer permissions)</span>
      </label>
      <div class="dj-npc-gen-toolbar">
        <button type="button" class="gm-xp-preset-btn" data-npc-reroll="true">
          <i class="fas fa-dice"></i> Re-roll Preview
        </button>
      </div>
      <div class="dj-npc-preview-mount">${renderNpcDialogPreviewHtml(lastNpc)}</div>
    </form>
  `;

  let pendingIsContact = defaultIsContact;

  const confirmed = await foundry.applications.api.DialogV2.wait({
    window: { title },
    content,
    render: (_ev, dialog) => {
      const mount = dialog.element.querySelector<HTMLElement>(".dj-npc-preview-mount");
      const rerollBtn = dialog.element.querySelector<HTMLButtonElement>('[data-npc-reroll="true"]');
      rerollBtn?.addEventListener("click", async () => {
        const { overrides, extraTags } = readFormOverrides(dialog.element);
        activeActorTags = extraTags;
        lastNpc = await gen.generateCharacter(overrides);
        if (mount) mount.innerHTML = renderNpcDialogPreviewHtml(lastNpc);
      });
    },
    buttons: [
      {
        action: "create",
        label: options.linkToCharacter ? "Create & Link Contact" : "Create NPC",
        default: true,
        callback: (_ev, _btn, dialog) => {
          const form = readFormOverrides(dialog.element);
          activeActorTags = form.extraTags;
          pendingIsContact = form.isContact;
          return "create";
        },
      },
      { action: "cancel", label: "Cancel" },
    ],
    rejectClose: false,
  });

  if (confirmed !== "create") return null;

  const folderId = options.linkToCharacter
    ? await resolveAutoContactFolder(options.linkToCharacter)
    : null;

  const createData = buildNpcActorCreateData(lastNpc, {
    isContact: pendingIsContact,
    folderId,
    extraTags: activeActorTags,
    grantObserver: true,
  });

  const created = await Actor.create(createData);
  if (!created) return null;

  if (options.linkToCharacter) {
    await options.linkToCharacter.linkContact(created.uuid);
  }
  created.sheet?.render(true);
  return created;
}
