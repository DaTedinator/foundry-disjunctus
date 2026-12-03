import { ZONE_MAX_HEAT, matchesActorRef } from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import {
  ENTANGLEMENT_CATEGORIES,
  formatEntanglementHtml,
  resolveEntanglementChoice,
  type EntanglementCategoryKey,
} from "../logic/entanglements.js";
import { computeCrewInfamy } from "../logic/relations.js";
import { escapeHtml } from "../logic/text.js";
import { getCharacterSystem, getCrewSystem, getZoneSystem } from "../types/system.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export interface EntanglementsDialogOptions extends Record<string, unknown> {
  readonly crew: DisjunctusActor;
  readonly zone: DisjunctusActor;
  readonly zoneHeat: number;
  readonly crewInfamy: number;
}

/**
 * Dialog presenting the three Entanglement category cards (each with a dropdown
 * defaulting to `"Random"`) plus a fourth **Choose Randomly** card, posting the
 * resolved Entanglement to chat.
 */
export class EntanglementsDialog extends HandlebarsApplicationMixin(ApplicationV2) {
  readonly #crew: DisjunctusActor;
  readonly #zone: DisjunctusActor;
  readonly #zoneHeat: number;
  readonly #crewInfamy: number;

  static DEFAULT_OPTIONS = {
    classes: ["disjunctus", "event-window", "entanglements-dialog"],
    position: { width: 720, height: "auto" as const },
    window: { title: "Entanglements", resizable: true },
    actions: {
      chooseCategory: EntanglementsDialog.prototype._onChooseCategory,
      chooseRandomly: EntanglementsDialog.prototype._onChooseRandomly,
    },
  };

  static override PARTS = {
    main: {
      template: "systems/disjunctus/templates/entanglements-dialog.hbs",
    },
  };

  constructor(options: EntanglementsDialogOptions) {
    super({
      id: `disjunctus-entanglements-${options.crew.id}-${options.zone.id}`,
      window: { title: `Entanglements: ${options.zone.name}`, resizable: true },
    });
    this.#crew = options.crew;
    this.#zone = options.zone;
    this.#zoneHeat = options.zoneHeat;
    this.#crewInfamy = options.crewInfamy;
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      crewName: this.#crew.name,
      zoneName: this.#zone.name,
      zoneHeat: this.#zoneHeat,
      zoneHeatMax: ZONE_MAX_HEAT,
      heatHigh: this.#zoneHeat >= 6,
      crewInfamy: this.#crewInfamy,
      categories: ENTANGLEMENT_CATEGORIES.map((cat) => ({
        key: cat.key,
        label: cat.label,
        isForce: cat.key === "force",
        items: cat.items.map((item) => ({ id: item.id, name: item.name })),
      })),
    };
  }

  async #resolveAndPost(
    category: EntanglementCategoryKey | "random",
    entanglementId?: string,
  ): Promise<void> {
    const picked = resolveEntanglementChoice({
      category,
      ...(entanglementId ? { entanglementId } : {}),
    });
    const pcMembers = game.actors.filter(
      (a) => a.type === "character" && matchesActorRef(getCharacterSystem(a).crewUuid, this.#crew),
    );
    const hasActualizedMember = pcMembers.some((pc) => getCharacterSystem(pc).actualized === true);

    const bodyHtml = formatEntanglementHtml({
      entanglement: picked,
      crewInfamy: this.#crewInfamy,
      zoneHeat: this.#zoneHeat,
      hasActualizedMember,
    });

    const isForce = picked.category === "force";
    const cardClass = isForce ? "disjunctus-chat-card is-force-roll" : "disjunctus-chat-card";
    const titleInner = isForce
      ? `<span class="force-serif force-roll-action">${escapeHtml(picked.name)}</span>`
      : escapeHtml(picked.name);
    const applyDarkCallsBtn =
      picked.id === "dark-calls"
        ? `<div class="disjunctus-chat-actions"><button type="button" class="disjunctus-chat-btn" data-action="apply-dark-calls" data-crew-uuid="${escapeHtml(this.#crew.uuid)}">Apply Temptation &amp; Stress to Crew</button></div>`
        : "";

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.#crew }),
      content: `
        <div class="${cardClass}">
          <h3>${titleInner}</h3>
          <p class="disjunctus-note">${escapeHtml(picked.categoryLabel)} • Zone: ${escapeHtml(this.#zone.name)} (Heat ${this.#zoneHeat}/${ZONE_MAX_HEAT}, Infamy ${this.#crewInfamy})</p>
          <div class="entanglement-chat-body">${bodyHtml}</div>
          ${applyDarkCallsBtn}
        </div>
      `,
    });

    await this.close();
  }

  async _onChooseCategory(_event: Event, target: HTMLElement): Promise<void> {
    const category = target.dataset.category as EntanglementCategoryKey | undefined;
    if (!category) return;
    const select = this.element?.querySelector<HTMLSelectElement>(
      `[data-entanglement-select="${category}"]`,
    );
    const entanglementId = select?.value || "random";
    await this.#resolveAndPost(category, entanglementId);
  }

  async _onChooseRandomly(): Promise<void> {
    await this.#resolveAndPost("random", "random");
  }
}

/**
 * Open the Entanglements picker dialog for `crew` in `zone`.
 *
 * @param options - Crew actor, Zone actor, current Zone Heat, and Crew Infamy.
 */
export async function openEntanglementsDialog(
  options: EntanglementsDialogOptions,
): Promise<EntanglementsDialog> {
  const dialog = new EntanglementsDialog(options);
  await dialog.render(true);
  return dialog;
}

/**
 * Resolve `crew`'s linked Zone Known count / Infamy and open `EntanglementsDialog` for `zone`.
 *
 * @param crew - Linked Crew Actor.
 * @param zone - Target Zone Actor.
 * @returns Rendered `EntanglementsDialog`.
 */
export async function openEntanglementsForCrewZone(
  crew: DisjunctusActor,
  zone: DisjunctusActor,
): Promise<EntanglementsDialog> {
  const crewSys = getCrewSystem(crew);
  let knownCount = 0;
  for (const zUuid of crewSys.zones) {
    if (!zUuid.trim()) continue;
    const doc = await fromUuid(zUuid.trim());
    if (doc && "items" in doc && doc.type === "zone" && getZoneSystem(doc).known) {
      knownCount += 1;
    }
  }
  return openEntanglementsDialog({
    crew,
    zone,
    zoneHeat: getZoneSystem(zone).heat,
    crewInfamy: computeCrewInfamy(knownCount, crewSys.infamyModifier),
  });
}
