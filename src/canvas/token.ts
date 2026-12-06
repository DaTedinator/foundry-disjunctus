import { getWorldBooleanSetting } from "../logging/settings.js";
import {
  getActiveFontSelection,
  getActiveFontStacks,
  getFontWeights,
} from "../logic/fonts.js";
import {
  STATUS_CARD_THEME,
  buildCharacterCardSnapshot,
  buildCrewStatusCardSnapshot,
  buildFactionStatusCardSnapshot,
  buildNpcStatusCardSnapshot,
  buildZoneStatusCardSnapshot,
  computeCharacterCompactLayout,
  computeCharacterDowntimeLayout,
  computeCharacterFullLayout,
  computeCrewStatusCardLayout,
  computeFactionStatusCardLayout,
  computeNpcStatusCardLayout,
  computeZoneStatusCardLayout,
  getTokenCardMode,
  getTokenClockDisplayMode,
  isTokenStatusCard,
  supportsStatusCard,
  type CharacterDowntimeLayout,
  type CharacterFullLayout,
  type CrewStatusCardLayout,
  type FactionStatusCardLayout,
  type NpcStatusCardLayout,
  type StatusCardHarmRowLayout,
  type StatusCardLayout,
  type StatusCardPipRowLayout,
  type StatusCardPortraitRect,
  type StatusCardTextSlot,
  type StatusCardWorldSnapshot,
  type ZoneStatusCardLayout,
} from "../logic/status-cards.js";
import {
  CLOCK_TOKEN_BG_COLOR,
  CLOCK_TOKEN_OUTLINE_COLOR,
  CLOCK_TOKEN_STROKE_COLOR,
  buildWedgePolygonPoints,
  computeClockTokenLayout,
  formatClockUnderLabel,
  type ClockDisplayMode,
} from "../logic/tokens.js";
import {
  getCharacterSystem,
  getClockSystem,
  getCrewSystem,
  getFactionSystem,
  getNpcSystem,
  getZoneSystem,
} from "../types/system.js";
import {
  createCanvasText,
  drawActiveStatusPill,
  drawFilledStrokedCircle,
  drawFilledStrokedPoly,
  drawFilledStrokedRect,
  drawFilledStrokedRoundedRect,
  drawLineSegment,
  drawStatusIconBadge,
  drawStrokedRoundedRect,
} from "./token-icons.js";

const loadedFontSignatures = new Set<string>();

function ensureDisplayFontLoaded(onReady: () => void): void {
  if (typeof document === "undefined") return;
  const fonts = (document as unknown as {
    fonts?: { load?: (font: string) => Promise<unknown> };
  }).fonts;
  if (typeof fonts?.load !== "function") return;
  const sel = getActiveFontSelection();
  const sig = `${sel.title}|${sel.label}|${sel.body}`;
  if (loadedFontSignatures.has(sig)) return;
  loadedFontSignatures.add(sig);

  const loads: Array<Promise<unknown>> = [];
  for (const fam of new Set([sel.title, sel.label, sel.body])) {
    const weights = getFontWeights(fam);
    const w = weights.includes(700) ? 700 : (weights[weights.length - 1] ?? 400);
    loads.push(fonts.load(`${w} 24px "${fam}"`));
    if (weights.includes(400) && w !== 400) {
      loads.push(fonts.load(`400 16px "${fam}"`));
    }
  }
  void Promise.allSettled(loads).then(() => {
    onReady();
  });
}

function clearContainerChildren(container: PixiContainerInstance): void {
  const removed = container.removeChildren();
  for (const child of removed) {
    if ("mask" in child && child.mask) {
      child.mask = null;
    }
    child.destroy?.();
  }
}

async function resolveCanvasTexture(src: string): Promise<PixiTextureLike | null> {
  const loader =
    (typeof foundry !== "undefined" ? foundry.canvas?.loadTexture : undefined) ??
    (globalThis as { loadTexture?: (path: string) => Promise<unknown> }).loadTexture;
  if (typeof loader !== "function") return null;
  try {
    const tex = (await loader(src)) as Partial<PixiTextureLike> | null | undefined;
    if (tex && typeof tex.width === "number" && tex.width > 0 && typeof tex.height === "number" && tex.height > 0) {
      return tex as PixiTextureLike;
    }
  } catch {
    return null;
  }
  return null;
}

function drawClockShapesFromLayout(
  gfx: PixiGraphicsInstance,
  widthPx: number,
  heightPx: number,
  layout: ReturnType<typeof computeClockTokenLayout>,
): void {
  if (layout.kind === "track") {
    const strokeW = Math.max(1.5, Math.min(widthPx, heightPx) * 0.018);
    for (const row of layout.rows) {
      for (const seg of row) {
        drawFilledStrokedRect(
          gfx,
          seg.x,
          seg.y,
          seg.width,
          seg.height,
          seg.filled ? layout.fillColor : CLOCK_TOKEN_BG_COLOR,
          CLOCK_TOKEN_STROKE_COLOR,
          strokeW,
        );
      }
    }
    return;
  }

  for (const circle of layout.circles) {
    const wedgeStroke = Math.max(1.2, circle.radius * 0.04);
    const outerStroke = Math.max(2, circle.radius * 0.075);

    drawFilledStrokedCircle(
      gfx,
      circle.cx,
      circle.cy,
      circle.radius,
      CLOCK_TOKEN_BG_COLOR,
      CLOCK_TOKEN_OUTLINE_COLOR,
      outerStroke,
    );

    for (let i = 0; i < circle.max; i += 1) {
      const pts = buildWedgePolygonPoints(circle.cx, circle.cy, circle.radius, i, circle.max);
      drawFilledStrokedPoly(
        gfx,
        pts,
        i < circle.filled ? layout.fillColor : CLOCK_TOKEN_BG_COLOR,
        CLOCK_TOKEN_STROKE_COLOR,
        wedgeStroke,
      );
    }
  }
}

