"""Package the built Disjunctus Foundry V14 system for GitHub Releases."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any
import zipfile

DEFAULT_REPO = "DaTedinator/foundry-disjunctus"
EXCLUDED_FILE_NAMES = {".DS_Store"}
EXCLUDED_DIR_NAMES = {"__pycache__"}
EXCLUDED_SUFFIXES = {".map"}


def normalize_version(raw_version: str) -> str:
    """Strip an optional leading ``v`` and whitespace from a release version string.

    Args:
        raw_version: Version string or Git tag name (e.g. ``"v0.1.0"`` or ``"0.1.0"``).

    Returns:
        Normalized semantic version string without a leading ``v``.

    Raises:
        ValueError: If the normalized version is empty.
    """
    cleaned = raw_version.strip().removeprefix("v").strip()
    if not cleaned:
        raise ValueError("Release version must not be empty.")
    return cleaned


def build_release_manifest(
    base_manifest: dict[str, Any],
    version: str,
    repo: str,
) -> dict[str, Any]:
    """Return a new Foundry ``system.json`` dictionary stamped for a GitHub Release.

    Args:
        base_manifest: Parsed ``disjunctus/system.json`` object.
        version: Clean semantic version (or tag with leading ``v``).
        repo: GitHub repository slug in ``owner/name`` format.

    Returns:
        New manifest dictionary with ``version``, ``url``, ``manifest``, and ``download`` set.
    """
    clean_version = normalize_version(version)
    clean_repo = repo.strip().strip("/")
    base_url = f"https://github.com/{clean_repo}"
    updated = dict(base_manifest)
    updated["version"] = clean_version
    updated["url"] = base_url
    updated["manifest"] = f"{base_url}/releases/latest/download/system.json"
    updated["download"] = f"{base_url}/releases/download/v{clean_version}/disjunctus.zip"
    return updated


def validate_system_directory(system_dir: Path) -> None:
    """Verify required built system assets exist before packaging a release zip.

    Args:
        system_dir: Path to the ``disjunctus/`` directory.

    Raises:
        FileNotFoundError: If any required file or template directory entry is missing.
    """
    required_files = (
        "system.json",
        "dist/module.js",
        "styles/disjunctus.css",
        "lang/en.json",
        "data/vault-data.json",
        "data/npc_generator/species.json",
    )
    missing = [rel for rel in required_files if not (system_dir / rel).is_file()]
    templates_dir = system_dir / "templates"
    has_templates = templates_dir.is_dir() and any(
        p.is_file() for p in templates_dir.rglob("*")
    )
    if not has_templates:
        missing.append("templates/*")
    if missing:
        joined = ", ".join(missing)
        raise FileNotFoundError(
            f"Cannot package release; missing required file(s) in {system_dir}: {joined}"
        )


def collect_release_files(system_dir: Path) -> list[Path]:
    """Collect sorted relative file paths from ``system_dir`` for inclusion in the zip.

    Excludes ``system.json`` (written separately from the stamped manifest bytes),
    sourcemaps (``*.map``), ``.DS_Store``, and ``__pycache__``.

    Args:
        system_dir: Path to the ``disjunctus/`` directory.

    Returns:
        Deterministic sorted list of paths relative to ``system_dir``.
    """
    selected: list[Path] = []
    for path in sorted(system_dir.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(system_dir)
        if rel.as_posix() == "system.json":
            continue
        if rel.name in EXCLUDED_FILE_NAMES:
            continue
        if any(part in EXCLUDED_DIR_NAMES for part in rel.parts):
            continue
        if path.suffix in EXCLUDED_SUFFIXES:
            continue
        selected.append(rel)
    return selected


def package_release(
    system_dir: Path,
    out_dir: Path,
    repo: str,
    version: str | None = None,
) -> tuple[Path, Path, int]:
    """Write ``system.json`` and ``disjunctus.zip`` into ``out_dir``.

    Args:
        system_dir: Path to the built ``disjunctus/`` directory.
        out_dir: Output directory where ``system.json`` and ``disjunctus.zip`` are written.
        repo: GitHub repository slug (``owner/name``).
        version: Optional version/tag override; defaults to ``system.json``'s version.

    Returns:
        Tuple of ``(manifest_path, zip_path, total_files_in_zip)``.
    """
    validate_system_directory(system_dir)
    raw_manifest = json.loads((system_dir / "system.json").read_text(encoding="utf-8"))
    target_version = normalize_version(version or str(raw_manifest.get("version", "")))
    stamped_manifest = build_release_manifest(raw_manifest, target_version, repo)
    manifest_bytes = (json.dumps(stamped_manifest, indent=2) + "\n").encode("utf-8")

    out_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = out_dir / "system.json"
    zip_path = out_dir / "disjunctus.zip"

    manifest_path.write_bytes(manifest_bytes)
    rel_files = collect_release_files(system_dir)

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("system.json", manifest_bytes)
        for rel in rel_files:
            zf.write(system_dir / rel, arcname=rel.as_posix())

    return manifest_path, zip_path, len(rel_files) + 1


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments for release packaging."""
    parser = argparse.ArgumentParser(
        description="Package the Disjunctus Foundry V14 system into system.json and disjunctus.zip."
    )
    parser.add_argument(
        "--version",
        default=None,
        help="Release version or tag (e.g. v0.1.0). Defaults to disjunctus/system.json version.",
    )
    parser.add_argument(
        "--repo",
        default=DEFAULT_REPO,
        help=f"GitHub owner/repo slug (default: {DEFAULT_REPO}).",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path("release"),
        help="Output directory for release artifacts (default: release).",
    )
    parser.add_argument(
        "--system-dir",
        type=Path,
        default=Path("disjunctus"),
        help="Built Foundry system directory (default: disjunctus).",
    )
    return parser.parse_args(argv)


def main() -> None:
    """CLI entrypoint for packaging a Disjunctus Foundry release."""
    args = parse_args()
    manifest_path, zip_path, file_count = package_release(
        system_dir=args.system_dir,
        out_dir=args.out_dir,
        repo=args.repo,
        version=args.version,
    )
    manifest_data = json.loads(manifest_path.read_text(encoding="utf-8"))
    size_kb = zip_path.stat().st_size / 1024
    print(f"Packaged Disjunctus v{manifest_data['version']} ({file_count} files, {size_kb:.1f} KiB)")
    print(f"  Manifest file: {manifest_path}")
    print(f"  Archive file:  {zip_path}")
    print(f"  Manifest URL:  {manifest_data['manifest']}")
    print(f"  Download URL:  {manifest_data['download']}")


if __name__ == "__main__":
    main()
