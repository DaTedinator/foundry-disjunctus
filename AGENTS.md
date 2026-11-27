# AGENTS.md — Engineering Guidelines

This repository implements a **Foundry VTT (V14)** system for a Star Wars *Blades in the Dark / Deep Cuts* hack, backed by content in `obsidian_vault/`. All contributors and AI agents must follow these principles.

---

## 1. Strong Typing

- **TypeScript Strict Mode:** Use `strict: true` (including `noImplicitAny`, `strictNullChecks`, `noUncheckedIndexedAccess`). Never use `any` unless interfacing with an untyped external Foundry global, and even then prefer a narrow interface or `unknown` + type guard.
- **Single Schema, Runtime + Compile-Time:** Keep Foundry `TypeDataModel` schemas (`foundry.abstract.TypeDataModel`) aligned with TypeScript types. Derive or mirror field types explicitly so sheet/roll code never guesses property names.
- **Discriminated Unions:** Model variant states (e.g., `alignment: "light" | "dark" | "gray"`, `tenet.status: "intact" | "reinterpreted" | "rejected" | "replaced"`, `sustainedType: "instant" | "focus" | "concentration"`) with string literal unions and exhaustive `switch` checks.

---

## 2. Functional Programming

- **Pure Core Logic:** Keep game rules (dice pool calculation, attribute rating calculation, Stress/Temptation reversal, Dark Side Act severity, Load totals, Level-Up draw eligibility) in **pure functions** with no Foundry `Document` mutations or global state reads.
- **Immutability:** Do not mutate input objects or arrays in place. Return new objects/arrays or structured update payloads (`Record<string, unknown>`) for `document.update(...)`.
- **Thin Imperative Shell:** Isolate side effects (Foundry `Document.update()`, `ChatMessage.create()`, UI rendering, file I/O in build scripts) at the edges—inside sheet action handlers, roll orchestration, or CLI entry points.
- **Small, Composable Helpers:** Prefer small, single-purpose functions over monolithic methods. Avoid duplicated logic by extracting shared helpers parameterized by data. Organize general-purpose functions in separate files that are imported where they're used.

---

## 3. Postel's Law

> *"Be conservative in what you send, be liberal in what you accept."*

- **Liberal Input Handling (especially in `tools/build_compendiums.py` & data imports):**
  - Tolerate minor formatting variations in `obsidian_vault` (e.g., extra whitespace, missing optional YAML keys, `[[Wikilink]]` vs plain text, trailing empty table rows, `???` placeholders, case differences in tags/enums).
  - Normalize inputs at the boundary into canonical internal shapes, logging clear warnings rather than crashing on non-fatal content quirks.
- **Conservative Output:**
  - Emit strictly valid, normalized, schema-conformant JSON/compendium documents and `Actor.update()` payloads.
  - Never pass `undefined`, `NaN`, or unvalidated raw strings into Foundry `Document` updates or chat templates.

---

## 4. JSDoc & Documentation

- **Document Public APIs & Non-Obvious Internals:** Every exported function, class, method, and type/interface must have a clear JSDoc comment.
- **Standard Tags:** Use `@param`, `@returns`, and `@throws` (where applicable), with concise descriptions of invariants and units/ranges (e.g., `0..4`, `4 | 6 | 8 | 10 | 12`).
- **Explain *Why*, Not *What*:** Use inline comments sparingly to explain *why* a rule or workaround exists (e.g., why `forcePips` are excluded from Attribute ratings, or why a Foundry V14 lifecycle hook is ordered a certain way), not to restate the code.
- **Python Build Scripts:** Follow the same standard with typed Python (`typing` annotations) and Google-style docstrings.