/**
 * Render `clock` Actor progress (1–4 pie clocks or multi-row tracks) directly into `gfx`.
 *
 * @param gfx - Target PixiJS Graphics container.
 * @param widthPx - Token width in canvas pixels.
 * @param heightPx - Token height in canvas pixels.
 * @param actor - Clock Actor document.
 * @param displayMode - Clock label mode (`"under" | "overlay" | "native"`).
 */
export function renderClockTokenGraphics(
  gfx: PixiGraphicsInstance,
  widthPx: number,
  heightPx: number,
  actor: Actor,
  displayMode: ClockDisplayMode = "under",
): void {
  const sys = getClockSystem(actor);
  const layout = computeClockTokenLayout(
    widthPx,
    heightPx,
    {
      value: sys.value,
      max: sys.max,
      count: sys.count,
      type: sys.type,
      category: sys.category,
    },
    displayMode,
  );
  gfx.clear();
  drawClockShapesFromLayout(gfx, widthPx, heightPx, layout);
}

function renderClockTokenContainer(
  container: PixiContainerInstance,
  widthPx: number,
  heightPx: number,
  actor: Actor,
  displayMode: ClockDisplayMode,
): void {
  if (typeof PIXI === "undefined" || !PIXI?.Graphics) return;
  const sys = getClockSystem(actor);
  const layout = computeClockTokenLayout(
    widthPx,
    heightPx,
    {
      value: sys.value,
      max: sys.max,
      count: sys.count,
      type: sys.type,
      category: sys.category,
    },
    displayMode,
  );

  const gfx = new PIXI.Graphics();
  container.addChild(gfx);
  drawClockShapesFromLayout(gfx, widthPx, heightPx, layout);

  const slot = layout.labelSlot;
  if (!slot) return;

  const rawClockName = (actor.name ?? "Clock").trim() || "Clock";
  const wrapWidth = Math.max(16, slot.maxWidth - 10);
  const labelString =
    slot.mode === "under"
      ? formatClockUnderLabel(rawClockName, wrapWidth, slot.fontSize, 2)
      : rawClockName;
  const { body: bodyFont } = getActiveFontStacks();
  const txt = createCanvasText(
    labelString,
    {
      fontFamily: bodyFont,
      fontSize: slot.fontSize,
      fontWeight: "700",
      fill: STATUS_CARD_THEME.text,
      align: "center",
      lineHeight: Math.round(slot.fontSize * 1.15),
      wordWrap: true,
      wordWrapWidth: wrapWidth,
      breakWords: true,
    },
    0.5,
    0.5,
    slot.x,
    slot.y,
  );
  if (!txt) return;

  const rawWidth = Math.max(1, txt.width);
  const rawHeight =
    typeof txt.height === "number" && txt.height > 0 ? txt.height : slot.fontSize;
  const textMaxW = Math.max(12, slot.maxWidth - 10);
  const textMaxH = Math.max(10, slot.maxHeight - 6);
  const scaleX = rawWidth > textMaxW ? textMaxW / rawWidth : 1;
  const scaleY = rawHeight > textMaxH ? textMaxH / rawHeight : 1;
  const ratio = Math.min(scaleX, scaleY);
  if (ratio < 1) {
    txt.scale.set(ratio, ratio);
  }

  const finalW = Math.min(slot.maxWidth, rawWidth * ratio + 12);
  const finalH = Math.min(slot.maxHeight, rawHeight * ratio + 6);
  const pillGfx = new PIXI.Graphics();
  drawFilledStrokedRoundedRect(
    pillGfx,
    slot.x - finalW / 2,
    slot.y - finalH / 2,
    finalW,
    finalH,
    Math.max(4, Math.min(8, Math.round(finalH * 0.28))),
    STATUS_CARD_THEME.barBg,
    slot.mode === "overlay" ? STATUS_CARD_THEME.border : null,
    slot.mode === "overlay" ? 1 : 0,
    slot.mode === "overlay" ? 0.62 : 0.78,
  );
  container.addChild(pillGfx);
  container.addChild(txt);
}

