# CLEANUP_AND_TEST.md — Stabilization, Git Setup, Refactoring & Playtest Plan

> **Purpose:** Engineering roadmap for stabilizing **Disjunctus** after Milestones 1–5 before adding Vault importers for Factions, Zones, Crews, or Upgrades. Every code phase ends with `npm run typecheck && npm run build && npm test` passing cleanly and an atomic Git commit.

---

## Execution Order (Overview)

| Phase | Goal | Why This Order |
| :--- | :--- | :--- |
| **1. Safety Net, Queries & Quick Fixes** | Initialize Git (excluding `obsidian_vault` & generated vault JSON), patch `en.json`, throttle `refreshAllDirectories()`, add cross-Actor `CONFIG.queries` & GM-offline UI. | Gives instant rollback history before touching files and fixes labels, refresh lag, and multi-client permissions before playtesting. |
| **2. Two-Browser Playtest** | Live GM + Non-GM Player test across PC, NPC/Cohort, Faction, Zone, Crew, and Upgrade sheets (both GM-online & GM-offline). | Verifies delegated mutations work cleanly with a GM logged in and clearly present as non-editable with explainer toasts when offline. |
| **3. Strong `system` Typing** | Replace ~60+ `Record<string, unknown>` casts with compile-time `Actor`/`Item` system interfaces. | Catches schema/sheet drift at compile time before extracting shared Actor base classes. |
| **4. Partials & `BaseDisjunctusActorSheet`** | Deduplicate repeated `.hbs` blocks and shared `ActorSheetV2` boilerplate. | Eliminates multi-file copy-paste now that all 5 interactive Actor sheets have settled designs. |
| **5. Modular CSS (`src/styles/`)** | Split the 3,735-line `disjunctus.css` into focused feature CSS modules bundled by `esbuild`. | Easier styling maintenance once all new sheet layouts and partials are in place. |
| **6. Integrity & Sheet Tests** | Expand `tests/disjunctus.test.ts` with static cross-file wiring checks and sheet/helper tests. | Prevents silent Foundry wiring regressions (`en.json`, partials, `data-action`, CSS tokens). |
| **7. Sheet Polish & Observer UX** | Hide observer-inoperable controls, render rich-text fields cleanly for observers, and expand `.inline-click-edit`. | Smooths day-to-day player/GM ergonomics once core architecture and tests are solid. |

---

## Phase 1 — Git Setup (Excluding Obsidian Vault), `en.json` Patch & Directory Refresh Throttle

### 1.1 Initialize Git & Protect Private Vault Data

Currently `/home/teddy/Projects/sav_hack` has no `.git` repository. Notice that:
- `obsidian_vault` is a symlink (`obsidian_vault -> /home/teddy/Documents/repos/sav_hack`).
- `disjunctus/data/vault-data.json` (~264 KB) is compiled directly from `obsidian_vault` by `tools/build_compendiums.py`.
- `archive/` holds superseded planning documents (`THE PLAN.md`, `PHASE 2.md`, `SHEETS PLAN.md`, `CODEBASE MAP.md`) kept locally outside active repo tracking.
- `disjunctus/dist/` (`module.js`, `module.js.map`), `node_modules/`, `tests/.tmp-*`, and `tools/__pycache__/` are build/test artifacts.

Create `/home/teddy/Projects/sav_hack/.gitignore`:

```gitignore
# Private campaign/vault source & generated vault bundle
obsidian_vault
disjunctus/data/vault-data.json

# Archived planning notes (remove this line if you prefer keeping them in Git history)
archive/

# Dependencies & caches
node_modules/
tools/__pycache__/
tests/.tmp-*

# Compiled JS bundle (rebuilt via npm run build)
disjunctus/dist/
```

> **Note on CSS:** Track `disjunctus/styles/disjunctus.css` in the Phase 1 baseline commit while it is still hand-edited source. Once Phase 5 moves CSS authoring to `src/styles/*.css` compiled by `esbuild`, either add `disjunctus/styles/disjunctus.css` to `.gitignore` or commit compiled output intentionally if you install directly from Git.

>> When the time comes to use the system, I am going to need to install from git since I don't control the server. But I won't be installing from this repo, I'll be making a new repo of just the foundry system. Or is that crazy, should we be doing it differently? Does this mean we at least should .gitignore the foundry system itself?

Run before the first commit to verify nothing from the vault is staged:

```bash
git init
git status --short --ignored
```

Verify both `obsidian_vault` and `disjunctus/data/vault-data.json` appear under ignored paths (and **never** in staged/untracked files), then create the baseline commit.

