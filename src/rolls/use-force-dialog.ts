import type { DisjunctusActor } from "../documents/actor.js";
import { sendUseForceDialogToOwner } from "../documents/gm-queries.js";
import type { UseForceDialogConfig } from "../logic/rolls.js";
import { getCharacterSystem } from "../types/system.js";
import { buildActorRollStatOptions, executeAndPostPushRoll } from "./roll-dialog.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export type UseForceTab = "push" | "edge";

/**
 * Tabbed Force invocation dialog allowing a Force-Sensitive character to
 * either execute a Push Roll styled/annotated as Use the Force, or spend 1 Edge.
 */
export class UseTheForceDialog extends HandlebarsApplicationMixin(ApplicationV2) {
  #actor: DisjunctusActor;
  #activeTab: UseForceTab = "push";
  #selectedStat = "attr:resolve";
  #extraDice = 0;
  #submitting = false;

  static DEFAULT_OPTIONS = {
    classes: ["disjunctus", "roll-dialog", "use-force-dialog"],
    position: { width: 480, height: "auto" as const },
    window: { title: "Use the Force", resizable: true },
    actions: {
      switchTab: UseTheForceDialog.prototype._onSwitchTab,
      executePush: UseTheForceDialog.prototype._onExecutePush,
      spendEdge: UseTheForceDialog.prototype._onSpendEdge,
      cancel: UseTheForceDialog.prototype._onCancel,
    },
  };

  static override PARTS = {
    dialog: {
      template: "systems/disjunctus/templates/use-force-dialog.hbs",
    },
  };

  constructor(
    actor: DisjunctusActor,
    initialTab: UseForceTab = "push",
    initialConfig?: Partial<UseForceDialogConfig>,
  ) {
    super({});
    this.#actor = actor;
    this.#activeTab = initialConfig?.tab ?? initialTab;
    if (initialConfig) {
      if (typeof initialConfig.selectedStat === "string" && initialConfig.selectedStat.trim()) {
        this.#selectedStat = initialConfig.selectedStat.trim();
      }
      if (typeof initialConfig.extraDice === "number") {
        this.#extraDice = initialConfig.extraDice;
      }
    }
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const statOptions = buildActorRollStatOptions(this.#actor);
    const currentEdge = getCharacterSystem(this.#actor).edge.value;

    const extraDiceOptions = Array.from({ length: 11 }, (_, idx) => {
      const val = idx - 5;
      return {
        value: val,
        label: val > 0 ? `+${val}` : `${val}`,
        selected: val === this.#extraDice,
      };
    });

    return {
      isGM: game.user?.isGM === true,
      isPush: this.#activeTab === "push",
      isEdge: this.#activeTab === "edge",
      attributeOptions: statOptions
        .filter((o) => o.group === "attribute")
        .map((o) => ({ ...o, selected: o.value === this.#selectedStat })),
      actionOptions: statOptions
        .filter((o) => o.group === "action")
        .map((o) => ({ ...o, selected: o.value === this.#selectedStat })),
      lifestyleOption: {
        ...statOptions.find((o) => o.group === "lifestyle"),
        selected: this.#selectedStat === "lifestyle",
      },
      extraDiceOptions,
      currentEdge,
      canSpendEdge: currentEdge >= 1,
    };
  }

  #captureFormState(): void {
    const form = this.element?.querySelector("form");
    if (!form) return;

    const statSelect = form.querySelector<HTMLSelectElement>('select[name="selectedStat"]');
    if (statSelect) this.#selectedStat = statSelect.value;

    const extraSelect = form.querySelector<HTMLSelectElement>('select[name="extraDice"]');
    if (extraSelect) this.#extraDice = Number(extraSelect.value);
  }

  override _onRender(_context: Record<string, unknown>, _options: Record<string, unknown>): void {
    const form = this.element.querySelector("form");
    form?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      if (game.user?.isGM === true) {
        void this._onSendToPlayer();
      } else if (this.#activeTab === "edge") {
        void this._onSpendEdge();
      } else {
        void this._onExecutePush();
      }
    });
  }

  async _onSendToPlayer(): Promise<void> {
    if (game.user?.isGM !== true || this.#submitting) return;
    this.#submitting = true;
    try {
      this.#captureFormState();
      const sent = await sendUseForceDialogToOwner(this.#actor, {
        tab: this.#activeTab,
        selectedStat: this.#selectedStat,
        extraDice: this.#extraDice,
      });
      if (sent) await this.close();
    } finally {
      this.#submitting = false;
    }
  }

  async _onSwitchTab(_event: Event, target: HTMLElement): Promise<void> {
    const nextTab = target.dataset.tab as UseForceTab | undefined;
    if (!nextTab || nextTab === this.#activeTab) return;
    this.#captureFormState();
    this.#activeTab = nextTab;
    await this.render();
  }

  async _onExecutePush(): Promise<void> {
    if (this.#submitting) return;
    this.#submitting = true;
    try {
      this.#captureFormState();
      const statOptions = buildActorRollStatOptions(this.#actor);
      const opt = statOptions.find((o) => o.value === this.#selectedStat) ?? statOptions[0];
      if (!opt) return;
      await executeAndPostPushRoll(this.#actor, opt, this.#extraDice, true);
      await this.close();
    } finally {
      this.#submitting = false;
    }
  }

  async _onSpendEdge(): Promise<void> {
    if (this.#submitting) return;
    this.#submitting = true;
    try {
      const currentEdge = getCharacterSystem(this.#actor).edge.value;
      if (currentEdge < 1) {
        ui.notifications.warn("No Edge remaining to spend.");
        return;
      }
      const nextEdge = currentEdge - 1;
      await this.#actor.updateLogged(
        "edge",
        `Use the Force (Edge: ${currentEdge} → ${nextEdge})`,
        "system.edge.value",
        nextEdge,
      );
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: this.#actor }),
        content: `
        <div class="disjunctus-chat-card is-force-roll">
          <h3><span class="force-serif force-roll-action">Use the Force</span></h3>
          <p class="disjunctus-outcome"><strong>Spent 1 Edge</strong> (${currentEdge} → ${nextEdge})</p>
        </div>
      `,
      });
      await this.close();
    } finally {
      this.#submitting = false;
    }
  }

  async _onCancel(): Promise<void> {
    await this.close();
  }
}

/**
 * Open the tabbed **Use the Force** dialog (Push Roll or Spend 1 Edge) for `actor`.
 *
 * @param actor - Force-Sensitive Character Actor.
 */
export async function openUseTheForceDialog(
  actor: DisjunctusActor,
  initialTab: UseForceTab = "push",
  initialConfig?: Partial<UseForceDialogConfig>,
): Promise<void> {
  const dialog = new UseTheForceDialog(actor, initialTab, initialConfig);
  await dialog.render(true);
}
