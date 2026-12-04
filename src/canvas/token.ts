import { getWorldBooleanSetting } from "../logging/settings.js";
import {
  getActiveFontSelection,
  getActiveFontStacks,
  getFontWeights,
} from "../logic/fonts.js";
import {
  STATUS_CARD_THEME,
  buildFactionStatusCardSnapshot,
  buildNpcStatusCardSnapshot,
  buildStatusCardSnapshot,
  buildZoneStatusCardSnapshot,
  computeFactionStatusCardLayout,
  computeNpcStatusCardLayout,
  computeStatusCardLayout,
  computeZoneStatusCardLayout,
  isTokenStatusCard,
  supportsStatusCard,
  type FactionStatusCardLayout,
  type NpcStatusCardLayout,
  type StatusCardLayout,
  type StatusCardPipRowLayout,
  type StatusCardPortraitRect,
  type StatusCardTextSlot,
  type StatusCardWorldSnapshot,
} from "../logic/status-cards.js";
import {
  CLOCK_TOKEN_BG_COLOR,
  CLOCK_TOKEN_OUTLINE_COLOR,
  CLOCK_TOKEN_STROKE_COLOR,
  buildWedgePolygonPoints,
  computeClockTokenLayout,
} from "../logic/tokens.js";
import {
  getCharacterSystem,
  getClockSystem,
  getCrewSystem,
  getFactionSystem,
  getNpcSystem,
  getZoneSystem,
} from "../types/system.js";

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

function drawFilledStrokedCircle(
  gfx: PixiGraphicsInstance,
  cx: number,
  cy: number,
  radius: number,
  fillColor: number,
  strokeColor: number,
  strokeWidth: number,
): void {
  if (typeof gfx.circle === "function" && typeof gfx.fill === "function" && typeof gfx.stroke === "function") {
    gfx.circle(cx, cy, radius)?.fill?.({ color: fillColor })?.stroke?.({ width: strokeWidth, color: strokeColor });
    return;
  }
  gfx.lineStyle?.(strokeWidth, strokeColor, 1);
  gfx.beginFill?.(fillColor, 1);
  gfx.drawCircle?.(cx, cy, radius);
  gfx.endFill?.();
}

function drawFilledStrokedPoly(
  gfx: PixiGraphicsInstance,
  points: number[],
  fillColor: number,
  strokeColor: number,
  strokeWidth: number,
): void {
  if (typeof gfx.poly === "function" && typeof gfx.fill === "function" && typeof gfx.stroke === "function") {
    gfx.poly(points, true)?.fill?.({ color: fillColor })?.stroke?.({ width: strokeWidth, color: strokeColor });
    return;
  }
  gfx.lineStyle?.(strokeWidth, strokeColor, 1);
  gfx.beginFill?.(fillColor, 1);
  gfx.drawPolygon?.(points);
  gfx.endFill?.();
}

function drawFilledStrokedRect(
  gfx: PixiGraphicsInstance,
  x: number,
  y: number,
  width: number,
  height: number,
  fillColor: number,
  strokeColor: number | null,
  strokeWidth: number,
): void {
  if (typeof gfx.rect === "function" && typeof gfx.fill === "function") {
    const chain = gfx.rect(x, y, width, height)?.fill?.({ color: fillColor });
    if (strokeColor !== null && strokeWidth > 0 && typeof gfx.stroke === "function") {
      chain?.stroke?.({ width: strokeWidth, color: strokeColor });
    }
    return;
  }
  gfx.lineStyle?.(strokeColor !== null ? strokeWidth : 0, strokeColor ?? fillColor, strokeColor !== null ? 1 : 0);
  gfx.beginFill?.(fillColor, 1);
  gfx.drawRect?.(x, y, width, height);
  gfx.endFill?.();
}

