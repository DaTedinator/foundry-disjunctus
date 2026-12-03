#!/usr/bin/env python3
"""Compile obsidian_vault Markdown notes into a single JSON bundle for Foundry VTT.

Reads Classes, Heritages, Abilities, Force Powers, Items, and Contacts from
`obsidian_vault/`, normalizes YAML frontmatter per Postel's Law, validates
`[[Wikilinks]]`, and writes `disjunctus/data/vault-data.json` for in-Foundry import.
"""

from __future__ import annotations

import argparse
import json
import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

import yaml

LOGGER = logging.getLogger("build_compendiums")

VALID_ALIGNMENTS = {"light", "dark", "gray"}
VALID_DISCIPLINES = {"alter", "control", "sense", "other"}
VALID_RARITIES = {"universal", "common", "uncommon", "rare", "unusual", "unique", "special", "mythic"}

DEFAULT_ICONS: dict[str, str] = {
    "class": "icons/svg/book.svg",
    "heritage": "icons/svg/sun.svg",
    "ability": "icons/svg/upgrade.svg",
    "gear": "icons/svg/item-bag.svg",
    "skill": "icons/svg/upgrade.svg",
    "npc": "icons/svg/mystery-man.svg",
    "faction": "icons/svg/castle.svg",
    "zone": "icons/svg/planet.svg",
    "upgrade": "icons/svg/anchor.svg",
}
FORCE_POWER_ICON = "icons/svg/aura.svg"

VALID_SHIP_UPGRADE_TYPES = {"upgrade", "system", "weapon", "room"}
VALID_ZONE_UPGRADE_TYPES = {"base", "vehicle", "general"}
VALID_FACTION_CATEGORIES = {"inquisitors", "isb", "criminal", "other"}
VALID_ACTIONS = {
    "doctor",
    "investigate",
    "network",
    "repair",
    "slice",
    "hunt",
    "pilot",
    "prowl",
    "skirmish",
    "wreck",
    "clash",
    "conceal",
    "persuade",
    "provoke",
    "rush",
}


@dataclass(frozen=True)
class ParsedNote:
    """Normalized representation of an obsidian_vault Markdown note."""

    name: str
    path: Path
    frontmatter: dict[str, Any]
    body: str


def parse_markdown_note(path: Path) -> Optional[ParsedNote]:
    """Read a Markdown file and extract its YAML frontmatter and body.

    Args:
        path: Path to the Markdown file.

    Returns:
        A `ParsedNote` if valid YAML frontmatter was found, otherwise `None`.
    """
    try:
        raw_text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        LOGGER.warning("Skipping unreadable file %s: %s", path, exc)
        return None

    match = re.match(
        r"^---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n(.*))?$",
        raw_text,
        flags=re.DOTALL,
    )
    if not match:
        LOGGER.warning("No YAML frontmatter found in %s; skipping.", path)
        return None

    yaml_text = match.group(1)
    body = (match.group(2) or "").strip()

    try:
        loaded = yaml.safe_load(yaml_text)
    except yaml.YAMLError as exc:
        LOGGER.warning("Malformed YAML in %s: %s", path, exc)
        return None

    if not isinstance(loaded, dict):
        LOGGER.warning("Frontmatter in %s is not a mapping; skipping.", path)
        return None

    return ParsedNote(name=path.stem, path=path, frontmatter=loaded, body=body)


def clean_text(value: Any) -> str:
    """Normalize an optional string value, stripping `???` placeholders and `None`.

    Args:
        value: Raw frontmatter value.

    Returns:
        Cleaned string (empty string if `None` or pure `???`).
    """
    if value is None:
        return ""
    text = str(value).strip()
    if not text or text == "???" or "???" in text:
        cleaned_lines = [line for line in text.splitlines() if "???" not in line]
        return "\n".join(cleaned_lines).strip()
    return text


def markdown_to_html(text: str) -> str:
    """Convert lightweight Markdown (bold, italic, bullet lists, paragraphs) to HTML.

    Args:
        text: Cleaned Markdown string.

    Returns:
        HTML string suitable for Foundry VTT `HTMLField`s.
    """
    if not text:
        return ""

    def format_inline(line: str) -> str:
        line = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", line)
        line = re.sub(r"\*(.+?)\*", r"<em>\1</em>", line)
        return line

    blocks: list[str] = []
    list_items: list[str] = []

    def flush_list() -> None:
        if list_items:
            blocks.append("<ul>" + "".join(f"<li>{item}</li>" for item in list_items) + "</ul>")
            list_items.clear()

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            flush_list()
            continue
        if line.startswith("- ") or line.startswith("* "):
            list_items.append(format_inline(line[2:].strip()))
        else:
            flush_list()
            blocks.append(f"<p>{format_inline(line)}</p>")

    flush_list()
    return "".join(blocks)


def markdown_inline_to_html(text: str) -> str:
    """Convert single-line Markdown bold/italic to inline HTML without `<p>` wrappers.

    Falls back to `markdown_to_html` when multi-paragraph or bulleted content is present.

    Args:
        text: Cleaned Markdown string.

    Returns:
        Inline HTML string (or block HTML for multi-line lists/paragraphs).
    """
    if not text:
        return ""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if len(lines) > 1 or any(line.startswith("- ") or line.startswith("* ") for line in lines):
        return markdown_to_html(text)
    line = lines[0]
    line = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", line)
    line = re.sub(r"\*(.+?)\*", r"<em>\1</em>", line)
    return line


