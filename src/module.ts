import {
  refreshClockTokenGraphics,
  refreshStatusCardTokenGraphics,
  refreshStatusCardTokensByType,
  registerDisjunctusTokenClass,
} from "./canvas/token.js";
import { renderDisjunctusTokenHud } from "./canvas/token-hud.js";
import { CharacterData } from "./data/actor/character.js";
import { CrewData } from "./data/actor/crew.js";
import { FactionData } from "./data/actor/faction.js";
import { NpcData } from "./data/actor/npc.js";
import { ZoneData } from "./data/actor/zone.js";
import { ClockData } from "./data/clocks/clock.js";
import { SYSTEM_ID, isForceUnlockingItem, matchesActorRef } from "./data/constants.js";
import { AbilityData } from "./data/item/ability.js";
import { ClassData } from "./data/item/class.js";
import { GearData } from "./data/item/gear.js";
import { HeritageData } from "./data/item/heritage.js";
import { SkillData } from "./data/item/skill.js";
import { UpgradeData } from "./data/item/upgrade.js";
import { DisjunctusActor } from "./documents/actor.js";
import { ensureLinkedActorTokens } from "./documents/actor-links.js";
import { adjustSelectedClocks } from "./documents/clock.js";
import { triggerBreakTemptationEvent } from "./documents/events.js";
import {
  openFontPicker,
  setLiveFonts,
  syncFontsFromSettings,
} from "./documents/fonts.js";
import {
  RESOLVE_INVOKE_PROMPT_QUERY,
  dispatchGmQuery,
  registerGmQueries,
  requestAdvanceClock,
} from "./documents/gm-queries.js";
import {
  generateAndCreateNpcActor,
  openGenerateNpcDialog,
} from "./documents/npc-generator.js";
import {
  unlinkNpcFromFaction,
  unlinkZoneFromCrew,
} from "./documents/relationships.js";
import {
  getDesiredTokenPatchForActor,
  syncActorTokenMetadata,
  syncAllActorTokens,
  toggleStatusCardTokens,
} from "./documents/tokens.js";
import { DisjunctusItem } from "./documents/item.js";
import { runSystemMigrations } from "./documents/migrations.js";
import { exportVaultData } from "./import/vault-exporter.js";
import { deleteEverything, importVaultData } from "./import/vault-importer.js";
import { handleDeleteChangeLogMessage, wireChangeLogMessage } from "./logging/change-log.js";
import { getWorldBooleanSetting, registerSystemSettings } from "./logging/settings.js";
import { shouldEnforceActorLink } from "./logic/actor-links.js";
import { computeDarkCallsToYouUpdates } from "./logic/entanglements.js";
import {
  normalizePendingEvents,
  shouldAutoOpenActorEvent,
} from "./logic/events.js";
import {
  BODY_FONT_OPTIONS,
  FONT_PRESETS,
  LABEL_FONT_OPTIONS,
  TITLE_FONT_OPTIONS,
} from "./logic/fonts.js";
import {
  removeFactionRelation,
  removeZoneMedic,
  removeZoneMerchant,
  removeZoneNpc,
  removeZoneTutor,
} from "./logic/relations.js";
import { isDefaultDocumentImage } from "./logic/text.js";
import { escapeHtml } from "./logic/text.js";
import { normalizeRollDialogConfig, normalizeUseForceDialogConfig } from "./logic/rolls.js";
import { openRollDialog } from "./rolls/roll-dialog.js";
import { openUseTheForceDialog } from "./rolls/use-force-dialog.js";
import {
  getDefaultStatusCardCreatePatch,
  supportsStatusCard,
} from "./logic/tokens.js";
import {
  BaseDisjunctusActorSheet,
  DISJUNCTUS_PARTIAL_TEMPLATES,
} from "./sheets/base-actor-sheet.js";
import { CharacterSheet } from "./sheets/character-sheet.js";
import { ClockSheet } from "./sheets/clock-sheet.js";
import { ClocksSidebarTab } from "./sheets/clocks-tab.js";
import { ContactSheet } from "./sheets/contact-sheet.js";
import { CrewSheet } from "./sheets/crew-sheet.js";
import { shouldRefreshDirectoriesOnUpdate } from "./sheets/directory-meta.js";
import { EventWindow } from "./sheets/event-window.js";
import { FactionSheet } from "./sheets/faction-sheet.js";
import { ZoneSheet } from "./sheets/zone-sheet.js";
import { AbilitySheet } from "./sheets/items/ability-sheet.js";
import { ClassSheet } from "./sheets/items/class-sheet.js";
import { GearSheet } from "./sheets/items/gear-sheet.js";
import { HeritageSheet } from "./sheets/items/heritage-sheet.js";
import { MerchantShopWindow } from "./sheets/merchant-shop.js";
import { SkillSheet } from "./sheets/items/skill-sheet.js";
import { UpgradeSheet } from "./sheets/items/upgrade-sheet.js";
import {
  consumePendingDirectoryContext,
  getFolderTabFlags,
  getPendingDirectoryContext,
  refreshAllDirectories,
} from "./sheets/tabbed-directory.js";
import {
  DISJUNCTUS_SIDEBAR_TABS,
  SIDEBAR_TAB_ORDER,
  TAB_ALLOWED_TYPES,
} from "./sheets/tabs-config.js";
import {
  getAdvancementSystem,
  getCharacterSystem,
  getClockSystem,
  getCrewSystem,
  getDisjunctusChatFlags,
  getFactionSystem,
  getGearSystem,
  getNpcSystem,
  getZoneSystem,
} from "./types/system.js";

/**
 * Reorder Foundry's `Sidebar.TABS` keys to match `SIDEBAR_TAB_ORDER`, placing any
 * remaining unknown/module tabs at the end right before the Collapse/Expand toggle.
 */
function reorderSidebarTabs(): void {
  const tabs = foundry.applications.sidebar.Sidebar.TABS;
  for (const hiddenKey of ["combat", "placeables", "cards", "playlists", "actors", "items"]) {
    delete tabs[hiddenKey];
  }
  const existing = Object.entries(tabs);
  for (const [key] of existing) {
    delete tabs[key];
  }
  const byKey = new Map(existing);
  for (const key of SIDEBAR_TAB_ORDER) {
    const def = byKey.get(key);
    if (def) {
      tabs[key] = def;
      byKey.delete(key);
    }
  }
  for (const [key, def] of byKey) {
    tabs[key] = def;
  }
}

/**
 * Redraw Status Card or Clock canvas overlays immediately when a scene token updates.
 */
Hooks.on("updateToken", (doc: unknown) => {
  const tokenDoc = doc as TokenDocument | undefined;
  const placeables = typeof canvas !== "undefined" ? canvas?.tokens?.placeables ?? [] : [];
  for (const tok of placeables) {
    if (tok.document?.id === tokenDoc?.id) {
      tok.refreshVisualOverlay?.();
    }
  }
});

/**
 * Attach Disjunctus Token HUD display mode cycling, 1:1 card hitboxes, and docked action bars.
 */
Hooks.on("renderTokenHUD", (hud: unknown, html: unknown) => {
  renderDisjunctusTokenHud(hud, html);
});

/**
 * Re-render all open/rendering ApplicationV2 sheet instances matching `predicate`.
 */
