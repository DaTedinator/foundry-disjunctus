import { ATTRIBUTE_ACTIONS, ATTRIBUTE_KEYS, matchesActorRef, type Standing } from "../data/constants.js";
import { createCategorizedClock } from "../documents/clock.js";
import {
  buildLiveNpcPortraitPrompt,
  getSpeciesFieldLabels,
} from "../logic/npc-generator/index.js";
import { compareGearByLoadAndName, resolveGearCost } from "../logic/gear.js";
import { capitalizeLabel, escapeHtml, isDefaultDocumentImage } from "../logic/text.js";
import {
  getAbilitySystem,
  getCharacterSystem,
  getGearSystem,
  getNpcSystem,
} from "../types/system.js";
import { BaseDisjunctusActorSheet } from "./base-actor-sheet.js";
import { MerchantShopWindow } from "./merchant-shop.js";
import {
  addStringTag,
  enrichRichTextField,
  removeArrayEntry,
  removeStringTag,
  resolveLinkedClocks,
  resolveWorldItem,
} from "./sheet-helpers.js";

/**
 * Return the Unicode triangle/rectangle symbol and CSS class for a Contact standing.
 *
 * @param standing - `-1 | 0 | 1`.
 * @returns Symbol and CSS modifier class.
 */
export function getStandingDisplay(standing: Standing): { symbol: string; cssClass: string } {
  if (standing === 1) return { symbol: "\u25B2", cssClass: "standing-up" };
  if (standing === -1) return { symbol: "\u25BC", cssClass: "standing-down" };
  return { symbol: "\u25AC", cssClass: "standing-neutral" };
}

/**
 * Formatted PC standing badge shown on a Contact NPC sheet.
 */
export interface PcStandingEntry {
  readonly uuid: string;
  readonly name: string;
  readonly img: string;
  readonly hasCustomImage: boolean;
  readonly symbol: string;
  readonly cssClass: string;
}

/**
 * Collect PC standing pills for a Contact NPC from a list of Character Actors,
 * matching against both world UUIDs (`Actor.<id>`) and synthetic token UUIDs.
 *
 * @param targetActor - Contact `npc` Actor with `uuid` and `id`.
 * @param characters - Candidate `character` Actors.
 * @returns Array of formatted `PcStandingEntry` objects.
 */
export function collectPcStandings(
  targetActor: { readonly uuid: string; readonly id: string },
  characters: ReadonlyArray<Actor>,
): PcStandingEntry[] {
  const pcStandings: PcStandingEntry[] = [];
  for (const pc of characters) {
    const match = getCharacterSystem(pc).contacts.find((c) => matchesActorRef(c.actorUuid, targetActor));
    if (!match) continue;
    const { symbol, cssClass } = getStandingDisplay(match.standing);
    pcStandings.push({
      uuid: pc.uuid,
      name: pc.name,
      img: pc.img,
      hasCustomImage: !isDefaultDocumentImage(pc.img),
      symbol,
      cssClass,
    });
  }
  return pcStandings;
}

/**
 * Sheet for `npc` Actors (Contacts & NPCs).
 * Supports portrait editing, Species, Faction label (auto-locked when linked to a Faction),
 * Description, PC Standings, linked Clocks (defaulting new ones to NPC/violet), Notes,
 * Tags, and a collapsible Settings sidebar for clock folder sorting.
 */
export class ContactSheet extends BaseDisjunctusActorSheet {
  #settingsOpen = false;