function drawStatusCardPipRow(
  container: PixiContainerInstance,
  gfx: PixiGraphicsInstance,
  labelText: string,
  row: StatusCardPipRowLayout,
): void {
  const { label: labelFont } = getActiveFontStacks();
  const lbl = createCanvasText(
    labelText,
    {
      fontFamily: labelFont,
      fontSize: row.labelFontSize,
      fontWeight: "700",
      fill: STATUS_CARD_THEME.textMuted,
    },
    0,
    0.5,
    row.labelX,
    row.labelY,
  );
  if (lbl) {
    if (row.labelMaxWidth > 0 && lbl.width > row.labelMaxWidth) {
      const ratio = row.labelMaxWidth / lbl.width;
      lbl.scale.set(ratio, ratio);
    }
    container.addChild(lbl);
  }

  for (const box of row.boxes) {
    if (!box.filled && row.unfilledGlow) {
      drawStrokedRoundedRect(
        gfx,
        box.x - 1,
        box.y - 1,
        box.width + 2,
        box.height + 2,
        row.pipRadius + 0.5,
        row.unfilledBorderColor,
        row.pipBorderWidth + 1.5,
        0.55,
      );
    }
    drawFilledStrokedRoundedRect(
      gfx,
      box.x,
      box.y,
      box.width,
      box.height,
      row.pipRadius,
      box.filled ? row.filledColor : row.unfilledFillColor,
      box.filled ? row.filledBorderColor : row.unfilledBorderColor,
      row.pipBorderWidth,
      box.filled ? 1 : 0.65,
    );
  }
}

function drawHarmTallyRow(
  container: PixiContainerInstance,
  gfx: PixiGraphicsInstance,
  harmRow: StatusCardHarmRowLayout,
): void {
  const { label: labelFont, body: bodyFont } = getActiveFontStacks();
  const harmLbl = createCanvasText(
    "HARM",
    {
      fontFamily: labelFont,
      fontSize: harmRow.labelFontSize,
      fontWeight: "700",
      fill: STATUS_CARD_THEME.textMuted,
    },
    0,
    0.5,
    harmRow.labelX,
    harmRow.labelY,
  );
  if (harmLbl) {
    if (harmRow.labelMaxWidth > 0 && harmLbl.width > harmRow.labelMaxWidth) {
      const ratio = harmRow.labelMaxWidth / harmLbl.width;
      harmLbl.scale.set(ratio, ratio);
    }
    container.addChild(harmLbl);
  }

  if (harmRow.isEmpty) {
    const dash = createCanvasText(
      "—",
      {
        fontFamily: bodyFont,
        fontSize: harmRow.labelFontSize,
        fill: STATUS_CARD_THEME.textMuted,
      },
      0,
      0.5,
      harmRow.emptyX,
      harmRow.emptyY,
    );
    if (dash) container.addChild(dash);
    return;
  }

  const strokeW = Math.max(1.5, harmRow.labelFontSize * 0.22);
  for (const grp of harmRow.groups) {
    const lvlTxt = createCanvasText(
      grp.label,
      {
        fontFamily: labelFont,
        fontSize: harmRow.labelFontSize,
        fontWeight: "700",
        fill: grp.labelColor,
      },
      0,
      0.5,
      grp.labelX,
      grp.labelY,
    );
    if (lvlTxt) container.addChild(lvlTxt);

    for (const stroke of grp.tallies) {
      drawLineSegment(gfx, stroke.x1, stroke.y1, stroke.x2, stroke.y2, grp.tallyColor, strokeW);
    }
  }
}

/**
 * Snapshot all world Characters, Crews, Factions, NPCs, Zones, and Supply Clocks
 * for Status Card layout calculation and Token HUD hitboxes.
 *
 * @returns Immutable world snapshot.
 */
export function buildCanvasWorldSnapshot(): StatusCardWorldSnapshot {
  const characters: Array<{
    id: string;
    uuid: string;
    contacts: ReturnType<typeof getCharacterSystem>["contacts"];
    vicePurveyors: readonly string[];
  }> = [];
  const crews: Array<{
    id: string;
    uuid: string;
    name: string;
    activeZoneUuid: string;
    zones: readonly string[];
    contacts: ReturnType<typeof getCrewSystem>["contacts"];
    relations: ReturnType<typeof getCrewSystem>["relations"];
    armoryItems: Array<{ id: string; name: string; type: string; system: Record<string, unknown> }>;
  }> = [];
  const factions: Array<{ id: string; uuid: string; name: string }> = [];
  const npcs: Array<{ id: string; uuid: string; name: string; system: Record<string, unknown> }> = [];
  const zones: Array<{
    id: string;
    uuid: string;
    name: string;
    known: boolean;
    pointOfContactUuid: string;
    npcs: ReturnType<typeof getZoneSystem>["npcs"];
    tutors: ReturnType<typeof getZoneSystem>["tutors"];
    merchants: ReturnType<typeof getZoneSystem>["merchants"];
    medics: ReturnType<typeof getZoneSystem>["medics"];
  }> = [];
  const supplyClocks: Array<{
    id: string;
    uuid: string;
    name: string;
    supplyNpcs: readonly string[];
    gearItems: Array<{ id: string; name: string; type: string; system: Record<string, unknown> }>;
  }> = [];

  const actors = typeof game !== "undefined" ? game?.actors?.contents ?? [] : [];
  for (const actor of actors) {
    if (actor.type === "character") {
      const charSys = getCharacterSystem(actor);
      characters.push({
        id: actor.id,
        uuid: actor.uuid,
        contacts: charSys.contacts,
        vicePurveyors: charSys.vicePurveyors,
      });
    } else if (actor.type === "crew") {
      const crewSys = getCrewSystem(actor);
      crews.push({
        id: actor.id,
        uuid: actor.uuid,
        name: actor.name,
        activeZoneUuid: crewSys.activeZoneUuid,
        zones: crewSys.zones,
        contacts: crewSys.contacts,
        relations: crewSys.relations,
        armoryItems: actor.items.contents.map((i) => ({
          id: i.id,
          name: i.name,
          type: i.type,
          system: i.system ?? {},
        })),
      });
    } else if (actor.type === "faction") {
      factions.push({ id: actor.id, uuid: actor.uuid, name: actor.name });
    } else if (actor.type === "npc") {
      npcs.push({ id: actor.id, uuid: actor.uuid, name: actor.name, system: actor.system ?? {} });
    } else if (actor.type === "zone") {
      const zSys = getZoneSystem(actor);
      zones.push({
        id: actor.id,
        uuid: actor.uuid,
        name: actor.name,
        known: zSys.known,
        pointOfContactUuid: zSys.pointOfContactUuid,
        npcs: zSys.npcs,
        tutors: zSys.tutors,
        merchants: zSys.merchants,
        medics: zSys.medics,
      });
    } else if (actor.type === "clock") {
      const cSys = getClockSystem(actor);
      if (cSys.category === "supply") {
        supplyClocks.push({
          id: actor.id,
          uuid: actor.uuid,
          name: actor.name,
          supplyNpcs: cSys.supplyNpcs,
          gearItems: actor.items.contents.map((i) => ({
            id: i.id,
            name: i.name,
            type: i.type,
            system: i.system ?? {},
          })),
        });
      }
    }
  }

  return { characters, crews, factions, npcs, zones, supplyClocks };
}

