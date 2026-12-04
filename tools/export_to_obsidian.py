#!/usr/bin/env python3
"""Export Foundry Disjunctus JSON (`exportVaultData()`) back into `obsidian_vault/` Markdown notes.

Reads a JSON bundle produced by `game.disjunctus.exportVaultData()` (matching the
canonical `VaultDataBundle` schema used by `tools/build_compendiums.py`), converts
HTML fields back into clean Markdown, formats Obsidian-friendly YAML frontmatter with
`[[Wikilinks]]`, and writes/updates notes under `obsidian_vault/` without touching
`!Rules/`, `zzBases/`, or `.obsidian/`.
"""

from __future__ import annotations

import argparse
import html
import json
import logging
import re
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

import yaml

LOGGER = logging.getLogger("export_to_obsidian")

_INVALID_FILENAME_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


class _MarkdownHtmlParser(HTMLParser):
    """Minimal stdlib HTML -> Markdown converter for Foundry rich text fields."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self._parts: list[str] = []
        self._list_stack: list[tuple[str, int]] = []
        self._in_pre = False
        self._link_href: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        attr_map = dict(attrs)
        if t in {"h1", "h2", "h3", "h4", "h5", "h6"}:
            self._ensure_block_break()
            self._parts.append("#" * int(t[1]) + " ")
        elif t == "p":
            self._ensure_block_break()
        elif t == "br":
            self._parts.append("\n")
        elif t == "hr":
            self._ensure_block_break()
            self._parts.append("---\n")
        elif t in {"strong", "b"}:
            self._parts.append("**")
        elif t in {"em", "i"}:
            self._parts.append("*")
        elif t == "code":
            if not self._in_pre:
                self._parts.append("`")
        elif t == "pre":
            self._ensure_block_break()
            self._in_pre = True
            self._parts.append("```\n")
        elif t == "blockquote":
            self._ensure_block_break()
            self._parts.append("> ")
        elif t in {"ul", "ol"}:
            if not self._list_stack:
                self._ensure_block_break()
            self._list_stack.append((t, 0))
        elif t == "li":
            indent = "  " * max(0, len(self._list_stack) - 1)
            if self._list_stack:
                kind, idx = self._list_stack[-1]
                idx += 1
                self._list_stack[-1] = (kind, idx)
                marker = f"{idx}. " if kind == "ol" else "- "
            else:
                marker = "- "
            if self._parts and not self._parts[-1].endswith("\n"):
                self._parts.append("\n")
            self._parts.append(f"{indent}{marker}")
        elif t == "a":
            self._link_href = attr_map.get("href") or ""
            self._parts.append("[")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in {"h1", "h2", "h3", "h4", "h5", "h6", "p", "blockquote"}:
            if self._parts and not self._parts[-1].endswith("\n"):
                self._parts.append("\n")
        elif t in {"strong", "b"}:
            self._parts.append("**")
        elif t in {"em", "i"}:
            self._parts.append("*")
        elif t == "code":
            if not self._in_pre:
                self._parts.append("`")
        elif t == "pre":
            self._in_pre = False
            if self._parts and not self._parts[-1].endswith("\n"):
                self._parts.append("\n")
            self._parts.append("```\n")
        elif t in {"ul", "ol"}:
            if self._list_stack:
                self._list_stack.pop()
            if self._parts and not self._parts[-1].endswith("\n"):
                self._parts.append("\n")
        elif t == "li":
            if self._parts and not self._parts[-1].endswith("\n"):
                self._parts.append("\n")
        elif t == "a":
            href = self._link_href or ""
            self._link_href = None
            self._parts.append(f"]({href})" if href else "]")

    def handle_data(self, data: str) -> None:
        self._parts.append(data if self._in_pre else data.replace("\r\n", "\n"))

    def handle_entityref(self, name: str) -> None:
        self._parts.append(html.unescape(f"&{name};"))

    def handle_charref(self, name: str) -> None:
        self._parts.append(html.unescape(f"&#{name};"))

    def _ensure_block_break(self) -> None:
        joined = "".join(self._parts)
        if not joined or joined.endswith("\n\n"):
            return
        self._parts.append("\n" if joined.endswith("\n") else "\n\n")

    def get_markdown(self) -> str:
        raw = "".join(self._parts)
        # Convert UUID anchors / whitespace cleanly and collapse 3+ blank lines
        raw = re.sub(r"@UUID\[[^\]]+\]\{([^}]+)\}", r"[[\1]]", raw)
        lines = [line.rstrip() for line in raw.splitlines()]
        collapsed = re.sub(r"\n{3,}", "\n\n", "\n".join(lines))
        return collapsed.strip()


def html_to_markdown(raw_html: Any) -> str:
    """Convert Foundry HTML rich text into normalized Markdown.

    Args:
        raw_html: Raw HTML string (or empty/non-string value).

    Returns:
        Clean Markdown string (empty string if blank).
    """
    if not isinstance(raw_html, str):
        return ""
    stripped = raw_html.strip()
    if not stripped:
        return ""
    parser = _MarkdownHtmlParser()
    parser.feed(stripped)
    parser.close()
    return parser.get_markdown()


def safe_note_stem(name: str) -> str:
    """Sanitize a document title into a safe Markdown filename stem."""
    cleaned = _INVALID_FILENAME_CHARS.sub("-", name.strip()).strip()
    return cleaned or "Untitled"


def format_wikilink(name: Any) -> str:
    """Wrap a non-empty plain note name as an Obsidian `[[Wikilink]]`."""
    if not isinstance(name, str):
        return ""
    clean = name.strip()
    if not clean:
        return ""
    if clean.startswith("[[") and clean.endswith("]]"):
        return clean
    return f"[[{clean}]]"


def format_starting_items(raw_items: Any) -> list[str]:
    """Serialize `{ item, fine }` starting item lists into Obsidian frontmatter strings."""
    if not isinstance(raw_items, list):
        return []
    out: list[str] = []
    for entry in raw_items:
        if isinstance(entry, dict):
            item_name = str(entry.get("item") or "").strip()
            if not item_name:
                continue
            link = format_wikilink(item_name)
            out.append(f"fine {link}" if entry.get("fine") is True else link)
        elif isinstance(entry, str) and entry.strip():
            out.append(format_wikilink(entry))
    return out


def format_enhancements_or_options(entries: Any) -> list[dict[str, str]]:
    """Convert `{ label, effect }` arrays into list of single-key YAML dicts."""
    if not isinstance(entries, list):
        return []
    out: list[dict[str, str]] = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        label = str(entry.get("label") or "").strip()
        effect = html_to_markdown(entry.get("effect") or "")
        if label or effect:
            out.append({label or "Option": effect})
    return out


def format_class_actions(entries: Any) -> list[Any]:
    """Convert `{ action, pips }` list into plain action strings or `{ Action: pips }` dicts."""
    if not isinstance(entries, list):
        return []
    out: list[Any] = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get("action") or "").strip()
        if not name:
            continue
        pips = int(entry.get("pips") or 0)
        out.append({name: pips} if pips > 0 else name)
    return out


def build_existing_note_index(base_dir: Path) -> dict[str, Path]:
    """Map lowercase Markdown stem -> existing file Path under `base_dir` to preserve custom folders."""
    index: dict[str, Path] = {}
    if not base_dir.exists():
        return index
    for p in sorted(base_dir.rglob("*.md")):
        if p.stem.lower() not in index:
            index[p.stem.lower()] = p
    return index


def resolve_note_path(
    base_dir: Path,
    default_rel_dir: Path,
    note_name: str,
    existing_index: dict[str, Path],
) -> Path:
    """Resolve target Markdown path, reusing existing location under `base_dir` if present."""
    stem = safe_note_stem(note_name)
    existing = existing_index.get(stem.lower())
    if existing is not None:
        return existing
    return base_dir / default_rel_dir / f"{stem}.md"


def render_note_markdown(frontmatter: dict[str, Any], body: str = "") -> str:
    """Serialize YAML frontmatter and optional Markdown body using standard `---` fences."""
    cleaned_fm: dict[str, Any] = {}
    for k, v in frontmatter.items():
        if v is None:
            continue
        if isinstance(v, str) and v == "" and k not in {"doc_type"}:
            continue
        if isinstance(v, list) and len(v) == 0:
            continue
        if isinstance(v, bool) and v is False and k not in {"force_skill", "fine"}:
            continue
        cleaned_fm[k] = v

    yaml_text = yaml.safe_dump(
        cleaned_fm,
        sort_keys=False,
        allow_unicode=True,
        default_flow_style=False,
        width=100,
    ).strip()
    clean_body = body.strip()
    if clean_body:
        return f"---\n{yaml_text}\n---\n\n{clean_body}\n"
    return f"---\n{yaml_text}\n---\n"


def _write_note(path: Path, text: str, dry_run: bool) -> str:
    """Write note to `path` if changed; returns `'created' | 'updated' | 'unchanged'`."""
    existed = path.exists()
    if existed:
        try:
            if path.read_text(encoding="utf-8") == text:
                return "unchanged"
        except OSError:
            pass
    if not dry_run:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return "updated" if existed else "created"


def export_bundle_to_vault(
    bundle: dict[str, Any],
    vault_dir: Path,
    dry_run: bool = False,
) -> dict[str, int]:
    """Write every authoring entry in `bundle` to Obsidian Markdown files under `vault_dir`.

    Args:
        bundle: Parsed `VaultDataBundle` dict from `disjunctus-vault-export.json`.
        vault_dir: Target `obsidian_vault/` root directory.
        dry_run: If `True`, computes changes without touching disk.

    Returns:
        Summary dictionary `{"created": int, "updated": int, "unchanged": int}`.
    """
    stats = {"created": 0, "updated": 0, "unchanged": 0}

    def record(path: Path, fm: dict[str, Any], body: str = "") -> None:
        outcome = _write_note(path, render_note_markdown(fm, body), dry_run)
        stats[outcome] += 1

    # Build upgradeType lookup for Zone upgrade partitioning (base_types / zone_upgrades / zone_vehicles)
    zone_upgrade_type_by_name: dict[str, str] = {}
    for u in bundle.get("zoneUpgrades") or []:
        u_name = str(u.get("name") or "").strip().lower()
        u_type = str((u.get("system") or {}).get("upgradeType") or "general").strip().lower()
        if u_name:
            zone_upgrade_type_by_name[u_name] = u_type

    # 1. Character Abilities
    char_ab_dir = vault_dir / "Abilities/Character Abilities"
    char_ab_idx = build_existing_note_index(char_ab_dir)
    for entry in bundle.get("abilities") or []:
        sys = entry.get("system") or {}
        cat = str(sys.get("category") or "").strip()
        rel = Path(safe_note_stem(cat)) if cat else Path(".")
        fm = {
            "doc_type": "class_ability",
            "rarity": sys.get("rarity", "common"),
            "summary": html_to_markdown(sys.get("summary")),
            "enhancements": format_enhancements_or_options(sys.get("enhancements")),
        }
        record(resolve_note_path(char_ab_dir, rel, entry["name"], char_ab_idx), fm, html_to_markdown(sys.get("longDesc")))

    # 2. Force Powers
    fp_dir = vault_dir / "Abilities/Force Powers"
    fp_idx = build_existing_note_index(fp_dir)
    for entry in bundle.get("forcePowers") or []:
        sys = entry.get("system") or {}
        cat = str(sys.get("category") or "other").strip().capitalize()
        rel = Path(safe_note_stem(cat)) if cat else Path("Other")
        fm = {
            "doc_type": "force_ability",
            "rarity": sys.get("rarity", "rare"),
            "summary": html_to_markdown(sys.get("summary")),
            "enhancements": format_enhancements_or_options(sys.get("enhancements")),
        }
        record(resolve_note_path(fp_dir, rel, entry["name"], fp_idx), fm, html_to_markdown(sys.get("longDesc")))

    # 3. Crew Abilities
    crew_ab_dir = vault_dir / "Abilities/Crew Abilities"
    crew_ab_idx = build_existing_note_index(crew_ab_dir)
    for entry in bundle.get("crewAbilities") or []:
        sys = entry.get("system") or {}
        fm = {
            "doc_type": "crew_ability",
            "rarity": sys.get("rarity", "common"),
            "summary": html_to_markdown(sys.get("summary")),
            "enhancements": format_enhancements_or_options(sys.get("enhancements")),
        }
        record(resolve_note_path(crew_ab_dir, Path("."), entry["name"], crew_ab_idx), fm, html_to_markdown(sys.get("longDesc")))

    # 4. Gear Items & Skills
    items_dir = vault_dir / "Gear/Items"
    items_idx = build_existing_note_index(items_dir)
    for entry in bundle.get("gear") or []:
        sys = entry.get("system") or {}
        dep = str(sys.get("dependsOn") or "").strip()
        fm = {
            "doc_type": "item",
            "load": sys.get("load", 1),
            "fine": bool(sys.get("fine", False)),
            "rarity": sys.get("rarity", "common"),
            "depends_on": format_wikilink(dep) if dep else "",
            "item_tags": list(sys.get("itemTags") or []),
            "summary": html_to_markdown(sys.get("summary")),
            "long_desc": html_to_markdown(sys.get("longDesc")),
        }
        record(resolve_note_path(items_dir, Path("."), entry["name"], items_idx), fm)

    skills_dir = vault_dir / "Gear/Skills"
    skills_idx = build_existing_note_index(skills_dir)
    for entry in bundle.get("skills") or []:
        sys = entry.get("system") or {}
        is_force = bool(sys.get("forceSkill", False))
        rel = Path("Force Talents") if is_force else Path(".")
        fm = {
            "doc_type": "skill",
            "force_skill": is_force,
            "fine": bool(sys.get("fine", False)),
            "rarity": sys.get("rarity", "common"),
            "item_tags": list(sys.get("itemTags") or []),
            "summary": html_to_markdown(sys.get("summary")),
        }
        record(resolve_note_path(skills_dir, rel, entry["name"], skills_idx), fm, html_to_markdown(sys.get("longDesc")))

    # 5. Ship & Zone Upgrades
    ship_dir = vault_dir / "Crews/Ship Upgrades"
    ship_idx = build_existing_note_index(ship_dir)
    ship_folder_map = {"system": "Systems", "weapon": "Weapons", "room": "Rooms"}
    for entry in bundle.get("shipUpgrades") or []:
        sys = entry.get("system") or {}
        u_type = str(sys.get("upgradeType") or "upgrade").strip().lower()
        rel = Path(ship_folder_map[u_type]) if u_type in ship_folder_map else Path(".")
        fm = {
            "doc_type": "ship_upgrade",
            "upgrade_type": u_type,
            "fine": bool(sys.get("fine", False)),
            "summary": html_to_markdown(sys.get("summary")),
            "options": format_enhancements_or_options(sys.get("options")),
            "improvements": [
                format_enhancements_or_options(tier.get("options"))
                for tier in (sys.get("improvements") or [])
                if isinstance(tier, dict)
            ],
            "enhancements": format_enhancements_or_options(sys.get("enhancements")),
        }
        record(resolve_note_path(ship_dir, rel, entry["name"], ship_idx), fm, html_to_markdown(sys.get("description")))

    zone_up_dir = vault_dir / "Crews/Zone Upgrades"
    zone_up_idx = build_existing_note_index(zone_up_dir)
    zone_folder_map = {"base": "Bases", "vehicle": "Vehicles", "general": "General"}
    for entry in bundle.get("zoneUpgrades") or []:
        sys = entry.get("system") or {}
        u_type = str(sys.get("upgradeType") or "general").strip().lower()
        rel = Path(zone_folder_map.get(u_type, "General"))
        fm = {
            "doc_type": "crew_upgrade",
            "upgrade_type": u_type,
            "fine": bool(sys.get("fine", False)),
            "summary": html_to_markdown(sys.get("summary")),
            "options": format_enhancements_or_options(sys.get("options")),
            "improvements": [
                format_enhancements_or_options(tier.get("options"))
                for tier in (sys.get("improvements") or [])
                if isinstance(tier, dict)
            ],
            "enhancements": format_enhancements_or_options(sys.get("enhancements")),
        }
        record(resolve_note_path(zone_up_dir, rel, entry["name"], zone_up_idx), fm, html_to_markdown(sys.get("description")))

    # 6. Classes & Heritages
    classes_dir = vault_dir / "Playbooks/Classes"
    classes_idx = build_existing_note_index(classes_dir)
    for entry in bundle.get("classes") or []:
        sys = entry.get("system") or {}
        kits_out: list[dict[str, Any]] = []
        for kit in sys.get("kits") or []:
            if not isinstance(kit, dict):
                continue
            kit_entry: dict[str, Any] = {
                "name": str(kit.get("name") or "Kit"),
                "actions": format_class_actions(kit.get("actions")),
            }
            kit_items = format_starting_items(kit.get("startingItems"))
            if kit_items:
                kit_entry["starting_items"] = kit_items
            kits_out.append(kit_entry)

        fm = {
            "doc_type": "class",
            "insight": format_class_actions(sys.get("insight")),
            "prowess": format_class_actions(sys.get("prowess")),
            "resolve": format_class_actions(sys.get("resolve")),
            "nature": list(sys.get("nature") or []),
            "starting_abilities": [format_wikilink(n) for n in (sys.get("startingAbilities") or []) if str(n).strip()],
            "starting_items": format_starting_items(sys.get("startingItems")),
            "contact_tags": list(sys.get("contactTags") or []),
            "kits": kits_out,
        }
        record(resolve_note_path(classes_dir, Path("."), entry["name"], classes_idx), fm)

    heritages_dir = vault_dir / "Playbooks/Heritages"
    heritages_idx = build_existing_note_index(heritages_dir)
    for entry in bundle.get("heritages") or []:
        sys = entry.get("system") or {}
        fulfilment = str(sys.get("fulfilmentAbility") or "").strip()
        fm = {
            "doc_type": "heritage",
            "alignment": sys.get("alignment", "gray"),
            "tenets": [
                str(t.get("original") or t.get("current") or "").strip()
                for t in (sys.get("tenets") or [])
                if isinstance(t, dict) and (t.get("original") or t.get("current"))
            ],
            "starting_powers": [format_wikilink(n) for n in (sys.get("startingPowers") or []) if str(n).strip()],
            "starting_items": format_starting_items(sys.get("startingItems")),
            "fulfilment_ability": format_wikilink(fulfilment) if fulfilment else "",
        }
        record(resolve_note_path(heritages_dir, Path("."), entry["name"], heritages_idx), fm)

    # 7. Factions
    factions_dir = vault_dir / "NPCs/Factions"
    factions_idx = build_existing_note_index(factions_dir)
    faction_cat_dir = {"inquisitors": "inquisitors", "isb": "isb", "criminal": "criminal"}
    for entry in bundle.get("factions") or []:
        sys = entry.get("system") or {}
        cat = str(sys.get("category") or "other").strip().lower()
        rel = Path(faction_cat_dir[cat]) if cat in faction_cat_dir else Path(".")
        parent_name = str(entry.get("parentFactionName") or "").strip()
        fm = {
            "doc_type": "faction",
            "slug": sys.get("slug", ""),
            "faction_tier": sys.get("tier", 1),
            "parent_faction": format_wikilink(parent_name) if parent_name else "",
        }
        record(resolve_note_path(factions_dir, rel, entry["name"], factions_idx), fm, html_to_markdown(sys.get("description")))

    # 8. General NPCs & Tutors
    gen_dir = vault_dir / "NPCs/General NPCs"
    gen_idx = build_existing_note_index(gen_dir)
    for entry in bundle.get("generalNpcs") or []:
        sys = entry.get("system") or {}
        f_name = str(sys.get("factionName") or "").strip()
        fm = {
            "doc_type": "npc",
            "npc_type": "general",
            "slug": sys.get("slug", ""),
            "species": sys.get("species", ""),
            "faction": format_wikilink(f_name) if f_name else "",
            "faction_role": sys.get("factionRole", ""),
            "contact_tags": list(sys.get("contactTags") or []),
        }
        record(resolve_note_path(gen_dir, Path("."), entry["name"], gen_idx), fm, html_to_markdown(sys.get("description")))

    tutors_dir = vault_dir / "NPCs/Tutors"
    tutors_idx = build_existing_note_index(tutors_dir)
    for entry in bundle.get("tutors") or []:
        sys = entry.get("system") or {}
        fm = {
            "doc_type": "npc",
            "npc_type": "tutor",
            "slug": sys.get("slug", ""),
            "species": sys.get("species", ""),
            "tutor_abilities": [format_wikilink(n) for n in (sys.get("tutorAbilities") or []) if str(n).strip()],
            "tutor_actions": [str(a).capitalize() for a in (sys.get("tutorActions") or []) if str(a).strip()],
        }
        record(resolve_note_path(tutors_dir, Path("."), entry["name"], tutors_idx), fm, html_to_markdown(sys.get("description")))

    # 9. Systems / Zones
    sys_dir = vault_dir / "Crews/Systems"
    sys_idx = build_existing_note_index(sys_dir)
    for entry in bundle.get("zones") or []:
        sys = entry.get("system") or {}
        base_types: list[str] = []
        zone_upgrades_list: list[str] = []
        zone_vehicles: list[str] = []
        for u_name in entry.get("zoneUpgrades") or []:
            clean_u = str(u_name).strip()
            if not clean_u:
                continue
            u_type = zone_upgrade_type_by_name.get(clean_u.lower(), "general")
            link = format_wikilink(clean_u)
            if u_type == "base":
                base_types.append(link)
            elif u_type == "vehicle":
                zone_vehicles.append(link)
            else:
                zone_upgrades_list.append(link)

        fm = {
            "doc_type": "system",
            "slug": sys.get("slug", ""),
            "location": sys.get("location", ""),
            "base_types": base_types,
            "zone_upgrades": zone_upgrades_list,
            "zone_vehicles": zone_vehicles,
            "zone_tutors": [format_wikilink(t) for t in (entry.get("zoneTutors") or []) if str(t).strip()],
        }
        record(resolve_note_path(sys_dir, Path("."), entry["name"], sys_idx), fm, html_to_markdown(sys.get("description")))

    return stats


def main() -> None:
    """CLI entry point for converting exported Foundry JSON into Obsidian Markdown notes."""
    parser = argparse.ArgumentParser(
        description="Export Foundry Disjunctus JSON (`exportVaultData()`) back into obsidian_vault/.",
    )
    parser.add_argument(
        "--in",
        dest="input_file",
        type=Path,
        default=Path("disjunctus-vault-export.json"),
        help="Path to downloaded Foundry JSON export file",
    )
    parser.add_argument(
        "--vault",
        type=Path,
        default=Path("obsidian_vault"),
        help="Target Obsidian vault root directory",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Analyze changes without writing any files",
    )
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    in_path = args.input_file.resolve()
    bundle = json.loads(in_path.read_text(encoding="utf-8"))
    if not isinstance(bundle, dict):
        raise ValueError(f"Expected JSON object in {in_path}")

    stats = export_bundle_to_vault(bundle, args.vault.resolve(), dry_run=bool(args.dry_run))
    prefix = "[DRY RUN] " if args.dry_run else ""
    LOGGER.info(
        "%sObsidian export complete: %d created, %d updated, %d unchanged.",
        prefix,
        stats["created"],
        stats["updated"],
        stats["unchanged"],
    )


if __name__ == "__main__":
    main()
