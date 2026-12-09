import { SYSTEM_ID, matchesActorRef } from "../data/constants.js";
import type { DisjunctusActor } from "../documents/actor.js";
import { advanceWorldClock } from "../documents/clock.js";
import {
  requestCohortStatusUpdate,
  requestZoneStateUpdate,
} from "../documents/gm-queries.js";
import { cycleTokenDisplayMode } from "../documents/tokens.js";
import { buildEnterTemptationPublicLog, recordSheetChange } from "../logging/change-log.js";
import { getTotalClockCapacity } from "../logic/clocks.js";
import { computeZoneHeatUpdate } from "../logic/relations.js";
import {
  buildCharacterCardSnapshot,
  buildNpcStatusCardSnapshot,
  buildZoneStatusCardSnapshot,
  computeCharacterCompactLayout,
  computeCharacterDowntimeLayout,
  computeCharacterFullLayout,
  computeNpcStatusCardLayout,
  computeZoneStatusCardLayout,
  getClockDisplayModeLabel,
  getNextClockDisplayMode,
  getNextCycledTutorUuid,
  getNextTokenCardMode,
  getTokenCardMode,
  getTokenCardModeLabel,
  getTokenClockDisplayMode,
  isTokenStatusCard,
  supportsStatusCard,
  type StatusCardPillBadge,
  type StatusCardPipRowLayout,
  type StatusCardRect,
} from "../logic/status-cards.js";
import { openRollDialog } from "../rolls/roll-dialog.js";
import { openUseTheForceDialog } from "../rolls/use-force-dialog.js";
import {
  handleAcquire,
  handleIndulgeVice,
  handleRecover,
  handleTrain,
  handleWork,
} from "../sheets/character-downtime.js";
import { openInvokeDialog } from "../sheets/downtime-dialogs.js";
import {
  getCharacterSystem,
  getClockSystem,
  getCrewSystem,
  getFactionSystem,
  getNpcSystem,
  getZoneSystem,
} from "../types/system.js";
import {
  buildCanvasWorldSnapshot,
  refreshStatusCardTokenGraphics,
  refreshStatusCardTokensByType,
} from "./token.js";

interface TokenHudObjectLike {
  readonly document?: TokenDocument;
  readonly actor?: Actor | null;
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
  readonly toGlobal?: (pt: { readonly x: number; readonly y: number }) => {
    readonly x: number;
    readonly y: number;
  };
}

const UNWANTED_HUD_SELECTORS = [
  '[data-action="effects"]',
  '[data-action="target"]',
  '[data-action="combat"]',
  '[data-action="movementAction"]',
  '[data-action="movement"]',
  '[data-palette="effects"]',
  '[data-palette="movementActions"]',
  '[data-palette="movementAction"]',
  '[data-palette="movement"]',
  ".status-effects",
  ".movement-actions",
].join(", ");

function pruneUnneededNativeHudControls(hudEl: HTMLElement): void {
  for (const node of Array.from(hudEl.querySelectorAll(UNWANTED_HUD_SELECTORS))) {
    if (
      node.closest(".dj-hud-overlay") ||
      node.closest(".dj-hud-actionbar") ||
      node.classList.contains("dj-hud-mode-btn")
    ) {
      continue;
    }
    node.remove();
  }
}

function rerenderTokenHud(): void {
  if (canvas?.hud?.token?.rendered) {
    canvas.hud.token.render(true);
  }
}