function addCardTitleText(
  container: PixiContainerInstance,
  title: string,
  opts: {
    readonly nameX: number;
    readonly nameY: number;
    readonly nameFontSize: number;
    readonly nameMaxWidth: number;
  },
): void {
  const { title: titleFont } = getActiveFontStacks();
  const titleText = createCanvasText(
    title,
    {
      fontFamily: titleFont,
      fontSize: opts.nameFontSize,
      fontWeight: "700",
      fill: STATUS_CARD_THEME.text,
    },
    0,
    0.5,
    opts.nameX,
    opts.nameY,
  );
  if (!titleText) return;
  if (titleText.width > opts.nameMaxWidth && opts.nameMaxWidth > 0) {
    const ratio = opts.nameMaxWidth / titleText.width;
    titleText.scale.set(ratio, ratio);
  }
  container.addChild(titleText);
}

function addScaledCanvasText(container: PixiContainerInstance, slot: StatusCardTextSlot): void {
  const stacks = getActiveFontStacks();
  const fontFamily =
    slot.role === "label" ? stacks.label : slot.role === "title" ? stacks.title : stacks.body;
  const anchorX = slot.align === "right" ? 1 : slot.align === "center" ? 0.5 : 0;
  const txt = createCanvasText(
    slot.text,
    {
      fontFamily,
      fontSize: slot.fontSize,
      fontWeight: slot.bold ? "700" : "400",
      fill: slot.color,
    },
    anchorX,
    0.5,
    slot.x,
    slot.y,
  );
  if (!txt) return;
  if (txt.width > slot.maxWidth && slot.maxWidth > 0) {
    const ratio = slot.maxWidth / txt.width;
    txt.scale.set(ratio, ratio);
  }
  container.addChild(txt);
}

function drawCharacterCompactCard(
  container: PixiContainerInstance,
  layout: StatusCardLayout,
  name: string,
): void {
  if (typeof PIXI === "undefined" || !PIXI?.Graphics) return;
  const gfx = new PIXI.Graphics();
  container.addChild(gfx);
  const { label: labelFont } = getActiveFontStacks();

  drawStatusCardPipRow(container, gfx, "STRESS", layout.stressRow);
  drawStatusCardPipRow(container, gfx, "TRAUMA", layout.traumaRow);
  drawHarmTallyRow(container, gfx, layout.harmRow);
  if (layout.temptedPill) drawActiveStatusPill(container, gfx, layout.temptedPill, labelFont);
  if (layout.edgeText) addScaledCanvasText(container, layout.edgeText);
  addCardTitleText(container, name, layout);
}

