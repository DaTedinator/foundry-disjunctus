import type { Alignment } from "../data/constants.js";
import { capitalizeLabel, escapeHtml } from "./text.js";

/**
 * Single chosen option card (and its resolved effect lines) displayed inside
 * a Level-Up or Clock Completion public chat card.
 */
export interface PublicLogCardChoice {
  readonly title: string;
  readonly subtitle?: string;
  readonly badge?: string;
  readonly isBonus?: boolean;
  readonly effects: readonly string[];
}

/**
 * Discriminated union of all rich public display chat log payloads.
 */
export type PublicLogPayload =
  | {
      readonly kind: "enterTemptation";
      readonly actorName: string;
      readonly reason?: string;
      readonly alignment?: Alignment | null;
    }
  | {
      readonly kind: "breakTemptation";
      readonly actorName: string;
      readonly pastVerb: string;
      readonly tenetNumber: number;
      readonly newTenetText: string;
      readonly originalTenetText?: string;
      readonly reclaimedAttribute?: { readonly before: string; readonly after: string } | null;
      readonly forcePip?: {
        readonly actionLabel: string;
        readonly attributeLabel: string;
        readonly before: number;
        readonly after: number;
      } | null;
      readonly clearedTemptation?: boolean;
      readonly unlockedActualization?: boolean;
    }
  | {
      readonly kind: "actualize";
      readonly actorName: string;
      readonly heritageName?: string;
      readonly fulfilmentAbilityName?: string;
      readonly stressBonus?: number;
    }
  | {
      readonly kind: "trauma";
      readonly actorName: string;
      readonly condition: string;
      readonly totalTraumas: number;
      readonly maxTrauma: number;
      readonly allConditions?: readonly string[];
      readonly clearedStress?: boolean;
      readonly exitedTemptation?: boolean;
    }
  | {
      readonly kind: "harm";
      readonly actorName: string;
      readonly harmLabel: string;
      readonly harmLevel: 1 | 2 | 3 | 4;
      readonly clearedHealingFrom?: number;
    }
  | {
      readonly kind: "levelUp";
      readonly actorName: string;
      readonly title: string;
      readonly isCrew?: boolean;
      readonly cards: readonly PublicLogCardChoice[];
      readonly bonusEffects?: readonly string[];
    }
  | {
      readonly kind: "clockComplete";
      readonly actorName: string;
      readonly clockName: string;
      readonly eventTitle?: string;
      readonly cards: readonly PublicLogCardChoice[];
      readonly bonusEffects?: readonly string[];
    };

/**
 * Discriminant tag of a `PublicLogPayload`.
 */
export type PublicLogKind = PublicLogPayload["kind"];

type PublicLogTone = "force" | "danger" | "warning" | "reward" | "clock";

/**
 * Map a numeric Harm level (`1..4`) to its canonical severity label.
 *
 * @param level - Harm level (`1 | 2 | 3 | 4`).
 * @returns Severity label (`"Lesser" | "Moderate" | "Severe" | "Fatal"`).
 */
export function getHarmLevelSeverityLabel(level: 1 | 2 | 3 | 4): string {
  switch (level) {
    case 1:
      return "Lesser";
    case 2:
      return "Moderate";
    case 3:
      return "Severe";
    case 4:
      return "Fatal";
  }
}

function renderEffectRow(label: string, valueHtml: string): string {
  return `<li><span class="public-log-effect-label">${escapeHtml(label)}:</span> ${valueHtml}</li>`;
}

