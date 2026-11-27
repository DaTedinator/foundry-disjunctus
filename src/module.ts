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
import { registerGmQueries } from "./documents/gm-queries.js";
import {
  unlinkNpcFromFaction,
  unlinkZoneFromCrew,
} from "./documents/relationships.js";
import { DisjunctusItem } from "./documents/item.js";
import { deleteEverything, importVaultData } from "./import/vault-importer.js";
import { handleDeleteChangeLogMessage, wireChangeLogMessage } from "./logging/change-log.js";
import { registerSystemSettings } from "./logging/settings.js";
import { shouldEnforceActorLink } from "./logic/actor-links.js";
import { removeFactionRelation, removeZoneNpc } from "./logic/relations.js";
import { CharacterSheet } from "./sheets/character-sheet.js";
import { ClockSheet } from "./sheets/clock-sheet.js";
import { ClocksSidebarTab } from "./sheets/clocks-tab.js";
import { ContactSheet } from "./sheets/contact-sheet.js";
import { CrewSheet } from "./sheets/crew-sheet.js";
import { shouldRefreshDirectoriesOnUpdate } from "./sheets/directory-meta.js";
import { FactionSheet } from "./sheets/faction-sheet.js";
import { ZoneSheet } from "./sheets/zone-sheet.js";
import { AbilitySheet } from "./sheets/items/ability-sheet.js";
import { ClassSheet } from "./sheets/items/class-sheet.js";
import { GearSheet } from "./sheets/items/gear-sheet.js";
import { HeritageSheet } from "./sheets/items/heritage-sheet.js";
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

/**
 * Reorder Foundry's `Sidebar.TABS` keys to match `SIDEBAR_TAB_ORDER`, placing any
 * remaining unknown/module tabs at the end right before the Collapse/Expand toggle.
 */
function reorderSidebarTabs(): void {
  const tabs = foundry.applications.sidebar.Sidebar.TABS;
  for (const hiddenKey of ["combat", "placeables", "cards", "playlists"]) {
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

  void foundry.applications.handlebars.loadTemplates({
    "disjunctus-clock-graphic": "systems/disjunctus/templates/partials/clock-graphic.hbs",
  });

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
  game.disjunctus = {
    importVaultData,
    deleteEverything,
    syncLinkedTokens: ensureLinkedActorTokens,
  };
  if (game.user?.isActiveGM === true) {
    void ensureLinkedActorTokens();
  }
});

/**
 * Hide `clock` Actors and `clocks`-tagged folders from the standard Actors sidebar directory.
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
    } else if (actor && (actor.type === "character" || actor.type === "npc")) {
      entry.classList.add("disjunctus-character-entry");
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
      item.updateSource({ "system.scope": targetScope });
    }
  }
});

/**
 * Default new `character`, `npc`, and `clock` Actors to linked prototype tokens (`actorLink: true`)
 * so canvas tokens always reference canonical world documents.
 */
Hooks.on("preCreateActor", (actorDoc: unknown) => {
  const actor = actorDoc as Actor | undefined;
  if (actor && shouldEnforceActorLink(actor.type)) {
    actor.updateSource?.({ "prototypeToken.actorLink": true });
  }
});

/**
 * Enforce `actorLink: true` when placing a canvas token for a `character`, `npc`, or `clock` Actor,
 * preventing unlinked synthetic deltas even if an older prototype token has `actorLink: false`.
 */