  static override DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    classes: ["contact"],
    position: { width: 580, height: 640 },
    actions: {
      toggleSettings: ContactSheet.prototype._onToggleSettings,
      openPc: ContactSheet.prototype._onOpenPc,
      addTag: ContactSheet.prototype._onAddTag,
      removeTag: ContactSheet.prototype._onRemoveTag,
      createNpcClock: ContactSheet.prototype._onCreateNpcClock,
      setCohortHarm: ContactSheet.prototype._onSetCohortHarm,
      toggleCohortArmor: ContactSheet.prototype._onToggleCohortArmor,
      openTutorAbility: ContactSheet.prototype._onOpenTutorAbility,
      removeTutorAbility: ContactSheet.prototype._onRemoveTutorAbility,
      addTutorAction: ContactSheet.prototype._onAddTutorAction,
      removeTutorAction: ContactSheet.prototype._onRemoveTutorAction,
      openShop: ContactSheet.prototype._onOpenShop,
      copyPortraitPrompt: ContactSheet.prototype._onCopyPortraitPrompt,
    },
  };

  static override PARTS = {
    sheet: {
      template: "systems/disjunctus/templates/contact-sheet.hbs",
      scrollable: [".sheet-body"],
    },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sys = getNpcSystem(this.actor);
    const pcStandings = collectPcStandings(
      this.actor,
      game.actors.filter((a) => a.type === "character"),
    );

    const rawFactionUuid = sys.factionUuid.trim();
    const linkedFaction = rawFactionUuid ? await fromUuid(rawFactionUuid) : null;
    const factionLocked = Boolean(linkedFaction);
    const factionUuid = linkedFaction ? linkedFaction.uuid : "";
    const factionName = linkedFaction ? linkedFaction.name : sys.factionName;

    const linkedClocks = await resolveLinkedClocks(sys.clocks);
    const factionRole = sys.factionRole.trim();
    const cohortHarmBoxes = [1, 2].map((value) => ({ value, filled: value <= sys.cohortHarm }));
    const tutorAbilities: Array<{
      readonly index: number;
      readonly ref: string;
      readonly uuid: string;
      readonly name: string;
      readonly isForcePower: boolean;
    }> = [];
    for (let i = 0; i < sys.tutorAbilities.length; i++) {
      const ref = sys.tutorAbilities[i] ?? "";
      const itemDoc = await resolveWorldItem(ref, ["ability"]);
      tutorAbilities.push({
        index: i,
        ref,
        uuid: itemDoc?.uuid ?? "",
        name: itemDoc?.name ?? ref,
        isForcePower: itemDoc ? getAbilitySystem(itemDoc).forcePower : false,
      });
    }
    const tutorActions = sys.tutorActions.map((key, index) => ({
      index,
      key,
      label: capitalizeLabel(key),
    }));
    const merchantItems = this.actor.items.contents
      .filter((i) => i.type === "gear")
      .map((item) => {
        const gSys = getGearSystem(item);
        return {
          id: item.id,
          name: item.name,
          load: gSys.load,
          fine: gSys.fine,
          rarity: gSys.rarity,
          effectiveCost: resolveGearCost(gSys.cost, gSys.rarity),
          hasCustomCost: gSys.cost !== null,
          summary: gSys.summary,
        };
      })
      .sort(compareGearByLoadAndName);
    const [descriptionField, notesField] = await Promise.all([
      enrichRichTextField(sys.description, this.actor, this.isEditable),
      enrichRichTextField(sys.notes, this.actor, this.isEditable),
    ]);

    const vicePurveyorPcs = game.actors
      .filter(
        (pc) =>
          pc.type === "character" &&
          getCharacterSystem(pc).vicePurveyors.some((u) => matchesActorRef(u, this.actor)),
      )
      .map((pc) => ({
        uuid: pc.uuid,
        name: pc.name,
        img: pc.img,
        hasCustomImage: !isDefaultDocumentImage(pc.img),
      }));

    const speciesDefaults = getSpeciesFieldLabels(sys.species);
    const resolvedSkinLabel = sys.skinLabel.trim() || speciesDefaults.skinLabel;
    const resolvedFeatureLabel = sys.featureLabel.trim() || speciesDefaults.featureLabel;
    const hasAnyTraits = Boolean(
      sys.gender.trim() ||
        sys.homeworld.trim() ||
        sys.height.trim() ||
        sys.skinColor.trim() ||
        sys.featureDesc.trim() ||
        sys.eyeColor.trim() ||
        sys.firstLook.trim() ||
        sys.demeanor.trim(),
    );
    const portraitPrompt = buildLiveNpcPortraitPrompt({
      name: this.actor.name,
      species: sys.species,
      slug: sys.slug,
      factionName,
      factionRole,
      gender: sys.gender,
      homeworld: sys.homeworld,
      height: sys.height,
      skinLabel: resolvedSkinLabel,
      skinColor: sys.skinColor,
      featureLabel: resolvedFeatureLabel,
      featureDesc: sys.featureDesc,
      eyeColor: sys.eyeColor,
      firstLook: sys.firstLook,
      demeanor: sys.demeanor,
      tags: sys.contactTags,
      descriptionText: sys.description,
    });

    return {
      actor: this.actor,
      system: sys,
      isGM: game.user?.isGM === true,
      portraitPrompt,
      hasPortraitPrompt: portraitPrompt.trim().length > 0,
      showTraits: sys.showTraits,
      hasAnyTraits,
      resolvedSkinLabel,
      resolvedFeatureLabel,
      descriptionField,
      notesField,
      factionName,
      factionUuid,
      factionLocked,
      factionRole,
      isContact: sys.isContact,
      showClocks: sys.showClocks,
      isCohort: sys.isCohort,
      isTutor: sys.isTutor,
      isMerchant: sys.isMerchant,
      isMedic: sys.isMedic,
      medicTier: sys.medicTier,
      medicTierOptions: [1, 2, 3, 4].map((t) => ({
        value: t,
        label: `Tier ${t}`,
        selected: sys.medicTier === t,
      })),
      isVicePurveyor: sys.isVicePurveyor,
      vicePurveyorType: sys.vicePurveyorType,
      vicePurveyorPcs,
      merchantItems,
      tutorAbilities,
      tutorActions,
      cohortKindOptions: [
        { value: "gang", label: "Gang", selected: sys.cohortKind === "gang" },
        { value: "expert", label: "Expert", selected: sys.cohortKind === "expert" },
      ],
      cohortType: sys.cohortType,
      cohortHarmBoxes,
      cohortArmor: sys.cohortArmor,
      pcStandings,
      linkedClocks,
      settingsOpen: this.isEditable && this.#settingsOpen,
      ...this.prepareClockStyleContext(),
      hasCustomImage: !isDefaultDocumentImage(this.actor.img),
      editable: this.isEditable,
    };
  }

  override async _onRender(
    context: Record<string, unknown>,
    options: Record<string, unknown>,
  ): Promise<void> {
    await super._onRender(context, options);
    this.bindCommonEnhancements(this.element, { bindItemContextMenu: true });

    const header =
      this.element.querySelector<HTMLElement>(".window-header") ??
      this.element.closest?.<HTMLElement>(".application")?.querySelector<HTMLElement>(".window-header") ??
      null;
    if (header) {
      const existingPromptBtn = header.querySelector<HTMLButtonElement>(".disjunctus-header-prompt-btn");
      if (game.user?.isGM !== true) {
        existingPromptBtn?.remove();
      } else if (!existingPromptBtn) {
        const promptBtn = document.createElement("button");
        promptBtn.type = "button";
        promptBtn.className = "header-control icon fa-solid fa-wand-magic-sparkles disjunctus-header-prompt-btn";
        promptBtn.title = "Copy Portrait Prompt";
        promptBtn.setAttribute("data-tooltip", "Copy Portrait Prompt");
        promptBtn.setAttribute("aria-label", "Copy Portrait Prompt");
        promptBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          void this._onCopyPortraitPrompt();
        });
        const insertBeforeTarget =
          header.querySelector<HTMLElement>('[data-action="copyUuid"]')?.nextSibling ??
          header.querySelector<HTMLElement>('[data-action="close"]');
        if (insertBeforeTarget) {
          header.insertBefore(promptBtn, insertBeforeTarget);
        } else {
          header.appendChild(promptBtn);
        }
      }
    }
  }

  override async _onDropActor(_event: DragEvent, actor: Actor): Promise<Actor | null> {
    if (!this.isEditable) return null;
    if (actor.type === "clock") {
      await this.disjunctusActor.linkClock(actor.uuid);
      return actor;
    }
    if (actor.type === "faction") {
      await this.actor.update({
        "system.factionUuid": actor.uuid,
        "system.factionName": actor.name,
      });
      return actor;
    }
    return null;
  }

  override async _onDropItem(_event: DragEvent, item: Item): Promise<Item | null> {
    if (!this.isEditable) return null;
    if (item.parent?.id === this.actor.id) return null;
    if (item.type === "ability" && !getAbilitySystem(item).crewAbility) {
      const sys = getNpcSystem(this.actor);
      const alreadyPresent = sys.tutorAbilities.some(
        (ref) => ref === item.uuid || ref.trim().toLowerCase() === item.name.trim().toLowerCase(),
      );
      if (!alreadyPresent) {
        await this.actor.update({
          "system.isTutor": true,
          "system.tutorAbilities": [...sys.tutorAbilities, item.uuid],
        });
      } else if (!sys.isTutor) {
        await this.actor.update({ "system.isTutor": true });
      }
      return item;
    }
    if (item.type === "gear") {
      const data = item.toObject() as Record<string, unknown>;
      const rawSys =
        typeof data.system === "object" && data.system !== null
          ? (data.system as Record<string, unknown>)
          : {};
      data.system = { ...rawSys, carried: false };
      await this.actor.createEmbeddedDocuments("Item", [data]);
      if (!getNpcSystem(this.actor).isMerchant) {
        await this.actor.update({ "system.isMerchant": true });
      }
      return item;
    }
    return null;
  }

  async _onOpenShop(): Promise<void> {
    await MerchantShopWindow.openForMerchant(this.actor);
  }

  async _onOpenTutorAbility(_event: Event, target: HTMLElement): Promise<void> {
    const uuid = target.dataset.uuid;
    const ref = target.dataset.ref ?? "";
    const doc = uuid ? await fromUuid(uuid) : await resolveWorldItem(ref, ["ability"]);
    doc?.sheet?.render(true);
  }

  async _onRemoveTutorAbility(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const idx = Number(target.dataset.index ?? -1);
    const next = removeArrayEntry(getNpcSystem(this.actor).tutorAbilities, idx);
    if (next) {
      await this.actor.update({ "system.tutorAbilities": next });
    }
  }

  async _onAddTutorAction(): Promise<void> {
    if (!this.isEditable) return;
    const current = getNpcSystem(this.actor).tutorActions;
    const currentSet = new Set(current.map((k) => k.trim().toLowerCase()));
    const available: Array<{ key: string; label: string }> = [];
    for (const attrKey of ATTRIBUTE_KEYS) {
      for (const actKey of ATTRIBUTE_ACTIONS[attrKey]) {
        if (!currentSet.has(actKey)) {
          available.push({ key: actKey, label: `${capitalizeLabel(actKey)} (${capitalizeLabel(attrKey)})` });
        }
      }
    }
    if (available.length === 0) {
      ui.notifications.info("All actions are already assigned to this Tutor.");
      return;
    }
    const optsHtml = available
      .map((a) => `<option value="${escapeHtml(a.key)}">${escapeHtml(a.label)}</option>`)
      .join("");
    const picked = (await foundry.applications.api.DialogV2.wait({
      window: { title: `Add Teachable Action — ${this.actor.name}` },
      content: `<form><div class="form-group"><label>Action</label><select name="actionKey">${optsHtml}</select></div></form>`,
      buttons: [
        {
          action: "ok",
          label: "Add",
          default: true,
          callback: (_ev, _btn, dialog) =>
            dialog.element.querySelector<HTMLSelectElement>('select[name="actionKey"]')?.value ?? "",
        },
        { action: "cancel", label: "Cancel" },
      ],
      rejectClose: false,
    })) as string | null;
    if (!picked || picked === "cancel") return;
    const normalized = picked.trim().toLowerCase();
    if (normalized && !currentSet.has(normalized)) {
      await this.actor.update({
        "system.isTutor": true,
        "system.tutorActions": [...current, normalized],
      });
    }
  }

  async _onRemoveTutorAction(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const idx = Number(target.dataset.index ?? -1);
    const next = removeArrayEntry(getNpcSystem(this.actor).tutorActions, idx);
    if (next) {
      await this.actor.update({ "system.tutorActions": next });
    }
  }

  async _onToggleSettings(): Promise<void> {
    if (!this.isEditable) return;
    this.#settingsOpen = !this.#settingsOpen;
    await this.render();
  }

  async _onOpenPc(_event: Event, target: HTMLElement): Promise<void> {
    const uuid = target.dataset.uuid;
    if (!uuid) return;
    const doc = await fromUuid(uuid);
    doc?.sheet?.render(true);
  }

  async _onAddTag(): Promise<void> {
    await addStringTag(this.actor, "contactTags", "Add Tag", "e.g., outer_rim");
  }

  async _onRemoveTag(_event: Event, target: HTMLElement): Promise<void> {
    await removeStringTag(this.actor, "contactTags", Number(target.dataset.index ?? -1));
  }

  async _onCreateNpcClock(): Promise<void> {
    const created = await createCategorizedClock("npc", this.disjunctusActor);
    created?.sheet?.render(true);
  }

  async _onSetCohortHarm(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!clickedVal) return;
    const current = getNpcSystem(this.actor).cohortHarm;
    const next = clickedVal === current ? current - 1 : clickedVal;
    await this.actor.update({ "system.cohortHarm": Math.max(0, Math.min(2, next)) });
  }

  async _onToggleCohortArmor(): Promise<void> {
    if (!this.isEditable) return;
    const current = getNpcSystem(this.actor).cohortArmor;
    await this.actor.update({ "system.cohortArmor": !current });
  }

  async _onCopyPortraitPrompt(): Promise<void> {
    if (game.user?.isGM !== true) return;
    const sys = getNpcSystem(this.actor);
    const defaults = getSpeciesFieldLabels(sys.species);
    const rawFactionUuid = sys.factionUuid.trim();
    const linkedFaction = rawFactionUuid ? await fromUuid(rawFactionUuid) : null;
    const factionName = linkedFaction ? linkedFaction.name : sys.factionName;
    const prompt = buildLiveNpcPortraitPrompt({
      name: this.actor.name,
      species: sys.species,
      slug: sys.slug,
      factionName,
      factionRole: sys.factionRole,
      gender: sys.gender,
      homeworld: sys.homeworld,
      height: sys.height,
      skinLabel: sys.skinLabel.trim() || defaults.skinLabel,
      skinColor: sys.skinColor,
      featureLabel: sys.featureLabel.trim() || defaults.featureLabel,
      featureDesc: sys.featureDesc,
      eyeColor: sys.eyeColor,
      firstLook: sys.firstLook,
      demeanor: sys.demeanor,
      tags: sys.contactTags,
      descriptionText: sys.description,
    }).trim();
    if (!prompt) {
      ui.notifications.info("No portrait prompt available.");
      return;
    }
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(prompt);
      ui.notifications.info(`Copied portrait prompt for ${this.actor.name}.`);
    }
  }
}
