import { matchesActorRef, type Standing } from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { createCategorizedClock } from "../documents/clock.js";
import { getWorldBooleanSetting } from "../logging/settings.js";
import { CLOCK_STYLE_CONFIG } from "../logic/clocks.js";
import {
  addStringTag,
  bindAutoSizeInputs,
  bindInlineClickEdits,
  bindInteractiveClockClicks,
  deleteLinkedClockFromTarget,
  openLinkedClockFromTarget,
  removeStringTag,
  resolveLinkedClocks,
  unlinkLinkedClockFromTarget,
} from "./sheet-helpers.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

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
    const contacts = Array.isArray(pc.system.contacts)
      ? (pc.system.contacts as Array<{ actorUuid?: unknown; standing?: unknown }>)
      : [];
    const match = contacts.find((c) => matchesActorRef(c.actorUuid, targetActor));
    if (!match) continue;
    const rawStanding = Number(match.standing ?? 0);
    const standing: Standing = rawStanding === 1 ? 1 : rawStanding === -1 ? -1 : 0;
    const { symbol, cssClass } = getStandingDisplay(standing);
    pcStandings.push({ uuid: pc.uuid, name: pc.name, img: pc.img, symbol, cssClass });
  }
  return pcStandings;
}

/**
 * Sheet for `npc` Actors (Contacts & NPCs).
 * Supports portrait editing, Species, Faction label (auto-locked when linked to a Faction),
 * Description, PC Standings, linked Clocks (defaulting new ones to NPC/violet), Notes,
 * Tags, and a collapsible Settings sidebar for clock folder sorting.
 */
export class ContactSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  #settingsOpen = false;

  static DEFAULT_OPTIONS = {
    classes: ["disjunctus", "sheet", "contact"],
    position: { width: 580, height: 640 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      toggleSettings: ContactSheet.prototype._onToggleSettings,
      openPc: ContactSheet.prototype._onOpenPc,
      addTag: ContactSheet.prototype._onAddTag,
      removeTag: ContactSheet.prototype._onRemoveTag,
      createNpcClock: ContactSheet.prototype._onCreateNpcClock,
      openLinkedClock: ContactSheet.prototype._onOpenLinkedClock,
      unlinkClock: ContactSheet.prototype._onUnlinkClock,
      deleteLinkedClock: ContactSheet.prototype._onDeleteLinkedClock,
      setCohortHarm: ContactSheet.prototype._onSetCohortHarm,
      toggleCohortArmor: ContactSheet.prototype._onToggleCohortArmor,
    },
  };

  static override PARTS = {
    sheet: {
      template: "systems/disjunctus/templates/contact-sheet.hbs",
      scrollable: [".sheet-body"],
    },
  };

  get npc(): DisjunctusActor {
    return this.actor as unknown as DisjunctusActor;
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const pcStandings = collectPcStandings(
      this.actor,
      game.actors.filter((a) => a.type === "character"),
    );

    const rawFactionUuid =
      typeof this.actor.system.factionUuid === "string" ? this.actor.system.factionUuid.trim() : "";
    const linkedFaction = rawFactionUuid ? await fromUuid(rawFactionUuid) : null;
    const factionLocked = Boolean(linkedFaction);
    const factionName = linkedFaction
      ? linkedFaction.name
      : typeof this.actor.system.factionName === "string"
        ? this.actor.system.factionName
        : "";

    const linkedClocks = await resolveLinkedClocks(this.actor.system.clocks);
    const isGM = game.user?.isGM === true;
    const factionRole =
      typeof this.actor.system.factionRole === "string" ? this.actor.system.factionRole.trim() : "";
    const isContact = this.actor.system.isContact !== false;
    const showClocks = this.actor.system.showClocks !== false;
    const isCohort = this.actor.system.isCohort === true;
    const cohortKind = this.actor.system.cohortKind === "expert" ? "expert" : "gang";
    const cohortType =
      typeof this.actor.system.cohortType === "string" ? this.actor.system.cohortType : "";
    const rawCohortHarm = Number(this.actor.system.cohortHarm ?? 0);
    const cohortHarm = Number.isFinite(rawCohortHarm)
      ? Math.max(0, Math.min(2, Math.trunc(rawCohortHarm)))
      : 0;
    const cohortHarmBoxes = [1, 2].map((value) => ({ value, filled: value <= cohortHarm }));
    const cohortArmor = this.actor.system.cohortArmor === true;

    return {
      actor: this.actor,
      system: this.actor.system,
      factionName,
      factionLocked,
      factionRole,
      isContact,
      showClocks,
      isCohort,
      cohortKindOptions: [
        { value: "gang", label: "Gang", selected: cohortKind === "gang" },
        { value: "expert", label: "Expert", selected: cohortKind === "expert" },
      ],
      cohortType,
      cohortHarmBoxes,
      cohortArmor,
      pcStandings,
      linkedClocks,
      canCreateClock: isGM || !getWorldBooleanSetting("restrictPlayerClocks"),
      settingsOpen: this.#settingsOpen,
      viewBoxSize: CLOCK_STYLE_CONFIG.viewBoxSize,
      center: CLOCK_STYLE_CONFIG.center,
      radius: CLOCK_STYLE_CONFIG.radius,
      previewSize: CLOCK_STYLE_CONFIG.listPreviewSize,
      editable: this.isEditable,
    };
  }

  override async _onRender(
    context: Record<string, unknown>,
    options: Record<string, unknown>,
  ): Promise<void> {
    await super._onRender(context, options);

    bindAutoSizeInputs(this.element, this.isEditable);
    bindInlineClickEdits(this.element, this.isEditable);

    if (!this.isEditable) return;

    bindInteractiveClockClicks(this.element);
  }

  override async _onDropActor(_event: DragEvent, actor: Actor): Promise<Actor | null> {
    if (!this.isEditable) return null;
    if (actor.type === "clock") {
      await this.npc.linkClock(actor.uuid);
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

  async _onToggleSettings(): Promise<void> {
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
    const created = await createCategorizedClock("npc", this.npc);
    created?.sheet?.render(true);
  }

  async _onOpenLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    await openLinkedClockFromTarget(target);
  }

  async _onUnlinkClock(_event: Event, target: HTMLElement): Promise<void> {
    await unlinkLinkedClockFromTarget(this.npc, target);
  }

  async _onDeleteLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    await deleteLinkedClockFromTarget(this.npc, target);
  }

  async _onSetCohortHarm(_event: Event, target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!clickedVal) return;
    const rawCurrent = Number(this.actor.system.cohortHarm ?? 0);
    const current = Number.isFinite(rawCurrent) ? Math.max(0, Math.min(2, Math.trunc(rawCurrent))) : 0;
    const next = clickedVal === current ? current - 1 : clickedVal;
    await this.actor.update({ "system.cohortHarm": Math.max(0, Math.min(2, next)) });
  }

  async _onToggleCohortArmor(): Promise<void> {
    if (!this.isEditable) return;
    const current = this.actor.system.cohortArmor === true;
    await this.actor.update({ "system.cohortArmor": !current });
  }
}