def clean_string_list(value: Any) -> list[str]:
    """Normalize a YAML list or scalar into a list of non-empty strings.

    Args:
        value: Raw YAML list, string, or `None`.

    Returns:
        List of cleaned non-empty strings.
    """
    if value is None:
        return []
    items = value if isinstance(value, list) else [value]
    result: list[str] = []
    for item in items:
        cleaned = clean_text(item)
        if cleaned:
            result.append(cleaned)
    return result


def strip_wikilink(value: str) -> str:
    """Extract the target name from an Obsidian `[[Wikilink]]` or `[[Target|Alias]]`.

    Args:
        value: Raw string that may contain wikilink brackets.

    Returns:
        Plain target note name.
    """
    text = value.strip()
    match = re.match(r"^\[\[([^\]|]+)(?:\|[^\]]+)?\]+\s*$", text)
    return match.group(1).strip() if match else text


def parse_starting_item_ref(
    raw: str,
    known_names: dict[str, str],
    context: str,
) -> Optional[dict[str, Any]]:
    """Parse a starting item or skill reference, supporting optional leading `Fine`
    outside `[[Wikilink]]` brackets (e.g. `Fine [[Blaster Carbine]]`).

    Args:
        raw: Raw YAML entry string.
        known_names: Map of lowercase known Gear/Skill name -> canonical note name.
        context: File/field context for warning logs.

    Returns:
        Normalized `{ "item": str, "fine": bool }` dictionary, or `None` if blank/`TBD`.
    """
    text = clean_text(raw)
    if not text or text.upper() == "TBD":
        return None

    fine = False
    fine_match = re.match(r"^fine\s+(\[\[.*)$", text, flags=re.IGNORECASE)
    if fine_match:
        fine = True
        text = fine_match.group(1).strip()

    target = strip_wikilink(text)
    if not target or target.upper() == "TBD":
        return None

    lower = target.lower()
    if lower in known_names:
        resolved = known_names[lower]
    elif fine and f"fine {lower}" in known_names:
        resolved = known_names[f"fine {lower}"]
    else:
        LOGGER.warning("Unresolved item/skill link %r in %s.", target, context)
        resolved = target

    return {"item": resolved, "fine": fine}


def parse_starting_items(
    raw_value: Any,
    known_names: dict[str, str],
    context: str,
) -> list[dict[str, Any]]:
    """Parse a YAML string or list of starting items/skills into `{ item, fine }` dicts.

    Args:
        raw_value: Raw YAML list, string, or `None`.
        known_names: Map of lowercase known Gear/Skill name -> canonical note name.
        context: File context for warning logs.

    Returns:
        List of `{ "item": str, "fine": bool }` dictionaries.
    """
    result: list[dict[str, Any]] = []
    for raw in clean_string_list(raw_value):
        parsed = parse_starting_item_ref(raw, known_names, context)
        if parsed:
            result.append(parsed)
    return result


def parse_class_kits(
    raw_kits: Any,
    known_names: dict[str, str],
    context: str,
) -> list[dict[str, Any]]:
    """Parse Class `kits` entries with action pips (`action_2`, `action_1_1`, etc.)
    and optional kit `starting_items`.

    Args:
        raw_kits: Raw YAML `kits` list.
        known_names: Map of lowercase known Gear/Skill name -> canonical note name.
        context: Class file context for logs.

    Returns:
        List of normalized kit dictionaries matching `ClassData.kits`.
    """
    if not isinstance(raw_kits, list):
        return []

    kits: list[dict[str, Any]] = []
    for raw_kit in raw_kits:
        if not isinstance(raw_kit, dict):
            continue
        kit_name = clean_text(raw_kit.get("name")) or "Kit"
        actions: list[dict[str, Any]] = []

        if "actions" in raw_kit:
            actions.extend(parse_class_actions(raw_kit.get("actions")))

        for key, val in raw_kit.items():
            key_match = re.match(r"^action_(\d+)(?:_\d+)?$", str(key).strip(), flags=re.IGNORECASE)
            if not key_match:
                continue
            action_name = clean_text(val)
            if not action_name:
                continue
            pips = max(0, min(3, int(key_match.group(1))))
            actions.append({"action": action_name, "pips": pips})

        kit_items = parse_starting_items(raw_kit.get("starting_items"), known_names, f"{context} kit {kit_name}")
        kits.append({
            "name": kit_name,
            "actions": actions,
            "startingItems": kit_items,
        })

    return kits


def normalize_enum(value: Any, allowed: set[str], default: str, context: str) -> str:
    """Normalize a string enum case-insensitively with a safe fallback.

    Args:
        value: Raw frontmatter value.
        allowed: Set of canonical lowercase enum values.
        default: Default value when input is missing or unrecognized.
        context: File/field context for warning logs.

    Returns:
        Canonical enum string.
    """
    text = clean_text(value).lower()
    if not text:
        return default
    if text in allowed:
        return text
    LOGGER.warning("Unrecognized enum %r in %s; defaulting to %r.", text, context, default)
    return default