function drawCharacterFullCard(
  container: PixiContainerInstance,
  layout: CharacterFullLayout,
  name: string,
): void {
  if (typeof PIXI === "undefined" || !PIXI?.Graphics) return;
  const gfx = new PIXI.Graphics();
  container.addChild(gfx);
  const { label: labelFont, body: bodyFont } = getActiveFontStacks();

  addCardTitleText(container, name, layout);
  if (layout.temptedPill) drawActiveStatusPill(container, gfx, layout.temptedPill, labelFont);
  addScaledCanvasText(container, layout.edgeText);
  if (layout.loadText) addScaledCanvasText(container, layout.loadText);
  drawStatusCardPipRow(container, gfx, "STRESS", layout.stressRow);

  drawLineSegment(gfx, layout.dividerH.x1, layout.dividerH.y, layout.dividerH.x2, layout.dividerH.y, STATUS_CARD_THEME.border, 1, 0.5);
  drawLineSegment(gfx, layout.dividerV.x, layout.dividerV.y1, layout.dividerV.x, layout.dividerV.y2, STATUS_CARD_THEME.border, 1, 0.4);

  addScaledCanvasText(container, layout.harmHeader);
  if (layout.harmEmptyText) addScaledCanvasText(container, layout.harmEmptyText);
  for (const hSlot of layout.harmEntries) {
    drawFilledStrokedRoundedRect(
      gfx,
      hSlot.rect.x,
      hSlot.rect.y,
      hSlot.rect.width,
      hSlot.rect.height,
      3,
      STATUS_CARD_THEME.surface,
      hSlot.color,
      1,
      0.85,
    );
    addScaledCanvasText(container, {
      text: hSlot.text,
      x: hSlot.rect.x + 4,
      y: hSlot.rect.y + hSlot.rect.height / 2,
      fontSize: hSlot.fontSize,
      maxWidth: Math.max(12, hSlot.rect.width - 8),
      color: hSlot.color,
      align: "left",
      bold: true,
      role: "body",
    });
  }

  addScaledCanvasText(container, layout.traumaHeader);
  if (layout.traumaEmptyText) addScaledCanvasText(container, layout.traumaEmptyText);
  for (const tSlot of layout.traumaEntries) {
    drawFilledStrokedRoundedRect(
      gfx,
      tSlot.rect.x,
      tSlot.rect.y,
      tSlot.rect.width,
      tSlot.rect.height,
      3,
      STATUS_CARD_THEME.surface,
      STATUS_CARD_THEME.stress,
      1,
      0.85,
    );
    addScaledCanvasText(container, {
      text: tSlot.text,
      x: tSlot.rect.x + 4,
      y: tSlot.rect.y + tSlot.rect.height / 2,
      fontSize: tSlot.fontSize,
      maxWidth: Math.max(12, tSlot.rect.width - 8),
      color: tSlot.color,
      align: "left",
      bold: true,
      role: "body",
    });
  }

  addScaledCanvasText(container, layout.itemsHeader);
  if (layout.itemsEmptyText) addScaledCanvasText(container, layout.itemsEmptyText);
  for (const line of layout.itemLines) {
    const itemTxt = createCanvasText(
      line.text,
      {
        fontFamily: bodyFont,
        fontSize: line.fontSize,
        fill: line.color,
      },
      0,
      0.5,
      line.x,
      line.y,
    );
    if (itemTxt) {
      if (itemTxt.width > line.maxWidth && line.maxWidth > 0) {
        const ratio = line.maxWidth / itemTxt.width;
        itemTxt.scale.set(ratio, ratio);
      }
      container.addChild(itemTxt);
    }
  }
}

function drawCharacterDowntimeCard(
  container: PixiContainerInstance,
  layout: CharacterDowntimeLayout,
  name: string,
): void {
  if (typeof PIXI === "undefined" || !PIXI?.Graphics) return;
  const gfx = new PIXI.Graphics();
  container.addChild(gfx);
  const { label: labelFont } = getActiveFontStacks();

  addCardTitleText(container, name, layout);
  if (layout.temptedPill) drawActiveStatusPill(container, gfx, layout.temptedPill, labelFont);
  drawHarmTallyRow(container, gfx, layout.harmRow);
  drawStatusCardPipRow(container, gfx, "STRESS", layout.stressRow);
  drawLineSegment(gfx, layout.dividerH.x1, layout.dividerH.y, layout.dividerH.x2, layout.dividerH.y, STATUS_CARD_THEME.border, 1, 0.5);

  addScaledCanvasText(container, layout.actionsLabel);
  for (const pip of layout.actionPips) {
    drawFilledStrokedRoundedRect(
      gfx,
      pip.x,
      pip.y,
      pip.width,
      pip.height,
      pip.radius,
      pip.fillColor,
      pip.borderColor,
      pip.borderWidth,
      pip.filled ? 1 : 0.72,
    );
  }

  if (layout.tutorRow) {
    addScaledCanvasText(container, layout.tutorRow.label);
    drawFilledStrokedRoundedRect(
      gfx,
      layout.tutorRow.rect.x,
      layout.tutorRow.rect.y,
      layout.tutorRow.rect.width,
      layout.tutorRow.rect.height,
      4,
      STATUS_CARD_THEME.surface,
      STATUS_CARD_THEME.border,
      1,
      0.75,
    );
    addScaledCanvasText(container, layout.tutorRow.valueText);
  }
}

function drawNpcStatusCard(
  container: PixiContainerInstance,
  layout: NpcStatusCardLayout,
  name: string,
): void {
  if (typeof PIXI === "undefined" || !PIXI?.Graphics) return;
  const gfx = new PIXI.Graphics();
  container.addChild(gfx);

  if (layout.standingTriangle) {
    drawFilledStrokedPoly(
      gfx,
      [...layout.standingTriangle.points],
      layout.standingTriangle.color,
      layout.standingTriangle.color,
      0.75,
    );
  }

  addCardTitleText(container, name, layout);
  for (const badge of layout.serviceIcons) {
    drawStatusIconBadge(gfx, badge);
  }

  if (layout.cohortHarmRow) {
    drawStatusCardPipRow(container, gfx, "HARM", layout.cohortHarmRow);
  }
  if (layout.cohortArmorRow) {
    drawStatusCardPipRow(container, gfx, "ARMOR", layout.cohortArmorRow);
  }
  if (layout.topRightText) {
    addScaledCanvasText(container, layout.topRightText);
  }
  if (layout.subtitleText) {
    addScaledCanvasText(container, layout.subtitleText);
  }
}