function rerenderOpenSheets(
  predicate: (app: foundry.applications.api.ApplicationV2) => boolean,
): void {
  const instances = foundry.applications.instances?.values();
  if (!instances) return;
  for (const app of instances) {
    const isActive = app.rendered === true || (typeof app.state === "number" && app.state > 0);
    if (!isActive) continue;
    if (predicate(app)) {
      void app.render({ force: false });
    }
  }
}

/**
 * Register Disjunctus document classes, TypeDataModels, settings, sheets,
 * and native-inheriting sidebar tabs during Foundry's `init` hook.
 */
Hooks.once("init", () => {
  CONFIG.Actor.documentClass = DisjunctusActor;
  CONFIG.Item.documentClass = DisjunctusItem;
  registerDisjunctusTokenClass();

  Object.assign(CONFIG.Actor.dataModels, {
    character: CharacterData,
    npc: NpcData,
    clock: ClockData,
    faction: FactionData,
    crew: CrewData,
    zone: ZoneData,
  });

  Object.assign(CONFIG.Item.dataModels, {
    class: ClassData,
    heritage: HeritageData,
    ability: AbilityData,
    gear: GearData,
    skill: SkillData,
    upgrade: UpgradeData,
  });

  registerSystemSettings();

  registerGmQueries();

  void foundry.applications.handlebars.loadTemplates(DISJUNCTUS_PARTIAL_TEMPLATES);

  for (const tab of DISJUNCTUS_SIDEBAR_TABS) {
    CONFIG.ui[tab.key] = tab.uiClass;
    foundry.applications.sidebar.Sidebar.TABS[tab.key] = {
      tooltip: tab.tooltip,
      icon: tab.icon,
    };
  }

  reorderSidebarTabs();

  foundry.documents.collections.Actors.registerSheet(SYSTEM_ID, CharacterSheet, {
    types: ["character"],
    makeDefault: true,
    label: "Disjunctus Character",
  });

  foundry.documents.collections.Actors.registerSheet(SYSTEM_ID, ContactSheet, {
    types: ["npc"],
    makeDefault: true,
    label: "Disjunctus Contact",
  });

  foundry.documents.collections.Actors.registerSheet(SYSTEM_ID, ClockSheet, {
    types: ["clock"],
    makeDefault: true,
    label: "Disjunctus Clock",
  });

  foundry.documents.collections.Actors.registerSheet(SYSTEM_ID, FactionSheet, {
    types: ["faction"],
    makeDefault: true,
    label: "Disjunctus Faction",
  });

  foundry.documents.collections.Actors.registerSheet(SYSTEM_ID, ZoneSheet, {
    types: ["zone"],
    makeDefault: true,
    label: "Disjunctus Zone",
  });

  foundry.documents.collections.Actors.registerSheet(SYSTEM_ID, CrewSheet, {
    types: ["crew"],
    makeDefault: true,
    label: "Disjunctus Crew",
  });

  foundry.documents.collections.Items.registerSheet(SYSTEM_ID, GearSheet, {
    types: ["gear"],
    makeDefault: true,
    label: "Disjunctus Gear",
  });

  foundry.documents.collections.Items.registerSheet(SYSTEM_ID, SkillSheet, {
    types: ["skill"],
    makeDefault: true,
    label: "Disjunctus Skill",
  });

  foundry.documents.collections.Items.registerSheet(SYSTEM_ID, AbilitySheet, {
    types: ["ability"],
    makeDefault: true,
    label: "Disjunctus Ability",
  });

  foundry.documents.collections.Items.registerSheet(SYSTEM_ID, HeritageSheet, {
    types: ["heritage"],
    makeDefault: true,
    label: "Disjunctus Heritage",
  });

  foundry.documents.collections.Items.registerSheet(SYSTEM_ID, ClassSheet, {
    types: ["class"],
    makeDefault: true,
    label: "Disjunctus Class",
  });

  foundry.documents.collections.Items.registerSheet(SYSTEM_ID, UpgradeSheet, {
    types: ["upgrade"],
    makeDefault: true,
    label: "Disjunctus Upgrade",
  });
});

/**
 * Enforce sidebar tab order after all modules/systems register during `init`.
 */
Hooks.once("setup", () => {
  reorderSidebarTabs();
});

/**
 * Expose system utilities and run one-time active-GM linked-token migration once Foundry is ready.
 */
Hooks.once("ready", () => {
  void syncFontsFromSettings();
  for (const actor of game.actors.contents) {
    if (actor.type === "character" || actor.type === "crew") {
      const list = (actor.system as { pendingEvents?: unknown }).pendingEvents;
      lastPendingEventCounts.set(actor.uuid, Array.isArray(list) ? list.length : 0);
    }
  }
  game.disjunctus = {
    importVaultData,
    exportVaultData,
    deleteEverything,
    runMigrations: runSystemMigrations,
    syncLinkedTokens: ensureLinkedActorTokens,
    syncAllTokens: syncAllActorTokens,
    adjustSelectedClocks,
    toggleStatusCardTokens,
    openFontPicker,
    setFonts: (input) => setLiveFonts(input),
    FONT_OPTIONS: {
      presets: FONT_PRESETS,
      title: TITLE_FONT_OPTIONS,
      label: LABEL_FONT_OPTIONS,
      body: BODY_FONT_OPTIONS,
    },
    openGmPendingEvents: () => EventWindow.openForGm(),
    generateNpc: (opts) => generateAndCreateNpcActor(opts),
    openGenerateNpcDialog: (opts) => openGenerateNpcDialog(opts),
  };
  if (game.user?.isActiveGM === true) {
    void runSystemMigrations().then(() => ensureLinkedActorTokens().then(() => syncAllActorTokens()));
  }
});

function markDefaultDirectoryThumbnails(
  root: HTMLElement,
  resolveImg: (entryId: string, entryEl: HTMLElement) => string | null | undefined,
): void {
  root.querySelectorAll<HTMLElement>("li[data-entry-id]").forEach((entry) => {
    const id = entry.dataset.entryId ?? "";
    const imgPath =
      resolveImg(id, entry) ??
      entry.querySelector<HTMLImageElement>("img.thumbnail")?.getAttribute("src");
    if (isDefaultDocumentImage(imgPath)) {
      entry.classList.add("disjunctus-no-thumb");
    } else {
      entry.classList.remove("disjunctus-no-thumb");
    }
  });
}

/**
 * Hide `clock` Actors and `clocks`-tagged folders from the standard Actors sidebar directory,
 * and suppress default placeholder thumbnails across sidebar directories & compendiums.
 */
Hooks.on("renderActorDirectory", (app: unknown, html: unknown) => {
  if (app instanceof ClocksSidebarTab) return;
  if (!(html instanceof HTMLElement)) return;
  if (
    html.classList.contains("disjunctus-clocks-tab") ||
    html.id === "people" ||
    html.id === "factions" ||
    html.id === "zones"
  ) {
    return;
  }

  html.querySelectorAll<HTMLElement>("[data-entry-id]").forEach((entry) => {
    const id = entry.dataset.entryId;
    const actor = id ? game.actors.get(id) : undefined;
    if (actor?.type === "clock") {
      entry.remove();
    } else if (actor) {
      if (actor.type === "character" || actor.type === "npc") {
        entry.classList.add("disjunctus-character-entry");
      }
      if (isDefaultDocumentImage(actor.img)) {
        entry.classList.add("disjunctus-no-thumb");
      }
    }
  });

  html.querySelectorAll<HTMLElement>("li.folder[data-folder-id]").forEach((li) => {
    const id = li.dataset.folderId;
    const folder = id ? game.folders.contents.find((f) => f.id === id) : undefined;
    if (getFolderTabFlags(folder).tab === "clocks") {
      li.remove();
    }
  });
});