def normalize_ability_category(raw: str) -> str:
    """Normalize an ability category/subcategory, stripping trailing `Abilities`."""
    cleaned = raw.strip()
    return re.sub(r"\s+abill?ities$", "", cleaned, flags=re.IGNORECASE).strip()


def parse_class_actions(value: Any) -> list[dict[str, Any]]:
    """Parse class starting action entries into `{ action, pips }` objects.

    Supports plain strings (`"Doctor"` -> `pips: 0`), single-key mappings
    (`{"Doctor": 1}`), or explicit `{action, pips}` mappings.

    Args:
        value: Raw YAML value for `insight`, `prowess`, or `resolve`.

    Returns:
        List of normalized `{ "action": str, "pips": int }` dictionaries.
    """
    if value is None:
        return []
    items = value if isinstance(value, list) else [value]
    result: list[dict[str, Any]] = []
    for item in items:
        if isinstance(item, str):
            name = clean_text(item)
            if name:
                result.append({"action": name, "pips": 0})
        elif isinstance(item, dict):
            if "action" in item:
                name = clean_text(item.get("action"))
                raw_pips = item.get("pips", 0)
            elif len(item) == 1:
                k, raw_pips = next(iter(item.items()))
                name = clean_text(k)
            else:
                continue
            try:
                pips = max(0, min(3, int(raw_pips or 0)))
            except (TypeError, ValueError):
                pips = 0
            if name:
                result.append({"action": name, "pips": pips})
    return result


def normalize_links(
    raw_refs: list[str],
    known_names: set[str],
    context: str,
) -> list[str]:
    """Strip wikilinks to canonical note names and warn on unresolved references.

    Args:
        raw_refs: List of raw strings or `[[Wikilinks]]`.
        known_names: Lowercase set of known Ability/ForcePower note names.
        context: Calling note context for warning logs.

    Returns:
        List of cleaned note names for in-Foundry UUID resolution.
    """
    cleaned: list[str] = []
    for raw in raw_refs:
        target = strip_wikilink(raw)
        if not target:
            continue
        if target.lower() not in known_names:
            LOGGER.warning("Unresolved link %r in %s.", target, context)
        cleaned.append(target)
    return cleaned


def resolve_vault_subdir(vault_dir: Path, *candidates: str) -> Optional[Path]:
    """Return the first existing directory path under `vault_dir` from `candidates`.

    Args:
        vault_dir: Root `obsidian_vault/` path.
        candidates: Candidate relative subdirectory strings ordered by preference.

    Returns:
        Existing `Path` or `None` if none of the candidates exist.
    """
    for rel in candidates:
        candidate = vault_dir / rel
        if candidate.is_dir():
            return candidate
    return None


def parse_enhancements(raw_value: Any) -> list[dict[str, Any]]:
    """Parse Ability, Force Power, or Upgrade `enhancements` YAML entries.

    Accepts lists of `{ "Name": "Effect" }` dicts, multi-key dicts, or plain strings
    (creating labeled placeholders when unnamed). Emits Foundry `EnhancementEntry` dicts.

    Args:
        raw_value: Raw YAML `enhancements` list or mapping.

    Returns:
        List of `{ "label": str, "effect": str, "unlocked": False }` dictionaries.
    """
    if raw_value is None:
        return []
    entries = raw_value if isinstance(raw_value, list) else [raw_value]
    result: list[dict[str, Any]] = []
    unnamed_counter = 1
    for item in entries:
        if item is None:
            continue
        if isinstance(item, dict):
            for key, val in item.items():
                label = clean_text(key)
                effect = markdown_inline_to_html(clean_text(val))
                if label or effect:
                    result.append({
                        "label": label or f"Enhancement {unnamed_counter}",
                        "effect": effect,
                        "unlocked": False,
                    })
                    if not label:
                        unnamed_counter += 1
        elif isinstance(item, str):
            text = clean_text(item)
            if text:
                result.append({
                    "label": f"Enhancement {unnamed_counter}",
                    "effect": markdown_inline_to_html(text),
                    "unlocked": False,
                })
                unnamed_counter += 1
    return result


def parse_upgrade_options(raw_value: Any) -> list[dict[str, str]]:
    """Parse Ship/Zone Upgrade `options` YAML entries into `{ label, effect }` pairs.

    Supports multi-key dicts (`[{"A": "...", "B": "..."}]`), lists of single-key dicts
    (`[{"A": "..."}, {"B": "..."}]`), or plain strings (`["...", "..."]`).

    Args:
        raw_value: Raw YAML `options` field.

    Returns:
        List of `{ "label": str, "effect": str }` dictionaries.
    """
    if raw_value is None:
        return []
    items = raw_value if isinstance(raw_value, list) else [raw_value]
    result: list[dict[str, str]] = []
    unnamed_counter = 1
    for item in items:
        if item is None:
            continue
        if isinstance(item, dict):
            for key, val in item.items():
                label = clean_text(key)
                effect = markdown_inline_to_html(clean_text(val))
                if label or effect:
                    result.append({
                        "label": label or f"Option {unnamed_counter}",
                        "effect": effect,
                    })
                    if not label:
                        unnamed_counter += 1
        elif isinstance(item, str):
            text = clean_text(item)
            if text:
                result.append({
                    "label": f"Option {unnamed_counter}",
                    "effect": markdown_inline_to_html(text),
                })
                unnamed_counter += 1
    return result


