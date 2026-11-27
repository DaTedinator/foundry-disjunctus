import {
  ATTRIBUTE_ACTIONS,
  ATTRIBUTE_KEYS,
  DEFAULT_XP_PER_LEVEL,
  DEFAULT_XP_TRIGGERS,
  STANDARD_TRAUMA_CONDITIONS,
  normalizeAbilityCategory,
  normalizeClockCategory,
  type AttributeKey,
  type Standing,
} from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { createCategorizedClock } from "../documents/clock.js";
import { ensureFolderPath } from "../documents/folders.js";
import { recordSheetChange } from "../logging/change-log.js";
import {
  getWorldBooleanSetting,
  getWorldNumberSetting,
  getWorldStringSetting,
} from "../logging/settings.js";
import { CLOCK_STYLE_CONFIG } from "../logic/clocks.js";
import { resolveFolderSegments } from "../logic/folders.js";
import { transformCharacterSubmitData } from "../logic/sheet-submit.js";
import { promptDarkSideCheck } from "../rolls/dark-side-check.js";
import { openRollDialog } from "../rolls/roll-dialog.js";
import {
  openAddArmorDialog,
  openAddHarmDialog,
  openAddTraumaDialog,
  openEditAttributeDialog,
  openEditHarmDialog,
  openTenetDialog,
  type ArmorEntry,
  type HarmEntry,
} from "./character-dialogs.js";
import {
  handleAcquire,
  handleAddXpEvent,
  handleApplyXp,
  handleIndulgeVice,
  handleRecover,
  handleRemoveXpEvent,
  handleResetDowntime,
  handleTrain,
  handleWorkForCoin,
  handleWorkOnProject,
} from "./character-downtime.js";
import { handleCharacterActorDrop, handleCharacterItemDrop } from "./character-drops.js";
import { getStandingDisplay } from "./contact-sheet.js";
import { openFlashbackDialog, openInvokeDialog } from "./downtime-dialogs.js";
import {
  bindInteractiveClockClicks,
  deleteLinkedClockFromTarget,
  openLinkedClockFromTarget,
  removeArrayEntry,
  resolveLinkedClocks,
  unlinkLinkedClockFromTarget,
  updateArrayEntry,
} from "./sheet-helpers.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

/**
 * Character sheet for Player Characters (`character` Actors).
 */
