import type { MarkovModel, NpcRng } from "./types.js";

const CANON_DROIDS: ReadonlySet<string> = new Set([
  "r2-d2", "c-3po", "bb-8", "k-2so", "ig-88", "ig-11", "ig-12",
  "hk-47", "hk-55", "bd-1", "l3-37", "4-lom", "bt-1", "0-0-0",
  "tc-14", "ev-9d9", "azi-3", "ap-5", "t3-m4", "g0-t0", "b2emo",
  "chopper", "huyang", "r5-d4", "r4-p17", "c1-10p", "q9-0", "ned-b",
  "sm-33", "r2-q5", "r3-s6", "r4-g9", "2-1b", "fx-7", "k-x8", "bx-1",
]);

const canonSetCache = new WeakMap<MarkovModel, ReadonlySet<string>>();

function getCanonSet(model: MarkovModel): ReadonlySet<string> {
  const cached = canonSetCache.get(model);
  if (cached) return cached;
  const set = new Set((model.canon_names_lower ?? []).map((n) => n.toLowerCase()));
  canonSetCache.set(model, set);
  return set;
}

/**
 * Capitalize a single name part across spaces and hyphens while preserving
 * lowercase letters immediately after mid-word apostrophes (e.g., `"kh'aris"` -> `"Kh'aris"`).
 *
 * @param raw - Raw name fragment.
 * @returns Formatted name part.
 */