Hooks.on("renderItemDirectory", (_app: unknown, html: unknown) => {
  if (!(html instanceof HTMLElement)) return;
  markDefaultDirectoryThumbnails(html, (id) => game.items.get(id)?.img);
});

Hooks.on("renderCompendium", (app: unknown, html: unknown) => {
  if (!(html instanceof HTMLElement)) return;
  const pack = (app as { collection?: { index?: { get(id: string): { img?: string } | undefined } } })
    ?.collection;
  markDefaultDirectoryThumbnails(html, (id) => pack?.index?.get(id)?.img);
});

/**
 * Filter the Create Document dialog's `type` dropdown to only types allowed by the active tab/subtab.
 */
for (const hookName of ["renderDialogV2", "renderDialog"] as const) {
  Hooks.on(hookName, (app: unknown, html: unknown) => {
    const el = html instanceof HTMLElement ? html : (app as { element?: HTMLElement })?.element;
    if (!(el instanceof HTMLElement)) return;
    const typeSelect = el.querySelector<HTMLSelectElement>('select[name="type"]');
    if (!typeSelect) return;

    const optionValues = Array.from(typeSelect.options).map((o) => o.value);
    const isActorDialog =
      optionValues.includes("character") ||
      optionValues.includes("clock") ||
      optionValues.includes("faction") ||
      optionValues.includes("zone");
    const dialogDocType = isActorDialog ? "Actor" : "Item";

    const pending = getPendingDirectoryContext();
    let allowed: readonly string[] | undefined;

    if (pending && pending.documentType === dialogDocType) {
      allowed = pending.allowedTypes;
    } else {
      const activeTab = ui.sidebar?.activeTab ?? "";
      allowed = TAB_ALLOWED_TYPES[activeTab];
    }

    if (!allowed || allowed.length === 0) return;
    if (!optionValues.some((v) => allowed.includes(v))) return;

    Array.from(typeSelect.options).forEach((opt) => {
      if (!allowed.includes(opt.value)) {
        opt.remove();
      }
    });
    if (typeSelect.options.length > 0 && typeSelect.options[0]) {
      typeSelect.value = typeSelect.options[0].value;
    }
  });
}

/**
 * Tag newly created folders synchronously before save with `flags.disjunctus.{ tab, subtab }`
 * matching the tab/subtab from which Create Folder was clicked.
 */
Hooks.on("preCreateFolder", (folderDoc: unknown) => {
  const folder = folderDoc as Folder | undefined;
  if (!folder) return;
  const pending = consumePendingDirectoryContext();
  const activeTab = pending?.tabName ?? ui.sidebar?.activeTab;
  if (!activeTab || !(activeTab in TAB_ALLOWED_TYPES) || activeTab === "actors") return;
  const existing = getFolderTabFlags(folder);
  if (existing.tab) return;
  folder.updateSource({
    [`flags.${SYSTEM_ID}`]: {
      tab: activeTab,
      ...(pending?.subtabKey && pending.subtabKey !== "all" ? { subtab: pending.subtabKey } : {}),
    },
  });
});

/**
 * Default newly created top-level Abilities, Skills, and Upgrades based on the active
 * sidebar tab/subtab context (`theForce`, `crewAbilities`, or `upgrades`).
 */
Hooks.on("preCreateItem", (itemDoc: unknown) => {
  const item = itemDoc as Item | undefined;
  // Embedded items added on character/NPC sheets must not inherit sidebar tab context.
  if (!item || item.parent) return;
  const pending = consumePendingDirectoryContext();
  if (!pending) return;

  if (item.type === "ability") {
    if (pending.subtabKey === "crewAbilities" && item.system.crewAbility !== true) {
      item.updateSource({
        "system.crewAbility": true,
        "system.forcePower": false,
      });
    } else if (
      (pending.tabName === "theForce" || pending.subtabKey === "forcePowers") &&
      item.system.forcePower !== true
    ) {
      const currentCategory = typeof item.system.category === "string" ? item.system.category : "";
      item.updateSource({
        "system.forcePower": true,
        "system.crewAbility": false,
        "system.category": currentCategory || "Alter",
      });
    }
  } else if (
    item.type === "skill" &&
    (pending.tabName === "theForce" || pending.subtabKey === "minorPowers") &&
    item.system.forceSkill !== true
  ) {
    item.updateSource({ "system.forceSkill": true });
  } else if (item.type === "upgrade" && pending.tabName === "upgrades") {
    const targetScope = pending.subtabKey === "zone" ? "zone" : "ship";
    if (item.system.scope !== targetScope) {
      item.updateSource({
        "system.scope": targetScope,
        "system.upgradeType": targetScope === "zone" ? "general" : "upgrade",
      });
    }
  }
});

/**
 * Default new Actors' prototypeToken fields (linked tokens, Clock size & nameplate,
 * default 6×1 Status Card mode for PC/NPC/Faction/Zone tokens, and automatic disposition).
 */
Hooks.on("preCreateActor", (actorDoc: unknown) => {
  const actor = actorDoc as Actor | undefined;
  if (!actor) return;
  const desired = getDesiredTokenPatchForActor(actor);
  const protoUpdate: Record<string, unknown> = {
    "prototypeToken.disposition": desired.disposition,
  };
  if (desired.name !== undefined) protoUpdate["prototypeToken.name"] = desired.name;
  if (desired.actorLink !== undefined) protoUpdate["prototypeToken.actorLink"] = desired.actorLink;
  if (desired.displayName !== undefined) protoUpdate["prototypeToken.displayName"] = desired.displayName;
  if (desired.width !== undefined) protoUpdate["prototypeToken.width"] = desired.width;
  if (desired.height !== undefined) protoUpdate["prototypeToken.height"] = desired.height;
  const cardDefaults = getDefaultStatusCardCreatePatch(actor.type, actor.prototypeToken?.flags, true);
  if (cardDefaults) Object.assign(protoUpdate, cardDefaults);
  if (actor.type === "clock") {
    const protoDisj = (actor.prototypeToken?.flags as Record<string, unknown> | undefined)?.[SYSTEM_ID];
    const hasClockMode =
      typeof protoDisj === "object" &&
      protoDisj !== null &&
      "clockDisplayMode" in protoDisj;
    if (!hasClockMode) {
      protoUpdate[`prototypeToken.flags.${SYSTEM_ID}.clockDisplayMode`] = "under";
    }
  }
  actor.updateSource?.(protoUpdate);
});

/**
 * Enforce `actorLink`, synced linked-token `name`, Clock size & default label mode,
 * default Tabletop Status Card mode (unless explicitly toggled off), and automatic disposition.
 */