export class CharacterSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["disjunctus", "sheet", "character"],
    position: { width: 840, height: 790 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      rollAction: CharacterSheet.prototype._onRollAction,
      rollAttribute: CharacterSheet.prototype._onRollAttribute,
      rollLifestyle: CharacterSheet.prototype._onRollLifestyle,
      rollFortune: CharacterSheet.prototype._onRollFortune,
      flashback: CharacterSheet.prototype._onFlashback,
      darkSideCheck: CharacterSheet.prototype._onDarkSideCheck,
      editAttribute: CharacterSheet.prototype._onEditAttribute,
      setPip: CharacterSheet.prototype._onSetPip,
      setForcePip: CharacterSheet.prototype._onSetForcePip,
      setStress: CharacterSheet.prototype._onSetStress,
      toggleCoin: CharacterSheet.prototype._onToggleCoin,
      setStash: CharacterSheet.prototype._onSetStash,
      addTraumaCondition: CharacterSheet.prototype._onAddTraumaCondition,
      invokeTrauma: CharacterSheet.prototype._onInvokeTrauma,
      addHarm: CharacterSheet.prototype._onAddHarm,
      invokeHarm: CharacterSheet.prototype._onInvokeHarm,
      setHealing: CharacterSheet.prototype._onSetHealing,
      toggleHarmTough: CharacterSheet.prototype._onToggleHarmTough,
      deleteHarm: CharacterSheet.prototype._onDeleteHarm,
      addArmor: CharacterSheet.prototype._onAddArmor,
      toggleArmor: CharacterSheet.prototype._onToggleArmor,
      deleteArmor: CharacterSheet.prototype._onDeleteArmor,
      selectLoad: CharacterSheet.prototype._onSelectLoad,
      clearLoad: CharacterSheet.prototype._onClearLoad,
      createGear: CharacterSheet.prototype._onCreateGear,
      toggleCarried: CharacterSheet.prototype._onToggleCarried,
      openItem: CharacterSheet.prototype._onOpenItem,
      deleteItem: CharacterSheet.prototype._onDeleteItem,
      clearPlaybook: CharacterSheet.prototype._onClearPlaybook,
      openCrew: CharacterSheet.prototype._onOpenCrew,
      clearCrew: CharacterSheet.prototype._onClearCrew,
      createLinkedClock: CharacterSheet.prototype._onCreateLinkedClock,
      unlinkClock: CharacterSheet.prototype._onUnlinkClock,
      deleteLinkedClock: CharacterSheet.prototype._onDeleteLinkedClock,
      openLinkedClock: CharacterSheet.prototype._onOpenLinkedClock,
      reTenet: CharacterSheet.prototype._onReTenet,
      editTenet: CharacterSheet.prototype._onEditTenet,
      createLinkedContact: CharacterSheet.prototype._onCreateLinkedContact,
      cycleContactStanding: CharacterSheet.prototype._onCycleContactStanding,
      openContact: CharacterSheet.prototype._onOpenContact,
      unlinkContact: CharacterSheet.prototype._onUnlinkContact,
      indulgeVice: CharacterSheet.prototype._onIndulgeVice,
      resetDowntime: CharacterSheet.prototype._onResetDowntime,
      acquire: CharacterSheet.prototype._onAcquire,
      workForCoin: CharacterSheet.prototype._onWorkForCoin,
      workOnProject: CharacterSheet.prototype._onWorkOnProject,
      recover: CharacterSheet.prototype._onRecover,
      train: CharacterSheet.prototype._onTrain,
      addXpEvent: CharacterSheet.prototype._onAddXpEvent,
      removeXpEvent: CharacterSheet.prototype._onRemoveXpEvent,
      applyXp: CharacterSheet.prototype._onApplyXp,
    },
  };

  static override TABS = {
    primary: {
      initial: "main",
      tabs: [
        { id: "main", label: "Main" },
        { id: "abilities", label: "Abilities" },
        { id: "clocks", label: "Clocks" },
        { id: "details", label: "Details" },
        { id: "downtime", label: "Downtime" },
        { id: "settings", label: "Settings" },
      ],
    },
  };

  static override PARTS = {
    header: {
      template: "systems/disjunctus/templates/character/header.hbs",
    },
    tabs: {
      template: "systems/disjunctus/templates/character/tabs.hbs",
    },
    main: {
      template: "systems/disjunctus/templates/character/main.hbs",
      scrollable: [""],
    },
    abilities: {
      template: "systems/disjunctus/templates/character/abilities.hbs",
      scrollable: [""],
    },
    clocks: {
      template: "systems/disjunctus/templates/character/clocks.hbs",
      scrollable: [""],
    },
    details: {
      template: "systems/disjunctus/templates/character/details.hbs",
      scrollable: [""],
    },
    downtime: {
      template: "systems/disjunctus/templates/character/downtime.hbs",
      scrollable: [""],
    },
    settings: {
      template: "systems/disjunctus/templates/character/settings.hbs",
      scrollable: [""],
    },
  };

  get character(): DisjunctusActor {
    return this.actor as unknown as DisjunctusActor;
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const actor = this.character;
    const sys = actor.system;
    const derived = actor.derived;
    const forceSensitive = sys.forceSensitive === true;
    const caps = derived?.actionCaps ?? { maxNormalPips: 3, maxForcePips: 0, maxTotalPips: 3 };

    const rawAttrs = (sys.attributes ?? {}) as Record<
      AttributeKey,
      {
        bonus?: number;
        actions?: Record<string, { pips?: number; forcePips?: number; visible?: boolean }>;
      }
    >;

    const attributes = ATTRIBUTE_KEYS.map((attrKey) => {
      const attrData = rawAttrs[attrKey];
      const bonus = typeof attrData?.bonus === "number" ? attrData.bonus : 0;
      const actions = ATTRIBUTE_ACTIONS[attrKey]
        .map((actionKey) => {
          const actionState = attrData?.actions?.[actionKey];
          const pips = actionState?.pips ?? 0;
          const forcePips = actionState?.forcePips ?? 0;
          const visible = actionState?.visible === true || pips > 0 || forcePips > 0;
          return {
            key: actionKey,
            label: actionKey.charAt(0).toUpperCase() + actionKey.slice(1),
            pips,
            forcePips,
            visible,
            normalBoxes: Array.from({ length: caps.maxNormalPips }, (_, i) => ({
              value: i + 1,
              filled: i < pips,
            })),
            forceBoxes: Array.from({ length: caps.maxForcePips }, (_, i) => ({
              value: i + 1,
              filled: i < forcePips,
            })),
          };
        })
        .filter((a) => a.visible);

      return {
        key: attrKey,
        displayName: derived?.attributes[attrKey]?.displayName ?? attrKey,
        rating: derived?.attributes[attrKey]?.rating ?? 0,
        bonusRows: Array.from({ length: bonus }, (_, i) => i),
        actions,
      };
    });

    const stressObj = (sys.stress ?? {}) as { value?: number; max?: number };
    const stressVal = stressObj.value ?? 0;
    const stressMax = stressObj.max ?? 6;
    const stressBoxes = Array.from({ length: stressMax }, (_, i) => ({
      value: i + 1,
      filled: i < stressVal,
    }));

    const harmObj = (sys.harm ?? {}) as { entries?: HarmEntry[]; healingValue?: number };
    const harmEntries = (Array.isArray(harmObj.entries) ? harmObj.entries : [])
      .map((entry, index) => ({ ...entry, index }))
      .sort((a, b) => b.level - a.level);
    const activeHarms = harmEntries.filter((h) => !h.toughedOut);
    const healingVal = typeof harmObj.healingValue === "number" ? harmObj.healingValue : 0;
    const healingTrack = [1, 2, 3, 4].map((value) => ({ value, filled: value <= healingVal }));

    const armorObj = (sys.armor ?? {}) as { entries?: ArmorEntry[] };
    const armorEntries = (Array.isArray(armorObj.entries) ? armorObj.entries : []).map((entry, index) => ({
      ...entry,
      index,
    }));

    const loadObj = (sys.load ?? {}) as {
      selected?: "" | "discreet" | "conspicuous";
      discreetMax?: number;
      conspicuousMax?: number;
    };
    const selectedLoad = loadObj.selected ?? "";
    const discreetMax = loadObj.discreetMax ?? 4;
    const conspicuousMax = loadObj.conspicuousMax ?? 6;
    const maxLoad =
      selectedLoad === "discreet"
        ? discreetMax
        : selectedLoad === "conspicuous"
          ? conspicuousMax
          : null;

    const skillAndMinorPowers = actor.items
      .filter((i) => i.type === "skill")
      .map((item) => {
        const isFine = item.system.fine === true;
        const displayName =
          isFine && !item.name.toLowerCase().startsWith("fine ")
            ? `Fine ${item.name}`
            : item.name;
        return {
          id: item.id,
          name: item.name,
          displayName,
          isForcePower: item.system.forceSkill === true,
          fine: isFine,
          summary: typeof item.system.summary === "string" ? item.system.summary : "",
        };
      });

    const nonSkillGear = actor.items
      .filter((i) => i.type === "gear")
      .map((item) => ({
        id: item.id,
        name: item.name,
        load: typeof item.system.load === "number" ? item.system.load : 1,
        carried: item.system.carried === true,
        isZeroLoad: (typeof item.system.load === "number" ? item.system.load : 1) === 0,
        summary: typeof item.system.summary === "string" ? item.system.summary : "",
      }));

    const traumaObj = (sys.trauma ?? {}) as { conditions?: string[]; max?: number };
    const currentConditions = Array.isArray(traumaObj.conditions) ? traumaObj.conditions : [];
    const traumaCount = currentConditions.length;
    const traumaMax = typeof traumaObj.max === "number" ? traumaObj.max : 4;
    const traumaBoxes = Array.from({ length: traumaMax }, (_, i) => ({
      value: i + 1,
      filled: i < traumaCount,
    }));
    const customConditions = currentConditions.filter((c) => !STANDARD_TRAUMA_CONDITIONS.includes(c));
    const traumaOptions = [...STANDARD_TRAUMA_CONDITIONS, ...customConditions].map((label) => ({
      label,
      active: currentConditions.includes(label),
    }));
    const headerCompact = harmEntries.length + traumaCount > 4;

    const linkedClocks = await resolveLinkedClocks(sys.clocks);
    const supplyClocks = linkedClocks.filter((c) => c.category === "supply");
    const projectClocks = linkedClocks.filter((c) => c.category === "project");
    const otherClocks = linkedClocks.filter((c) => c.category !== "supply" && c.category !== "project");

    const rawContacts = Array.isArray(sys.contacts)
      ? (sys.contacts as Array<{ actorUuid?: string; standing?: Standing }>)
      : [];
    const linkedContacts: Array<Record<string, unknown>> = [];
    for (const entry of rawContacts) {
      if (!entry.actorUuid) continue;
      const doc = await fromUuid(entry.actorUuid);
      if (doc?.type === "npc") {
        const standing: Standing = entry.standing === 1 ? 1 : entry.standing === -1 ? -1 : 0;
        const { symbol, cssClass } = getStandingDisplay(standing);
        linkedContacts.push({
          uuid: doc.uuid,
          name: doc.name,
          img: doc.img,
          slug: typeof doc.system.slug === "string" ? doc.system.slug : "",
          standing,
          standingSymbol: symbol,
          standingClass: cssClass,
        });
      }
    }

    const coin = typeof sys.coin === "number" ? sys.coin : 0;
    const stash = typeof sys.stash === "number" ? sys.stash : 0;
    const dtObj = (sys.downtime ?? {}) as { actionsTaken?: number; spendCoin?: boolean };
    const downtimeActionsTaken = typeof dtObj.actionsTaken === "number" ? dtObj.actionsTaken : 0;
    const downtimeSpendCoin = dtObj.spendCoin === true;

    const lvlObj = (sys.levelUp ?? {}) as {
      level?: number;
      xp?: number;
      pendingDraws?: number;
      triggers?: Array<{ label: string; events: string[] }>;
    };
    const level = typeof lvlObj.level === "number" ? lvlObj.level : 1;
    const xp = typeof lvlObj.xp === "number" ? lvlObj.xp : 0;
    const xpPerLevel = getWorldNumberSetting("xpPerLevel", DEFAULT_XP_PER_LEVEL);
    const rawTriggers =
      Array.isArray(lvlObj.triggers) && lvlObj.triggers.length > 0
        ? lvlObj.triggers
        : DEFAULT_XP_TRIGGERS.map((label) => ({ label, events: [] }));
    const triggers = rawTriggers.map((t, index) => ({
      index,
      number: index + 1,
      label: t.label,
      events: Array.isArray(t.events) ? t.events : [],
    }));

    const isGM = game.user?.isGM === true;
    const gmClockTemplate = getWorldStringSetting("defaultClockFolder") || "@name/@clock.type";
    const gmContactTemplate = getWorldStringSetting("defaultContactFolder") || "@name Contacts";
    const rawCrewUuid = typeof sys.crewUuid === "string" ? sys.crewUuid.trim() : "";
    const crewDoc = rawCrewUuid ? await fromUuid(rawCrewUuid) : null;
    const linkedCrew =
      crewDoc && "items" in crewDoc && crewDoc.type === "crew"
        ? { uuid: crewDoc.uuid, name: crewDoc.name }
        : null;

    return {
      actor,
      system: sys,
      derived,
      forceSensitive,
      tabs: this._prepareTabs("primary"),
      attributes,
      stressValue: stressVal,
      stressMax,
      stressBoxes,
      traumaBoxes,
      traumaOptions,
      coin,
      stash,
      coinBoxes: Array.from({ length: 4 }, (_, i) => ({ index: i, checked: i < coin })),
      stashBoxes: Array.from({ length: 40 }, (_, i) => ({
        value: i + 1,
        checked: i + 1 <= stash,
        isLifestyleCol: (i + 1) % 10 === 0,
      })),
      harmEntries,
      activeHarms,
      hasHarms: harmEntries.length > 0,
      healingTrack,
      armorEntries,
      selectedLoad,
      isDiscreet: selectedLoad === "discreet",
      isConspicuous: selectedLoad === "conspicuous",
      discreetMax,
      conspicuousMax,
      maxLoad,
      headerCompact,
      skillAndMinorPowers,
      discreetGear: nonSkillGear.filter((g) => g.load <= 1),
      conspicuousGear: nonSkillGear.filter((g) => g.load >= 2),
      embeddedClass: actor.items.contents.find((i) => i.type === "class") ?? null,
      embeddedHeritage: actor.items.contents.find((i) => i.type === "heritage") ?? null,
      linkedCrew,
      abilities: actor.items
        .filter((i) => i.type === "ability")
        .map((item) => {
          const isForcePower = item.system.forcePower === true;
          const rawCategory = typeof item.system.category === "string" ? item.system.category : "";
          return {
            id: item.id,
            name: item.name,
            isForcePower,
            category: isForcePower ? rawCategory.trim() : normalizeAbilityCategory(rawCategory),
            summary: typeof item.system.summary === "string" ? item.system.summary : "",
          };
        }),
      linkedClocks,
      supplyClocks,
      projectClocks,
      otherClocks,
      linkedContacts,
      downtimeActionsTaken,
      downtimeSpendCoin,
      level,
      xp,
      xpPerLevel,
      readyToLevel: xp >= xpPerLevel,
      triggers,
      hasPendingXpEvents: triggers.some((t) => t.events.length > 0),
      isGM,
      canCreateClock: isGM || !getWorldBooleanSetting("restrictPlayerClocks"),
      canCreateContact: isGM || !getWorldBooleanSetting("restrictPlayerContacts"),
      gmClockTemplate,
      gmContactTemplate,
      viewBoxSize: CLOCK_STYLE_CONFIG.viewBoxSize,
      center: CLOCK_STYLE_CONFIG.center,
      radius: CLOCK_STYLE_CONFIG.radius,
      previewSize: CLOCK_STYLE_CONFIG.listPreviewSize,
      editable: this.isEditable,
      isUnlinkedToken: actor.isToken === true && actor.token?.actorLink === false,
    };
  }

  override async _onRender(
    context: Record<string, unknown>,
    options: Record<string, unknown>,
  ): Promise<void> {
    await super._onRender(context, options);

    this.element.querySelectorAll<HTMLElement>("[data-item-id]").forEach((el) => {
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        const itemId = el.dataset.itemId;
        if (itemId) this.actor.items.get(itemId)?.sheet?.render(true);
      });
    });

    if (!this.isEditable) return;

    this.element.querySelectorAll<HTMLElement>(".harm-row[data-harm-index]").forEach((el) => {
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        const idx = Number(el.dataset.harmIndex ?? -1);
        if (idx >= 0) void openEditHarmDialog(this.character, idx);
      });
    });

    bindInteractiveClockClicks(this.element);
  }

  override _onChangeForm(formConfig: unknown, event: Event): void {
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      !target.getAttribute("name") &&
      target.dataset.action
    ) {
      return;
    }
    super._onChangeForm(formConfig, event);
  }

  override _processFormData(
    event: Event | null,
    form: HTMLFormElement,
    formData: foundry.applications.ux.FormDataExtended,
  ): Record<string, unknown> {
    const expanded = super._processFormData(event, form, formData);
    return transformCharacterSubmitData(expanded, this.actor);
  }

  override async _processSubmitData(
    event: Event | null,
    form: HTMLFormElement,
    submitData: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): Promise<unknown> {
    const wasTempted = this.actor.system.tempted === true;
    const sysObj = submitData.system as Record<string, unknown> | undefined;
    const hasTempted = typeof sysObj?.tempted === "boolean";
    const nextTempted = hasTempted ? (sysObj!.tempted as boolean) : wasTempted;

    const result = await super._processSubmitData(event, form, submitData, options);

    if (hasTempted && nextTempted !== wasTempted) {
      await recordSheetChange(
        "stress",
        this.actor,
        nextTempted ? "Tempted: No → Yes" : "Tempted: Yes → No",
        "system.tempted",
        wasTempted,
        nextTempted,
      );
    }

    return result;
  }

  override async _onDropActor(_event: DragEvent, actor: Actor): Promise<Actor | null> {
    if (!this.isEditable) return null;
    return handleCharacterActorDrop(this.character, actor);
  }

  override async _onDropItem(event: DragEvent, item: Item): Promise<Item | null> {
    if (!this.isEditable) return null;
    if (this.actor.uuid === item.parent?.uuid) {
      return super._onDropItem(event, item);
    }
    return handleCharacterItemDrop(this.character, item);
  }

  async _onRollAction(_event: Event, target: HTMLElement): Promise<void> {
    const attrKey = target.dataset.attribute as AttributeKey | undefined;
    const actionKey = target.dataset.actionKey;
    if (attrKey && actionKey) {
      await openRollDialog(this.character, "threat", `action:${attrKey}:${actionKey}`);
    }
  }

  async _onRollAttribute(_event: Event, target: HTMLElement): Promise<void> {
    const attrKey = target.dataset.attribute as AttributeKey | undefined;
    if (attrKey) await openRollDialog(this.character, "push", `attr:${attrKey}`);
  }

  async _onRollLifestyle(): Promise<void> {
    await openRollDialog(this.character, "threat", "lifestyle");
  }

  async _onRollFortune(): Promise<void> {
    await openRollDialog(this.character, "fortune", "attr:resolve");
  }

  async _onFlashback(): Promise<void> {
    await openFlashbackDialog(this.character);
  }

  async _onDarkSideCheck(): Promise<void> {
    await promptDarkSideCheck(this.character);
  }

  async _onEditAttribute(_event: Event, target: HTMLElement): Promise<void> {
    const attrKey = target.dataset.attribute as AttributeKey | undefined;
    if (attrKey) await openEditAttributeDialog(this.character, attrKey);
  }

  async #setActionPipField(
    target: HTMLElement,
    field: "pips" | "forcePips",
    labelSuffix: string,
  ): Promise<void> {
    const attrKey = target.dataset.attribute as AttributeKey | undefined;
    const actionKey = target.dataset.actionKey;
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!attrKey || !actionKey || !clickedVal) return;

    const rawAttrs = (this.actor.system.attributes ?? {}) as Record<
      string,
      { actions?: Record<string, Record<string, number>> }
    >;
    const current = rawAttrs[attrKey]?.actions?.[actionKey]?.[field] ?? 0;
    const next = clickedVal === 1 && current === 1 ? 0 : clickedVal;
    await this.character.updateLogged(
      "pips",
      `${actionKey} ${labelSuffix}: ${current} → ${next}`,
      `system.attributes.${attrKey}.actions.${actionKey}.${field}`,
      next,
    );
  }

  async _onSetPip(_event: Event, target: HTMLElement): Promise<void> {
    await this.#setActionPipField(target, "pips", "pips");
  }

  async _onSetForcePip(_event: Event, target: HTMLElement): Promise<void> {
    await this.#setActionPipField(target, "forcePips", "Force pips");
  }

  async _onSetStress(_event: Event, target: HTMLElement): Promise<void> {
    const clickedVal = Number(target.dataset.value ?? 0);
    const stressObj = (this.actor.system.stress ?? {}) as { value?: number };
    const current = stressObj.value ?? 0;
    const next = clickedVal === 1 && current === 1 ? 0 : clickedVal;
    await this.character.setStressValue(next);
  }

  async _onToggleCoin(_event: Event, target: HTMLElement): Promise<void> {
    const input = target as HTMLInputElement;
    const current = typeof this.actor.system.coin === "number" ? this.actor.system.coin : 0;
    const next = Math.max(0, Math.min(4, input.checked ? current + 1 : current - 1));
    await this.character.updateLogged("coinStash", `Coin: ${current} → ${next}`, "system.coin", next);
  }

  async _onSetStash(_event: Event, target: HTMLElement): Promise<void> {
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!clickedVal) return;
    const current = typeof this.actor.system.stash === "number" ? this.actor.system.stash : 0;
    const next = clickedVal <= current ? clickedVal - 1 : clickedVal;
    await this.character.updateLogged("coinStash", `Stash: ${current} → ${next}`, "system.stash", next);
  }

  async _onAddTraumaCondition(): Promise<void> {
    await openAddTraumaDialog(this.character);
  }

  async _onInvokeTrauma(_event: Event, target: HTMLElement): Promise<void> {
    const label = target.dataset.condition;
    if (label) await openInvokeDialog(this.character, "Trauma", label);
  }

  async _onAddHarm(): Promise<void> {
    await openAddHarmDialog(this.character);
  }

  async _onInvokeHarm(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    const harmObj = (this.actor.system.harm ?? {}) as { entries?: HarmEntry[] };
    const entries = Array.isArray(harmObj.entries) ? harmObj.entries : [];
    const entry = entries[idx];
    if (entry) {
      await openInvokeDialog(this.character, "Harm", `L${entry.level} ${entry.label}`);
    }
  }

  async _onSetHealing(_event: Event, target: HTMLElement): Promise<void> {
    const clickedVal = Number(target.dataset.value ?? 0);
    if (!clickedVal) return;
    const harmObj = (this.actor.system.harm ?? {}) as { healingValue?: number };
    const current = harmObj.healingValue ?? 0;
    const next = clickedVal === 1 && current === 1 ? 0 : clickedVal;
    await this.character.updateLogged(
      "harm",
      `Healing: ${current} → ${next}`,
      "system.harm.healingValue",
      next,
    );
  }

  async _onToggleHarmTough(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    const harmObj = (this.actor.system.harm ?? {}) as { entries?: HarmEntry[] };
    const next = updateArrayEntry(Array.isArray(harmObj.entries) ? harmObj.entries : [], idx, (e) => ({
      ...e,
      toughedOut: !e.toughedOut,
    }));
    if (next) await this.character.updateLogged("harm", "Toggled Harm Tough Out", "system.harm.entries", next);
  }

  async _onDeleteHarm(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    const harmObj = (this.actor.system.harm ?? {}) as { entries?: HarmEntry[] };
    const current = Array.isArray(harmObj.entries) ? harmObj.entries : [];
    const next = removeArrayEntry(current, idx);
    if (next) {
      await this.character.updateLogged(
        "harm",
        `Removed Harm: ${current[idx]?.label ?? ""}`,
        "system.harm.entries",
        next,
      );
    }
  }

  async _onAddArmor(): Promise<void> {
    await openAddArmorDialog(this.character);
  }

  async _onToggleArmor(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    const armorObj = (this.actor.system.armor ?? {}) as { entries?: ArmorEntry[] };
    const next = updateArrayEntry(Array.isArray(armorObj.entries) ? armorObj.entries : [], idx, (e) => ({
      ...e,
      used: !e.used,
    }));
    if (next) await this.character.updateLogged("armor", "Toggled Armor", "system.armor.entries", next);
  }

  async _onDeleteArmor(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    const armorObj = (this.actor.system.armor ?? {}) as { entries?: ArmorEntry[] };
    const next = removeArrayEntry(Array.isArray(armorObj.entries) ? armorObj.entries : [], idx);
    if (next) await this.character.updateLogged("armor", "Removed Armor", "system.armor.entries", next);
  }

  async _onSelectLoad(_event: Event, target: HTMLElement): Promise<void> {
    const choice = target.dataset.load as "discreet" | "conspicuous" | undefined;
    if (!choice) return;
    const loadObj = (this.actor.system.load ?? {}) as { selected?: string };
    const next = loadObj.selected === choice ? "" : choice;
    await this.character.updateLogged("gear", `Load: ${next || "None"}`, "system.load.selected", next);
  }

  async _onClearLoad(): Promise<void> {
    const updates = this.actor.items
      .filter((i) => i.type === "gear" && i.system.carried === true)
      .map((item) => ({ _id: item.id, "system.carried": false }));
    if (updates.length > 0) {
      await this.actor.updateEmbeddedDocuments("Item", updates);
    }
    await this.character.updateLogged("gear", "Cleared Load", "system.load.selected", "");
  }

  async _onCreateGear(_event: Event, target: HTMLElement): Promise<void> {
    const isSkill = target.dataset.skill === "true";
    if (isSkill) {
      const created = await this.actor.createEmbeddedDocuments("Item", [
        {
          name: "New Skill",
          type: "skill",
          system: {
            forceSkill: false,
            fine: false,
            rarity: "common",
            itemTags: [],
          },
        },
      ]);
      created[0]?.sheet?.render(true);
      return;
    }
    const loadVal = Number(target.dataset.load ?? 1);
    const label = loadVal >= 2 ? "New Heavy Item" : "New Light Item";
    const created = await this.actor.createEmbeddedDocuments("Item", [
      {
        name: label,
        type: "gear",
        system: {
          load: loadVal,
          rarity: "common",
          carried: false,
          itemTags: [],
        },
      },
    ]);
    created[0]?.sheet?.render(true);
  }

  async _onToggleCarried(_event: Event, target: HTMLElement): Promise<void> {
    const itemId = target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    const item = itemId ? this.actor.items.get(itemId) : undefined;
    if (!item) return;
    const next = item.system.carried !== true;
    await this.character.updateLogged(
      "gear",
      `${next ? "Carried" : "Stowed"} ${item.name}`,
      "system.carried",
      next,
      item.id,
    );
  }

  async _onOpenItem(_event: Event, target: HTMLElement): Promise<void> {
    const itemId = target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    this.actor.items.get(itemId ?? "")?.sheet?.render(true);
  }

  async _onDeleteItem(_event: Event, target: HTMLElement): Promise<void> {
    const itemId = target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    if (itemId) await this.actor.deleteEmbeddedDocuments("Item", [itemId]);
  }

  async _onClearPlaybook(_event: Event, target: HTMLElement): Promise<void> {
    const itemType = target.dataset.type;
    if (!itemType) return;
    const ids = this.actor.items.filter((i) => i.type === itemType).map((i) => i.id);
    if (ids.length > 0) await this.actor.deleteEmbeddedDocuments("Item", ids);
  }

  async _onOpenCrew(): Promise<void> {
    const rawCrewUuid =
      typeof this.actor.system.crewUuid === "string" ? this.actor.system.crewUuid.trim() : "";
    if (!rawCrewUuid) return;
    const doc = await fromUuid(rawCrewUuid);
    doc?.sheet?.render(true);
  }

  async _onClearCrew(): Promise<void> {
    if (!this.isEditable) return;
    await this.actor.update({ "system.crewUuid": "" });
  }

  async _onCreateLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    const category = normalizeClockCategory(target.dataset.category ?? "project");
    const created = await createCategorizedClock(category, this.character);
    created?.sheet?.render(true);
  }

  async _onUnlinkClock(_event: Event, target: HTMLElement): Promise<void> {
    await unlinkLinkedClockFromTarget(this.character, target);
  }

  async _onDeleteLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    await deleteLinkedClockFromTarget(this.character, target);
  }

  async _onOpenLinkedClock(_event: Event, target: HTMLElement): Promise<void> {
    await openLinkedClockFromTarget(target);
  }

  async _onReTenet(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    if (idx >= 0) {
      await openTenetDialog(this.character, idx, false);
      await this.render();
    }
  }

  async _onEditTenet(_event: Event, target: HTMLElement): Promise<void> {
    const idx = Number(target.dataset.index ?? -1);
    if (idx >= 0) {
      await openTenetDialog(this.character, idx, true);
      await this.render();
    }
  }

  async _onCreateLinkedContact(): Promise<void> {
    if (game.user?.isGM !== true && getWorldBooleanSetting("restrictPlayerContacts")) {
      ui.notifications.warn("Only the GM can create new Contacts.");
      return;
    }
    let folderId: string | null = null;
    if (this.actor.system.autoSortContacts === true) {
      const template = getWorldStringSetting("defaultContactFolder") || "@name Contacts";
      folderId = await ensureFolderPath(resolveFolderSegments(template, this.actor), "Actor", {
        disjunctus: { tab: "people", subtab: "npcs" },
      });
    }
    const created = await Actor.create({
      name: "New Contact",
      type: "npc",
      ...(folderId ? { folder: folderId } : {}),
      system: {
        slug: "",
        species: "",
        factionName: "",
        factionUuid: "",
        description: "",
        contactTags: [],
        clocks: [],
        autoSortClocks: true,
        notes: "",
      },
    });
    if (created) {
      await this.character.linkContact(created.uuid);
      created.sheet?.render(true);
    }
  }

  async _onCycleContactStanding(_event: Event, target: HTMLElement): Promise<void> {
    const uuid = target.closest<HTMLElement>("[data-contact-uuid]")?.dataset.contactUuid;
    const rawCurrent = Number(target.dataset.standing ?? 0);
    if (!uuid) return;
    const next: Standing = rawCurrent === 0 ? 1 : rawCurrent === 1 ? -1 : 0;
    await this.character.setContactStanding(uuid, next);
  }

  async _onOpenContact(_event: Event, target: HTMLElement): Promise<void> {
    const uuid = target.closest<HTMLElement>("[data-contact-uuid]")?.dataset.contactUuid;
    const doc = uuid ? await fromUuid(uuid) : null;
    doc?.sheet?.render(true);
  }

  async _onUnlinkContact(_event: Event, target: HTMLElement): Promise<void> {
    const uuid = target.closest<HTMLElement>("[data-contact-uuid]")?.dataset.contactUuid;
    if (uuid) {
      await this.character.unlinkContact(uuid);
    }
  }

  async _onIndulgeVice(): Promise<void> {
    await handleIndulgeVice(this.character);
  }

  async _onResetDowntime(): Promise<void> {
    await handleResetDowntime(this.character);
  }

  async _onAcquire(): Promise<void> {
    await handleAcquire(this.character);
  }

  async _onWorkForCoin(): Promise<void> {
    await handleWorkForCoin(this.character);
  }

  async _onWorkOnProject(): Promise<void> {
    await handleWorkOnProject(this.character);
  }

  async _onRecover(): Promise<void> {
    await handleRecover(this.character);
  }

  async _onTrain(): Promise<void> {
    await handleTrain(this.character);
  }

  async _onAddXpEvent(_event: Event, target: HTMLElement): Promise<void> {
    await handleAddXpEvent(this.character, Number(target.dataset.index ?? -1));
  }

  async _onRemoveXpEvent(_event: Event, target: HTMLElement): Promise<void> {
    await handleRemoveXpEvent(
      this.character,
      Number(target.dataset.triggerIndex ?? -1),
      Number(target.dataset.eventIndex ?? -1),
    );
  }

  async _onApplyXp(): Promise<void> {
    await handleApplyXp(this.character);
  }
}