function drawFilledStrokedRoundedRect(
  gfx: PixiGraphicsInstance,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  fillColor: number,
  strokeColor: number | null,
  strokeWidth: number,
  fillAlpha = 1,
): void {
  if (typeof gfx.roundRect === "function" && typeof gfx.fill === "function") {
    const chain = gfx.roundRect(x, y, width, height, radius)?.fill?.({
      color: fillColor,
      alpha: fillAlpha,
    });
    if (strokeColor !== null && strokeWidth > 0 && typeof gfx.stroke === "function") {
      chain?.stroke?.({ width: strokeWidth, color: strokeColor });
    }
    return;
  }
  gfx.lineStyle?.(strokeColor !== null ? strokeWidth : 0, strokeColor ?? fillColor, strokeColor !== null ? 1 : 0);
  gfx.beginFill?.(fillColor, fillAlpha);
  if (typeof gfx.drawRoundedRect === "function") {
    gfx.drawRoundedRect(x, y, width, height, radius);
  } else {
    gfx.drawRect?.(x, y, width, height);
  }
  gfx.endFill?.();
}

function drawStrokedRoundedRect(
  gfx: PixiGraphicsInstance,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  strokeColor: number,
  strokeWidth: number,
  strokeAlpha: number,
): void {
  if (typeof gfx.roundRect === "function" && typeof gfx.stroke === "function") {
    gfx.roundRect(x, y, width, height, radius)?.stroke?.({
      width: strokeWidth,
      color: strokeColor,
      alpha: strokeAlpha,
    });
    return;
  }
  gfx.lineStyle?.(strokeWidth, strokeColor, strokeAlpha);
  if (typeof gfx.drawRoundedRect === "function") {
    gfx.drawRoundedRect(x, y, width, height, radius);
  } else {
    gfx.drawRect?.(x, y, width, height);
  }
}

function drawLineSegment(
  gfx: PixiGraphicsInstance,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: number,
  strokeWidth: number,
): void {
  if (typeof gfx.moveTo === "function" && typeof gfx.lineTo === "function" && typeof gfx.stroke === "function") {
    gfx.moveTo(x1, y1)?.lineTo?.(x2, y2)?.stroke?.({ width: strokeWidth, color });
    return;
  }
  gfx.lineStyle?.(strokeWidth, color, 1);
  gfx.moveTo?.(x1, y1);
  gfx.lineTo?.(x2, y2);
}