export function formatNamePart(raw: string): string {
  if (!raw) return "";
  const lower = raw.trim().toLowerCase();
  let out = "";
  let capitalizeNext = true;

  for (let i = 0; i < lower.length; i += 1) {
    const ch = lower[i] ?? "";
    if (ch === " " || ch === "-") {
      out += ch;
      capitalizeNext = true;
    } else if (ch === "'") {
      out += ch;
      capitalizeNext = false;
    } else if (capitalizeNext) {
      out += ch.toUpperCase();
      capitalizeNext = false;
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Normalize whitespace and capitalize a multi-word name string.
 *
 * @param name - Raw multi-word name string.
 * @returns Normalized capitalized name.
 */
export function formatFullName(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(formatNamePart)
    .join(" ");
}

function isValidGeneratedWord(word: string, minLen: number, maxLen: number): boolean {
  if (!word || word.length < minLen || word.length > maxLen) return false;
  if (/^['-]|['-]$/.test(word)) return false;
  if (/''|--|'-|-'/.test(word)) return false;
  return true;
}

/**
 * Walk a Markov chain for a single name word (`"first"` or `"last"`), falling back
 * from Order-3 to Order-2 whenever a 3-char context reaches a dead end.
 *
 * @param chains - Species Markov chain maps.
 * @param slot - `"first"` or `"last"`.
 * @param preferredOrder - Recommended chain order (`2` or `3`).
 * @param rng - Seeded RNG toolkit.
 * @param options - Optional length and retry limits.
 * @returns Raw lowercase generated name word.
 */
export function generateMarkovWord(
  chains: MarkovModel["chains"],
  slot: "first" | "last",
  preferredOrder: number,
  rng: NpcRng,
  options: { readonly minLen?: number; readonly maxLen?: number; readonly maxAttempts?: number } = {},
): string {
  const minLen = options.minLen ?? 3;
  const maxLen = options.maxLen ?? 13;
  const maxAttempts = options.maxAttempts ?? 35;

  const chain3 = chains?.["3"]?.[slot] ?? {};
  const chain2 = chains?.["2"]?.[slot] ?? {};
  const useOrder3 = preferredOrder === 3 && Object.keys(chain3).length > 0;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const startOrder3 = useOrder3 && attempt < maxAttempts - 8;
    let buf = startOrder3 ? "^^^" : "^^";
    let steps = 0;

    while (steps < maxLen + 4) {
      let transitions: Readonly<Record<string, number>> | null = null;
      if (startOrder3 && buf.length >= 3) {
        transitions = chain3[buf.slice(-3)] ?? null;
      }
      if (!transitions) {
        transitions = chain2[buf.slice(-2)] ?? null;
      }
      if (!transitions) break;

      const nextChar = rng.pickWeightedKey(transitions);
      if (!nextChar || nextChar === "$") break;

      buf += nextChar;
      steps += 1;
    }

    const word = buf.replace(/^\^+/, "");
    if (isValidGeneratedWord(word, minLen, maxLen)) {
      return word;
    }
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    let buf = "^^";
    for (let s = 0; s < maxLen; s += 1) {
      const transitions = chain2[buf.slice(-2)];
      if (!transitions) break;
      const nextChar = rng.pickWeightedKey(transitions);
      if (!nextChar || nextChar === "$") break;
      buf += nextChar;
    }
    const word = buf.replace(/^\^+/, "");
    if (word.length >= 2 && !/^['-]|['-]$/.test(word)) {
      return word;
    }
  }

  return "kael";
}

/**
 * Generate an authentic Star Wars droid designation (e.g., `"R4-K7"`, `"IG-72"`).
 *
 * @param rng - Seeded RNG toolkit.
 * @returns Unique droid model designation.
 */
export function generateDroidDesignation(rng: NpcRng): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const pickLetter = (): string => letters[rng.int(0, letters.length - 1)] ?? "K";
  const pickDigit = (): string => String(rng.int(0, 9));
  const pickNonZero = (): string => String(rng.int(1, 9));

  for (let attempt = 0; attempt < 25; attempt += 1) {
    const pattern = rng.int(0, 3);
    let designation: string;
    if (pattern === 0) {
      const prefix = rng.pick(["R", "C", "T", "B", "G", "D"]) ?? "R";
      designation = `${prefix}${pickNonZero()}-${pickLetter()}${pickDigit()}`;
    } else if (pattern === 1) {
      const prefix = rng.pick(["TC", "RA", "CZ", "3P", "LE", "WA"]) ?? "TC";
      designation = `${prefix}-${pickDigit()}${pickLetter()}${rng.chance(0.5) ? pickDigit() : ""}`;
    } else if (pattern === 2) {
      const prefix = rng.pick(["IG", "HK", "BX", "KX", "BT", "DX"]) ?? "IG";
      designation = `${prefix}-${pickDigit()}${pickDigit()}`;
    } else {
      const prefix = rng.pick(["K", "L", "BD", "AP", "EV", "GN", "AZ"]) ?? "K";
      designation = `${prefix}-${pickNonZero()}${pickLetter()}${rng.chance(0.4) ? pickDigit() : ""}`;
    }

    if (!CANON_DROIDS.has(designation.toLowerCase())) {
      return designation;
    }
  }

  return `KD-${rng.int(10, 99)}`;
}

/**
 * Generate a properly capitalized first/last name pair for a species,
 * avoiding exact collisions with canon Star Wars names.
 *
 * @param model - Cleaned species Markov model.
 * @param rng - Seeded RNG toolkit.
 * @param options - Optional droid mode flag.
 * @returns First and optional last name strings.
 */
export function generateSpeciesName(
  model: MarkovModel | null,
  rng: NpcRng,
  options: { readonly isDroid?: boolean } = {},
): { readonly first: string; readonly last: string | null } {
  if (options.isDroid || !model) {
    return {
      first: options.isDroid ? generateDroidDesignation(rng) : "Kael",
      last: null,
    };
  }

  const canonSet = getCanonSet(model);
  const lastStatesCount = Object.keys(model.chains?.["2"]?.last ?? {}).length;
  const canHaveLastName = lastStatesCount >= 12;
  const preferredOrder = model.recommended_order ?? 2;

  for (let attempt = 0; attempt < 25; attempt += 1) {
    const wcKey = canHaveLastName
      ? rng.pickWeightedKey(model.word_count_weights ?? { "1": 1, "2": 1 })
      : "1";
    const wordCount = Number(wcKey) || 1;

    const firstRaw = generateMarkovWord(model.chains, "first", preferredOrder, rng);
    let lastRaw: string | null = null;

    if (wordCount === 2 && canHaveLastName) {
      lastRaw = generateMarkovWord(model.chains, "last", preferredOrder, rng);
    } else if (wordCount >= 3 && canHaveLastName) {
      const p1 = generateMarkovWord(model.chains, "last", preferredOrder, rng, {
        minLen: 2,
        maxLen: 9,
      });
      const p2 = generateMarkovWord(model.chains, "last", preferredOrder, rng, {
        minLen: 3,
        maxLen: 10,
      });
      lastRaw = `${p1} ${p2}`;
    }

    const fullLower = lastRaw ? `${firstRaw} ${lastRaw}`.toLowerCase() : firstRaw.toLowerCase();
    if (!canonSet.has(fullLower)) {
      return {
        first: formatNamePart(firstRaw),
        last: lastRaw ? formatFullName(lastRaw) : null,
      };
    }
  }

  const firstFallback = formatNamePart(generateMarkovWord(model.chains, "first", 2, rng));
  const lastFallback = canHaveLastName
    ? formatNamePart(generateMarkovWord(model.chains, "last", 2, rng))
    : null;
  return { first: firstFallback, last: lastFallback };
}
