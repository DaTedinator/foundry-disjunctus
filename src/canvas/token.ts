import {
  CLOCK_TOKEN_BG_COLOR,
  CLOCK_TOKEN_OUTLINE_COLOR,
  CLOCK_TOKEN_STROKE_COLOR,
  STATUS_CARD_DISPLAY_FONT,
  STATUS_CARD_THEME,
  buildStatusCardSnapshot,
  buildWedgePolygonPoints,
  computeClockTokenLayout,
  computeStatusCardLayout,
  isTokenStatusCard,
  type StatusCardLayout,
  type StatusCardPipRowLayout,
} from "../logic/tokens.js";
import { getClockSystem } from "../types/system.js";

let displayFontLoadStarted = false;

function ensureDisplayFontLoaded(onReady: () => void): void {
  if (displayFontLoadStarted || typeof document === "undefined") return;
  const fonts = (document as unknown as {
    fonts?: { load?: (font: string) => Promise<unknown> };
  }).fonts;
  if (typeof fonts?.load !== "function") return;
  displayFontLoadStarted = true;
  void Promise.allSettled([
    fonts.load('700 24px "Bruno Ace SC"'),
    fonts.load('700 24px "Bruno Ace"'),
  ]).then(() => {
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
  const lbl = createCanvasText(
    labelText,
    {
      fontFamily: "Signika, sans-serif",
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

  const counter = createCanvasText(
    row.counterText,
    {
      fontFamily: "monospace",
      fontSize: row.labelFontSize,
      fontWeight: "700",
      fill: STATUS_CARD_THEME.text,
    },
    1,
    0.5,
    row.counterX,
    row.counterY,
  );
  if (counter) container.addChild(counter);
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

  // Harm label & tallies
  const harmLbl = createCanvasText(
    "HARM",
    {
      fontFamily: "Signika, sans-serif",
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
        fontFamily: "Signika, sans-serif",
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
          fontFamily: "monospace",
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

function addCardTitleText(
  container: PixiContainerInstance,
  characterName: string,
  layout: StatusCardLayout,
): void {
  const titleText = createCanvasText(
    characterName,
    {
      fontFamily: STATUS_CARD_DISPLAY_FONT,
      fontSize: layout.nameFontSize,
      fontWeight: "700",
      fill: STATUS_CARD_THEME.text,
    },
    0,
    0.5,
    layout.nameX,
    layout.nameY,
  );
  if (!titleText) return;
  if (titleText.width > layout.nameMaxWidth && layout.nameMaxWidth > 0) {
    const ratio = layout.nameMaxWidth / titleText.width;
    titleText.scale.set(ratio, ratio);
  }
  container.addChild(titleText);
}

/**
 * Extend Foundry's canvas `Token` placeable class so:
 * - `clock` Actor tokens render crisp, live-updating vector Clocks/Tracks.
 * - `character` tokens with `flags.disjunctus.statusCard = true` render light-mode
 *   PC Status Cards (Name, Stress, Trauma, Harm tallies, and optional raster portrait).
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
      rect: NonNullable<StatusCardLayout["portraitRect"]>,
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

    /**
     * Redraw Clock vectors or PC Status Card overlay according to the linked Actor & token flags.
     */
    refreshVisualOverlay(): void {
      const actor = this.actor;
      const isClock = actor?.type === "clock";
      const isStatusCard = actor?.type === "character" && isTokenStatusCard(this.document);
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
        const data = buildStatusCardSnapshot(
          actor as Parameters<typeof buildStatusCardSnapshot>[0],
          this.document?.texture?.src,
        );
        const layout = computeStatusCardLayout(widthPx, heightPx, data);
        drawStatusCardVectorAndText(container, layout);
        addCardTitleText(container, data.name, layout);

        const pRect = layout.portraitRect;
        const pSrc = data.portraitSrc;
        if (pRect && pSrc) {
          const cached = this.#portraitTextures.get(pSrc);
          if (cached) {
            this.#attachPortraitSprite(container, pRect, cached);
          } else {
            void resolveCanvasTexture(pSrc).then((tex) => {
              if (!tex || this.destroyed || generation !== this.#renderGeneration) return;
              this.#portraitTextures.set(pSrc, tex);
              if (this.#statusCardContainer) {
                this.#attachPortraitSprite(this.#statusCardContainer, pRect, tex);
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

    override async _draw(options?: Record<string, unknown>): Promise<void> {
      await super._draw?.(options);
      this.refreshVisualOverlay();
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
      if (
        (this.actor?.type === "clock" ||
          (this.actor?.type === "character" && isTokenStatusCard(this.document))) &&
        this.mesh
      ) {
        this.mesh.renderable = false;
        this.mesh.alpha = 0;
      }
    }

    override _refreshState(): void {
      super._refreshState?.();
      if (
        (this.actor?.type === "clock" ||
          (this.actor?.type === "character" && isTokenStatusCard(this.document))) &&
        this.mesh
      ) {
        this.mesh.renderable = false;
        this.mesh.alpha = 0;
      }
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
 * Trigger an immediate redraw on any placed PC Status Card tokens linked to `actorId`
 * (called locally on all clients whenever a `character` Actor updates).
 *
 * @param actorId - Updated Character Actor ID.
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
