import { isDefaultDocumentImage } from "../logic/text.js";
import { getDisjunctusFolderFlags } from "../types/system.js";
import { getDirectoryEntryMeta } from "./directory-meta.js";

export interface SubtabDefinition {
  readonly key: string;
  readonly label: string;
  readonly icon?: string;
  readonly tooltip?: string;
  readonly allowedTypes?: readonly string[];
  readonly matches: (doc: Actor | Item) => boolean;
}

export interface DirectoryHeaderAction {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly tooltip?: string;
  readonly cssClass?: string;
  readonly gmOnly?: boolean;
  readonly onClick: () => unknown;
}

export interface TabbedDirectoryConfig {
  readonly tabName: string;
  readonly documentType: "Actor" | "Item";
  readonly allowedCreateTypes: readonly string[];
  readonly baseFilter: (doc: Actor | Item) => boolean;
  readonly getSubtabs: (docs: ReadonlyArray<Actor | Item>) => SubtabDefinition[];
  readonly headerActions?: readonly DirectoryHeaderAction[];
}

export interface DirectoryCreateContext {
  readonly tabName: string;
  readonly subtabKey: string;
  readonly documentType: "Actor" | "Item";
  readonly allowedTypes: readonly string[];
  readonly timestamp: number;
}

let pendingDirectoryContext: DirectoryCreateContext | null = null;

/**
 * Record which tab/subtab initiated a Create Document or Create Folder action.
 *
 * @param ctx - Active tab, subtab, and allowed document types.
 */
export function setPendingDirectoryContext(ctx: Omit<DirectoryCreateContext, "timestamp">): void {
  pendingDirectoryContext = { ...ctx, timestamp: Date.now() };
}

/**
 * Read the most recently clicked tab/subtab context (valid for 10 seconds).
 *
 * @returns Context if recent, otherwise `null`.
 */
export function getPendingDirectoryContext(): DirectoryCreateContext | null {
  if (!pendingDirectoryContext) return null;
  if (Date.now() - pendingDirectoryContext.timestamp > 10_000) return null;
  return pendingDirectoryContext;
}

/**
 * Consume and clear the most recently captured tab/subtab context so a single
 * Create Document / Create Folder submission does not leak into subsequent
 * embedded item creations.
 *
 * @returns Context if recent, otherwise `null`.
 */
export function consumePendingDirectoryContext(): DirectoryCreateContext | null {
  const ctx = getPendingDirectoryContext();
  pendingDirectoryContext = null;
  return ctx;
}

/**
 * Resolve `flags.disjunctus.{ tab, subtab }` for a Folder, walking up parents if nested.
 *
 * @param folder - Foundry Folder document.
 * @returns Object with `tab` and `subtab` strings (or `null`).
 */
export function getFolderTabFlags(
  folder: Folder | null | undefined,
): { readonly tab: string | null; readonly subtab: string | null } {
  let curr: Folder | null | undefined = folder;
  let tab: string | null = null;
  let subtab: string | null = null;

  while (curr) {
    const djFlags = getDisjunctusFolderFlags(curr);
    if (!tab && djFlags.tab && djFlags.tab.length > 0) {
      tab = djFlags.tab;
    }
    if (!subtab && djFlags.subtab && djFlags.subtab.length > 0) {
      subtab = djFlags.subtab;
    }
    if (tab && subtab) break;
    curr = curr.folder;
  }

  return { tab, subtab };
}

/**
 * Attach capture-phase listeners to a directory's Create Document / Create Folder
 * buttons so `preCreateFolder` and `renderDialogV2` know the active tab/subtab.
 *
 * @param root - Directory tab root HTMLElement.
 * @param ctx - Context to record when create buttons are clicked.
 */