function syncOverlayToTokenBounds(
  hudEl: HTMLElement,
  overlay: HTMLElement,
  tokenObj: TokenHudObjectLike,
  tokenDoc: TokenDocument,
  widthPx: number,
  heightPx: number,
): void {
  overlay.style.width = `${widthPx}px`;
  overlay.style.height = `${heightPx}px`;

  if (typeof tokenObj.toGlobal === "function" && hudEl.offsetWidth > 0 && hudEl.offsetHeight > 0) {
    const pt0 = tokenObj.toGlobal({ x: 0, y: 0 });
    const pt1 = tokenObj.toGlobal({ x: widthPx, y: heightPx });
    const canvasEl = canvas?.app?.canvas ?? canvas?.app?.view ?? null;
    const viewRect =
      canvasEl instanceof HTMLElement ? canvasEl.getBoundingClientRect() : { left: 0, top: 0 };
    const hudRect = hudEl.getBoundingClientRect();
    const hudScaleX = hudRect.width > 0 ? hudRect.width / hudEl.offsetWidth : 1;
    const hudScaleY = hudRect.height > 0 ? hudRect.height / hudEl.offsetHeight : 1;
    const localLeft = (viewRect.left + pt0.x - hudRect.left) / hudScaleX;
    const localTop = (viewRect.top + pt0.y - hudRect.top) / hudScaleY;
    const scaleX = widthPx > 0 ? (pt1.x - pt0.x) / hudScaleX / widthPx : 1;
    const scaleY = heightPx > 0 ? (pt1.y - pt0.y) / hudScaleY / heightPx : 1;

    overlay.style.left = `${localLeft}px`;
    overlay.style.top = `${localTop}px`;
    overlay.style.transform = `scale(${scaleX}, ${scaleY})`;
    return;
  }

  const tokX =
    typeof tokenObj.x === "number"
      ? tokenObj.x
      : ((tokenDoc as unknown as { x?: number }).x ?? 0);
  const tokY =
    typeof tokenObj.y === "number"
      ? tokenObj.y
      : ((tokenDoc as unknown as { y?: number }).y ?? 0);
  const hudLeft = Number.parseFloat(hudEl.style.left) || 0;
  const hudTop = Number.parseFloat(hudEl.style.top) || 0;
  overlay.style.left = `${tokX - hudLeft}px`;
  overlay.style.top = `${tokY - hudTop}px`;
  overlay.style.transform = "";
}

function getTokenPixelDimensions(tokenObj: TokenHudObjectLike, tokenDoc: TokenDocument): {
  readonly widthPx: number;
  readonly heightPx: number;
} {
  const gridSize = typeof canvas !== "undefined" ? canvas?.grid?.size ?? 80 : 80;
  const widthPx =
    typeof tokenObj.w === "number" && tokenObj.w > 0
      ? tokenObj.w
      : Math.max(1, tokenDoc.width ?? 1) * gridSize;
  const heightPx =
    typeof tokenObj.h === "number" && tokenObj.h > 0
      ? tokenObj.h
      : Math.max(1, tokenDoc.height ?? 1) * gridSize;
  return { widthPx, heightPx };
}

function createHitboxButton(
  rect: StatusCardRect,
  opts: {
    readonly className?: string;
    readonly title: string;
    readonly text?: string;
    readonly fontSize?: number;
    readonly onClick: () => Promise<void> | void;
  },
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `dj-hud-hitbox${opts.className ? ` ${opts.className}` : ""}`;
  btn.style.left = `${rect.x}px`;
  btn.style.top = `${rect.y}px`;
  btn.style.width = `${rect.width}px`;
  btn.style.height = `${rect.height}px`;
  if (opts.fontSize) {
    btn.style.fontSize = `${opts.fontSize}px`;
  }
  if (opts.text) {
    btn.textContent = opts.text;
  }
  btn.title = opts.title;
  btn.setAttribute("data-tooltip", opts.title);
  btn.setAttribute("aria-label", opts.title);
  btn.addEventListener("click", async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    await opts.onClick();
    rerenderTokenHud();
  });
  return btn;
}

function appendPipHitboxes(
  overlay: HTMLElement,
  row: StatusCardPipRowLayout,
  labelPrefix: string,
  onSelectValue: (clickedVal: number) => Promise<void>,
): void {
  row.boxes.forEach((box, idx) => {
    const val = idx + 1;
    overlay.appendChild(
      createHitboxButton(box, {
        title: `${labelPrefix}: ${val}`,
        onClick: () => onSelectValue(val),
      }),
    );
  });
}