Hooks.on("preCreateToken", (tokenDoc: unknown) => {
  const token = tokenDoc as TokenDocument | undefined;
  const baseActor = token?.actorId ? game.actors.get(token.actorId) : undefined;
  if (!token || !baseActor) return;
  const desired = getDesiredTokenPatchForActor(baseActor, undefined, token);
  const tokenUpdate: Record<string, unknown> = {
    disposition: desired.disposition,
  };
  if (desired.name !== undefined) tokenUpdate.name = desired.name;
  if (desired.actorLink !== undefined) tokenUpdate.actorLink = desired.actorLink;
  if (desired.displayName !== undefined) tokenUpdate.displayName = desired.displayName;
  if (desired.width !== undefined) tokenUpdate.width = desired.width;
  if (desired.height !== undefined) tokenUpdate.height = desired.height;
  const cardDefaults = getDefaultStatusCardCreatePatch(baseActor.type, token.flags, false);
  if (cardDefaults) Object.assign(tokenUpdate, cardDefaults);
  if (baseActor.type === "clock") {
    const tokDisj = (token.flags as Record<string, unknown> | undefined)?.[SYSTEM_ID];
    const hasClockMode =
      typeof tokDisj === "object" &&
      tokDisj !== null &&
      "clockDisplayMode" in tokDisj;
    if (!hasClockMode) {
      tokenUpdate[`flags.${SYSTEM_ID}.clockDisplayMode`] = "under";
    }
  }
  token.updateSource(tokenUpdate);
});

/**
 * Suppress sliding/rotation animations on canvas token moves when configured.
 */
Hooks.on("preUpdateToken", (_doc: unknown, changed: unknown, options: unknown) => {
  if (!getWorldBooleanSetting("disableTokenAnimationsAndRuler")) return;
  if (typeof changed !== "object" || changed === null) return;
  const diff = changed as Record<string, unknown>;
  if ("x" in diff || "y" in diff || "rotation" in diff || "elevation" in diff) {
    if (typeof options === "object" && options !== null) {
      (options as Record<string, unknown>).animate = false;
    }
  }
});

/**
 * Bidirectional sync: renaming a linked placed Token updates its base Actor sheet & prototypeToken.
 */
Hooks.on("updateToken", (doc: unknown, changed: unknown) => {
  const token = doc as TokenDocument | undefined;
  if (!token || token.actorLink !== true || !token.actorId) return;
  if (typeof changed !== "object" || changed === null || !("name" in changed)) return;
  const nextName = typeof token.name === "string" ? token.name.trim() : "";
  if (!nextName) return;
  const baseActor = game.actors.get(token.actorId);
  if (!baseActor || baseActor.name === nextName) return;
  if (game.user?.isActiveGM === true || baseActor.isOwner) {
    void baseActor.update({
      name: nextName,
      "prototypeToken.name": nextName,
    });
  }
});

function refreshActorSidebars(actor: Actor): void {
  if (actor.type === "clock") {
    ClocksSidebarTab.refreshAll();
  } else {
    refreshAllDirectories();
  }
}

function rerenderSheetsDependingOnActor(actor: Actor): void {
  rerenderOpenSheets((app) => {
    if (app instanceof CharacterSheet) {
      const charSys = getCharacterSystem(app.actor);
      if (actor.type === "clock") {
        return charSys.clocks.some((c) => matchesActorRef(c, actor));
      }
      if (actor.type === "npc") {
        const npcSys = getNpcSystem(actor);
        return (
          npcSys.isTutor ||
          npcSys.isMerchant ||
          npcSys.isMedic ||
          charSys.contacts.some((c) => matchesActorRef(c.actorUuid, actor)) ||
          charSys.vicePurveyors.some((u) => matchesActorRef(u, actor))
        );
      }
      if (actor.type === "zone") {
        const crew = charSys.crewUuid ? game.actors.get(charSys.crewUuid.replace(/^Actor\./, "")) : undefined;
        return crew?.type === "crew" && getCrewSystem(crew).zones.some((z) => matchesActorRef(z, actor));
      }
      if (actor.type === "crew") {
        return matchesActorRef(charSys.crewUuid, actor);
      }
      return false;
    }

    if (app instanceof ContactSheet) {
      if (actor.type === "character") return true;
      const npcSys = getNpcSystem(app.actor);
      if (actor.type === "clock") {
        return npcSys.clocks.some((c) => matchesActorRef(c, actor));
      }
      if (actor.type === "faction") {
        return matchesActorRef(npcSys.factionUuid, actor);
      }
      return false;
    }

    if (app instanceof FactionSheet) {
      if (actor.type === "npc") return true;
      if (actor.type === "faction") return actor.uuid !== app.actor.uuid;
      const fSys = getFactionSystem(app.actor);
      if (actor.type === "crew") {
        return fSys.relations.some((r) => matchesActorRef(r.actorUuid, actor));
      }
      if (actor.type === "clock") {
        return fSys.clocks.some((c) => matchesActorRef(c, actor));
      }
      return false;
    }

    if (app instanceof ZoneSheet) {
      if (actor.type === "crew") return true;
      const zSys = getZoneSystem(app.actor);
      if (actor.type === "faction") {
        return zSys.factions.some((f) => matchesActorRef(f, actor));
      }
      if (actor.type === "npc") {
        return (
          matchesActorRef(zSys.pointOfContactUuid, actor) ||
          zSys.npcs.some((n) => matchesActorRef(n.actorUuid, actor)) ||
          zSys.tutors.some((t) => matchesActorRef(t.actorUuid, actor)) ||
          zSys.merchants.some((m) => matchesActorRef(m.actorUuid, actor))
        );
      }
      if (actor.type === "clock") {
        return zSys.clocks.some((c) => matchesActorRef(c, actor));
      }
      return false;
    }

    if (app instanceof CrewSheet) {
      if (actor.type === "character" || actor.type === "npc") return true;
      const crewSys = getCrewSystem(app.actor);
      if (actor.type === "clock") {
        if (getClockSystem(actor).category === "supply") return true;
        return crewSys.clocks.some((c) => matchesActorRef(c, actor));
      }
      if (actor.type === "zone") {
        return crewSys.zones.some((z) => matchesActorRef(z, actor));
      }
      if (actor.type === "faction") {
        return crewSys.relations.some((r) => matchesActorRef(r.actorUuid, actor));
      }
      return false;
    }

    return false;
  });
}

function maybeUnlockForceSensitive(itemDoc: unknown, userId: unknown): void {
  if (userId !== game.user?.id) return;
  const item = itemDoc as Item | undefined;
  const parent = item?.parent;
  if (
    item &&
    parent?.type === "character" &&
    !getCharacterSystem(parent).forceSensitive &&
    isForceUnlockingItem(item)
  ) {
    void parent.update({ "system.forceSensitive": true });
  }
}

function refreshAllSidebarTabs(): void {
  ClocksSidebarTab.refreshAll();
  refreshAllDirectories();
}

function rerenderSheetsDependingOnItem(itemDoc: unknown): void {
  const item = itemDoc as Item | undefined;
  const parent = item?.parent;
  if (!parent) return;
  if (parent.type === "zone" || parent.type === "character") {
    rerenderOpenSheets((app) => app instanceof CrewSheet);
  } else if (parent.type === "crew") {
    rerenderOpenSheets((app) => {
      if (app instanceof CharacterSheet && matchesActorRef(getCharacterSystem(app.actor).crewUuid, parent)) {
        (app.actor as unknown as { prepareDerivedData?: () => void }).prepareDerivedData?.();
        return true;
      }
      return false;
    });
  } else if (parent.type === "npc") {
    MerchantShopWindow.refreshForMerchant(parent.uuid);
    rerenderOpenSheets((app) => app instanceof ZoneSheet || app instanceof CrewSheet);
  } else if (parent.type === "clock") {
    rerenderOpenSheets((app) => {
      if (app instanceof CharacterSheet && getCharacterSystem(app.actor).clocks.some((c) => matchesActorRef(c, parent))) {
        (app.actor as unknown as { prepareDerivedData?: () => void }).prepareDerivedData?.();
        return true;
      }
      if (app instanceof CrewSheet) {
        return true;
      }
      return false;
    });
  }
}