export function attachCreateContextCapture(
  root: HTMLElement,
  ctx: Omit<DirectoryCreateContext, "timestamp">,
): void {
  const capture = (): void => setPendingDirectoryContext(ctx);
  root
    .querySelectorAll<HTMLElement>(
      '[data-action="createEntry"], [data-action="createFolder"], .create-document, .create-folder',
    )
    .forEach((btn) => {
      btn.addEventListener("pointerdown", capture, { capture: true });
      btn.addEventListener("click", capture, { capture: true });
    });
}

/**
 * Filter folder elements bottom-up using `flags.disjunctus.{ tab, subtab }`
 * and whether untagged folders still contain visible entries.
 *
 * @param root - Directory tab root HTMLElement.
 * @param tabName - Current tab name.
 * @param subtabKey - Current subtab key (`"all"` matches any subtab).
 */
export function filterDirectoryFolders(
  root: HTMLElement,
  tabName: string,
  subtabKey = "all",
): void {
  const folderEls = Array.from(root.querySelectorAll<HTMLElement>("li.folder[data-folder-id]")).reverse();
  folderEls.forEach((li) => {
    const folderId = li.dataset.folderId;
    const folder = folderId ? game.folders.contents.find((f) => f.id === folderId) : undefined;
    const { tab: folderTab, subtab: folderSubtab } = getFolderTabFlags(folder);

    if (folderTab && folderTab !== tabName) {
      li.remove();
      return;
    }

    if (folderSubtab && subtabKey !== "all" && folderSubtab !== subtabKey) {
      li.remove();
      return;
    }

    const hasVisibleEntries = li.querySelector("li[data-entry-id]") !== null;
    if (!folderTab && !hasVisibleEntries) {
      li.remove();
    }
  });
}

/**
 * Filter a rendered Foundry `DocumentDirectory` DOM element by tab/subtab predicates,
 * folder `flags.disjunctus.{ tab, subtab }` tags, and inject isolated right-aligned metadata.
 *
 * @param root - Root HTMLElement of the rendered directory tab.
 * @param config - Tab configuration.
 * @param activeSubtabKey - Currently selected subtab key.
 * @param onSelectSubtab - Callback invoked when the user clicks a subtab button.
 */