### 1.2 Patch Missing Actor/Item Type Labels in `disjunctus/lang/en.json`

`disjunctus/system.json` defines 6 Actor types (`character`, `npc`, `clock`, `faction`, `crew`, `zone`) and 6 Item types (`class`, `heritage`, `ability`, `gear`, `skill`, `upgrade`), while `disjunctus/lang/en.json` currently omits `faction`, `crew`, `zone`, and `upgrade`. Add them under `TYPES`:

```json
  "TYPES": {
    "Actor": {
      "character": "PC",
      "npc": "Contact",
      "clock": "Clock",
      "faction": "Faction",
      "crew": "Crew",
      "zone": "Zone"
    },
    "Item": {
      "class": "Class",
      "heritage": "Heritage",
      "ability": "Ability",
      "gear": "Gear",
      "skill": "Skill",
      "upgrade": "Upgrade"
    }
  }
```

### 1.3 Throttle `refreshAllDirectories()` on Document Updates

Currently in `src/module.ts`, `updateActor` calls `refreshActorSidebars(actor)` (`refreshAllDirectories()` for every non-clock Actor) and `updateItem` calls `refreshAllSidebarTabs()` unconditionally — forcing a full DOM rebuild of **all** mounted custom sidebar tabs even when a player toggles a Stress pip, marks Harm, edits Notes, or adjusts Zone Heat.

- Add a pure helper `shouldRefreshDirectoriesOnUpdate(doc, changed)` in `src/sheets/directory-meta.ts` (or `src/logic/`):
  - Inspect top-level keys of `changed` (ignoring updates to embedded/nested sheets when unrelated to sidebar filtering or right-aligned metadata):
  - Always refresh on `createActor` / `deleteActor` / `createItem` / `deleteItem` / `*Folder` hooks.
  - On `updateActor`, refresh directories **only** if `changed` touches `name`, `img`, `folder`, `type`, or directory-metadata fields inside `changed.system`: `slug`, `location`, `tier`, `category`, `shipName`.
  - On `updateItem` (for world items with `!doc.parent`, plus embedded `class`/`heritage` name changes if needed), refresh directories **only** if `changed` touches `name`, `img`, `folder`, `type`, or filter/metadata fields inside `changed.system`: `rarity`, `load`, `boxes`, `scope`, `upgradeType`, `forcePower`, `crewAbility`, `forceSkill`, `itemTags`.
  - Still run `ClocksSidebarTab.refreshAll()` when a `clock` Actor updates.
- Gate `refreshActorSidebars` / `refreshAllSidebarTabs` in `updateActor` and `updateItem` (`src/module.ts`) on `shouldRefreshDirectoriesOnUpdate(doc, changed)`.

### 1.4 Cross-Actor GM Queries (`CONFIG.queries`) & GM-Offline UX

Because players typically own only their `character` and `crew` Actors (holding `Observer` on `npc`, `faction`, `zone`, and GM-created `clock` Actors), direct client writes fail on cross-Actor targets and symmetric Crew↔Faction relation edits would otherwise update only the Crew side and drift out of sync. Use Foundry V14's built-in `CONFIG.queries` (Option C) for all cross-Actor edits while keeping NPC/Faction/Zone GM `Notes` protected.