/**
 * Seed universal starting gear on new Crews, refresh sidebars, and sync dependent sheets.
 */
Hooks.on("createActor", (doc: unknown, _options: unknown, userId: unknown) => {
  const actor = doc as Actor | undefined;
  if (!actor) return;

  if (actor.type === "crew" && userId === game.user?.id && actor.items.contents.length === 0) {
    const universalGear = game.items
      .filter((i) => i.type === "gear" && getGearSystem(i).rarity === "universal")
      .map((i) => {
        const obj = i.toObject() as Record<string, unknown>;
        const rawSys =
          typeof obj.system === "object" && obj.system !== null
            ? (obj.system as Record<string, unknown>)
            : {};
        return { ...obj, system: { ...rawSys, carried: false } };
      });
    if (universalGear.length > 0) {
      void actor.createEmbeddedDocuments("Item", universalGear);
    }
  }

  refreshActorSidebars(actor);
  rerenderSheetsDependingOnActor(actor);
});

const lastPendingEventCounts = new Map<string, number>();

/**
 * Refresh sidebars and dependent sheets when an Actor updates.
 * Auto-opens `EventWindow` for owning players when new `pendingEvents` arrive.
 * Note: Foundry `updateActor` passes 4 arguments `(doc, changed, options, userId)`.
 */
Hooks.on("updateActor", (doc: unknown, changed: unknown, _options: unknown, _userId: unknown) => {
  const actor = doc as Actor | undefined;
  if (!actor) return;
  if (actor.type === "clock") {
    ClocksSidebarTab.refreshAll();
    refreshClockTokenGraphics(actor.id);
    if (getClockSystem(actor).category === "supply") {
      refreshStatusCardTokensByType(["character", "npc"]);
    }
    if (game.user?.isActiveGM === true) {
      void syncActorTokenMetadata(actor);
    }
  } else {
    if (supportsStatusCard(actor.type)) {
      refreshStatusCardTokenGraphics(actor.id);
    }
    if (actor.type === "crew") {
      refreshStatusCardTokensByType(["character", "npc", "zone", "faction"]);
    } else if (actor.type === "zone") {
      refreshStatusCardTokensByType(["character", "npc", "crew"]);
    } else if (actor.type === "character") {
      refreshStatusCardTokensByType(["npc"]);
    }
    if (shouldRefreshDirectoriesOnUpdate(actor, changed)) {
      refreshAllDirectories();
    }
  }
  rerenderSheetsDependingOnActor(actor);

  if (actor.type === "character") {
    MerchantShopWindow.refreshAll();
  } else if (actor.type === "npc") {
    MerchantShopWindow.refreshForMerchant(actor.uuid);
  }

  const changedSys =
    typeof changed === "object" && changed !== null && "system" in changed
      ? (changed as { system?: unknown }).system
      : undefined;
  const sysObj =
    typeof changedSys === "object" && changedSys !== null
      ? (changedSys as Record<string, unknown>)
      : undefined;
  const changedObj =
    typeof changed === "object" && changed !== null
      ? (changed as Record<string, unknown>)
      : undefined;

  if ((actor.type === "character" || actor.type === "crew") && sysObj && "contacts" in sysObj) {
    refreshStatusCardTokensByType(["npc"]);
  }
  if (actor.type === "crew" || actor.type === "faction") {
    if (sysObj && "relations" in sysObj) {
      refreshStatusCardTokensByType(["faction"]);
    }
    if (actor.type === "faction" && changedObj && ("name" in changedObj || "parentUuid" in (sysObj ?? {}))) {
      refreshStatusCardTokensByType(["npc", "faction"]);
    }
  }

  if (
    game.user?.isActiveGM === true &&
    ((changedObj && "name" in changedObj && shouldEnforceActorLink(actor.type)) ||
      (sysObj &&
        (actor.type === "character" ||
          actor.type === "crew" ||
          actor.type === "faction" ||
          actor.type === "npc") &&
        ("contacts" in sysObj || "relations" in sysObj || "npcs" in sysObj || "factionUuid" in sysObj)))
  ) {
    if (changedObj && "name" in changedObj && shouldEnforceActorLink(actor.type)) {
      void syncActorTokenMetadata(actor);
    } else {
      void syncAllActorTokens();
    }
  }

  if (actor.type === "character" || actor.type === "crew") {
    const rawList = (actor.system as { pendingEvents?: unknown }).pendingEvents;
    const events = normalizePendingEvents(rawList);
    const count = events.length;
    const prevCount = lastPendingEventCounts.get(actor.uuid) ?? 0;
    lastPendingEventCounts.set(actor.uuid, count);

    const touchedPending =
      typeof changedSys === "object" && changedSys !== null && "pendingEvents" in changedSys;
    if (touchedPending && count > prevCount) {
      const newest = events[count - 1];
      if (shouldAutoOpenActorEvent(game.user?.isGM === true, actor.isOwner, newest)) {
        void EventWindow.openForActor(actor as DisjunctusActor, newest?.id);
      } else {
        EventWindow.refreshIfOpen(actor as DisjunctusActor);
      }
    } else if (touchedPending) {
      EventWindow.refreshIfOpen(actor as DisjunctusActor);
    }
  }
});

/**
 * Refresh sidebars and perform single-client active-GM orphan unlinking when an Actor is deleted.
 */
