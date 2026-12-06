/**
 * Minimal character state required for pure Stress & Temptation calculations.
 */
export interface StressState {
  readonly value: number;
  readonly max: number;
  readonly tempted: boolean;
  readonly actualized: boolean;
}

/**
 * Result of applying a Stress delta, including whether Temptation or Trauma
 * was triggered by overflowing Stress.
 */
export interface StressChangeResult {
  readonly nextValue: number;
  readonly nextTempted: boolean;
  readonly triggeredTemptation: boolean;
  readonly triggeredTrauma: boolean;
}

/**
 * Purely compute the next Stress and Temptation state for a given delta.
 *
 * While `tempted` is true, positive Stress deltas are reversed (clearing Stress
 * instead of adding it). If Stress reaches or exceeds `max` while not tempted:
 * - Non-actualized characters enter Temptation (clamped at `max`).
 * - Actualized characters cannot enter Temptation and immediately trigger Trauma.
 *
 * @param state - Current Stress, Temptation, and Actualization state.
 * @param delta - Raw Stress change (positive adds Stress normally; negative clears it).
 * @returns Immutable transition result without mutating inputs.
 */
export function computeStressChange(state: StressState, delta: number): StressChangeResult {
  const effectiveDelta = state.tempted && delta > 0 ? -delta : delta;
  const rawNext = state.value + effectiveDelta;

  if (rawNext >= state.max && !state.tempted) {
    if (state.actualized) {
      return {
        nextValue: 0,
        nextTempted: false,
        triggeredTemptation: false,
        triggeredTrauma: true,
      };
    }

    return {
      nextValue: state.max,
      nextTempted: true,
      triggeredTemptation: true,
      triggeredTrauma: false,
    };
  }

  const clamped = Math.max(0, Math.min(state.max, rawNext));
  return {
    nextValue: clamped,
    nextTempted: state.tempted,
    triggeredTemptation: false,
    triggeredTrauma: false,
  };
}

/**
 * Severity classification for a Dark Side Act check.
 */
export type DarkSideSeverity =
  | { readonly kind: "none"; readonly stressCost: 0; readonly enterTemptation: false }
  | { readonly kind: "minor"; readonly stressCost: 1; readonly enterTemptation: false }
  | { readonly kind: "major"; readonly stressCost: 2; readonly enterTemptation: false }
  | { readonly kind: "severe"; readonly stressCost: 0; readonly enterTemptation: true };

/**
 * Evaluate the 5 Dark Side Act questions to determine transgression severity.
 *
 * - 0–2 yeses: no transgression
 * - 3 yeses: Minor Transgression (+1 Stress)
 * - 4 yeses: Major Transgression (+2 Stress)
 * - 5 yeses: Severe Transgression (immediately enter Temptation without changing Stress)
 *
 * @param yesCount - Number of "yes" answers (`0..5`).
 * @returns Transgression severity and mechanical consequence.
 */
export function evaluateDarkSideAct(yesCount: number): DarkSideSeverity {
  if (yesCount >= 5) {
    return { kind: "severe", stressCost: 0, enterTemptation: true };
  }
  if (yesCount === 4) {
    return { kind: "major", stressCost: 2, enterTemptation: false };
  }
  if (yesCount === 3) {
    return { kind: "minor", stressCost: 1, enterTemptation: false };
  }
  return { kind: "none", stressCost: 0, enterTemptation: false };
}