- **Consolidate & register handlers in `src/documents/gm-queries.ts`** (absorbing `GRANT_CONTACT_OBSERVER_QUERY` from `src/documents/actor-links.ts` cleanly or re-exporting from it):
  1. `disjunctus.grantContactObserver` *(existing)* — ensures linked Contact NPCs have at least `Observer (2)` default ownership.
  2. `disjunctus.syncFactionRelation` (`{ sourceUuid, targetUuid, status: number | null }`) — verifies distinct `faction`/`crew` Actors and that the requesting user is allowed to update `source` (using Foundry V14's `CONFIG.queries` caller context verified in `foundry.mjs` during implementation), then atomically updates or removes `system.relations` on **both** Actors so Crew↔Faction status never drifts.
  3. `disjunctus.updateCohortStatus` (`{ crewUuid, npcUuid, cohortHarm?, cohortArmor? }`) — validates caller can update `crew`, `npc` is linked in `crew.system.contacts` and has `isCohort === true`, clamps `cohortHarm` (`0..2`), and updates only `cohortHarm` / `cohortArmor` (never exposing `notes` or `description`).
  4. `disjunctus.updateZoneState` (`{ crewUuid, zoneUuid, field: "heat" | "wanted" | "rep" | "pointOfContactUuid", value }`) — validates caller can update `crew`, `zone` is linked in `crew.system.zones`, clamps numeric tracks (`heat: 0..8`, `wanted: 0..4`, `rep: 0..6`) or validates `pointOfContactUuid` (`""` or linked/world `npc`), and updates only that allowed field.
  5. `disjunctus.toggleZoneUpgradePip` (`{ crewUuid, zoneUuid, itemId, clickedVal }`) — validates caller can update `crew`, `zone` is linked in `crew.system.zones`, `item` is an embedded `upgrade` (`scope === "zone"`) on `zone`, and toggles `filledBoxes` via `toggleEmbeddedUpgradePip`.
  6. `disjunctus.advanceClock` (`{ clockUuid, delta }`) — validates the `clock` is linked on a `character`, `npc`, `faction`, `zone`, or `crew` Actor editable by the caller, then delegates to `advanceWorldClock` so Players can tick GM-created Clocks linked onto their PC or Crew sheet. *(Also inherit `ownerActor.ownership` when creating Supply/Project Clocks from a PC/Crew sheet so Player-usable Clocks work natively even when owned).*

- **GM-Offline Presentation & Toast Explainer Contract:**
  - Add pure helper `getCrossActorEditState(targetActor, activeGmPresent)` in `src/logic/actor-links.ts`:
    - `"direct"` when `targetActor.isOwner === true`.
    - `"gm-query"` when `!isOwner && activeGmPresent`.
    - `"gm-offline"` when `!isOwner && !activeGmPresent`.
  - When a cross-Actor control on `CrewSheet`, `CharacterSheet`, `ContactSheet`, `FactionSheet`, or `ZoneSheet` is in `"gm-offline"` state (Cohort Harm/Armor on Crew, Zone tracks/PoC/Upgrade pips on Crew, Crew↔Faction `-`/`+`/unlink when Partner isn't owned, non-owned linked Clocks):
    - Style the control with `.gm-offline` + `aria-disabled="true"` + `title="Requires an active GM online"` (CSS: muted `opacity: 0.5; cursor: not-allowed;` — add in `disjunctus/styles/disjunctus.css` now and organize into `src/styles/base.css` in Phase 5).
    - Do **not** use the native HTML `disabled` attribute on `<button>` elements in `"gm-offline"` state (browsers suppress click events on `disabled` buttons, preventing the explainer toast!). For `<select class="gm-offline">`, intercept `mousedown` + `keydown` (`Enter`/`Space`/`ArrowDown`/`ArrowUp`) so the dropdown does not open and instead fires the toast.
    - Clicking any `.gm-offline` control (or calling any GM-delegated action when `!game.users?.activeGM`) immediately displays `ui.notifications.warn("An active GM must be logged in to edit this.")` and exits without throwing errors.
  - Hook `Hooks.on("userConnected", ...)` in `src/module.ts` to re-render open Actor sheets whenever a user connects or disconnects so `.gm-offline` indicators flip immediately if the GM logs in or drops.

**Verify & Commit:** Run `npm run typecheck && npm run build && npm test`, commit Phase 1.

---

## Phase 2 — Two-Browser Live Playtest (GM + Non-GM Player)

> **Prerequisite:** Restart Foundry VTT once so `system.json` recognizes `faction`, `crew`, `zone`, and `upgrade`. Then open **Browser 1 (GM)** and **Browser 2 / Incognito (Non-GM Player owning 1 PC and 1 Crew, with default Observer/None on NPCs, Factions, and Zones)**.

### A. PC Sheet & Roll Chat Output
- [x] **Header Harm Separator:** Add 2 harms (`L2` and `L1`), toggle `Toughened Out` on one — verify no orphan `•` appears in the header; toggle both — verify `Harm` row hides cleanly.
- [x] **Grouped/Colored Dice:** Trigger a normal Threat Roll, a Push Roll, and a Fortune Roll; verify `6` / `4–5` / `1–3` color coding and that empty headings (`Success` / `Mixed` / `Failure`) are omitted.
- [x] **Desperate Threat Roll:** Trigger a Threat Roll marked **Desperate**; verify `4–5` dice classify under **Failure**, clicking `Gain +1 XP (Desperate)` increments `XP` + creates an undoable Change Log card, button text changes to `Desperate XP Granted` and stays disabled after F5 reload (test clicking from both Player and GM browsers).
- [x] **Crew Link on PC:** Drop Crew onto PC sheet; verify Crew link appears in `.playbook-meta`, opens Crew sheet on click, and clears cleanly with `×`.

### B. NPC / Contact / Cohort Sheet
- [x] Open Settings cog on an NPC: uncheck `Contact (PC Standings)` -> hides PC Standings; uncheck `Show Clocks` -> hides Clocks; check `Cohort` -> reveals `Cohort` section (`Gang` / `Expert` dropdown, click-to-edit `cohortType` committing on Enter/blur and reverting on Escape, 2 Harm pips, 1 Armor pip).
- [x] Verify `factionRole` is hidden in the NPC header when empty, renders inline beside `factionName` when populated, and edits cleanly without duplicate form inputs whether Settings is open or closed.

### C. Faction Sheet
- [x] Create Factions via sidebar; verify Tier (`1–5`), Category (`Inquisitors`, `ISB`, `Criminal`, `Other`), Name, Slug, Description, Clocks (+ Auto-sort), and Notes layout.
- [x] **Context-Aware Drops:** Drop a Faction onto `.faction-header` -> sets Parent Faction (test self-drop and 2-node/3-node cycle rejection); drop a Faction or Crew onto the sheet body -> adds symmetric relation (`-3..+3`), verify adjusting `+` / `-` updates the partner sheet simultaneously.
- [x] Drop NPC onto Faction -> adds to `Members` and sets NPC `factionUuid`/`factionName`; edit Member Role inline on Faction -> reflects immediately on open ContactSheet.

### D. Zone Sheet & Upgrades
- [x] Create `Zone Upgrade` (`scope: "zone"`) and `Ship Upgrade` (`scope: "ship"`, checking `Upgrade`/`System`/`Weapon`/`Room` subtype selector visibility, `1–6` install boxes, `Fine`, `Options` radio selection overriding base `Effects`, and `"None / Base Effects"` reset).
- [x] Verify dropping a `Zone Upgrade` or `Crew Ability` onto a **PC** sheet warns and aborts.
- [x] On `ZoneSheet`: edit `Location`, tick Heat (`0–8`), Wanted (`0–4`), Rep (`0–6`), drop Factions/NPCs/Crews, edit Zone NPC Role, choose `Point of Contact`, drop Zone Upgrades and verify Installed vs. Available partitioning.

### E. Crew Sheet
- [x] Header: click `A ... Crew` reputation display -> edit -> confirm vowel/consonant grammar (`An Elite Crew` vs `A Strange Crew`), cancel cleanly on Escape.
- [x] **Abilities tab:** Drop Crew Ability (`crewAbility: true`), verify summary renders and non-Crew Abilities are rejected.
- [x] **Ship tab:** Create/drop Ship Upgrades across all 4 types (`Upgrade`, `System`, `Weapon`, `Room`), check hover tooltips for `Summary`, always-visible active effects/selected options, Coin (4 checkboxes) + Vault (number), Cred (4 checkboxes) + Bank (number).
- [x] **Zones tab:** Drop Zone onto Crew -> check 2-column grid at default width, Planetary Contact select, Heat/Wanted/Rep bars, and Zone Upgrades updating open ZoneSheet.
- [!] **Clocks tab:** Verify PC members' `Supply` clocks aggregate automatically into `Supply Clocks` with `(PC Name)` label alongside Crew's own Supply/Project/Other clocks.
  - **FAILED**: Users lack permission to make folders! They need the permission to make folders to autosort their clocks.
  - **FIXED:** Added `disjunctus.ensureAutoSortFolder` GM query in `src/documents/folders.ts`, `src/documents/clock.ts`, and `src/documents/gm-queries.ts` (for both Clock and Contact auto-sort folders); ready to re-verify live.
- [x] **Relations tab:** Verify 2-col top row (`Crew Members` left, `Cohorts` right with live Harm/Armor pips) + `Contacts` + `Factions` (`-3..+3`).
- [x] **Advancement tab:** Log events under the 4 Crew XP triggers, click `Apply XP`, click `Level Up (-16 XP)`.

### F. Non-GM Player Permission & GM-Offline Verification

Test **every** cross-Actor control in **Browser 2 (Non-GM Player owning PC + Crew, with Observer on NPCs/Factions/Zones and GM-owned Clocks)** in both states:

1. **With GM Logged In (Browser 1 active GM online):**
   - [x] **Cohort Harm / Armor on Crew Sheet:** Player toggles Cohort Harm (`0..2`) and Armor; NPC Cohort updates live on GM browser, while NPC's `Description` & `Notes` remain read-only for the Player.
   - [x] **Zone Heat / Wanted / Rep, PoC & Zone Upgrade Pips on Crew Sheet:** Player ticks Heat/Wanted/Rep, changes Planetary Contact, and toggles Zone Upgrade boxes from `CrewSheet -> Zones`; `ZoneSheet` updates live on GM browser without granting Owner on the Zone.
   - [x] **Crew ↔ Faction Symmetric Status (`-3..+3`):** Player clicks `+` / `-` on a linked Faction from `CrewSheet -> Relations`; **both** Crew `system.relations` and Faction `system.relations` update symmetrically (zero drift).
   - [x] **GM-Created Linked Clocks:** Player left/right-clicks a GM-created Clock linked to their PC or Crew; clock segments update cleanly via `disjunctus.advanceClock`.
   - [?] **Unlinked Unauthorized Target Guard:** Confirm GM query handlers reject updates targeting unlinked Zones/NPCs or Crew Actors the Player does not own.
     - How do I test this?

2. **With GM Logged Out (close/log out Browser 1, leaving only Player connected):**
   - [x] **Immediate UI Flip (`userConnected`):** Without reloading Browser 2, verify all non-owned cross-Actor controls (Cohort pips, Zone tracks/upgrades/PoC select, Faction `-`/`+`/unlink, non-owned linked Clocks) immediately switch to `.gm-offline` styling (`opacity: 0.5; cursor: not-allowed`, tooltip noting GM required).
   - [x] **Toast Explainer on Click:** Click each muted `.gm-offline` button and try opening the `.gm-offline` Planetary Contact dropdown — verify no error toast/console rejection occurs, dropdown stays closed, and `ui.notifications.warn("An active GM must be logged in to edit this.")` displays cleanly.
   - [x] **Owned Actors Still Work Offline:** Verify Player can still edit their own PC and Crew fields (`name`, `shipName`, `coin`, `cred`, `vault`, `bank`, Stress, Harm, XP) even while GM is logged out.

### G. Sidebar Tabs & Orphan Deletion Cleanup
- [x] Check Create Document dropdown labels (`en.json`) inside `Factions` (`Faction`, `Crew`), `Zones` (`Zone`), `Upgrades` (`Ship`/`Zone` subtabs, no `All`), and `Playbooks` (`Classes`, `Abilities`, `Crew Abilities`, `Skills`).
- [x] Delete a linked Clock, NPC, Faction, Zone, and Crew as GM — confirm dangling UUIDs/links are cleaned up from all dependent Actors without console errors.

**Exit Criterion:** Verify all GM-online queries, GM-offline visual cues/toasts, and live UI issues from playtesting pass without console errors; commit Phase 2.

---

## Phase 3 — Strong Compile-Time Typing for `Actor.system` and `Item.system`

Currently `src/types/foundry.d.ts` declares `system: Record<string, unknown>` on both `Actor` and `Item`, causing 60+ runtime defensive casts (`as unknown as`, `(sys.foo ?? {}) as { ... }`) across sheets and logic while giving zero compile-time field verification.

### 3.1 Create `src/types/system.ts`
Define readonly/canonical TypeScript interfaces matching every `TypeDataModel` under `src/data/` cleanly, reusing existing union types (`Alignment`, `AttributeKey`, `ClockCategory`, `ClockCount`, `FactionCategory`, `Rarity`, `ShipUpgradeType`, `Standing`, `UpgradeScope`):

- **Shared nested structures:** `HarmEntry`, `ArmorEntry`, `ActionState`, `AttributeState`, `LoadState`, `DowntimeState`, `LevelUpState`, `ContactLinkEntry`, `FactionRelationEntry`, `ZoneNpcEntry`, `HeritageTenet`, `ClassKit`, `UpgradeOption`.
- **Actor systems:** `CharacterSystem`, `NpcSystem`, `ClockSystem`, `FactionSystem`, `ZoneSystem`, `CrewSystem`, plus discriminated `DisjunctusActorSystem` helpers.
- **Item systems:** `ClassSystem`, `HeritageSystem`, `AbilitySystem`, `GearSystem`, `SkillSystem`, `UpgradeSystem`.

### 3.2 Narrow Typed Accessor Helpers (Keeping `TypeDataModel` + TS Synced)
- Export narrow type guards & typed accessors (e.g., `asCharacterSystem(actor)`, `asCrewSystem(actor)`, `asFactionSystem(actor)`, `asZoneSystem(actor)`, `asNpcSystem(actor)`, `asClockSystem(actor)`, plus item equivalents `asAbilitySystem(item)`, `asUpgradeSystem(item)`, etc.) or typed wrappers inside `DisjunctusActor` / `DisjunctusItem`.
- Prefer normalizing/guarding at the boundary once per `_prepareContext` or helper call (honoring Postel's Law for potentially partial test mocks) instead of scattering ad-hoc inline `{ foo?: unknown }` type assertions throughout `character-sheet.ts`, `crew-sheet.ts`, `zone-sheet.ts`, `faction-sheet.ts`, `contact-sheet.ts`, `sheet-submit.ts`, and `actor.ts`.

**Exit Criterion:** Replace `Record<string, unknown>` casts in Actor/Item sheets and helpers with `src/types/system.ts` types; `npm run typecheck && npm run build && npm test` passes with 0 errors. Commit Phase 3.

---

## Phase 4 — Handlebars Partials & `BaseDisjunctusActorSheet`

### 4.1 Extract Shared Handlebars Partials (`disjunctus/templates/partials/`)

Eliminate duplicated `.hbs` blocks across Actor sheets by registering these partials in `src/module.ts` (`foundry.applications.handlebars.loadTemplates(...)`):

| Partial Key | Template File | Replaces Duplication In |
| :--- | :--- | :--- |
| `disjunctus-clock-graphic` | `disjunctus/templates/partials/clock-graphic.hbs` *(existing)* | `clock-sheet.hbs`, `clock-list.hbs` |
| `disjunctus-sheet-tabs` | `disjunctus/templates/partials/sheet-tabs.hbs` *(moved from `character/tabs.hbs`)* | `CharacterSheet`, `FactionSheet`, `ZoneSheet`, `CrewSheet` |
| `disjunctus-clock-list` | `disjunctus/templates/partials/clock-list.hbs` | `contact-sheet.hbs`, `character/clocks.hbs`, `faction/details.hbs`, `zone/details.hbs`, `crew/clocks.hbs` |
| `disjunctus-upgrade-card` | `disjunctus/templates/partials/upgrade-card.hbs` | `zone/details.hbs`, `crew/ship.hbs`, `crew/zones.hbs` |
| `disjunctus-relation-row` | `disjunctus/templates/partials/relation-row.hbs` | `faction/relations.hbs`, `crew/relations.hbs` |
| `disjunctus-zone-tracks` | `disjunctus/templates/partials/zone-tracks.hbs` | `zone/details.hbs`, `crew/zones.hbs` |

> **Handlebars Note:** Keep partials parameterized cleanly via Handlebars keyword args (e.g., `{{> disjunctus-upgrade-card item=this ownerUuid=../uuid isZoneCard=true editable=../isOwner}}` and `{{> disjunctus-clock-list clocks=linkedClocks emptyText="Drop Clock Actors here."}}`) so existing `data-action` handlers work uniformly across sheets.

### 4.2 Extract `BaseDisjunctusActorSheet` (`src/sheets/base-actor-sheet.ts`)

Mirror the `BaseDisjunctusItemSheet` (`src/sheets/items/base-item-sheet.ts`) pattern for all 5 interactive Actor sheets (`CharacterSheet`, `ContactSheet`, `FactionSheet`, `ZoneSheet`, `CrewSheet`):
- **`DEFAULT_OPTIONS.actions` inherited by all subclasses:**
  - `openActor`, `openItem`, `deleteItem`, `openLinkedClock`, `unlinkClock`, `deleteLinkedClock`.
- **Shared protected methods/lifecycle hooks:**
  - `get disjunctusActor(): DisjunctusActor`
  - `prepareClockStyleContext()`: returns `{ viewBoxSize, center, radius, previewSize, canCreateClock }`.
  - `_onChangeForm`: shared guard ignoring form change events on elements without a `name` attribute (preserving inline role inputs, `zone-poc-select`, and `data-action` checkboxes cleanly).
  - `bindItemContextMenus(root)` & `bindCommonEnhancements(root)`: centralizes `bindAutoSizeInputs`, `bindInteractiveClockClicks`, and right-click `[data-item-id]` opening without forcing every sheet to re-wire them.

**Exit Criterion:** `CharacterSheet`, `ContactSheet`, `FactionSheet`, `ZoneSheet`, and `CrewSheet` all extend `BaseDisjunctusActorSheet`; templates use the shared partials cleanly with balanced tags; `npm run typecheck && npm run build && npm test` passes. Commit Phase 4.

---

## Phase 5 — Modularize `disjunctus.css` with `esbuild`

### 5.1 Split Strategy & File Map

Split `disjunctus/styles/disjunctus.css` (currently 3,735 lines) into focused source modules under `src/styles/`:

| New File | Source Lines in `disjunctus.css` | Contents |
| :--- | :--- | :--- |
| `src/styles/index.css` | *(new entry point)* | Ordered `@import` statements for files 1–9 below |
| `src/styles/tokens.css` | Lines `1–126` | Font variables + `:root, .theme-light` and `.theme-dark` color palette (only file allowed to use raw `#hex` / `rgba()` values) |
| `src/styles/foundry-chrome.css` | Lines `127–491` | Global Foundry token overrides, windows, buttons, prose-mirror & native sidebar overrides |
| `src/styles/base.css` | Lines `492–803`, `3241–3293` | `.disjunctus` window chrome, headers, shared `.section-bar-*`, `.pip-dot`, `.gm-offline`, `.inline-click-edit`, `.actor-link-row`, `.upgrade-card`, `.zone-*` tracks, sheet containers, `.tab:not(.active)` |
| `src/styles/character.css` | Lines `804–2230` | Character sheet header, attributes, actions, stress/temptation, harm/armor, gear, load, wealth, downtime, settings |
| `src/styles/contact.css` | Lines `2231–2464` | NPC / Contact sheet header, auto-size inline inputs, Cohort block, PC standings, NPC settings sidebar |
| `src/styles/items.css` | Lines `2465–2746` | Item sheet headers, gear flags, Upgrade meta/options rows, Heritage alignments/tenets, Class kits/abilities, footer meta |
| `src/styles/faction-zone-crew.css` | Lines `2747–3194` *(plus dialog lists `3196–3239` in `base.css` or `dialogs.css`)* | Faction header/relations, Zone details/connections, Crew header/Ship upgrades/Vault+Bank/Zones grid/Relations/Advancement |
| `src/styles/clocks.css` | Lines `3294–3417` | Standalone Clock sheet layout, Clock progress tracks, interactive SVG Wedge visuals |
| `src/styles/sidebar-and-chat.css` | Lines `3418–3735` | Directory entry badges, subtabs, settings section headings, chat roll cards, grouped die tier styles, Change Log undo/redo buttons |

> **Critical CSS Nesting Detail:** Right now in `disjunctus/styles/disjunctus.css`, `.disjunctus {` opens on line `494` and closes on line `3194` across Sections 2–5 and Faction/Zone/Crew. Because `esbuild` parses each `@import`ed CSS file independently, an unclosed `{` cannot span across files: wrap the rules inside `base.css`, `character.css`, `contact.css`, `items.css`, and `faction-zone-crew.css` cleanly inside their own `.disjunctus { ... }` (or sheet-specific selector) blocks. Also ensure the extracted `UpgradeSheet` styles (currently inside Section 5 around lines `2515–2588`) and shared `.actor-link-row` / `.upgrade-card` / `.zone-track-*` rules sit in their matching modules cleanly.

### 5.2 Build Script & Dev Workflow (`package.json`)

Update `package.json`:

```json
  "scripts": {
    "typecheck": "tsc --noEmit",
    "build:js": "esbuild src/module.ts --bundle --format=esm --sourcemap --outfile=disjunctus/dist/module.js",
    "build:css": "esbuild src/styles/index.css --bundle --outfile=disjunctus/styles/disjunctus.css",
    "build": "npm run build:js && npm run build:css",
    "watch": "node tools/watch.mjs",
    "test": "node tests/run-tests.mjs",
    "packs:build": "python3 tools/build_compendiums.py"
  }
```

- `tools/watch.mjs` (~15 lines): runs `esbuild.context(...).watch()` on both `src/module.ts` and `src/styles/index.css` in parallel so `npm run watch` hot-rebuilds both JS and CSS simultaneously.
- Confirm bundled `disjunctus/styles/disjunctus.css` has identical computed styling with zero `!important` and zero hardcoded colors outside `tokens.css` (and add `disjunctus/styles/disjunctus.css` to `.gitignore` if keeping compiled artifacts out of Git).

**Exit Criterion:** Run `npm run typecheck && npm run build && npm test`, verify all open sheets look identical in Foundry, and commit Phase 5.

---

## Phase 6 — Cross-File Static Integrity & Sheet Tests (`tests/disjunctus.test.ts`)

Add fast, zero-flakiness integrity assertions to catch wiring bugs automatically on every `npm test`:

1. **Manifest <-> Localization Parity (`system.json` <-> `lang/en.json`):**
   - Assert every Actor type in `system.json` exists in `en.json` `TYPES.Actor` with a non-empty label.
   - Assert every Item type in `system.json` exists in `en.json` `TYPES.Item` with a non-empty label.
2. **Modular CSS Theme Lint (`src/styles/*.css` + bundled output):**
   - Assert every `.css` file under `src/styles/` has **zero** `!important`.
   - Assert every file under `src/styles/` **except `tokens.css`** has **zero** `#hex` literals and **zero** `rgb/rgba/hsl/hsla/oklch/lab(...)` color functions (plus keep the bundled `disjunctus/styles/disjunctus.css` check).
3. **Handlebars Partial Integrity:**
   - Parse every `{{> partialName ...}}` across `disjunctus/templates/**/*.hbs`, verify `partialName` is registered in `src/module.ts` `loadTemplates(...)` AND its target template file exists on disk.
4. **Template `data-action` <-> Sheet Action Integrity:**
   - Map each `.hbs` folder/file to its Sheet class (`CharacterSheet`, `ContactSheet`, `ClockSheet`, `FactionSheet`, `ZoneSheet`, `CrewSheet`, `AbilitySheet`, `ClassSheet`, `GearSheet`, `HeritageSheet`, `SkillSheet`, `UpgradeSheet`, `DisjunctusRollDialog`) and assert every `data-action="foo"` (excluding Foundry built-ins like `editImage`, `tab` and runtime clock handlers inside `.interactive-clock`) exists on that class's `DEFAULT_OPTIONS.actions` (including inherited base actions).
5. **Behavioral Tests:**
   - Unit test `shouldRefreshDirectoriesOnUpdate(doc, changed)` across name/folder/metadata edits vs. Stress/Heat/notes edits.
   - Unit test `getCrossActorEditState` (`"direct" | "gm-query" | "gm-offline"`) and every `src/documents/gm-queries.ts` handler (`syncFactionRelation`, `updateCohortStatus`, `updateZoneState`, `toggleZoneUpgradePip`, `advanceClock`) for GM-only enforcement, link/ownership validation, value clamping, and unauthorized/unlinked rejection.
   - Smoke-test `_prepareContext` outputs across `FactionSheet`, `ZoneSheet`, `CrewSheet`, `UpgradeSheet`, and `AbilitySheet` using `foundry-mocks.ts`.

**Exit Criterion:** `npm run typecheck && npm run build && npm test` runs cleanly with 100% pass rate. Commit Phase 6.

---

## Phase 7 — Sheet Polish & Read-Only Observer UX

1. **Hide inoperable controls for non-owner observers across sheets:**
   - On `ContactSheet`: hide Settings cog, New Clock button, tag delete `×` buttons, and Add Tag button when viewing as an observer.
   - Audit `CharacterSheet`, `FactionSheet`, `ZoneSheet`, `CrewSheet`, `ClockSheet`, and Item sheets so non-owner observers only see interactive controls they can actually trigger directly or via GM query.
2. **Read-only rich text rendering & empty-field presentation:**
   - Render `Description` and `Notes` rich-text fields as clean HTML rather than editable ProseMirror editors for observers.
   - Replace misleading `"Click to edit..."` empty placeholder text (e.g., use `"(no text)"` or similar).
   - Hide empty rich-text sections cleanly when viewing as an observer.
3. **Expand inline click-to-edit (`.inline-click-edit`) UX:**
   - Bring the Crew sheet's `"A/An ... Crew"` click-to-edit inline text format to additional sheet fields in a focused design pass.

**Exit Criterion:** Observer UX feels clean and free of dead controls across Actor/Item sheets; `npm run typecheck && npm run build && npm test` passes. Commit Phase 7.

---

## Explicitly Deferred (Do Not Mix Into This Cleanup Sprint)

1. **Freeze `tabbed-directory.ts`:** Beyond the `shouldRefreshDirectoriesOnUpdate` throttle in Phase 1, do not rewrite or add features to custom directory tabs while sheets are stabilizing.
2. **Obsidian Vault Import for Factions / Upgrades / Crew Abilities:** Keep `tools/build_compendiums.py` & `src/import/vault-importer.ts` deferred until schemas stabilize after playtesting. When revisited, evaluate exporting static ruleset Items into **Foundry Compendium Packs** (`packs/*.db`) instead of overwriting live World `game.items`.
3. **Expanded Change Log Categories:** Evaluate adding undoable Change Log support for Crew Coin/Cred/Vault/Bank and Zone Heat/Wanted/Rep only after live playtest feedback shows which edits players/GMs actually want undoable.