def parse_upgrade_improvements(raw_value: Any) -> list[dict[str, Any]]:
    """Parse Upgrade multi-tier `improvements` YAML entries into ordered tier objects.

    Each element in `raw_value` becomes one tier `{ options, selectedOption: -1, unlocked: False }`.

    Args:
        raw_value: Raw YAML `improvements` list.

    Returns:
        List of Upgrade Improvement tier dictionaries.
    """
    if not isinstance(raw_value, list):
        return []
    tiers: list[dict[str, Any]] = []
    for raw_tier in raw_value:
        if raw_tier is None:
            continue
        tier_options = parse_upgrade_options(raw_tier)
        if tier_options:
            tiers.append({
                "options": tier_options,
                "selectedOption": -1,
                "unlocked": False,
            })
    return tiers


def infer_ship_upgrade_type(raw_type: Any, rel_parts: tuple[str, ...]) -> str:
    """Resolve Ship Upgrade subtype from frontmatter `upgrade_type` or parent folder name."""
    cleaned = clean_text(raw_type).lower()
    if cleaned in VALID_SHIP_UPGRADE_TYPES:
        return cleaned
    if len(rel_parts) > 1:
        folder = rel_parts[0].lower().rstrip("s")
        if folder in VALID_SHIP_UPGRADE_TYPES:
            return folder
    return "upgrade"


def infer_zone_upgrade_type(raw_type: Any, rel_parts: tuple[str, ...]) -> str:
    """Resolve Zone Upgrade subtype from frontmatter `upgrade_type` or parent folder name."""
    cleaned = clean_text(raw_type).lower()
    if cleaned in VALID_ZONE_UPGRADE_TYPES:
        return cleaned
    if len(rel_parts) > 1:
        folder = rel_parts[0].lower().rstrip("s")
        if folder in VALID_ZONE_UPGRADE_TYPES:
            return folder
    return "general"


def build_foundry_document(
    name: str,
    doc_type: str,
    system_data: dict[str, Any],
    icon: str,
    subfolder: str = "",
) -> dict[str, Any]:
    """Construct a Foundry V14 document creation payload.

    Args:
        name: Document display name.
        doc_type: System subtype (e.g., `"ability"`, `"gear"`, `"npc"`).
        system_data: Normalized `system` payload matching the TypeDataModel.
        icon: Path to default icon asset.
        subfolder: Optional subfolder name for organized world import.

    Returns:
        Foundry-compatible JSON document dictionary.
    """
    doc: dict[str, Any] = {
        "name": name,
        "type": doc_type,
        "img": icon,
        "system": system_data,
    }
    if subfolder:
        doc["subfolder"] = subfolder
    return doc