function renderChoicesSection(
  cards: readonly PublicLogCardChoice[],
  bonusEffects?: readonly string[],
): string {
  const parts: string[] = [];

  if (bonusEffects && bonusEffects.length > 0) {
    parts.push(`
      <div class="public-log-card">
        <div class="public-log-card-head">
          <span class="public-log-card-title">Bonus Grants</span>
          <span class="public-log-card-badge">Bonus</span>
        </div>
        <ul class="public-log-card-effects">
          ${bonusEffects.map((eff) => `<li>${escapeHtml(eff)}</li>`).join("")}
        </ul>
      </div>
    `);
  }

  for (const card of cards) {
    const badgeText = card.badge?.trim() || (card.isBonus ? "Bonus" : "");
    const subtitleHtml = card.subtitle?.trim()
      ? `<div class="public-log-card-subtitle">${escapeHtml(card.subtitle.trim())}</div>`
      : "";
    const effectsHtml =
      card.effects.length > 0
        ? `<ul class="public-log-card-effects">${card.effects.map((eff) => `<li>${escapeHtml(eff)}</li>`).join("")}</ul>`
        : "";
    parts.push(`
      <div class="public-log-card">
        <div class="public-log-card-head">
          <span class="public-log-card-title">${escapeHtml(card.title)}</span>
          ${badgeText ? `<span class="public-log-card-badge">${escapeHtml(badgeText)}</span>` : ""}
        </div>
        ${subtitleHtml}
        ${effectsHtml}
      </div>
    `);
  }

  return parts.length > 0 ? `<div class="public-log-cards">${parts.join("")}</div>` : "";
}

function renderCardShell(params: {
  readonly tone: PublicLogTone;
  readonly actorName: string;
  readonly badge: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly bodyHtml: string;
}): string {
  const subtitleHtml = params.subtitle?.trim()
    ? `<p class="public-log-subtitle">${escapeHtml(params.subtitle.trim())}</p>`
    : "";
  return `
    <div class="disjunctus-chat-card disjunctus-public-log is-tone-${params.tone}">
      <div class="public-log-header">
        <span class="public-log-actor">${escapeHtml(params.actorName)}</span>
        <span class="public-log-badge">${escapeHtml(params.badge)}</span>
      </div>
      <h3 class="public-log-title">${escapeHtml(params.title)}</h3>
      ${subtitleHtml}
      ${params.bodyHtml}
    </div>
  `.trim();
}

/**
 * Render a rich, formatted public display ChatMessage HTML card for major character,
 * crew, or clock milestones. All dynamic text is HTML-escaped.
 *
 * @param payload - Discriminated milestone payload.
 * @returns Sanitized HTML card markup for `ChatMessage.create`.
 */