Hooks.on("preCreateToken", (tokenDoc: unknown) => {
  const token = tokenDoc as TokenDocument | undefined;
  const baseActor = token?.actorId ? game.actors.get(token.actorId) : undefined;
  if (token && baseActor && shouldEnforceActorLink(baseActor.type)) {
    token.updateSource({ actorLink: true });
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
      if (actor.type === "clock") {
        const clocks = Array.isArray(app.actor.system.clocks) ? app.actor.system.clocks : [];
        return clocks.some((c) => matchesActorRef(c, actor));
      }
      if (actor.type === "npc") {
        const contacts = Array.isArray(app.actor.system.contacts)
          ? (app.actor.system.contacts as Array<{ actorUuid?: string }>)
          : [];
        return contacts.some((c) => matchesActorRef(c.actorUuid, actor));
      }
      if (actor.type === "crew") {
        return matchesActorRef(app.actor.system.crewUuid, actor);
      }
      return false;
    }

    if (app instanceof ContactSheet) {
      if (actor.type === "character") return true;
      if (actor.type === "clock") {
        const clocks = Array.isArray(app.actor.system.clocks) ? app.actor.system.clocks : [];
        return clocks.some((c) => matchesActorRef(c, actor));
      }
      if (actor.type === "faction") {
        return matchesActorRef(app.actor.system.factionUuid, actor);
      }
      return false;
    }

    if (app instanceof FactionSheet) {
      if (actor.type === "npc") return true;
      if (actor.type === "faction") return actor.uuid !== app.actor.uuid;
      if (actor.type === "crew") {
        const rels = Array.isArray(app.actor.system.relations)
          ? (app.actor.system.relations as Array<{ actorUuid?: unknown }>)
          : [];
        return rels.some((r) => matchesActorRef(r.actorUuid, actor));
      }
      if (actor.type === "clock") {
        const clocks = Array.isArray(app.actor.system.clocks) ? app.actor.system.clocks : [];
        return clocks.some((c) => matchesActorRef(c, actor));
      }
      return false;
    }

    if (app instanceof ZoneSheet) {
      if (actor.type === "crew") return true;
      if (actor.type === "faction") {
        const factions = Array.isArray(app.actor.system.factions) ? app.actor.system.factions : [];
        return factions.some((f) => matchesActorRef(f, actor));
      }
      if (actor.type === "npc") {
        if (matchesActorRef(app.actor.system.pointOfContactUuid, actor)) return true;
        const npcs = Array.isArray(app.actor.system.npcs)
          ? (app.actor.system.npcs as Array<{ actorUuid?: unknown }>)
          : [];
        return npcs.some((n) => matchesActorRef(n.actorUuid, actor));
      }
      if (actor.type === "clock") {
        const clocks = Array.isArray(app.actor.system.clocks) ? app.actor.system.clocks : [];
        return clocks.some((c) => matchesActorRef(c, actor));
      }
      return false;
    }

    if (app instanceof CrewSheet) {
      if (actor.type === "character") return true;
      if (actor.type === "npc") return true;
      if (actor.type === "clock") {
        if (actor.system.category === "supply") return true;
        const clocks = Array.isArray(app.actor.system.clocks) ? app.actor.system.clocks : [];
        return clocks.some((c) => matchesActorRef(c, actor));
      }
      if (actor.type === "zone") {
        const zones = Array.isArray(app.actor.system.zones) ? app.actor.system.zones : [];
        return zones.some((z) => matchesActorRef(z, actor));
      }
      if (actor.type === "faction") {
        const rels = Array.isArray(app.actor.system.relations)
          ? (app.actor.system.relations as Array<{ actorUuid?: unknown }>)
          : [];
        return rels.some((r) => matchesActorRef(r.actorUuid, actor));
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
    parent.system.forceSensitive !== true &&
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
  }
}

/**
 * Seed universal starting gear on new Characters, refresh sidebars, and sync dependent sheets.
 */
Hooks.on("createActor", (doc: unknown, _options: unknown, userId: unknown) => {
  const actor = doc as Actor | undefined;
  if (!actor) return;

  if (actor.type === "character" && userId === game.user?.id && actor.items.contents.length === 0) {
    const universalGear = game.items
      .filter((i) => i.type === "gear" && i.system.rarity === "universal")
      .map((i) => i.toObject());
    if (universalGear.length > 0) {
      void actor.createEmbeddedDocuments("Item", universalGear);
    }
  }

  refreshActorSidebars(actor);
  rerenderSheetsDependingOnActor(actor);
});

/**
 * Refresh sidebars and dependent sheets when an Actor updates.
 * Note: Foundry `updateActor` passes 4 arguments `(doc, changed, options, userId)`.
 */
Hooks.on("updateActor", (doc: unknown, changed: unknown, _options: unknown, _userId: unknown) => {
  const actor = doc as Actor | undefined;
  if (!actor) return;
  if (actor.type === "clock") {
    ClocksSidebarTab.refreshAll();
  } else if (shouldRefreshDirectoriesOnUpdate(actor, changed)) {
    refreshAllDirectories();
  }
  rerenderSheetsDependingOnActor(actor);
});

/**
 * Refresh sidebars and perform single-client active-GM orphan unlinking when an Actor is deleted.
 */
Hooks.on("deleteActor", (doc: unknown, _options: unknown, _userId: unknown) => {
  const actor = doc as Actor | undefined;
  if (!actor) return;

  refreshActorSidebars(actor);
  rerenderSheetsDependingOnActor(actor);

  if (game.user?.isActiveGM !== true) return;

  if (actor.type === "npc") {
    for (const owner of game.actors.filter(
      (a) => a.type === "character" || a.type === "crew",
    ) as DisjunctusActor[]) {
      void owner.unlinkContact(actor.uuid);
    }
    for (const zone of game.actors.filter((a) => a.type === "zone")) {
      const nextNpcs = removeZoneNpc(zone.system.npcs, actor);
      const clearPoc = matchesActorRef(zone.system.pointOfContactUuid, actor);
      if (clearPoc || nextNpcs.length !== (Array.isArray(zone.system.npcs) ? zone.system.npcs.length : 0)) {
        void zone.update({
          "system.npcs": nextNpcs,
          ...(clearPoc ? { "system.pointOfContactUuid": "" } : {}),
        });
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
      if (matchesActorRef(otherFaction.system.parentUuid, actor)) {
        void otherFaction.update({ "system.parentUuid": "" });
      }
    }
    for (const npc of game.actors.filter(
      (a) => a.type === "npc" && matchesActorRef(a.system.factionUuid, actor),
    )) {
      void unlinkNpcFromFaction(npc);
    }
    for (const zone of game.actors.filter((a) => a.type === "zone")) {
      const existing = Array.isArray(zone.system.factions)
        ? zone.system.factions.filter((u): u is string => typeof u === "string")
        : [];
      const next = existing.filter((u) => !matchesActorRef(u, actor));
      if (next.length !== existing.length) {
        void zone.update({ "system.factions": next });
      }
    }
    for (const partner of game.actors.filter((a) => a.type === "faction" || a.type === "crew")) {
      const res = removeFactionRelation(partner.system.relations, actor);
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
      (a) => a.type === "character" && matchesActorRef(a.system.crewUuid, actor),
    )) {
      void pc.update({ "system.crewUuid": "" });
    }
    for (const partner of game.actors.filter((a) => a.type === "faction" || a.type === "crew")) {
      const res = removeFactionRelation(partner.system.relations, actor);
      if (res.changed) {
        void partner.update({ "system.relations": res.relations });
      }
    }
  }
});

Hooks.on("createItem", (doc: unknown, _options: unknown, userId: unknown) => {
  maybeUnlockForceSensitive(doc, userId);
  rerenderSheetsDependingOnItem(doc);
  refreshAllSidebarTabs();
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
});

Hooks.on("deleteItem", (doc: unknown) => {
  rerenderSheetsDependingOnItem(doc);
  refreshAllSidebarTabs();
});

/**
 * Flip `.gm-offline` controls live on open Actor sheets when a GM connects or disconnects.
 */
Hooks.on("userConnected", () => {
  rerenderOpenSheets(
    (app) =>
      app instanceof CharacterSheet ||
      app instanceof ContactSheet ||
      app instanceof FactionSheet ||
      app instanceof ZoneSheet ||
      app instanceof CrewSheet,
  );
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
        await actor.exitTemptationWithTrauma();
        traumaBtn.disabled = true;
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
    const sysFlags = msg?.flags?.[SYSTEM_ID] as { desperateXpClaimed?: boolean } | undefined;
    if (sysFlags?.desperateXpClaimed) {
      desperateXpBtn.disabled = true;
      desperateXpBtn.textContent = "Desperate XP Granted";
    }
    desperateXpBtn.addEventListener("click", async () => {
      if (desperateXpBtn.disabled) return;
      const uuid = desperateXpBtn.dataset.actorUuid;
      if (!uuid) return;
      const actor = (await fromUuid(uuid)) as DisjunctusActor | null;
      if (!actor?.isOwner) return;
      const currentFlags = msg?.flags?.[SYSTEM_ID] as { desperateXpClaimed?: boolean } | undefined;
      if (currentFlags?.desperateXpClaimed) {
        desperateXpBtn.disabled = true;
        desperateXpBtn.textContent = "Desperate XP Granted";
        return;
      }
      const levelUpObj = (actor.system.levelUp ?? {}) as { xp?: number };
      const currentXp = typeof levelUpObj.xp === "number" ? levelUpObj.xp : 0;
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
});