function appendPillToggleHitbox(
  overlay: HTMLElement,
  pill: StatusCardPillBadge,
  titleActive: string,
  titleInactive: string,
  onToggle: () => Promise<void>,
): void {
  overlay.appendChild(
    createHitboxButton(pill.rect, {
      className: pill.active ? "" : "dj-hud-ghost-pill",
      ...(pill.active ? {} : { text: pill.text }),
      fontSize: pill.fontSize,
      title: pill.active ? titleActive : titleInactive,
      onClick: onToggle,
    }),
  );
}

function createActionButton(
  label: string,
  opts: {
    readonly className?: string;
    readonly iconHtml?: string;
    readonly disabled?: boolean;
    readonly title?: string;
    readonly onClick: () => Promise<void> | void;
  },
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `dj-hud-action-btn${opts.className ? ` ${opts.className}` : ""}`;
  btn.disabled = opts.disabled === true;
  if (opts.title) {
    btn.title = opts.title;
    btn.setAttribute("data-tooltip", opts.title);
  }
  btn.innerHTML = `${opts.iconHtml ?? ""}<span>${label}</span>`;
  btn.addEventListener("click", async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    await opts.onClick();
    rerenderTokenHud();
  });
  return btn;
}

function findCrewForActor(actor: Actor): Actor | null {
  const crews = game.actors.contents.filter((a) => a.type === "crew");
  if (actor.type === "zone") {
    const matched = crews.find((c) => getCrewSystem(c).zones.some((z) => matchesActorRef(z, actor)));
    if (matched) return matched;
  } else if (actor.type === "npc") {
    const matched = crews.find((c) =>
      getCrewSystem(c).contacts.some((ct) => matchesActorRef(ct.actorUuid, actor)),
    );
    if (matched) return matched;
  }
  return crews[0] ?? null;
}