export function applyDirectoryTabFilter(
  root: HTMLElement,
  config: TabbedDirectoryConfig,
  activeSubtabKey: string,
  onSelectSubtab: (key: string) => void,
): void {
  const collection: ReadonlyArray<Actor | Item> =
    config.documentType === "Actor" ? game.actors.contents : game.items.contents;
  const baseDocs = collection.filter(config.baseFilter);
  const subtabs = config.getSubtabs(baseDocs);
  const activeDef = subtabs.find((s) => s.key === activeSubtabKey) ?? subtabs[0];
  const currentSubtabKey = activeDef?.key ?? "all";
  const currentAllowedTypes = activeDef?.allowedTypes ?? config.allowedCreateTypes;

  attachCreateContextCapture(root, {
    tabName: config.tabName,
    subtabKey: currentSubtabKey,
    documentType: config.documentType,
    allowedTypes: currentAllowedTypes,
  });

  // 1. Inject subtab bar into .directory-header
  const header = root.querySelector<HTMLElement>(".directory-header");
  if (header && subtabs.length > 0) {
    header.querySelector(".disjunctus-subtabs")?.remove();
    const nav = document.createElement("nav");
    nav.className = "disjunctus-subtabs flexrow";
    for (const sub of subtabs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `subtab-btn ${sub.key === currentSubtabKey ? "active" : ""}`;
      btn.title = sub.tooltip ?? sub.label;
      if (sub.icon) {
        btn.innerHTML = `<i class="${sub.icon}"></i>`;
      } else {
        btn.textContent = sub.label;
      }
      btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        onSelectSubtab(sub.key);
      });
      nav.appendChild(btn);
    }
    header.appendChild(nav);
  }

  // 1b. Inject custom header action buttons (e.g. GM-only "Generate NPC" on People)
  if (header && config.headerActions && config.headerActions.length > 0) {
    const actionsRow =
      header.querySelector<HTMLElement>(".header-actions") ?? header;
    const isGM = game.user?.isGM === true;
    for (const act of config.headerActions) {
      const existing = header.querySelector<HTMLElement>(
        `[data-dj-header-action="${act.id}"]`,
      );
      if (act.gmOnly && !isGM) {
        existing?.remove();
        continue;
      }
      if (existing) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = act.cssClass ?? "disjunctus-dir-action-btn";
      btn.dataset.djHeaderAction = act.id;
      btn.title = act.tooltip ?? act.label;
      btn.innerHTML = `<i class="${act.icon}"></i> <span>${act.label}</span>`;
      btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        void act.onClick();
      });
      actionsRow.appendChild(btn);
    }
  }

  // 2. Filter entries and attach subtle right-aligned metadata
  const entryEls = root.querySelectorAll<HTMLElement>("li[data-entry-id]");
  entryEls.forEach((li) => {
    const id = li.dataset.entryId;
    if (!id) return;
    const doc = config.documentType === "Actor" ? game.actors.get(id) : game.items.get(id);
    if (!doc || !config.baseFilter(doc) || (activeDef && !activeDef.matches(doc))) {
      li.remove();
      return;
    }

    if (config.documentType === "Actor" && (doc.type === "character" || doc.type === "npc")) {
      li.classList.add("disjunctus-character-entry");
    }
    if (isDefaultDocumentImage(doc.img)) {
      li.classList.add("disjunctus-no-thumb");
    }

    const meta = getDirectoryEntryMeta(doc);
    if (meta && !li.querySelector(".disjunctus-entry-meta")) {
      const span = document.createElement("span");
      span.className = "disjunctus-entry-meta";
      span.textContent = meta;

      const nameEl = li.querySelector<HTMLElement>(".entry-name");
      if (nameEl) {
        const wrapper = document.createElement("div");
        wrapper.className = "disjunctus-entry-text";
        nameEl.replaceWith(wrapper);
        wrapper.appendChild(nameEl);
        wrapper.appendChild(span);
      } else {
        li.appendChild(span);
      }
    }
  });

  // 3. Filter folders bottom-up using flags.disjunctus.{ tab, subtab } and remaining visible entries
  filterDirectoryFolders(root, config.tabName, currentSubtabKey);
}

const activeDirectoryInstances = new Set<{
  readonly rendered?: boolean;
  render(opts?: Record<string, unknown>): unknown;
}>();

/**
 * Refresh all mounted, open custom directory tabs.
 */
export function refreshAllDirectories(): void {
  for (const inst of activeDirectoryInstances) {
    if (inst.rendered === false) {
      activeDirectoryInstances.delete(inst);
      continue;
    }
    inst.render({ force: true });
  }
}

/**
 * Create a native Foundry `ActorDirectory` or `ItemDirectory` subclass
 * filtered to a specific Disjunctus tab and its subtabs.
 *
 * @param config - Tab configuration.
 * @returns Concrete directory class ready for `CONFIG.ui`.
 */
export function createNativeDirectoryTab(config: TabbedDirectoryConfig): unknown {
  const BaseClass =
    config.documentType === "Actor"
      ? foundry.applications.sidebar.tabs.ActorDirectory
      : foundry.applications.sidebar.tabs.ItemDirectory;

  return class DisjunctusDirectoryTab extends BaseClass {
    static override tabName = config.tabName;
    #activeSubtab = "all";

    /**
     * Allow dragging entries from People/Factions/Items directories onto character sheets.
     */
    override _canDragStart(_selector: string): boolean {
      return true;
    }

    override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
      super._onRender?.(context, options);
      activeDirectoryInstances.add(this);

      applyDirectoryTabFilter(this.element, config, this.#activeSubtab, (nextKey) => {
        this.#activeSubtab = nextKey;
        this.render({ force: true });
      });
    }
  };
}
