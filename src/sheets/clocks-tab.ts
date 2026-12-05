import { createCategorizedClock } from "../documents/clock.js";
import { requestAdvanceClock } from "../documents/gm-queries.js";
import { getWorldBooleanSetting } from "../logging/settings.js";
import { CLOCK_STYLE_CONFIG, toClockViewData } from "../logic/clocks.js";
import { attachCreateContextCapture, filterDirectoryFolders } from "./tabbed-directory.js";

/**
 * Native `ActorDirectory` subclass for the **Clocks** sidebar tab.
 *
 * Inherits native Foundry folders, right-click context menus, search, and
 * light/dark styling. Provides a single **New Clock** button (defaulting to
 * Bad Mission), filters entries to `type === "clock"`, filters folders by
 * `flags.disjunctus.tab === "clocks"`, and renders interactive clock graphics to
 * the left of names or tracks below names.
 */
export class ClocksSidebarTab extends foundry.applications.sidebar.tabs.ActorDirectory {
  static override tabName = "clocks";
  static override DEFAULT_OPTIONS = {
    renderUpdateKeys: [
      "name",
      "img",
      "ownership",
      "sort",
      "folder",
      "system.value",
      "system.max",
      "system.count",
      "system.type",
      "system.category",
    ],
  };
  static #instances = new Set<ClocksSidebarTab>();

  override _canCreateEntry(): boolean {
    return game.user?.isGM === true || !getWorldBooleanSetting("restrictPlayerClocks");
  }

  /**
   * Re-render all mounted, open ClocksSidebarTab instances immediately.
   */
  static refreshAll(): void {
    for (const inst of ClocksSidebarTab.#instances) {
      if (inst.rendered === false) {
        ClocksSidebarTab.#instances.delete(inst);
        continue;
      }
      void inst.render({ force: true });
    }
  }

  /**
   * Allow all users to drag Clocks from the sidebar onto PC/NPC sheets or the canvas
   * even without `TOKEN_CREATE` permission.
   */
  override _canDragStart(_selector: string): boolean {
    return true;
  }

  /**
   * Populate Foundry `text/plain` drag data directly without requiring a `.thumbnail`
   * `<img>` element (removed in favor of live SVG/track clock graphics).
   */
  override _onDragStart(event: DragEvent): void {
    const dataset = (event.currentTarget as HTMLElement | null)?.dataset;
    const folderId = dataset?.folderId;
    const entryId = dataset?.entryId;

    let dragData: Record<string, unknown> | null = null;
    if (folderId) {
      const folder = game.folders.contents.find((f) => f.id === folderId);
      dragData = folder?.toDragData?.() ?? { type: "Folder", uuid: `Folder.${folderId}` };
    } else if (entryId) {
      const actor = game.actors.get(entryId);
      if (actor) {
        dragData = actor.toDragData?.() ?? { type: "Actor", uuid: actor.uuid };
      }
    }

    if (dragData) {
      event.dataTransfer?.setData("text/plain", JSON.stringify(dragData));
    }
  }

  #buildClockGraphicHtml(actor: Actor): { element: HTMLElement; isTrack: boolean } {
    const view = toClockViewData(actor);

    const container = document.createElement("div");
    container.className = [
      "clock-visuals",
      "disjunctus-sidebar-clock",
      `clock-cat-${view.category}`,
      view.isTrack ? "is-track-graphic" : `is-clock-graphic clock-count-${view.count}`,
    ].join(" ");
    container.title = `${view.categoryLabel} | Left-click: +1 | Right-click: -1 (${view.value} / ${view.totalMax})`;

    if (view.isTrack) {
      for (const sub of view.subClocks) {
        const track = document.createElement("div");
        track.className = "clock-track";
        for (const wedge of sub.wedges) {
          const seg = document.createElement("span");
          seg.className = `track-segment ${wedge.filled ? "filled" : ""}`;
          track.appendChild(seg);
        }
        container.appendChild(track);
      }
    } else {
      const vb = CLOCK_STYLE_CONFIG.viewBoxSize;
      const sz =
        view.count === 1 ? CLOCK_STYLE_CONFIG.listPreviewSize : CLOCK_STYLE_CONFIG.listGridSize;
      const c = CLOCK_STYLE_CONFIG.center;
      const r = CLOCK_STYLE_CONFIG.radius;

      for (const sub of view.subClocks) {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("class", "clock-svg");
        svg.setAttribute("viewBox", `0 0 ${vb} ${vb}`);
        svg.setAttribute("width", String(sz));
        svg.setAttribute("height", String(sz));

        const bg = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        bg.setAttribute("cx", String(c));
        bg.setAttribute("cy", String(c));
        bg.setAttribute("r", String(r));
        bg.setAttribute("class", "clock-bg");
        svg.appendChild(bg);

        for (const wedge of sub.wedges) {
          const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
          path.setAttribute("d", wedge.pathData);
          path.setAttribute("class", `clock-wedge ${wedge.filled ? "filled" : ""}`);
          svg.appendChild(path);
        }
        container.appendChild(svg);
      }
    }

    container.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      void requestAdvanceClock(actor, 1);
    });

    container.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      void requestAdvanceClock(actor, -1);
    });

    return { element: container, isTrack: view.isTrack };
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender?.(context, options);
    ClocksSidebarTab.#instances.add(this);

    attachCreateContextCapture(this.element, {
      tabName: "clocks",
      subtabKey: "all",
      documentType: "Actor",
      allowedTypes: ["clock"],
    });

    const canCreate = this._canCreateEntry();
    this.element.querySelector(".disjunctus-new-clock-btn")?.remove();
    const header = this.element.querySelector<HTMLElement>(".directory-header");
    if (canCreate && header) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "create-entry disjunctus-new-clock-btn";
      btn.innerHTML = `<i class="fa-solid fa-clock" inert></i> <span>New Clock</span>`;
      btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        void (async () => {
          const created = await createCategorizedClock("mission-bad");
          created?.sheet?.render(true);
        })();
      });

      const nativeCreateBtn = header.querySelector<HTMLElement>(
        '[data-action="createEntry"], .create-entry, .create-document',
      );
      if (nativeCreateBtn) {
        nativeCreateBtn.replaceWith(btn);
      } else {
        const actionsRow = header.querySelector<HTMLElement>(".header-actions");
        if (actionsRow) {
          actionsRow.prepend(btn);
        } else {
          const searchEl = header.querySelector("search");
          if (searchEl) searchEl.before(btn);
          else header.appendChild(btn);
        }
      }
    }

    // Filter entries to `clock` Actors, hide thumbnails, and place clocks left or tracks below
    const entries = this.element.querySelectorAll<HTMLElement>("li[data-entry-id]");
    entries.forEach((li) => {
      const id = li.dataset.entryId;
      const actor = id ? game.actors.get(id) : undefined;
      if (!actor || actor.type !== "clock") {
        li.remove();
        return;
      }

      li.classList.add("disjunctus-clock-row");
      li.classList.remove("is-track-row", "is-clock-row");
      li.querySelector(".thumbnail")?.remove();
      li.querySelector(".clock-visuals")?.remove();

      const { element: graphic, isTrack } = this.#buildClockGraphicHtml(actor);
      if (isTrack) {
        li.classList.add("is-track-row");
        li.appendChild(graphic);
      } else {
        li.classList.add("is-clock-row");
        li.prepend(graphic);
      }
    });

    filterDirectoryFolders(this.element, "clocks");
  }
}