function mountCharacterHudControls(
  overlay: HTMLElement,
  actionBar: HTMLElement,
  actor: DisjunctusActor,
  tokenDoc: TokenDocument,
  widthPx: number,
  heightPx: number,
): void {
  const mode = getTokenCardMode(tokenDoc, "character");
  const charSys = getCharacterSystem(actor);
  const world = buildCanvasWorldSnapshot();
  const data = buildCharacterCardSnapshot(
    {
      id: actor.id,
      uuid: actor.uuid,
      name: actor.name,
      img: actor.img,
      ...(actor.flags ? { flags: actor.flags } : {}),
      items: actor.items.contents.map((i) => ({
        id: i.id,
        name: i.name,
        type: i.type,
        system: i.system ?? {},
      })),
      system: charSys,
    },
    world,
    tokenDoc.texture?.src,
  );

  const toggleTempted = async (): Promise<void> => {
    const cur = getCharacterSystem(actor).tempted;
    await actor.update({ "system.tempted": !cur });
    await recordSheetChange(
      "stress",
      actor,
      !cur ? "Tempted: No → Yes" : "Tempted: Yes → No",
      "system.tempted",
      cur,
      !cur,
      undefined,
      !cur ? { publicLog: buildEnterTemptationPublicLog(actor) } : undefined,
    );
    refreshStatusCardTokenGraphics(actor.id);
  };

  const handleStressClick = async (clickedVal: number): Promise<void> => {
    const current = getCharacterSystem(actor).stress.value;
    const next = clickedVal === 1 && current === 1 ? 0 : clickedVal;
    await actor.setStressValue(next);
  };

  if (mode === "compact") {
    const layout = computeCharacterCompactLayout(widthPx, heightPx, data);
    appendPipHitboxes(overlay, layout.stressRow, "Set Stress", handleStressClick);
    if (layout.temptedPill) {
      appendPillToggleHitbox(overlay, layout.temptedPill, "Clear Tempted", "Set Tempted", toggleTempted);
    }
  } else if (mode === "full") {
    const layout = computeCharacterFullLayout(widthPx, heightPx, data);
    appendPipHitboxes(overlay, layout.stressRow, "Set Stress", handleStressClick);
    if (layout.temptedPill) {
      appendPillToggleHitbox(overlay, layout.temptedPill, "Clear Tempted", "Set Tempted", toggleTempted);
    }

    for (const hSlot of layout.harmEntries) {
      overlay.appendChild(
        createHitboxButton(hSlot.rect, {
          className: "dj-hud-invoke-slot",
          title: `Invoke ${hSlot.text}`,
          onClick: async () => {
            const entry = getCharacterSystem(actor).harm.entries[hSlot.harmIndex ?? -1];
            if (!entry) return;
            await openInvokeDialog(actor, "Harm", `L${entry.level} ${entry.label}`, {
              ...(hSlot.harmIndex !== undefined ? { harmIndex: hSlot.harmIndex } : {}),
            });
          },
        }),
      );
    }
    for (const tSlot of layout.traumaEntries) {
      overlay.appendChild(
        createHitboxButton(tSlot.rect, {
          className: "dj-hud-invoke-slot",
          title: `Invoke Trauma: ${tSlot.condition ?? tSlot.text}`,
          onClick: async () => {
            if (!tSlot.condition) return;
            await openInvokeDialog(actor, "Trauma", tSlot.condition);
          },
        }),
      );
    }
  } else if (mode === "downtime") {
    const layout = computeCharacterDowntimeLayout(widthPx, heightPx, data);
    appendPipHitboxes(overlay, layout.stressRow, "Set Stress", handleStressClick);
    if (layout.temptedPill) {
      appendPillToggleHitbox(overlay, layout.temptedPill, "Clear Tempted", "Set Tempted", toggleTempted);
    }

    if (layout.tutorRow) {
      overlay.appendChild(
        createHitboxButton(layout.tutorRow.rect, {
          className: "dj-hud-tutor-cycle",
          title: "Click to cycle Tutor",
          onClick: async () => {
            const nextUuid = getNextCycledTutorUuid(data.selectedTutorUuid, data.availableTutors);
            await actor.update({ [`flags.${SYSTEM_ID}.selectedTutorUuid`]: nextUuid });
            refreshStatusCardTokenGraphics(actor.id);
          },
        }),
      );
    }
  }

  // Docked action bar buttons
  if (mode === "downtime") {
    actionBar.appendChild(
      createActionButton(data.willOverindulge ? "Overindulge" : "Indulge Vice", {
        ...(data.willOverindulge ? { className: "is-overindulge" } : {}),
        onClick: () => handleIndulgeVice(actor),
      }),
    );
    actionBar.appendChild(createActionButton("Acquire", { onClick: () => handleAcquire(actor) }));
    actionBar.appendChild(createActionButton("Work", { onClick: () => handleWork(actor) }));
    actionBar.appendChild(
      createActionButton("Recover", {
        disabled: !data.hasHarms,
        onClick: () => handleRecover(actor),
      }),
    );
    actionBar.appendChild(
      createActionButton("Train", {
        disabled: !data.readyToLevel,
        onClick: async () => {
          const tutorDoc = data.selectedTutorUuid
            ? await fromUuid(data.selectedTutorUuid)
            : null;
          const supplyClockDoc = data.selectedTutorSupplyClockUuid
            ? await fromUuid(data.selectedTutorSupplyClockUuid)
            : null;
          await handleTrain(
            actor,
            tutorDoc && "items" in tutorDoc ? tutorDoc : null,
            supplyClockDoc && "items" in supplyClockDoc && supplyClockDoc.type === "clock"
              ? supplyClockDoc
              : null,
          );
        },
      }),
    );
    actionBar.appendChild(
      createActionButton("Coin", {
        ...(data.downtimeSpendCoin ? { className: "is-coin-active" } : {}),
        iconHtml: '<i class="fas fa-coins"></i>',
        title: "Spend 1 Coin / 2 Stash instead of a Downtime action",
        onClick: async () => {
          const cur = getCharacterSystem(actor).downtime.spendCoin;
          await actor.update({ "system.downtime.spendCoin": !cur });
        },
      }),
    );
    return;
  }

  // Compact & Full roll buttons
  actionBar.appendChild(
    createActionButton("Threat", {
      onClick: () => openRollDialog(actor, "threat"),
    }),
  );
  actionBar.appendChild(
    createActionButton("Push", {
      onClick: () => openRollDialog(actor, "push"),
    }),
  );
  if (data.forceSensitive) {
    actionBar.appendChild(
      createActionButton("Use the Force", {
        className: "is-force",
        iconHtml: '<i class="fas fa-bolt"></i>',
        onClick: () => openUseTheForceDialog(actor),
      }),
    );
  }
}