def compile_vault(vault_dir: Path, out_file: Path, include_contacts: bool = False) -> None:
    """Parse all supported obsidian_vault folders and emit a single JSON bundle.

    Args:
        vault_dir: Path to `obsidian_vault/`.
        out_file: Output JSON file path (e.g., `disjunctus/data/vault-data.json`).
        include_contacts: Whether to include legacy `NPCs/Contacts/` (default `False`).
    """
    known_names: set[str] = set()

    # 1. Character Abilities
    abilities: list[dict[str, Any]] = []
    abilities_dir = resolve_vault_subdir(vault_dir, "Abilities/Character Abilities", "Abilities")
    if abilities_dir:
        for path in sorted(abilities_dir.rglob("*.md")):
            if path.name.lower() == "blank.md":
                continue
            note = parse_markdown_note(path)
            if not note:
                continue

            summary = clean_text(note.frontmatter.get("summary"))
            rel_parts = path.relative_to(abilities_dir).parts
            # Guard against matching sibling folders if falling back to root Abilities/
            if rel_parts and rel_parts[0].lower() in {"crew abilities", "force powers"}:
                continue
            category = normalize_ability_category(rel_parts[0]) if len(rel_parts) > 1 else ""
            known_names.add(note.name.lower())
            long_desc = clean_text(note.frontmatter.get("long_desc")) or note.body

            abilities.append(
                build_foundry_document(
                    name=note.name,
                    doc_type="ability",
                    icon=DEFAULT_ICONS["ability"],
                    system_data={
                        "forcePower": False,
                        "crewAbility": False,
                        "category": category,
                        "rarity": normalize_enum(
                            note.frontmatter.get("rarity"),
                            VALID_RARITIES,
                            "common",
                            str(path),
                        ),
                        "summary": markdown_to_html(summary),
                        "longDesc": markdown_to_html(long_desc),
                        "enhancements": parse_enhancements(note.frontmatter.get("enhancements")),
                    },
                )
            )

    # 2. Force Powers (unified `ability` items with `forcePower: True`)
    force_powers: list[dict[str, Any]] = []
    powers_dir = resolve_vault_subdir(vault_dir, "Abilities/Force Powers", "Force Powers")
    if powers_dir:
        for path in sorted(powers_dir.rglob("*.md")):
            if path.name.lower() == "blank.md":
                continue
            note = parse_markdown_note(path)
            if not note:
                continue

            summary = clean_text(note.frontmatter.get("summary"))
            rel_parts = path.relative_to(powers_dir).parts
            raw_discipline = rel_parts[0].lower() if len(rel_parts) > 1 else "other"
            discipline = raw_discipline if raw_discipline in VALID_DISCIPLINES else "other"
            known_names.add(note.name.lower())

            force_powers.append(
                build_foundry_document(
                    name=note.name,
                    doc_type="ability",
                    icon=FORCE_POWER_ICON,
                    system_data={
                        "forcePower": True,
                        "crewAbility": False,
                        "category": discipline.capitalize(),
                        "rarity": normalize_enum(
                            note.frontmatter.get("rarity"),
                            VALID_RARITIES,
                            "common",
                            str(path),
                        ),
                        "summary": markdown_to_html(summary),
                        "longDesc": markdown_to_html(clean_text(note.frontmatter.get("long_desc")) or note.body),
                        "enhancements": parse_enhancements(note.frontmatter.get("enhancements")),
                    },
                )
            )

    # 2b. Crew Abilities (`ability` items with `crewAbility: True`)
    crew_abilities: list[dict[str, Any]] = []
    crew_abilities_dir = resolve_vault_subdir(vault_dir, "Abilities/Crew Abilities")
    if crew_abilities_dir:
        for path in sorted(crew_abilities_dir.rglob("*.md")):
            if path.name.lower() == "blank.md":
                continue
            note = parse_markdown_note(path)
            if not note:
                continue
            crew_abilities.append(
                build_foundry_document(
                    name=note.name,
                    doc_type="ability",
                    icon=DEFAULT_ICONS["ability"],
                    system_data={
                        "forcePower": False,
                        "crewAbility": True,
                        "category": "",
                        "rarity": normalize_enum(
                            note.frontmatter.get("rarity"),
                            VALID_RARITIES,
                            "common",
                            str(path),
                        ),
                        "summary": markdown_to_html(clean_text(note.frontmatter.get("summary"))),
                        "longDesc": markdown_to_html(clean_text(note.frontmatter.get("long_desc")) or note.body),
                        "enhancements": parse_enhancements(note.frontmatter.get("enhancements")),
                    },
                )
            )

    # 3. Items -> gear & Skills -> skill (parsed before Classes/Heritages so `starting_items` resolve)
    known_item_names: dict[str, str] = {}
    gear: list[dict[str, Any]] = []
    items_dir = resolve_vault_subdir(vault_dir, "Gear/Items", "Items")
    if items_dir:
        for path in sorted(items_dir.rglob("*.md")):
            if path.name.lower() == "blank.md":
                continue
            note = parse_markdown_note(path)
            if not note:
                continue

            known_item_names[note.name.lower()] = note.name
            raw_load = note.frontmatter.get("load", 1)
            try:
                load_val = max(0, int(raw_load)) if raw_load is not None else 1
            except (TypeError, ValueError):
                LOGGER.warning("Invalid load %r in %s; defaulting to 1.", raw_load, path)
                load_val = 1

            depends_raw = clean_text(note.frontmatter.get("depends_on"))
            depends_clean = strip_wikilink(depends_raw) if depends_raw else ""

            gear.append(
                build_foundry_document(
                    name=note.name,
                    doc_type="gear",
                    icon=DEFAULT_ICONS["gear"],
                    system_data={
                        "fine": bool(note.frontmatter.get("fine", False)),
                        "load": load_val,
                        "summary": markdown_to_html(clean_text(note.frontmatter.get("summary"))),
                        "longDesc": markdown_to_html(clean_text(note.frontmatter.get("long_desc"))),
                        "dependsOn": depends_clean,
                        "itemTags": clean_string_list(note.frontmatter.get("item_tags")),
                        "rarity": normalize_enum(
                            note.frontmatter.get("rarity"),
                            VALID_RARITIES,
                            "common",
                            str(path),
                        ),
                        "carried": False,
                    },
                )
            )

    # 3b. Skills (mundane Skills + Force Skills)
    skills: list[dict[str, Any]] = []
    skills_dir = resolve_vault_subdir(vault_dir, "Gear/Skills", "Skills")
    if skills_dir:
        for path in sorted(skills_dir.rglob("*.md")):
            if path.name.lower() == "blank.md":
                continue
            note = parse_markdown_note(path)
            if not note:
                continue

            known_item_names[note.name.lower()] = note.name
            is_force_skill = bool(
                note.frontmatter.get("force_skill")
                or note.frontmatter.get("force_power")
                or path.parent.name.lower() in {"force_powers", "force_talents"}
            )
            tags = [
                t for t in clean_string_list(note.frontmatter.get("item_tags"))
                if t.lower() != "skill"
            ]

            skills.append(
                build_foundry_document(
                    name=note.name,
                    doc_type="skill",
                    icon=FORCE_POWER_ICON if is_force_skill else DEFAULT_ICONS["skill"],
                    system_data={
                        "forceSkill": is_force_skill,
                        "fine": bool(note.frontmatter.get("fine", False)),
                        "summary": markdown_to_html(clean_text(note.frontmatter.get("summary"))),
                        "longDesc": markdown_to_html(
                            clean_text(note.frontmatter.get("long_desc")) or note.body
                        ),
                        "itemTags": tags,
                        "rarity": normalize_enum(
                            note.frontmatter.get("rarity"),
                            VALID_RARITIES,
                            "common",
                            str(path),
                        ),
                    },
                )
            )

    # 3c. Ship Upgrades & Zone Upgrades
    ship_upgrades: list[dict[str, Any]] = []
    ship_dir = resolve_vault_subdir(vault_dir, "Crews/Ship Upgrades")
    if ship_dir:
        for path in sorted(ship_dir.rglob("*.md")):
            if path.name.lower() == "blank.md":
                continue
            note = parse_markdown_note(path)
            if not note:
                continue
            rel_parts = path.relative_to(ship_dir).parts
            upgrade_type = infer_ship_upgrade_type(note.frontmatter.get("upgrade_type"), rel_parts)
            ship_upgrades.append(
                build_foundry_document(
                    name=note.name,
                    doc_type="upgrade",
                    icon=DEFAULT_ICONS["upgrade"],
                    system_data={
                        "scope": "ship",
                        "upgradeType": upgrade_type,
                        "unlocked": False,
                        "fine": bool(note.frontmatter.get("fine", False)),
                        "summary": markdown_to_html(clean_text(note.frontmatter.get("summary"))),
                        "description": markdown_to_html(
                            clean_text(note.frontmatter.get("long_description")) or note.body
                        ),
                        "options": parse_upgrade_options(note.frontmatter.get("options")),
                        "selectedOption": -1,
                        "improvements": parse_upgrade_improvements(note.frontmatter.get("improvements")),
                        "enhancements": parse_enhancements(note.frontmatter.get("enhancements")),
                    },
                )
            )

    zone_upgrades: list[dict[str, Any]] = []
    known_zone_upgrade_names: set[str] = set()
    zone_up_dir = resolve_vault_subdir(vault_dir, "Crews/Zone Upgrades")
    if zone_up_dir:
        for path in sorted(zone_up_dir.rglob("*.md")):
            if path.name.lower() == "blank.md":
                continue
            note = parse_markdown_note(path)
            if not note:
                continue
            rel_parts = path.relative_to(zone_up_dir).parts
            upgrade_type = infer_zone_upgrade_type(note.frontmatter.get("upgrade_type"), rel_parts)
            known_zone_upgrade_names.add(note.name.lower())
            zone_upgrades.append(
                build_foundry_document(
                    name=note.name,
                    doc_type="upgrade",
                    icon=DEFAULT_ICONS["upgrade"],
                    system_data={
                        "scope": "zone",
                        "upgradeType": upgrade_type,
                        "unlocked": False,
                        "fine": bool(note.frontmatter.get("fine", False)),
                        "summary": markdown_to_html(clean_text(note.frontmatter.get("summary"))),
                        "description": markdown_to_html(
                            clean_text(note.frontmatter.get("long_description")) or note.body
                        ),
                        "options": parse_upgrade_options(note.frontmatter.get("options")),
                        "selectedOption": -1,
                        "improvements": parse_upgrade_improvements(note.frontmatter.get("improvements")),
                        "enhancements": parse_enhancements(note.frontmatter.get("enhancements")),
                    },
                )
            )

    # 4. Classes (skip ??* WIP drafts and blank.md)
    classes: list[dict[str, Any]] = []
    classes_dir = resolve_vault_subdir(vault_dir, "Playbooks/Classes", "Classes")
    if classes_dir:
        for path in sorted(classes_dir.glob("*.md")):
            if path.name.startswith("??") or path.name.lower() == "blank.md":
                continue
            note = parse_markdown_note(path)
            if not note:
                continue

            starting_raw = clean_string_list(note.frontmatter.get("starting_abilities"))
            classes.append(
                build_foundry_document(
                    name=note.name,
                    doc_type="class",
                    icon=DEFAULT_ICONS["class"],
                    system_data={
                        "insight": parse_class_actions(note.frontmatter.get("insight")),
                        "prowess": parse_class_actions(note.frontmatter.get("prowess")),
                        "resolve": parse_class_actions(note.frontmatter.get("resolve")),
                        "nature": clean_string_list(note.frontmatter.get("nature")),
                        "startingAbilities": normalize_links(starting_raw, known_names, str(path)),
                        "startingItems": parse_starting_items(
                            note.frontmatter.get("starting_items"),
                            known_item_names,
                            str(path),
                        ),
                        "contactTags": clean_string_list(note.frontmatter.get("contact_tags")),
                        "kits": parse_class_kits(
                            note.frontmatter.get("kits"),
                            known_item_names,
                            str(path),
                        ),
                    },
                )
            )

    # 5. Heritages
    heritages: list[dict[str, Any]] = []
    heritages_dir = resolve_vault_subdir(vault_dir, "Playbooks/Heritages", "Heritages")
    if heritages_dir:
        for path in sorted(heritages_dir.glob("*.md")):
            if path.name.lower() == "blank.md":
                continue
            note = parse_markdown_note(path)
            if not note:
                continue

            tenets = [
                {"original": text, "current": text, "status": "intact"}
                for text in clean_string_list(note.frontmatter.get("tenets"))
            ]
            starting_raw = clean_string_list(note.frontmatter.get("starting_powers"))
            fulfilment_raw = clean_text(note.frontmatter.get("fulfilment_ability"))
            fulfilment_name = (
                normalize_links([fulfilment_raw], known_names, str(path))[0]
                if fulfilment_raw
                else ""
            )

            heritages.append(
                build_foundry_document(
                    name=note.name,
                    doc_type="heritage",
                    icon=DEFAULT_ICONS["heritage"],
                    system_data={
                        "alignment": normalize_enum(
                            note.frontmatter.get("alignment"),
                            VALID_ALIGNMENTS,
                            "gray",
                            str(path),
                        ),
                        "tenets": tenets,
                        "startingPowers": normalize_links(starting_raw, known_names, str(path)),
                        "startingItems": parse_starting_items(
                            note.frontmatter.get("starting_items"),
                            known_item_names,
                            str(path),
                        ),
                        "fulfilmentAbility": fulfilment_name,
                    },
                )
            )

    # 6. Factions (`NPCs/Factions/`)
    factions: list[dict[str, Any]] = []
    known_faction_names: set[str] = set()
    factions_dir = resolve_vault_subdir(vault_dir, "NPCs/Factions")
    if factions_dir:
        faction_paths = [p for p in sorted(factions_dir.rglob("*.md")) if p.name.lower() != "blank.md"]
        for p in faction_paths:
            known_faction_names.add(p.stem.lower())
        for path in faction_paths:
            note = parse_markdown_note(path)
            if not note:
                continue
            rel_parts = path.relative_to(factions_dir).parts
            cat_raw = rel_parts[0].lower() if len(rel_parts) > 1 else "other"
            category = cat_raw if cat_raw in VALID_FACTION_CATEGORIES else "other"
            raw_tier = note.frontmatter.get("faction_tier", 1)
            try:
                tier = max(1, min(5, int(raw_tier))) if raw_tier is not None else 1
            except (TypeError, ValueError):
                tier = 1
            parent_raw = clean_text(note.frontmatter.get("parent_faction"))
            parent_name = strip_wikilink(parent_raw) if parent_raw else ""
            if parent_name and parent_name.lower() not in known_faction_names:
                LOGGER.warning("Unresolved parent_faction %r in %s.", parent_name, path)

            doc = build_foundry_document(
                name=note.name,
                doc_type="faction",
                icon=DEFAULT_ICONS["faction"],
                system_data={
                    "slug": clean_text(note.frontmatter.get("slug")),
                    "tier": tier,
                    "category": category,
                    "parentUuid": "",
                    "clocks": [],
                    "autoSortClocks": True,
                    "relations": [],
                    "description": markdown_to_html(
                        clean_text(note.frontmatter.get("description")) or note.body
                    ),
                    "notes": "",
                },
            )
            if parent_name:
                doc["parentFactionName"] = parent_name
            factions.append(doc)

    # 7. General NPCs (`NPCs/General NPCs/`)
    general_npcs: list[dict[str, Any]] = []
    general_dir = resolve_vault_subdir(vault_dir, "NPCs/General NPCs")
    if general_dir:
        for path in sorted(general_dir.rglob("*.md")):
            if path.name.lower() == "blank.md":
                continue
            note = parse_markdown_note(path)
            if not note:
                continue
            raw_faction = clean_text(note.frontmatter.get("faction") or note.frontmatter.get("faction_name"))
            faction_name = strip_wikilink(raw_faction) if raw_faction else ""
            general_npcs.append(
                build_foundry_document(
                    name=note.name,
                    doc_type="npc",
                    icon=DEFAULT_ICONS["npc"],
                    system_data={
                        "slug": clean_text(note.frontmatter.get("slug")),
                        "species": clean_text(note.frontmatter.get("species")),
                        "factionName": faction_name,
                        "factionUuid": "",
                        "factionRole": clean_text(note.frontmatter.get("faction_role")),
                        "isContact": False,
                        "showClocks": True,
                        "isCohort": False,
                        "isTutor": False,
                        "tutorAbilities": [],
                        "tutorActions": [],
                        "description": markdown_to_html(
                            clean_text(note.frontmatter.get("description")) or note.body
                        ),
                        "contactTags": clean_string_list(note.frontmatter.get("contact_tags")),
                        "clocks": [],
                        "autoSortClocks": True,
                        "notes": "",
                    },
                )
            )

    # 8. Tutors (`NPCs/Tutors/`)
    tutors: list[dict[str, Any]] = []
    known_tutor_names: set[str] = set()
    tutors_dir = resolve_vault_subdir(vault_dir, "NPCs/Tutors")
    if tutors_dir:
        for path in sorted(tutors_dir.rglob("*.md")):
            if path.name.lower() == "blank.md":
                continue
            note = parse_markdown_note(path)
            if not note:
                continue
            known_tutor_names.add(note.name.lower())
            raw_tutor_abilities = clean_string_list(note.frontmatter.get("tutor_abilities"))
            raw_tutor_actions = clean_string_list(note.frontmatter.get("tutor_actions"))
            normalized_tutor_actions: list[str] = []
            for act in raw_tutor_actions:
                act_key = strip_wikilink(act).strip().lower()
                if not act_key:
                    continue
                if act_key not in VALID_ACTIONS:
                    LOGGER.warning("Unrecognized tutor_action %r in %s.", act, path)
                if act_key not in normalized_tutor_actions:
                    normalized_tutor_actions.append(act_key)
            tutors.append(
                build_foundry_document(
                    name=note.name,
                    doc_type="npc",
                    icon=DEFAULT_ICONS["npc"],
                    system_data={
                        "slug": clean_text(note.frontmatter.get("slug")),
                        "species": clean_text(note.frontmatter.get("species")),
                        "factionName": "",
                        "factionUuid": "",
                        "factionRole": "",
                        "isContact": False,
                        "showClocks": True,
                        "isCohort": False,
                        "isTutor": True,
                        "tutorAbilities": normalize_links(raw_tutor_abilities, known_names, str(path)),
                        "tutorActions": normalized_tutor_actions,
                        "description": markdown_to_html(
                            clean_text(note.frontmatter.get("description")) or note.body
                        ),
                        "contactTags": [],
                        "clocks": [],
                        "autoSortClocks": True,
                        "notes": "",
                    },
                )
            )

    # 9. Systems / Zones (top-level `Crews/Systems/*.md`, excluding `Locations/` & `blank.md`)
    zones: list[dict[str, Any]] = []
    systems_dir = resolve_vault_subdir(vault_dir, "Crews/Systems")
    if systems_dir:
        for path in sorted(systems_dir.glob("*.md")):
            if path.name.lower() == "blank.md":
                continue
            note = parse_markdown_note(path)
            if not note:
                continue
            raw_zone_upgrades = (
                clean_string_list(note.frontmatter.get("base_types"))
                + clean_string_list(note.frontmatter.get("zone_upgrades"))
                + clean_string_list(note.frontmatter.get("zone_vehicles"))
            )
            raw_zone_tutors = clean_string_list(note.frontmatter.get("zone_tutors"))
            doc = build_foundry_document(
                name=note.name,
                doc_type="zone",
                icon=DEFAULT_ICONS["zone"],
                system_data={
                    "slug": clean_text(note.frontmatter.get("slug")),
                    "location": clean_text(note.frontmatter.get("location")),
                    "heat": 0,
                    "known": False,
                    "rep": 0,
                    "pointOfContactUuid": "",
                    "factions": [],
                    "npcs": [],
                    "tutors": [],
                    "clocks": [],
                    "autoSortClocks": True,
                    "description": markdown_to_html(
                        clean_text(note.frontmatter.get("description")) or note.body
                    ),
                    "notes": "",
                },
            )
            doc["zoneUpgrades"] = normalize_links(raw_zone_upgrades, known_zone_upgrade_names, str(path))
            doc["zoneTutors"] = normalize_links(raw_zone_tutors, known_tutor_names, str(path))
            zones.append(doc)

    # 10. Contacts -> dropped by default unless `--include-contacts` is explicitly passed
    contacts: list[dict[str, Any]] = []
    if include_contacts:
        contacts_dir = resolve_vault_subdir(vault_dir, "NPCs/Contacts", "Contacts")
        if contacts_dir:
            for path in sorted(contacts_dir.glob("*.md")):
                note = parse_markdown_note(path)
                if not note:
                    continue

                contacts.append(
                    build_foundry_document(
                        name=note.name,
                        doc_type="npc",
                        icon=DEFAULT_ICONS["npc"],
                        system_data={
                            "slug": clean_text(note.frontmatter.get("slug")),
                            "species": clean_text(note.frontmatter.get("species")),
                            "factionName": clean_text(
                                note.frontmatter.get("faction") or note.frontmatter.get("faction_name")
                            ),
                            "factionUuid": "",
                            "description": "",
                            "contactTags": clean_string_list(note.frontmatter.get("contact_tags")),
                            "clocks": [],
                            "autoSortClocks": True,
                            "notes": markdown_to_html(note.body),
                        },
                    )
                )

    bundle = {
        "abilities": abilities,
        "forcePowers": force_powers,
        "crewAbilities": crew_abilities,
        "shipUpgrades": ship_upgrades,
        "zoneUpgrades": zone_upgrades,
        "classes": classes,
        "heritages": heritages,
        "gear": gear,
        "skills": skills,
        "factions": factions,
        "generalNpcs": general_npcs,
        "tutors": tutors,
        "zones": zones,
        "contacts": contacts,
    }

    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(json.dumps(bundle, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    LOGGER.info(
        (
            "Wrote %s (%d abilities, %d forcePowers, %d crewAbilities, "
            "%d shipUpgrades, %d zoneUpgrades, %d classes, %d heritages, "
            "%d gear, %d skills, %d factions, %d generalNpcs, %d tutors, "
            "%d zones, %d contacts)"
        ),
        out_file,
        len(abilities),
        len(force_powers),
        len(crew_abilities),
        len(ship_upgrades),
        len(zone_upgrades),
        len(classes),
        len(heritages),
        len(gear),
        len(skills),
        len(factions),
        len(general_npcs),
        len(tutors),
        len(zones),
        len(contacts),
    )


def main() -> None:
    """CLI entry point for compiling obsidian_vault into Foundry JSON."""
    parser = argparse.ArgumentParser(description="Build Disjunctus vault JSON for Foundry import.")
    parser.add_argument("--vault", type=Path, default=Path("obsidian_vault"), help="Path to obsidian_vault")
    parser.add_argument(
        "--out",
        type=Path,
        default=Path("disjunctus/data/vault-data.json"),
        help="Output JSON file path",
    )
    parser.add_argument(
        "--include-contacts",
        action="store_true",
        help="Include legacy NPCs/Contacts/ markdown notes in compiled JSON",
    )
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    compile_vault(args.vault.resolve(), args.out.resolve(), include_contacts=bool(args.include_contacts))


if __name__ == "__main__":
    main()