Hooks.on("deleteActor", (doc: unknown, _options: unknown, _userId: unknown) => {
  const actor = doc as Actor | undefined;
  if (!actor) return;

  refreshActorSidebars(actor);
  rerenderSheetsDependingOnActor(actor);

  if (actor.type === "character") {
    MerchantShopWindow.refreshAll();
  } else if (actor.type === "npc") {
    MerchantShopWindow.refreshForMerchant(actor.uuid);
  }

  if (game.user?.isActiveGM !== true) return;

  if (actor.type === "npc") {
    for (const owner of game.actors.filter(
      (a) => a.type === "character" || a.type === "crew",
    ) as DisjunctusActor[]) {
      void owner.unlinkContact(actor.uuid);
      if (owner.type === "character") {
        const vp = getCharacterSystem(owner).vicePurveyors;
        const nextVp = vp.filter((u) => !matchesActorRef(u, actor));
        if (nextVp.length !== vp.length) {
          void owner.update({ "system.vicePurveyors": nextVp });
        }
      }
    }
    for (const zone of game.actors.filter((a) => a.type === "zone")) {
      const zSys = getZoneSystem(zone);
      const nextNpcs = removeZoneNpc(zSys.npcs, actor);
      const nextTutors = removeZoneTutor(zSys.tutors, actor);
      const nextMerchants = removeZoneMerchant(zSys.merchants, actor);
      const nextMedics = removeZoneMedic(zSys.medics, actor);
      const clearPoc = matchesActorRef(zSys.pointOfContactUuid, actor);
      if (
        clearPoc ||
        nextNpcs.length !== zSys.npcs.length ||
        nextTutors.length !== zSys.tutors.length ||
        nextMerchants.length !== zSys.merchants.length ||
        nextMedics.length !== zSys.medics.length
      ) {
        void zone.update({
          "system.npcs": nextNpcs,
          "system.tutors": nextTutors,
          "system.merchants": nextMerchants,
          "system.medics": nextMedics,
          ...(clearPoc ? { "system.pointOfContactUuid": "" } : {}),
        });
      }
    }
    for (const clk of game.actors.filter((a) => a.type === "clock")) {
      const supplyNpcs = getClockSystem(clk).supplyNpcs;
      const nextSupplyNpcs = supplyNpcs.filter((u) => !matchesActorRef(u, actor));
      if (nextSupplyNpcs.length !== supplyNpcs.length) {
        void clk.update({ "system.supplyNpcs": nextSupplyNpcs });
      }
    }
  } else if (actor.type === "clock") {
    for (const owner of game.actors.filter((a) =>
      ["character", "npc", "faction", "zone", "crew"].includes(a.type),
    ) as DisjunctusActor[]) {
      void owner.unlinkClock(actor.uuid);
    }
  } else if (actor.type === "faction") {
    for (const otherFaction of game.actors.filter((a) => a.type === "faction")) {
      if (matchesActorRef(getFactionSystem(otherFaction).parentUuid, actor)) {
        void otherFaction.update({ "system.parentUuid": "" });
      }
    }
    for (const npc of game.actors.filter(
      (a) => a.type === "npc" && matchesActorRef(getNpcSystem(a).factionUuid, actor),
    )) {
      void unlinkNpcFromFaction(npc);
    }
    for (const zone of game.actors.filter((a) => a.type === "zone")) {
      const existing = getZoneSystem(zone).factions;
      const next = existing.filter((u) => !matchesActorRef(u, actor));
      if (next.length !== existing.length) {
        void zone.update({ "system.factions": next });
      }
    }
    for (const partner of game.actors.filter((a) => a.type === "faction" || a.type === "crew")) {
      const rels =
        partner.type === "faction"
          ? getFactionSystem(partner).relations
          : getCrewSystem(partner).relations;
      const res = removeFactionRelation(rels, actor);
      if (res.changed) {
        void partner.update({ "system.relations": res.relations });
      }
    }
  } else if (actor.type === "zone") {
    for (const crew of game.actors.filter((a) => a.type === "crew")) {
      void unlinkZoneFromCrew(crew, actor.uuid);
    }
  } else if (actor.type === "crew") {
    for (const pc of game.actors.filter(
      (a) => a.type === "character" && matchesActorRef(getCharacterSystem(a).crewUuid, actor),
    )) {
      void pc.update({ "system.crewUuid": "" });
    }
    for (const partner of game.actors.filter((a) => a.type === "faction" || a.type === "crew")) {
      const rels =
        partner.type === "faction"
          ? getFactionSystem(partner).relations
          : getCrewSystem(partner).relations;
      const res = removeFactionRelation(rels, actor);
      if (res.changed) {
        void partner.update({ "system.relations": res.relations });
      }
    }
  }
  if (actor.type === "character" || actor.type === "crew" || actor.type === "faction") {
    void syncAllActorTokens();
  }
});

Hooks.on("createItem", (doc: unknown, _options: unknown, userId: unknown) => {
  maybeUnlockForceSensitive(doc, userId);
  rerenderSheetsDependingOnItem(doc);
  refreshAllSidebarTabs();
  const item = doc as Item | undefined;
  if (item?.type === "gear" && (item.parent?.type === "character" || item.parent?.type === "crew" || item.parent?.type === "clock")) {
    refreshStatusCardTokensByType(["character"]);
  }
});

/**
 * Note: Foundry `updateItem` passes 4 arguments `(doc, changed, options, userId)`.
 */
Hooks.on("updateItem", (doc: unknown, changed: unknown, _options: unknown, userId: unknown) => {
  maybeUnlockForceSensitive(doc, userId);
  rerenderSheetsDependingOnItem(doc);
  const item = doc as Item | undefined;
  if (item && shouldRefreshDirectoriesOnUpdate(item, changed)) {
    refreshAllDirectories();
  }
  if (item?.type === "gear" && (item.parent?.type === "character" || item.parent?.type === "crew" || item.parent?.type === "clock")) {
    refreshStatusCardTokensByType(["character"]);
  }
});

Hooks.on("deleteItem", (doc: unknown) => {
  rerenderSheetsDependingOnItem(doc);
  refreshAllSidebarTabs();
  const item = doc as Item | undefined;
  if (item?.type === "gear" && (item.parent?.type === "character" || item.parent?.type === "crew" || item.parent?.type === "clock")) {
    refreshStatusCardTokensByType(["character"]);
  }
});

/**
 * Flip `.gm-offline` controls live on open Actor sheets when a GM connects or disconnects.
 */
Hooks.on("userConnected", () => {
  rerenderOpenSheets((app) => app instanceof BaseDisjunctusActorSheet);
});

for (const hookName of ["createFolder", "updateFolder", "deleteFolder"] as const) {
  Hooks.on(hookName, () => {
    ClocksSidebarTab.refreshAll();
    refreshAllDirectories();
  });
}

/**
 * Inject grouped section headings into Foundry's System Settings window for Disjunctus.
 */
Hooks.on("renderSettingsConfig", (_app: unknown, html: unknown) => {
  const el = html instanceof HTMLElement ? html : (html as [HTMLElement] | undefined)?.[0];
  if (!(el instanceof HTMLElement)) return;
  if (el.querySelector(".disjunctus-settings-heading")) return;

  const sections: ReadonlyArray<{ readonly inputName: string; readonly title: string }> = [
    { inputName: `${SYSTEM_ID}.defaultClockFolder`, title: "Folders & Permissions" },
    { inputName: `${SYSTEM_ID}.xpPerLevel`, title: "Progression" },
    { inputName: `${SYSTEM_ID}.log.stress`, title: "Chat Change Log" },
  ];

  for (const section of sections) {
    const group = el.querySelector(`[name="${section.inputName}"]`)?.closest(".form-group");
    if (!group) continue;
    const heading = document.createElement("h4");
    heading.className = "disjunctus-settings-heading";
    heading.textContent = section.title;
    group.before(heading);
  }
});

/**
 * Prompt to undo active entries when a change-log ChatMessage is deleted.
 */
Hooks.on("preDeleteChatMessage", (message: unknown) => {
  const msg = message as ChatMessageDocument | undefined;
  if (msg) {
    void handleDeleteChangeLogMessage(msg);
  }
});

/**
 * Wire interactive chat card buttons (Temptation Trauma, Push Stress, and Change Log Undo/Redo).
 */