function mountNpcHudControls(
  overlay: HTMLElement,
  actor: Actor,
  tokenDoc: TokenDocument,
  widthPx: number,
  heightPx: number,
): void {
  const sys = getNpcSystem(actor);
  if (!sys.isCohort) return;
  const world = buildCanvasWorldSnapshot();
  const data = buildNpcStatusCardSnapshot(
    { id: actor.id, uuid: actor.uuid, name: actor.name, img: actor.img, system: sys },
    world,
    tokenDoc.texture?.src,
  );
  const layout = computeNpcStatusCardLayout(widthPx, heightPx, data);
  const crew = findCrewForActor(actor);

  if (layout.cohortHarmRow) {
    appendPipHitboxes(overlay, layout.cohortHarmRow, "Cohort Harm", async (clickedVal) => {
      const current = getNpcSystem(actor).cohortHarm;
      const next = clickedVal === 1 && current === 1 ? 0 : Math.min(2, clickedVal);
      if (actor.isOwner || !crew) {
        await actor.update({ "system.cohortHarm": next });
      } else {
        await requestCohortStatusUpdate(crew, actor, { cohortHarm: next });
      }
      refreshStatusCardTokenGraphics(actor.id);
    });
  }

  if (layout.cohortArmorRow?.boxes[0]) {
    overlay.appendChild(
      createHitboxButton(layout.cohortArmorRow.boxes[0], {
        title: "Toggle Cohort Armor",
        onClick: async () => {
          const cur = getNpcSystem(actor).cohortArmor;
          if (actor.isOwner || !crew) {
            await actor.update({ "system.cohortArmor": !cur });
          } else {
            await requestCohortStatusUpdate(crew, actor, { cohortArmor: !cur });
          }
          refreshStatusCardTokenGraphics(actor.id);
        },
      }),
    );
  }
}

