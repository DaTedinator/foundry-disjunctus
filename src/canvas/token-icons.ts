import type { StatusCardIconBadge, StatusCardPillBadge } from "../logic/status-cards.js";

/**
 * Draw a filled+stroked circle using either Pixi v11+ or legacy v8–10 Graphics API.
 */
export function drawFilledStrokedCircle(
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

/**
 * Draw a filled+stroked polygon using either Pixi v11+ or legacy Graphics API.
 */
export function drawFilledStrokedPoly(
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

/**
 * Draw a filled+stroked rectangle using either Pixi v11+ or legacy Graphics API.
 */
export function drawFilledStrokedRect(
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

/**
 * Draw a filled+stroked rounded rectangle with configurable fill alpha.
 */
export function drawFilledStrokedRoundedRect(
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

/**
 * Draw a stroked-only rounded rectangle outline.
 */
export function drawStrokedRoundedRect(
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

/**
 * Draw a straight line segment with optional alpha.
 */
export function drawLineSegment(
  gfx: PixiGraphicsInstance,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: number,
  strokeWidth: number,
  alpha = 1,
): void {
  if (typeof gfx.moveTo === "function" && typeof gfx.lineTo === "function" && typeof gfx.stroke === "function") {
    gfx.moveTo(x1, y1)?.lineTo?.(x2, y2)?.stroke?.({ width: strokeWidth, color, alpha });
    return;
  }
  gfx.lineStyle?.(strokeWidth, color, alpha);
  gfx.moveTo?.(x1, y1);
  gfx.lineTo?.(x2, y2);
}

/**
 * Instantiate a Foundry `PreciseText` / `PIXI.Text` display object positioned cleanly by anchor.
 */
export function createCanvasText(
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

/**
 * Draw an active `StatusCardPillBadge` onto the canvas card (`pill.active === true` only).
 */
export function drawActiveStatusPill(
  container: PixiContainerInstance,
  gfx: PixiGraphicsInstance,
  pill: StatusCardPillBadge,
  labelFont: string,
): void {
  if (!pill.active) return;
  const radius = Math.max(3, Math.round(pill.rect.height * 0.3));
  if (pill.glow) {
    drawStrokedRoundedRect(
      gfx,
      pill.rect.x - 1,
      pill.rect.y - 1,
      pill.rect.width + 2,
      pill.rect.height + 2,
      radius + 0.5,
      pill.borderColor,
      2,
      0.55,
    );
  }
  drawFilledStrokedRoundedRect(
    gfx,
    pill.rect.x,
    pill.rect.y,
    pill.rect.width,
    pill.rect.height,
    radius,
    pill.fillColor,
    pill.borderColor,
    1.25,
    0.92,
  );
  const txt = createCanvasText(
    pill.text,
    {
      fontFamily: labelFont,
      fontSize: pill.fontSize,
      fontWeight: "700",
      fill: pill.textColor,
    },
    0.5,
    0.5,
    pill.rect.x + pill.rect.width / 2,
    pill.rect.y + pill.rect.height / 2,
  );
  if (txt) {
    const maxW = Math.max(12, pill.rect.width - 4);
    if (txt.width > maxW) {
      const ratio = maxW / txt.width;
      txt.scale.set(ratio, ratio);
    }
    container.addChild(txt);
  }
}

/**
 * Draw crisp vector glyphs for NPC service flags (Merchant Star Wars credit crest, Tutor
 * graduation cap, Vice Purveyor pill capsule) and Faction status flags (Ally banner, At War
 * crossed lightsabers).
 */
export function drawStatusIconBadge(
  gfx: PixiGraphicsInstance,
  badge: StatusCardIconBadge,
): void {
  const { x, y, size, color } = badge;
  const r = size / 2;
  const stroke = Math.max(1.25, size * 0.11);
  const alpha = badge.active ? 1 : 0.45;

  switch (badge.kind) {
    case "merchant": {
      // Galactic Credit "7" crest with double vertical bars
      drawLineSegment(gfx, x - r * 0.55, y - r * 0.72, x + r * 0.6, y - r * 0.72, color, stroke * 1.15, alpha);
      drawLineSegment(gfx, x + r * 0.6, y - r * 0.72, x - r * 0.15, y + r * 0.78, color, stroke * 1.15, alpha);
      drawLineSegment(gfx, x - r * 0.22, y - r * 0.92, x - r * 0.22, y - r * 0.38, color, stroke, alpha);
      drawLineSegment(gfx, x + r * 0.15, y - r * 0.92, x + r * 0.15, y - r * 0.38, color, stroke, alpha);
      drawLineSegment(gfx, x - r * 0.5, y + r * 0.05, x + r * 0.4, y + r * 0.05, color, stroke, alpha);
      break;
    }
    case "tutor": {
      // Mortarboard graduation cap + tassel
      drawFilledStrokedPoly(
        gfx,
        [x, y - r * 0.65, x + r * 0.95, y - r * 0.12, x, y + r * 0.35, x - r * 0.95, y - r * 0.12],
        color,
        color,
        0.75,
      );
      drawFilledStrokedRoundedRect(
        gfx,
        x - r * 0.48,
        y + r * 0.15,
        r * 0.96,
        r * 0.45,
        1.5,
        color,
        null,
        0,
        alpha,
      );
      drawLineSegment(gfx, x + r * 0.8, y - r * 0.08, x + r * 0.8, y + r * 0.62, color, stroke, alpha);
      break;
    }
    case "vicePurveyor": {
      // Diagonal two-tone capsule pill
      drawFilledStrokedRoundedRect(
        gfx,
        x - r * 0.68,
        y - r * 0.34,
        r * 1.36,
        r * 0.68,
        r * 0.34,
        badge.active ? color : 0x1d222a,
        color,
        stroke,
        badge.active ? 0.9 : 0.45,
      );
      drawLineSegment(gfx, x, y - r * 0.32, x, y + r * 0.32, 0x151920, stroke, 0.9);
      break;
    }
    case "allyFlag": {
      // Vertical pole + triangular pennant
      drawLineSegment(gfx, x - r * 0.55, y - r * 0.82, x - r * 0.55, y + r * 0.85, color, stroke * 1.1, alpha);
      drawFilledStrokedPoly(
        gfx,
        [x - r * 0.5, y - r * 0.78, x + r * 0.78, y - r * 0.32, x - r * 0.5, y + r * 0.16],
        color,
        color,
        0.75,
      );
      break;
    }
    case "atWar": {
      // Crossed lightsabers: outer glow blades + bright inner cores + dark hilts
      drawLineSegment(gfx, x - r * 0.78, y - r * 0.78, x + r * 0.55, y + r * 0.55, color, stroke * 1.4, 0.95);
      drawLineSegment(gfx, x + r * 0.78, y - r * 0.78, x - r * 0.55, y + r * 0.55, color, stroke * 1.4, 0.95);
      drawLineSegment(gfx, x - r * 0.72, y - r * 0.72, x + r * 0.4, y + r * 0.4, 0xffffff, stroke * 0.55, 0.95);
      drawLineSegment(gfx, x + r * 0.72, y - r * 0.72, x - r * 0.4, y + r * 0.4, 0xffffff, stroke * 0.55, 0.95);
      drawLineSegment(gfx, x + r * 0.45, y + r * 0.45, x + r * 0.82, y + r * 0.82, 0x9aa6b8, stroke * 1.25, 1);
      drawLineSegment(gfx, x - r * 0.45, y + r * 0.45, x - r * 0.82, y + r * 0.82, 0x9aa6b8, stroke * 1.25, 1);
      break;
    }
    case "locationPin": {
      drawFilledStrokedCircle(gfx, x, y - r * 0.2, r * 0.45, color, color, 0.8);
      drawFilledStrokedPoly(gfx, [x - r * 0.42, y - r * 0.05, x + r * 0.42, y - r * 0.05, x, y + r * 0.82], color, color, 0.5);
      break;
    }
  }
}