function drawCrewStatusCard(
  container: PixiContainerInstance,
  layout: CrewStatusCardLayout,
  name: string,
): void {
  if (typeof PIXI === "undefined" || !PIXI?.Graphics) return;
  const gfx = new PIXI.Graphics();
  container.addChild(gfx);

  addCardTitleText(container, name, layout);
  addScaledCanvasText(container, layout.tierText);
  if (layout.activeZoneText) {
    addScaledCanvasText(container, layout.activeZoneText);
  }
  drawStatusCardPipRow(container, gfx, "INFAMY", layout.infamyRow);
  if (layout.metaText) {
    addScaledCanvasText(container, layout.metaText);
  }
}

function drawFactionStatusCard(
  container: PixiContainerInstance,
  layout: FactionStatusCardLayout,
  name: string,
): void {
  if (typeof PIXI === "undefined" || !PIXI?.Graphics) return;
  const gfx = new PIXI.Graphics();
  container.addChild(gfx);

  if (layout.treeConnector) {
    const tc = layout.treeConnector;
    drawLineSegment(gfx, tc.x1, tc.y1, tc.cornerX, tc.cornerY, STATUS_CARD_THEME.border, 1.75, 0.85);
    drawLineSegment(gfx, tc.cornerX, tc.cornerY, tc.x2, tc.cornerY, STATUS_CARD_THEME.border, 1.75, 0.85);
  }
  addCardTitleText(container, name, layout);
  addScaledCanvasText(container, layout.tierText);
  if (layout.statusText) {
    addScaledCanvasText(container, layout.statusText);
  }
  if (layout.statusIcon) {
    drawStatusIconBadge(gfx, layout.statusIcon);
  }
  if (layout.subtitleText) {
    addScaledCanvasText(container, layout.subtitleText);
  }
}

function drawZoneStatusCard(
  container: PixiContainerInstance,
  layout: ZoneStatusCardLayout,
  name: string,
): void {
  if (typeof PIXI === "undefined" || !PIXI?.Graphics) return;
  const gfx = new PIXI.Graphics();
  container.addChild(gfx);
  const { label: labelFont } = getActiveFontStacks();

  addCardTitleText(container, name, layout);
  drawActiveStatusPill(container, gfx, layout.currentZonePill, labelFont);
  drawActiveStatusPill(container, gfx, layout.knownPill, labelFont);
  if (layout.metaText) {
    addScaledCanvasText(container, layout.metaText);
  }
  drawStatusCardPipRow(container, gfx, "HEAT", layout.heatRow);
  drawStatusCardPipRow(container, gfx, "REP", layout.repRow);
}

/**
 * Extend Foundry's canvas `Token` placeable class so:
 * - `clock` Actor tokens render crisp vector Clocks/Tracks with 3 selectable label modes.
 * - `character`, `npc`, `crew`, `faction`, and `zone` tokens with a non-`"normal"` mode
 *   render transparent holo-blue Tabletop Status Cards tailored for 80px+ grids.
 *
 * Safe no-op in headless Node unit tests where `foundry.canvas` / `PIXI` are absent.
 */