function createCanvasText(
  content: string,
  style: Record<string, unknown>,
  anchorX: number,
  anchorY: number,
  x: number,
  y: number,
): PixiTextInstance | null {
  const TextCtor =
    (typeof PreciseText === "function" ? PreciseText : undefined) ??
    (typeof PIXI !== "undefined" ? PIXI?.Text : undefined);
  if (typeof TextCtor !== "function") return null;
  const label = new TextCtor(content, style);
  label.anchor.set(anchorX, anchorY);
  label.x = x;
  label.y = y;
  return label;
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

/**
 * Render `clock` Actor progress (1–4 pie clocks or multi-row tracks) directly into `gfx`.
 *
 * @param gfx - Target PixiJS Graphics container.
 * @param widthPx - Token width in canvas pixels.
 * @param heightPx - Token height in canvas pixels.
 * @param actor - Clock Actor document.
 */
export function renderClockTokenGraphics(
  gfx: PixiGraphicsInstance,
  widthPx: number,
  heightPx: number,
  actor: Actor,
): void {
  const sys = getClockSystem(actor);
  const layout = computeClockTokenLayout(widthPx, heightPx, {
    value: sys.value,
    max: sys.max,
    count: sys.count,
    type: sys.type,
    category: sys.category,
  });

  gfx.clear();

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
  if (lbl) container.addChild(lbl);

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

function drawStatusCardVectorAndText(
  container: PixiContainerInstance,
  layout: StatusCardLayout,
): void {
  if (typeof PIXI === "undefined" || !PIXI?.Graphics) return;
  const gfx = new PIXI.Graphics();
  container.addChild(gfx);

  drawStatusCardPipRow(container, gfx, "STRESS", layout.stressRow);
  drawStatusCardPipRow(container, gfx, "TRAUMA", layout.traumaRow);

  const { label: labelFont, body: bodyFont } = getActiveFontStacks();

  // Harm label & tallies
  const harmLbl = createCanvasText(
    "HARM",
    {
      fontFamily: labelFont,
      fontSize: layout.harmRow.labelFontSize,
      fontWeight: "700",
      fill: STATUS_CARD_THEME.textMuted,
    },
    0,
    0.5,
    layout.harmRow.labelX,
    layout.harmRow.labelY,
  );
  if (harmLbl) container.addChild(harmLbl);

  if (layout.harmRow.isEmpty) {
    const dash = createCanvasText(
      "—",
      {
        fontFamily: bodyFont,
        fontSize: layout.harmRow.labelFontSize,
        fill: STATUS_CARD_THEME.textMuted,
      },
      0,
      0.5,
      layout.harmRow.emptyX,
      layout.harmRow.emptyY,
    );
    if (dash) container.addChild(dash);
  } else {
    const strokeW = Math.max(1.5, layout.harmRow.labelFontSize * 0.22);
    for (const grp of layout.harmRow.groups) {
      const lvlTxt = createCanvasText(
        grp.label,
        {
          fontFamily: labelFont,
          fontSize: layout.harmRow.labelFontSize,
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
}

function buildCanvasWorldSnapshot(): StatusCardWorldSnapshot {
  const characters: Array<{
    id: string;
    uuid: string;
    contacts: ReturnType<typeof getCharacterSystem>["contacts"];
  }> = [];
  const crews: Array<{
    id: string;
    uuid: string;
    contacts: ReturnType<typeof getCrewSystem>["contacts"];
    relations: ReturnType<typeof getCrewSystem>["relations"];
  }> = [];
  const factions: Array<{ id: string; uuid: string; name: string }> = [];

  const actors = typeof game !== "undefined" ? game?.actors?.contents ?? [] : [];
  for (const actor of actors) {
    if (actor.type === "character") {
      characters.push({
        id: actor.id,
        uuid: actor.uuid,
        contacts: getCharacterSystem(actor).contacts,
      });
    } else if (actor.type === "crew") {
      const crewSys = getCrewSystem(actor);
      crews.push({
        id: actor.id,
        uuid: actor.uuid,
        contacts: crewSys.contacts,
        relations: crewSys.relations,
      });
    } else if (actor.type === "faction") {
      factions.push({ id: actor.id, uuid: actor.uuid, name: actor.name });
    }
  }

  return { characters, crews, factions };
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
  const fontFamily = slot.role === "label" ? stacks.label : stacks.body;
  const txt = createCanvasText(
    slot.text,
    {
      fontFamily,
      fontSize: slot.fontSize,
      fontWeight: slot.bold ? "700" : "400",
      fill: slot.color,
    },
    slot.align === "right" ? 1 : 0,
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

function drawFactionStatusCard(
  container: PixiContainerInstance,
  layout: FactionStatusCardLayout,
  name: string,
): void {
  addCardTitleText(container, name, layout);
  addScaledCanvasText(container, layout.tierText);
  if (layout.statusText) {
    addScaledCanvasText(container, layout.statusText);
  }
  if (layout.subtitleText) {
    addScaledCanvasText(container, layout.subtitleText);
  }
}

function drawZoneStatusCard(
  container: PixiContainerInstance,
  layout: ReturnType<typeof computeZoneStatusCardLayout>,
  name: string,
): void {
  if (typeof PIXI === "undefined" || !PIXI?.Graphics) return;
  const gfx = new PIXI.Graphics();
  container.addChild(gfx);

  addCardTitleText(container, name, layout);
  if (layout.knownText) {
    addScaledCanvasText(container, layout.knownText);
  }
  if (layout.metaText) {
    addScaledCanvasText(container, layout.metaText);
  }
  drawStatusCardPipRow(container, gfx, "HEAT", layout.heatRow);
  drawStatusCardPipRow(container, gfx, "REP", layout.repRow);
}

/**
 * Extend Foundry's canvas `Token` placeable class so:
 * - `clock` Actor tokens render crisp, live-updating vector Clocks/Tracks.
 * - `character`, `npc`, `faction`, and `zone` tokens with `flags.disjunctus.statusCard = true`
 *   render transparent `6:1` holo-blue Tabletop Status Cards.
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
    #clockGraphic: PixiGraphicsInstance | null = null;
    #statusCardContainer: PixiContainerInstance | null = null;
    readonly #portraitTextures = new Map<string, PixiTextureLike>();
    #renderGeneration = 0;

    #ensureClockGraphic(): PixiGraphicsInstance | null {
      if (this.#clockGraphic) return this.#clockGraphic;
      if (typeof PIXI === "undefined" || !PIXI?.Graphics) return null;
      const gfx = new PIXI.Graphics();
      if (typeof this.addChildAt === "function") {
        this.addChildAt(gfx, 0);
      } else {
        this.addChild?.(gfx);
      }
      this.#clockGraphic = gfx;
      return gfx;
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
      const gridSize = typeof canvas !== "undefined" ? canvas?.grid?.size ?? 100 : 100;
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
     * Redraw Clock vectors or PC/NPC/Faction/Zone Status Card overlay according to the linked Actor & token flags.
     */
    refreshVisualOverlay(): void {
      const actor = this.actor;
      const isClock = actor?.type === "clock";
      const isStatusCard = this.#isStatusCardActive();
      const generation = ++this.#renderGeneration;

      if (!isClock && this.#clockGraphic) {
        this.#clockGraphic.clear();
        this.#clockGraphic.visible = false;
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
        const gfx = this.#ensureClockGraphic();
        if (!gfx) return;
        const { widthPx, heightPx } = this.#getPixelDimensions();
        gfx.visible = true;
        renderClockTokenGraphics(gfx, widthPx, heightPx, actor);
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
        let pRect: StatusCardPortraitRect | null = null;
        let pSrc: string | null = null;

        if (actor.type === "character") {
          const data = buildStatusCardSnapshot(
            { name: actor.name, img: actor.img, system: getCharacterSystem(actor) },
            tokenSrc,
          );
          const layout = computeStatusCardLayout(widthPx, heightPx, data);
          drawStatusCardVectorAndText(container, layout);
          addCardTitleText(container, data.name, layout);
          pRect = layout.portraitRect;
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
            buildCanvasWorldSnapshot(),
            tokenSrc,
          );
          const layout = computeNpcStatusCardLayout(widthPx, heightPx, data);
          drawNpcStatusCard(container, layout, data.name);
          pRect = layout.portraitRect;
          pSrc = data.portraitSrc;
        } else if (actor.type === "faction") {
          const data = buildFactionStatusCardSnapshot(
            {
              id: actor.id,
              uuid: actor.uuid,
              name: actor.name,
              img: actor.img,
              system: getFactionSystem(actor),
            },
            buildCanvasWorldSnapshot(),
            tokenSrc,
          );
          const layout = computeFactionStatusCardLayout(widthPx, heightPx, data);
          drawFactionStatusCard(container, layout, data.name);
          pRect = layout.portraitRect;
          pSrc = data.portraitSrc;
        } else if (actor.type === "zone") {
          const data = buildZoneStatusCardSnapshot(
            { name: actor.name, img: actor.img, system: getZoneSystem(actor) },
            tokenSrc,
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
      if (this.#clockGraphic) {
        this.#clockGraphic.destroy?.();
        this.#clockGraphic = null;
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
 * (called locally on all clients whenever a Character, NPC, Faction, or Zone updates).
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
 * Trigger an immediate redraw on placed Status Card tokens matching any Actor type in `actorTypes`
 * (used when a PC/Crew contact standing or relation change affects NPC or Faction tokens).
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