export function buildPublicLogHtml(payload: PublicLogPayload): string {
  switch (payload.kind) {
    case "enterTemptation": {
      const effects: string[] = [
        renderEffectRow("Stress Reversal", "Positive Stress gains now move toward 0"),
      ];
      if (payload.reason?.trim()) {
        effects.push(renderEffectRow("Trigger", escapeHtml(payload.reason.trim())));
      }
      if (payload.alignment) {
        effects.push(renderEffectRow("Tradition", escapeHtml(capitalizeLabel(payload.alignment))));
      }
      return renderCardShell({
        tone: "force",
        actorName: payload.actorName,
        badge: "Temptation",
        title: "Entered Temptation",
        subtitle: "The Force pulls toward a turning point.",
        bodyHtml: `<ul class="public-log-effects">${effects.join("")}</ul>`,
      });
    }

    case "breakTemptation": {
      const effects: string[] = [
        renderEffectRow(
          `New Tenet (#${payload.tenetNumber})`,
          `&ldquo;${escapeHtml(payload.newTenetText)}&rdquo;`,
        ),
      ];
      if (payload.originalTenetText?.trim()) {
        effects.push(
          renderEffectRow(
            "Original Tenet",
            `<span class="public-log-effect-muted">&ldquo;${escapeHtml(payload.originalTenetText.trim())}&rdquo;</span>`,
          ),
        );
      }
      if (payload.reclaimedAttribute) {
        effects.push(
          renderEffectRow(
            "New Attribute",
            `${escapeHtml(payload.reclaimedAttribute.before)} &rarr; <strong>${escapeHtml(payload.reclaimedAttribute.after)}</strong>`,
          ),
        );
      }
      if (payload.forcePip) {
        effects.push(
          renderEffectRow(
            "New Force Pip",
            `${escapeHtml(payload.forcePip.actionLabel)} (${escapeHtml(payload.forcePip.attributeLabel)}: ${payload.forcePip.before} &rarr; ${payload.forcePip.after})`,
          ),
        );
      }
      if (payload.clearedTemptation) {
        effects.push(renderEffectRow("Status", "Cleared Temptation &amp; reset Stress to 0"));
      }
      if (payload.unlockedActualization) {
        effects.push(renderEffectRow("Milestone", "All 3 Tenets changed &mdash; ready for Full Actualization"));
      }
      return renderCardShell({
        tone: "force",
        actorName: payload.actorName,
        badge: "Break Temptation",
        title: `${payload.pastVerb} Tenet #${payload.tenetNumber}`,
        bodyHtml: `<ul class="public-log-effects">${effects.join("")}</ul>`,
      });
    }

    case "actualize": {
      const effects: string[] = [];
      if (payload.heritageName?.trim()) {
        effects.push(renderEffectRow("Heritage", escapeHtml(payload.heritageName.trim())));
      }
      if (payload.fulfilmentAbilityName?.trim()) {
        effects.push(
          renderEffectRow("Fulfilment Ability", `<strong>${escapeHtml(payload.fulfilmentAbilityName.trim())}</strong>`),
        );
      }
      const bonus = payload.stressBonus ?? 3;
      effects.push(
        renderEffectRow("Actualized", `+${bonus} Max Stress, Force Pip cap raised to 2, immune to Temptation`),
      );
      return renderCardShell({
        tone: "force",
        actorName: payload.actorName,
        badge: "Actualized",
        title: "Fully Actualized",
        bodyHtml: `<ul class="public-log-effects">${effects.join("")}</ul>`,
      });
    }

    case "trauma": {
      const effects: string[] = [
        renderEffectRow("New Trauma", `<strong>${escapeHtml(payload.condition)}</strong>`),
        renderEffectRow("Total Traumas", `<strong>${payload.totalTraumas}</strong> / ${payload.maxTrauma}`),
      ];
      if (payload.allConditions && payload.allConditions.length > 0) {
        effects.push(
          renderEffectRow(
            "All Conditions",
            escapeHtml(payload.allConditions.join(", ")),
          ),
        );
      }
      if (payload.exitedTemptation) {
        effects.push(renderEffectRow("Status", "Exited Temptation &amp; cleared Stress to 0"));
      } else if (payload.clearedStress) {
        effects.push(renderEffectRow("Status", "Cleared Stress to 0"));
      }
      return renderCardShell({
        tone: "danger",
        actorName: payload.actorName,
        badge: "Trauma",
        title: `Suffered Trauma: ${payload.condition}`,
        bodyHtml: `<ul class="public-log-effects">${effects.join("")}</ul>`,
      });
    }

    case "harm": {
      const severity = getHarmLevelSeverityLabel(payload.harmLevel);
      const effects: string[] = [
        renderEffectRow("New Harm", `<strong>${escapeHtml(payload.harmLabel)}</strong>`),
        renderEffectRow("Harm Level", `Level ${payload.harmLevel} (${severity})`),
      ];
      if (typeof payload.clearedHealingFrom === "number" && payload.clearedHealingFrom > 0) {
        effects.push(
          renderEffectRow("Healing Track", `Cleared (${payload.clearedHealingFrom} &rarr; 0)`),
        );
      }
      return renderCardShell({
        tone: "warning",
        actorName: payload.actorName,
        badge: `Level ${payload.harmLevel} Harm`,
        title: `Suffered Harm: ${payload.harmLabel}`,
        bodyHtml: `<ul class="public-log-effects">${effects.join("")}</ul>`,
      });
    }

    case "levelUp": {
      const bodyHtml = renderChoicesSection(payload.cards, payload.bonusEffects);
      return renderCardShell({
        tone: "reward",
        actorName: payload.actorName,
        badge: payload.isCrew ? "Crew Level Up" : "Level Up",
        title: payload.title || "Level Up",
        bodyHtml,
      });
    }

    case "clockComplete": {
      const subtitle =
        payload.eventTitle && payload.eventTitle.trim() && payload.eventTitle.trim() !== payload.clockName.trim()
          ? payload.eventTitle.trim()
          : undefined;
      const bodyHtml = renderChoicesSection(payload.cards, payload.bonusEffects);
      return renderCardShell({
        tone: "clock",
        actorName: payload.actorName,
        badge: "Clock Finished",
        title: payload.clockName,
        ...(subtitle ? { subtitle } : {}),
        bodyHtml,
      });
    }
  }
}