Hooks.on("renderChatMessageHTML", (message: unknown, html: unknown) => {
  if (!(html instanceof HTMLElement)) return;
  const msg = message as ChatMessageDocument | undefined;
  if (msg) {
    wireChangeLogMessage(msg, html);
    const speakerActorId = msg.speaker?.actor;
    const speakerActor = speakerActorId ? game.actors.get(speakerActorId) : undefined;
    if (
      speakerActor?.type === "character" ||
      speakerActor?.type === "npc" ||
      html.querySelector(".disjunctus-chat-card") !== null
    ) {
      html.querySelector(".message-sender")?.classList.add("disjunctus-speaker-upper");
    }
  }

  const traumaBtn = html.querySelector<HTMLButtonElement>('[data-action="exit-temptation-trauma"]');
  if (traumaBtn) {
    traumaBtn.addEventListener("click", async () => {
      const uuid = traumaBtn.dataset.actorUuid;
      if (!uuid) return;
      const actor = (await fromUuid(uuid)) as DisjunctusActor | null;
      if (actor?.isOwner) {
        traumaBtn.disabled = true;
        await triggerBreakTemptationEvent(actor);
      }
    });
  }

  const pushBtn = html.querySelector<HTMLButtonElement>('[data-action="apply-push-stress"]');
  if (pushBtn) {
    pushBtn.addEventListener("click", async () => {
      const uuid = pushBtn.dataset.actorUuid;
      const stressCost = Number(pushBtn.dataset.stress ?? 0);
      if (!uuid || !stressCost) return;
      const actor = (await fromUuid(uuid)) as DisjunctusActor | null;
      if (actor?.isOwner) {
        await actor.adjustStress(stressCost);
        pushBtn.disabled = true;
      }
    });
  }

  const desperateXpBtn = html.querySelector<HTMLButtonElement>('[data-action="grant-desperate-xp"]');
  if (desperateXpBtn) {
    const sysFlags = getDisjunctusChatFlags(msg);
    if (sysFlags.desperateXpClaimed) {
      desperateXpBtn.disabled = true;
      desperateXpBtn.textContent = "Desperate XP Granted";
    }
    desperateXpBtn.addEventListener("click", async () => {
      if (desperateXpBtn.disabled) return;
      const uuid = desperateXpBtn.dataset.actorUuid;
      if (!uuid) return;
      const actor = (await fromUuid(uuid)) as DisjunctusActor | null;
      if (!actor?.isOwner) return;
      const currentFlags = getDisjunctusChatFlags(msg);
      if (currentFlags.desperateXpClaimed) {
        desperateXpBtn.disabled = true;
        desperateXpBtn.textContent = "Desperate XP Granted";
        return;
      }
      const currentXp = getAdvancementSystem(actor).xp;
      const nextXp = currentXp + 1;
      desperateXpBtn.disabled = true;
      await actor.updateLogged(
        "xp",
        `Desperate Roll +1 XP (${currentXp} → ${nextXp})`,
        "system.levelUp.xp",
        nextXp,
      );
      desperateXpBtn.textContent = "Desperate XP Granted";
      if (msg) {
        try {
          await msg.update({ [`flags.${SYSTEM_ID}.desperateXpClaimed`]: true });
        } catch (err) {
          console.warn("Disjunctus | Could not persist desperateXpClaimed flag:", err);
        }
      }
    });
  }

  const critEdgeBtn = html.querySelector<HTMLButtonElement>('[data-action="grant-crit-edge"]');
  if (critEdgeBtn) {
    const sysFlags = getDisjunctusChatFlags(msg);
    if (sysFlags.critEdgeClaimed) {
      critEdgeBtn.disabled = true;
      critEdgeBtn.textContent = "Crit Edge Granted";
    }
    critEdgeBtn.addEventListener("click", async () => {
      if (critEdgeBtn.disabled) return;
      const uuid = critEdgeBtn.dataset.actorUuid;
      if (!uuid) return;
      const actor = (await fromUuid(uuid)) as DisjunctusActor | null;
      if (!actor?.isOwner) return;
      const currentFlags = getDisjunctusChatFlags(msg);
      if (currentFlags.critEdgeClaimed) {
        critEdgeBtn.disabled = true;
        critEdgeBtn.textContent = "Crit Edge Granted";
        return;
      }
      const currentEdge = getCharacterSystem(actor).edge.value;
      const nextEdge = currentEdge + 1;
      critEdgeBtn.disabled = true;
      await actor.updateLogged(
        "edge",
        `Critical Success +1 Edge (${currentEdge} → ${nextEdge})`,
        "system.edge.value",
        nextEdge,
      );
      critEdgeBtn.textContent = "Crit Edge Granted";
      if (msg) {
        try {
          await msg.update({ [`flags.${SYSTEM_ID}.critEdgeClaimed`]: true });
        } catch (err) {
          console.warn("Disjunctus | Could not persist critEdgeClaimed flag:", err);
        }
      }
    });
  }

  const darkCallsBtn = html.querySelector<HTMLButtonElement>('[data-action="apply-dark-calls"]');
  if (darkCallsBtn) {
    const sysFlags = getDisjunctusChatFlags(msg);
    if (game.user?.isGM !== true) {
      darkCallsBtn.hidden = true;
    } else if (sysFlags.darkCallsApplied) {
      darkCallsBtn.disabled = true;
      darkCallsBtn.textContent = "Applied to Crew";
    }
    darkCallsBtn.addEventListener("click", async () => {
      if (darkCallsBtn.disabled || game.user?.isGM !== true) return;
      const crewUuid = darkCallsBtn.dataset.crewUuid;
      if (!crewUuid) return;
      const currentFlags = getDisjunctusChatFlags(msg);
      if (currentFlags.darkCallsApplied) {
        darkCallsBtn.disabled = true;
        darkCallsBtn.textContent = "Applied to Crew";
        return;
      }
      const crewDoc = (await fromUuid(crewUuid)) as DisjunctusActor | null;
      if (!crewDoc || crewDoc.type !== "crew") return;
      const pcMembers = game.actors.contents.filter(
        (a) => a.type === "character" && matchesActorRef(getCharacterSystem(a).crewUuid, crewDoc),
      ) as DisjunctusActor[];
      if (pcMembers.length === 0) {
        ui.notifications.warn("No PC members linked to this Crew.");
        return;
      }
      const updates = computeDarkCallsToYouUpdates(
        pcMembers.map((pc) => {
          const pcSys = getCharacterSystem(pc);
          return {
            uuid: pc.uuid,
            name: pc.name,
            stress: pcSys.stress.value,
            maxStress: pcSys.stress.max,
            tempted: pcSys.tempted,
            actualized: pcSys.actualized,
          };
        }),
      );
      darkCallsBtn.disabled = true;
      for (let i = 0; i < pcMembers.length; i += 1) {
        const pc = pcMembers[i]!;
        const upd = updates[i]!;
        const pcSys = getCharacterSystem(pc);
        await pc.updateLogged(
          "stress",
          `The Dark Calls to You — ${upd.summary}`,
          "system.stress.value",
          upd.nextStress,
        );
        if (pcSys.tempted !== upd.nextTempted) {
          await pc.updateLogged(
            "stress",
            `The Dark Calls to You — ${upd.name}: ${upd.nextTempted ? "Entered Temptation" : "Cleared Temptation"}`,
            "system.tempted",
            upd.nextTempted,
          );
        }
      }
      darkCallsBtn.textContent = "Applied to Crew";
      if (msg) {
        try {
          await msg.update({ [`flags.${SYSTEM_ID}.darkCallsApplied`]: true });
        } catch (err) {
          console.warn("Disjunctus | Could not persist darkCallsApplied flag:", err);
        }
      }
    });
  }

  const sentRollBtn = html.querySelector<HTMLButtonElement>('[data-action="open-sent-roll"]');
  if (sentRollBtn) {
    sentRollBtn.addEventListener("click", async () => {
      const sentRoll = getDisjunctusChatFlags(msg).sentRoll;
      if (!sentRoll?.actorUuid) return;
      const actor = (await fromUuid(sentRoll.actorUuid)) as DisjunctusActor | null;
      if (!actor || actor.type !== "character") return;
      if (sentRoll.kind === "useForce") {
        const cfg = normalizeUseForceDialogConfig(sentRoll.config);
        await openUseTheForceDialog(actor, cfg.tab, cfg);
      } else {
        const cfg = normalizeRollDialogConfig(sentRoll.config);
        await openRollDialog(actor, cfg.tab, cfg.selectedStat, cfg);
      }
    });
  }

  const acceptInvokeBtn = html.querySelector<HTMLButtonElement>('[data-action="accept-invoke-prompt"]');
  const toughOutInvokeBtn = html.querySelector<HTMLButtonElement>(
    '[data-action="tough-out-invoke-prompt"]',
  );
  if (acceptInvokeBtn || toughOutInvokeBtn) {
    const promptFlag = getDisjunctusChatFlags(msg).invokePrompt;
    const lockInvokeButtons = (resolution: "accepted" | "toughedOut"): void => {
      if (acceptInvokeBtn) {
        acceptInvokeBtn.disabled = true;
        if (resolution === "accepted") acceptInvokeBtn.textContent = "Accepted (+1 XP)";
      }
      if (toughOutInvokeBtn) {
        toughOutInvokeBtn.disabled = true;
        if (resolution === "toughedOut") toughOutInvokeBtn.textContent = "Toughed Out";
      }
    };
    const persistInvokeResolution = async (
      resolution: "accepted" | "toughedOut",
    ): Promise<void> => {
      if (!msg || !promptFlag) return;
      const canDirectUpdate =
        game.user?.isGM === true || msg.author?.id === game.user?.id;
      if (canDirectUpdate) {
        try {
          await msg.update({
            [`flags.${SYSTEM_ID}.invokePrompt`]: {
              ...promptFlag,
              resolved: true,
              resolution,
            },
          });
          return;
        } catch (err) {
          console.warn("Disjunctus | Could not directly update invokePrompt flag:", err);
        }
      }
      await dispatchGmQuery(RESOLVE_INVOKE_PROMPT_QUERY, {
        messageId: msg.id,
        resolution,
      });
    };

    if (promptFlag?.resolved && promptFlag.resolution) {
      lockInvokeButtons(promptFlag.resolution);
    }

    const handleInvokeChoice = async (resolution: "accepted" | "toughedOut"): Promise<void> => {
      if (!promptFlag?.actorUuid || promptFlag.resolved) return;
      const actor = (await fromUuid(promptFlag.actorUuid)) as DisjunctusActor | null;
      if (!actor?.isOwner || actor.type !== "character") return;

      lockInvokeButtons(resolution);

      if (resolution === "accepted") {
        const currentXp = getAdvancementSystem(actor).xp;
        const nextXp = currentXp + 1;
        const reasonSuffix = promptFlag.reason ? `: ${escapeHtml(promptFlag.reason)}` : "";
        await actor.updateLogged(
          "xp",
          `Invoked ${promptFlag.kind} (${escapeHtml(promptFlag.label)})${reasonSuffix} (+1 XP: ${currentXp} → ${nextXp})`,
          "system.levelUp.xp",
          nextXp,
        );
        await ChatMessage.create({
          speaker: ChatMessage.getSpeaker({ actor }),
          content: `
            <div class="disjunctus-chat-card">
              <h3>${escapeHtml(promptFlag.kind)} Invoked — ${escapeHtml(promptFlag.label)}</h3>
              ${promptFlag.reason ? `<p>${escapeHtml(promptFlag.reason)}</p>` : ""}
              <p class="disjunctus-outcome"><strong>${escapeHtml(actor.name)}</strong> accepted the invoke and gained <strong>+1 XP</strong>.</p>
            </div>
          `,
        });
      } else {
        if (promptFlag.kind === "Harm") {
          const entries = getCharacterSystem(actor).harm.entries;
          let targetIdx =
            typeof promptFlag.harmIndex === "number" && promptFlag.harmIndex >= 0
              ? promptFlag.harmIndex
              : -1;
          if (
            targetIdx < 0 ||
            targetIdx >= entries.length ||
            `L${entries[targetIdx]?.level} ${entries[targetIdx]?.label}` !== promptFlag.label
          ) {
            targetIdx = entries.findIndex(
              (e) => `L${e.level} ${e.label}` === promptFlag.label,
            );
          }
          if (targetIdx >= 0) {
            const nextEntries = entries.map((e, i) =>
              i === targetIdx ? { ...e, toughedOut: true } : e,
            );
            await actor.updateLogged(
              "harm",
              `Toughed Out Harm (${escapeHtml(promptFlag.label)})`,
              "system.harm.entries",
              nextEntries,
            );
          }
        }
        await ChatMessage.create({
          speaker: ChatMessage.getSpeaker({ actor }),
          content: `
            <div class="disjunctus-chat-card">
              <h3>${escapeHtml(promptFlag.kind)} Toughed Out — ${escapeHtml(promptFlag.label)}</h3>
              ${promptFlag.reason ? `<p>${escapeHtml(promptFlag.reason)}</p>` : ""}
              <p class="disjunctus-outcome"><strong>${escapeHtml(actor.name)}</strong> toughed out ${escapeHtml(promptFlag.kind)} (<strong>${escapeHtml(promptFlag.label)}</strong>).</p>
            </div>
          `,
        });
      }

      await persistInvokeResolution(resolution);
    };

    acceptInvokeBtn?.addEventListener("click", () => void handleInvokeChoice("accepted"));
    toughOutInvokeBtn?.addEventListener("click", () => void handleInvokeChoice("toughedOut"));
  }

  const supplyTickBtn = html.querySelector<HTMLButtonElement>('[data-action="tick-supply-clock"]');
  if (supplyTickBtn) {
    const supplyFlag = getDisjunctusChatFlags(msg).supplyTickPrompt;
    if (supplyFlag?.ticked) {
      supplyTickBtn.disabled = true;
      supplyTickBtn.textContent = "Ticked (+1)";
    }
    supplyTickBtn.addEventListener("click", async () => {
      if (supplyTickBtn.disabled) return;
      const clockUuid = supplyFlag?.clockUuid || supplyTickBtn.dataset.clockUuid;
      if (!clockUuid) return;
      const clockDoc = await fromUuid(clockUuid);
      if (!clockDoc || !("items" in clockDoc) || clockDoc.type !== "clock") return;
      supplyTickBtn.disabled = true;
      const ok = await requestAdvanceClock(clockDoc, 1);
      if (!ok) {
        supplyTickBtn.disabled = false;
        return;
      }
      supplyTickBtn.textContent = "Ticked (+1)";
      if (msg && (game.user?.isGM === true || msg.author?.id === game.user?.id)) {
        try {
          await msg.update({
            [`flags.${SYSTEM_ID}.supplyTickPrompt`]: { clockUuid, ticked: true },
          });
        } catch (err) {
          console.warn("Disjunctus | Could not persist supplyTickPrompt flag:", err);
        }
      }
    });
  }
});