function mountZoneHudControls(
  overlay: HTMLElement,
  actor: Actor,
  tokenDoc: TokenDocument,
  widthPx: number,
  heightPx: number,
): void {
  const zSys = getZoneSystem(actor);
  const world = buildCanvasWorldSnapshot();
  const data = buildZoneStatusCardSnapshot(
    { id: actor.id, uuid: actor.uuid, name: actor.name, img: actor.img, system: zSys },
    tokenDoc.texture?.src,
    world,
  );
  const layout = computeZoneStatusCardLayout(widthPx, heightPx, data);
  const crew = findCrewForActor(actor);

  const updateZoneField = async (
    field: "heat" | "known" | "rep",
    val: number | boolean,
  ): Promise<void> => {
    if (crew) {
      await requestZoneStateUpdate(crew, actor, field, val);
    } else if (actor.isOwner || game.user?.isGM === true) {
      const patch: Record<string, unknown> = { [`system.${field}`]: val };
      if (field === "heat" && typeof val === "number" && val >= 8) {
        patch["system.known"] = true;
      }
      await actor.update(patch);
    }
    refreshStatusCardTokenGraphics(actor.id);
  };

  appendPipHitboxes(overlay, layout.heatRow, "Set Heat", async (clickedVal) => {
    const curSys = getZoneSystem(actor);
    const next = computeZoneHeatUpdate(curSys.heat, clickedVal, curSys.known);
    await updateZoneField("heat", next.heat);
  });

  appendPipHitboxes(overlay, layout.repRow, "Set Rep", async (clickedVal) => {
    const cur = getZoneSystem(actor).rep;
    const next = clickedVal === cur ? Math.max(0, cur - 1) : clickedVal;
    await updateZoneField("rep", next);
  });

  appendPillToggleHitbox(
    overlay,
    layout.knownPill,
    "Toggle Known Off",
    "Mark Zone Known",
    () => updateZoneField("known", !getZoneSystem(actor).known),
  );

  if (crew && (crew.isOwner || game.user?.isGM === true)) {
    appendPillToggleHitbox(
      overlay,
      layout.currentZonePill,
      "Clear Current Zone",
      "Set as Current Zone",
      async () => {
        const currentActive = getCrewSystem(crew).activeZoneUuid.trim();
        const isCurrent = Boolean(currentActive && matchesActorRef(currentActive, actor));
        const nextUuid = isCurrent ? "" : actor.uuid;
        await crew.update({ "system.activeZoneUuid": nextUuid });
        refreshStatusCardTokensByType(["zone", "npc", "crew", "character"]);
      },
    );
  }
}

function mountClockHudControls(actionBar: HTMLElement, actor: Actor): void {
  const sys = getClockSystem(actor);
  const totalMax = getTotalClockCapacity(sys.max, sys.count);

  actionBar.appendChild(
    createActionButton("-1", {
      title: "Decrement Clock",
      onClick: () => advanceWorldClock(actor, -1),
    }),
  );

  const numInput = document.createElement("input");
  numInput.type = "number";
  numInput.className = "dj-hud-clock-input";
  numInput.min = "0";
  numInput.max = String(totalMax);
  numInput.value = String(sys.value);
  numInput.title = "Set Clock Segments";
  numInput.addEventListener("change", async () => {
    const cur = getClockSystem(actor).value;
    const raw = Number(numInput.value);
    const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(totalMax, Math.trunc(raw))) : cur;
    if (clamped !== cur) {
      await advanceWorldClock(actor, clamped - cur);
    }
    rerenderTokenHud();
  });
  actionBar.appendChild(numInput);

  actionBar.appendChild(
    createActionButton("+1", {
      title: "Increment Clock",
      onClick: () => advanceWorldClock(actor, 1),
    }),
  );
}

/**
 * Render Disjunctus Token HUD enhancements on Foundry's `#token-hud`:
 * - Mode cycle button on the right HUD column (`PC`, `NPC`, `Crew`, `Faction`, `Zone`, and `Clock`).
 * - 1:1 token-coordinate clickable hitboxes aligned over Status Cards (Stress, Tempted ghost/active,
 *   Full Harm/Trauma invoke triggers, Downtime Tutor cycler, Cohort Harm/Armor, Zone Heat/Rep/Known/Current).
 * - Compact docked bottom action bar (PC combat rolls / Downtime actions / Clock `-1 / value / +1`).
 *
 * @param hud - Foundry `TokenHUD` instance.
 * @param html - HUD root `HTMLElement` or jQuery wrapper.
 */