export function registerDisjunctusTokenClass(): void {
  const BaseToken =
    typeof foundry !== "undefined" ? foundry.canvas?.placeables?.Token : undefined;
  if (typeof BaseToken !== "function" || typeof CONFIG === "undefined" || !CONFIG.Token) {
    return;
  }

  class DisjunctusToken extends BaseToken {
    #clockContainer: PixiContainerInstance | null = null;
    #statusCardContainer: PixiContainerInstance | null = null;
    readonly #portraitTextures = new Map<string, PixiTextureLike>();
    #renderGeneration = 0;

    #ensureClockContainer(): PixiContainerInstance | null {
      if (this.#clockContainer) return this.#clockContainer;
      if (typeof PIXI === "undefined" || !PIXI?.Container) return null;
      const cont = new PIXI.Container();
      if (typeof this.addChildAt === "function") {
        this.addChildAt(cont, 0);
      } else {
        this.addChild?.(cont);
      }
      this.#clockContainer = cont;
      return cont;
    }

    #ensureStatusCardContainer(): PixiContainerInstance | null {
      if (this.#statusCardContainer) return this.#statusCardContainer;
      if (typeof PIXI === "undefined" || !PIXI?.Container) return null;
      const cont = new PIXI.Container();
      if (typeof this.addChildAt === "function") {
        this.addChildAt(cont, 0);
      } else {
        this.addChild?.(cont);
      }
      this.#statusCardContainer = cont;
      return cont;
    }

    #getPixelDimensions(): { readonly widthPx: number; readonly heightPx: number } {
      const gridSize = typeof canvas !== "undefined" ? canvas?.grid?.size ?? 80 : 80;
      const widthPx =
        typeof this.w === "number" && this.w > 0
          ? this.w
          : Math.max(1, this.document?.width ?? 1) * gridSize;
      const heightPx =
        typeof this.h === "number" && this.h > 0
          ? this.h
          : Math.max(1, this.document?.height ?? 1) * gridSize;
      return { widthPx, heightPx };
    }

    #attachPortraitSprite(
      container: PixiContainerInstance,
      rect: StatusCardPortraitRect,
      texture: PixiTextureLike,
    ): void {
      if (typeof PIXI === "undefined" || !PIXI?.Sprite || !PIXI?.Graphics) return;
      const sprite = new PIXI.Sprite(texture);
      const scale = Math.max(rect.size / texture.width, rect.size / texture.height);
      sprite.anchor.set(0.5);
      sprite.x = rect.x + rect.size / 2;
      sprite.y = rect.y + rect.size / 2;
      sprite.scale.set(scale, scale);

      const mask = new PIXI.Graphics();
      drawFilledStrokedRoundedRect(
        mask,
        rect.x,
        rect.y,
        rect.size,
        rect.size,
        rect.radius,
        0xffffff,
        null,
        0,
      );
      sprite.mask = mask;
      container.addChild(mask);
      container.addChild(sprite);
    }

    #isStatusCardActive(): boolean {
      return Boolean(
        this.actor && supportsStatusCard(this.actor.type) && isTokenStatusCard(this.document),
      );
    }

    /**
     * Redraw Clock vectors/labels or Status Card overlay according to linked Actor & token flags.
     */
    refreshVisualOverlay(): void {
      const actor = this.actor;
      const isClock = actor?.type === "clock";
      const isStatusCard = this.#isStatusCardActive();
      const generation = ++this.#renderGeneration;

      if (!isClock && this.#clockContainer) {
        clearContainerChildren(this.#clockContainer);
        this.#clockContainer.visible = false;
      }
      if (!isStatusCard && this.#statusCardContainer) {
        clearContainerChildren(this.#statusCardContainer);
        this.#statusCardContainer.visible = false;
      }

      if (isClock && actor) {
        if (this.mesh) {
          this.mesh.renderable = false;
          this.mesh.alpha = 0;
        }
        const container = this.#ensureClockContainer();
        if (!container) return;
        clearContainerChildren(container);
        container.visible = true;
        ensureDisplayFontLoaded(() => {
          const placeables = typeof canvas !== "undefined" ? canvas?.tokens?.placeables ?? [] : [];
          for (const tok of placeables) {
            if (tok.actor?.type === "clock") tok.refreshClockGraphic?.();
          }
        });
        const { widthPx, heightPx } = this.#getPixelDimensions();
        renderClockTokenContainer(container, widthPx, heightPx, actor, getTokenClockDisplayMode(this.document));
        return;
      }

      if (isStatusCard && actor) {
        if (this.mesh) {
          this.mesh.renderable = false;
          this.mesh.alpha = 0;
        }
        const container = this.#ensureStatusCardContainer();
        if (!container) return;
        clearContainerChildren(container);
        container.visible = true;

        ensureDisplayFontLoaded(() => {
          const placeables = typeof canvas !== "undefined" ? canvas?.tokens?.placeables ?? [] : [];
          for (const tok of placeables) {
            if (isTokenStatusCard(tok.document)) {
              tok.refreshStatusCardGraphic?.();
            }
          }
        });

        const { widthPx, heightPx } = this.#getPixelDimensions();
        const tokenSrc = this.document?.texture?.src;
        const world = buildCanvasWorldSnapshot();
        let pRect: StatusCardPortraitRect | null = null;
        let pSrc: string | null = null;

        if (actor.type === "character") {
          const charSys = getCharacterSystem(actor);
          const mode = getTokenCardMode(this.document, "character");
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
            tokenSrc,
          );
          if (mode === "compact") {
            const layout = computeCharacterCompactLayout(widthPx, heightPx, data);
            drawCharacterCompactCard(container, layout, data.name);
            pRect = layout.portraitRect;
          } else if (mode === "downtime") {
            const layout = computeCharacterDowntimeLayout(widthPx, heightPx, data);
            drawCharacterDowntimeCard(container, layout, data.name);
            pRect = layout.portraitRect;
          } else {
            const layout = computeCharacterFullLayout(widthPx, heightPx, data);
            drawCharacterFullCard(container, layout, data.name);
            pRect = layout.portraitRect;
          }
          pSrc = data.portraitSrc;
        } else if (actor.type === "npc") {
          const data = buildNpcStatusCardSnapshot(
            {
              id: actor.id,
              uuid: actor.uuid,
              name: actor.name,
              img: actor.img,
              system: getNpcSystem(actor),
            },
            world,
            tokenSrc,
          );
          const layout = computeNpcStatusCardLayout(widthPx, heightPx, data);
          drawNpcStatusCard(container, layout, data.name);
          pRect = layout.portraitRect;
          pSrc = data.portraitSrc;
        } else if (actor.type === "crew") {
          const data = buildCrewStatusCardSnapshot(
            { name: actor.name, img: actor.img, system: getCrewSystem(actor) },
            world,
            tokenSrc,
          );
          const layout = computeCrewStatusCardLayout(widthPx, heightPx, data);
          drawCrewStatusCard(container, layout, data.name);
          pRect = layout.portraitRect;
          pSrc = data.portraitSrc;
        } else if (actor.type === "faction") {
          const facSys = getFactionSystem(actor);
          const hasParent = facSys.parentUuid.trim().length > 0;
          const rawMode = getTokenCardMode(this.document, "faction", hasParent);
          const mode = rawMode === "subfaction" ? "subfaction" : "default";
          const data = buildFactionStatusCardSnapshot(
            {
              id: actor.id,
              uuid: actor.uuid,
              name: actor.name,
              img: actor.img,
              system: facSys,
            },
            world,
            tokenSrc,
          );
          const layout = computeFactionStatusCardLayout(widthPx, heightPx, data, mode);
          drawFactionStatusCard(container, layout, data.name);
          pRect = layout.portraitRect;
          pSrc = data.portraitSrc;
        } else if (actor.type === "zone") {
          const data = buildZoneStatusCardSnapshot(
            {
              id: actor.id,
              uuid: actor.uuid,
              name: actor.name,
              img: actor.img,
              system: getZoneSystem(actor),
            },
            tokenSrc,
            world,
          );
          const layout = computeZoneStatusCardLayout(widthPx, heightPx, data);
          drawZoneStatusCard(container, layout, data.name);
          pRect = layout.portraitRect;
          pSrc = data.portraitSrc;
        }

        if (pRect && pSrc) {
          const targetRect = pRect;
          const cached = this.#portraitTextures.get(pSrc);
          if (cached) {
            this.#attachPortraitSprite(container, targetRect, cached);
          } else {
            void resolveCanvasTexture(pSrc).then((tex) => {
              if (!tex || this.destroyed || generation !== this.#renderGeneration) return;
              this.#portraitTextures.set(pSrc, tex);
              if (this.#statusCardContainer) {
                this.#attachPortraitSprite(this.#statusCardContainer, targetRect, tex);
              }
            });
          }
        }
        return;
      }

      if (this.mesh) {
        this.mesh.renderable = true;
        this.mesh.alpha = 1;
      }
    }

    refreshClockGraphic(): void {
      this.refreshVisualOverlay();
    }

    refreshStatusCardGraphic(): void {
      this.refreshVisualOverlay();
    }

    #suppressRulerIfDisabled(): void {
      if (this.ruler && getWorldBooleanSetting("disableTokenAnimationsAndRuler")) {
        this.ruler.visible = false;
        this.ruler.renderable = false;
      }
    }

    override async _draw(options?: Record<string, unknown>): Promise<void> {
      await super._draw?.(options);
      this.refreshVisualOverlay();
      this.#suppressRulerIfDisabled();
    }

    override _refreshSize(): void {
      super._refreshSize?.();
      this.refreshVisualOverlay();
    }

    override _refreshMesh(): void {
      super._refreshMesh?.();
      this.refreshVisualOverlay();
    }

    override _refreshVisibility(): void {
      super._refreshVisibility?.();
      if ((this.actor?.type === "clock" || this.#isStatusCardActive()) && this.mesh) {
        this.mesh.renderable = false;
        this.mesh.alpha = 0;
      }
      this.#suppressRulerIfDisabled();
    }

    override _refreshState(): void {
      super._refreshState?.();
      if ((this.actor?.type === "clock" || this.#isStatusCardActive()) && this.mesh) {
        this.mesh.renderable = false;
        this.mesh.alpha = 0;
      }
      this.#suppressRulerIfDisabled();
    }

    override _refreshRulerDisplay(): void {
      super._refreshRulerDisplay?.();
      this.#suppressRulerIfDisabled();
    }

    override _onDragLeftStart(event: unknown): void {
      super._onDragLeftStart?.(event);
      this.#suppressRulerIfDisabled();
    }

    override _onDragLeftMove(event: unknown): void {
      super._onDragLeftMove?.(event);
      this.#suppressRulerIfDisabled();
    }

    override destroy(options?: unknown): void {
      this.#renderGeneration += 1;
      if (this.#clockContainer) {
        clearContainerChildren(this.#clockContainer);
        this.#clockContainer.destroy?.();
        this.#clockContainer = null;
      }
      if (this.#statusCardContainer) {
        clearContainerChildren(this.#statusCardContainer);
        this.#statusCardContainer.destroy?.();
        this.#statusCardContainer = null;
      }
      this.#portraitTextures.clear();
      super.destroy?.(options);
    }
  }

  CONFIG.Token.objectClass = DisjunctusToken;
}

/**
 * Trigger an immediate vector redraw on any canvas tokens linked to `actorId`
 * (called locally whenever a `clock` Actor updates).
 *
 * @param actorId - Updated Clock Actor ID.
 */
export function refreshClockTokenGraphics(actorId: string): void {
  const placeables = typeof canvas !== "undefined" ? canvas?.tokens?.placeables ?? [] : [];
  for (const token of placeables) {
    if (token.actor?.id === actorId || token.document?.actorId === actorId) {
      token.refreshClockGraphic?.();
    }
  }
}

/**
 * Trigger an immediate redraw on any placed Status Card tokens linked to `actorId`
 * (called locally on all clients whenever a Character, NPC, Crew, Faction, or Zone updates).
 *
 * @param actorId - Updated Actor ID.
 */
export function refreshStatusCardTokenGraphics(actorId: string): void {
  const placeables = typeof canvas !== "undefined" ? canvas?.tokens?.placeables ?? [] : [];
  for (const token of placeables) {
    if (
      (token.actor?.id === actorId || token.document?.actorId === actorId) &&
      isTokenStatusCard(token.document)
    ) {
      token.refreshStatusCardGraphic?.();
    }
  }
}

/**
 * Trigger an immediate redraw on placed Status Card tokens matching any Actor type in `actorTypes`.
 *
 * @param actorTypes - Target Actor types whose placed Status Card tokens should redraw.
 */
export function refreshStatusCardTokensByType(actorTypes: readonly string[]): void {
  const placeables = typeof canvas !== "undefined" ? canvas?.tokens?.placeables ?? [] : [];
  for (const token of placeables) {
    const actorType = token.actor?.type;
    if (actorType && actorTypes.includes(actorType) && isTokenStatusCard(token.document)) {
      token.refreshStatusCardGraphic?.();
    }
  }
}