export function renderDisjunctusTokenHud(hud: unknown, html: unknown): void {
  const el = html instanceof HTMLElement ? html : (html as [HTMLElement] | undefined)?.[0];
  if (!(el instanceof HTMLElement)) return;
  pruneUnneededNativeHudControls(el);
  const tokenObj = (hud as { object?: TokenHudObjectLike })?.object;
  const tokenDoc = tokenObj?.document;
  const actor = tokenObj?.actor;
  if (!tokenDoc || !actor) return;

  const isClock = actor.type === "clock";
  const isCardType = supportsStatusCard(actor.type);
  if (!isClock && !isCardType) return;

  const isCrewEditableTarget =
    (actor.type === "zone" || (actor.type === "npc" && getNpcSystem(actor).isCohort)) &&
    findCrewForActor(actor)?.isOwner === true;
  const canEdit = game.user?.isGM === true || actor.isOwner === true || isCrewEditableTarget;

  // Clean up any stale Disjunctus overlays on re-render
  el.querySelector(".dj-hud-overlay")?.remove();
  el.querySelector(".dj-hud-actionbar")?.remove();
  el.querySelector(".dj-hud-mode-btn")?.remove();
  el.classList.remove("dj-hud-active");

  if (canEdit) {
    const col = el.querySelector<HTMLElement>(".col.right");
    if (col) {
      const btn = document.createElement("button");
      btn.type = "button";
      let isActive = false;
      let tooltip = "Cycle Display Mode";
      if (isClock) {
        const cur = getTokenClockDisplayMode(tokenDoc);
        const next = getNextClockDisplayMode(cur);
        isActive = cur !== "native";
        tooltip = `${getClockDisplayModeLabel(cur)} — click for ${getClockDisplayModeLabel(next)}`;
        btn.innerHTML = '<i class="fa-solid fa-tag"></i>';
      } else {
        const hasParent =
          actor.type === "faction" && getFactionSystem(actor).parentUuid.trim().length > 0;
        const cur = getTokenCardMode(tokenDoc, actor.type, hasParent);
        const next = getNextTokenCardMode(actor.type, cur, hasParent);
        isActive = cur !== "normal";
        tooltip = `${getTokenCardModeLabel(actor.type, cur)} — click for ${getTokenCardModeLabel(actor.type, next)}`;
        btn.innerHTML = '<i class="fa-solid fa-id-card"></i>';
      }
      btn.className = `control-icon dj-hud-mode-btn disjunctus-status-card-hud${isActive ? " active" : ""}`;
      btn.dataset.action = "disjunctusCycleTokenMode";
      btn.title = tooltip;
      btn.setAttribute("data-tooltip", tooltip);
      btn.setAttribute("aria-label", tooltip);
      btn.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        await cycleTokenDisplayMode(tokenDoc);
        rerenderTokenHud();
      });
      col.appendChild(btn);
    }
  }

  const cardActive = isCardType && isTokenStatusCard(tokenDoc);
  if (!cardActive && !isClock) return;

  el.classList.add("dj-hud-active");
  if (!canEdit) return;

  const overlay = document.createElement("div");
  overlay.className = "dj-hud-overlay";
  const actionBar = document.createElement("div");
  actionBar.className = "dj-hud-actionbar";
  const { widthPx, heightPx } = getTokenPixelDimensions(tokenObj, tokenDoc);

  if (isClock) {
    mountClockHudControls(actionBar, actor);
  } else if (actor.type === "character") {
    mountCharacterHudControls(
      overlay,
      actionBar,
      actor as DisjunctusActor,
      tokenDoc,
      widthPx,
      heightPx,
    );
  } else if (actor.type === "npc") {
    mountNpcHudControls(overlay, actor, tokenDoc, widthPx, heightPx);
  } else if (actor.type === "zone") {
    mountZoneHudControls(overlay, actor, tokenDoc, widthPx, heightPx);
  }

  if (actionBar.childElementCount > 0) {
    overlay.appendChild(actionBar);
  }
  el.appendChild(overlay);
  syncOverlayToTokenBounds(el, overlay, tokenObj, tokenDoc, widthPx, heightPx);
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      if (overlay.isConnected) {
        syncOverlayToTokenBounds(el, overlay, tokenObj, tokenDoc, widthPx, heightPx);
      }
    });
  }
}
