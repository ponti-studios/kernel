#!/usr/bin/env python3
"""Validate the installable-skill contract and catalog parity.

Checks frontmatter, names, local links, package safety, and parity between
the skills.sh.json catalog and the skills on disk.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILLS_DIR = ROOT / "skills"
MANIFEST = ROOT / "skills.sh.json"
SKILL_NAME = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
LOCAL_LINK = re.compile(r"\[[^]]+\]\(([^)#]+)(?:#[^)]+)?\)")
CODE_SPAN = re.compile(r"`[^`]*`")
VENDORED_DATA_SEGMENT = "/data/"


def frontmatter(path: Path) -> tuple[dict[str, str], list[str]]:
    """Return the top-level frontmatter values and any parse errors."""
    text = path.read_text(encoding="utf-8")
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}, ["missing frontmatter opener"]
    try:
        end = lines.index("---", 1)
    except ValueError:
        return {}, ["missing frontmatter closer"]

    values: dict[str, str] = {}
    for line in lines[1:end]:
        if line.startswith((" ", "\t")) or not line.strip():
            continue
        match = re.match(r"^([A-Za-z][A-Za-z0-9_-]*):(?:\s*(.*))?$", line)
        if match:
            key, value = match.groups()
            values[key] = (value or "").strip().strip("\"'")
    return values, []


def frontmatter_contract(values: dict[str, str]) -> list[str]:
    """Return errors for the structural minimum every skill needs."""
    errors: list[str] = []

    name = values.get("name", "")
    if not name:
        errors.append("missing frontmatter key 'name'")
    elif len(name) > 64 or not SKILL_NAME.fullmatch(name):
        errors.append("'name' must be 1-64 lowercase letters, numbers, or hyphens")

    if not values.get("description", ""):
        errors.append("'description' must be a non-empty string")
    elif len(values['description']) > 1024:
        errors.append("'description' must be at most 1024 characters")

    return errors


def related_skill_names(text: str) -> list[str]:
    """Names declared in any `related_skills:` frontmatter list (inline or block)."""
    if not text.startswith("---"):
        return []
    try:
        head = text.split("---", 2)[1]
    except IndexError:
        return []
    names: list[str] = []
    lines = head.splitlines()
    for i, line in enumerate(lines):
        match = re.match(r"\s*related_skills:\s*(.*)$", line)
        if not match:
            continue
        rest = match.group(1).strip()
        if rest.startswith("["):
            names += [x.strip().strip("\"'") for x in rest.strip("[]").split(",") if x.strip()]
        elif rest:
            names.append(rest.strip("\"'"))
        else:
            for nxt in lines[i + 1:]:
                item = re.match(r"\s*-\s*(\S+)", nxt)
                if item:
                    names.append(item.group(1).strip("\"'"))
                elif nxt.strip():
                    break
    return names


def authored_files(root: Path):
    """Every file a skill owns, leaving out installed dependency folders."""
    excluded = {"node_modules", ".venv"}
    return (path for path in root.rglob("*") if not excluded & set(path.relative_to(root).parts))


def local_link_errors(path: Path) -> list[str]:
    errors: list[str] = []
    # Vendored datasets (OWASP ASVS/MASVS/MASTG exports) reference upstream
    # repository pages that are intentionally not shipped; skip link checking.
    if VENDORED_DATA_SEGMENT in path.relative_to(ROOT).as_posix():
        return errors
    text = path.read_text(encoding="utf-8")
    # Strip fenced code blocks and inline code spans: their contents are code,
    # not navigation links.
    text = re.sub(r"```.*?```", "", text, flags=re.DOTALL)
    text = CODE_SPAN.sub("", text)
    for target in LOCAL_LINK.findall(text):
        if target.startswith(("http://", "https://", "mailto:")):
            continue
        # Reference documents intentionally contain example placeholders and
        # code-like syntax that Markdown parsers also interpret as links.
        if target in {"link", "url", "path/to/doc.md"} or "short-kebab" in target or "<" in target or "::" in target:
            continue
        resolved = (path.parent / target).resolve()
        try:
            package = SKILLS_DIR / path.relative_to(SKILLS_DIR).parts[0]
            resolved.relative_to(package.resolve())
        except ValueError:
            errors.append(f"{path.relative_to(ROOT)} links outside its installed package: {target}")
            continue
        if not resolved.exists():
            errors.append(f"{path.relative_to(ROOT)} links to missing {target}")
    return errors


# Path-like tokens named inside code spans or blocks (e.g. `scripts/foo.py`,
# `../scripts/bar.sh`, `skills/<name>/references/x.md`). local_link_errors
# strips code before checking []() links, so package-relative resources
# mentioned in prose or commands were never verified and could rot silently
# when scripts moved.
PATH_TOKEN = re.compile(r"(?<![\w./:~-])(?:\.\./|\./)?[A-Za-z0-9_.\-]+(?:/[A-Za-z0-9_.\-]+)*")
PATH_SEGMENTS = {"scripts", "references", "templates"}
# Docs whose paths are written relative to a *target* repository root, not
# this package (studio-dev's STUDIO.md is a template copied into a Studio
# checkout and names that checkout's scripts/). Not package resources.
EXTERNAL_PATH_DOCS = {"skills/studio-dev/scripts/STUDIO.md"}


def code_path_errors(path: Path) -> list[str]:
    """Errors for package-relative paths named in code that do not resolve."""
    errors: list[str] = []
    rel = path.relative_to(ROOT)
    if VENDORED_DATA_SEGMENT in rel.as_posix() or rel.as_posix() in EXTERNAL_PATH_DOCS:
        return errors
    try:
        package = SKILLS_DIR / path.relative_to(SKILLS_DIR).parts[0]
    except (ValueError, IndexError):
        return errors
    package_resolved = package.resolve()
    text = path.read_text(encoding="utf-8")
    # []() targets are local_link_errors' job; blank them to avoid double reports.
    text = re.sub(r"\]\([^)]*\)", "]()", text)
    # A relative path may be written against the file's own directory or any
    # procedure directory between it and the package root
    # (references/<procedure>/WORKFLOW.md naming its own scripts/ or
    # references/, ../ from a nested references/ doc, and so on).
    bases = [path.parent]
    for ancestor in path.parent.parents:
        bases.append(ancestor)
        if ancestor == package:
            break
    seen: set[str] = set()
    for match in PATH_TOKEN.finditer(text):
        token = match.group(0)
        if token in seen or "/" not in token:
            continue
        seen.add(token)
        segments = token.split("/")
        # ./-prefixed paths are relative to whatever repo the reader is in
        # (e.g. a Hermes checkout), not claims about this package.
        if token.startswith("./") or "..." in segments:
            continue
        effective = segments
        while effective and effective[0] == "..":
            effective = effective[1:]
        first = segments[0]
        if re.fullmatch(r"[A-Z][A-Z_]*", first):
            # SKILL_DIR/scripts/... placeholder prefix means "this package".
            # Other ALL-CAPS prefixes (RELEASE_ID/assets) are runtime outputs.
            if len(segments) > 1 and segments[1] in PATH_SEGMENTS:
                candidates = [(package / "/".join(segments[1:])).resolve()]
            else:
                continue
        elif first == "skills":
            if len(segments) > 2 and segments[2] in PATH_SEGMENTS:
                candidates = [(ROOT / token).resolve()]
            else:
                continue
        elif not effective or effective[0] not in PATH_SEGMENTS:
            # First segment is not a package resource root (apps/desktop/...,
            # raw/assets, ios/...): an external or example layout, not ours.
            continue
        else:
            candidates = [(base / token).resolve() for base in bases]
        existing = [candidate for candidate in candidates if candidate.exists()]
        if any(candidate.is_relative_to(package_resolved) for candidate in existing):
            continue
        if token.startswith("scripts/") and (ROOT / token).exists():
            # Kernel maintenance tooling (scripts/validate_skills.py and
            # friends at the repo root) may be named from skills about the
            # kernel itself; they are not installed-package resources.
            continue
        if existing:
            errors.append(f"{rel} references resource outside its installed package: {token}")
        else:
            errors.append(f"{rel} references missing resource: {token}")
    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args(argv)

    errors: list[str] = []
    installable = sorted(path.parent.name for path in SKILLS_DIR.glob("*/SKILL.md"))
    seen_names: set[str] = set()

    for skill_dir in sorted(path for path in SKILLS_DIR.iterdir() if path.is_dir()):
        entrypoint = skill_dir / "SKILL.md"
        if not entrypoint.exists():
            if not any(path.is_file() for path in skill_dir.rglob("*")):
                continue
            errors.append(f"{skill_dir.relative_to(ROOT)} has no SKILL.md")
            continue
        values, parse_errors = frontmatter(entrypoint)
        nested = [p for p in authored_files(skill_dir) if p.name == 'SKILL.md' and p != entrypoint]
        errors.extend(f"{p.relative_to(ROOT)}: nested discoverable skill; use WORKFLOW.md" for p in nested)
        errors.extend(f"{p.relative_to(ROOT)}: symlink is not a portable package resource" for p in authored_files(skill_dir) if p.is_symlink())
        errors.extend(f"{entrypoint.relative_to(ROOT)}: {error}" for error in parse_errors)
        errors.extend(
            f"{entrypoint.relative_to(ROOT)}: {error}" for error in frontmatter_contract(values)
        )
        declared = values.get("name", "")
        if declared != skill_dir.name:
            errors.append(f"{entrypoint.relative_to(ROOT)}: name '{declared}' does not match directory '{skill_dir.name}'")
        if declared in seen_names:
            errors.append(f"duplicate skill name: {declared}")
        seen_names.add(declared)
        for related in related_skill_names(entrypoint.read_text(encoding="utf-8")):
            if related not in installable:
                errors.append(f"{entrypoint.relative_to(ROOT)}: unknown related skill '{related}'")
        errors.extend(local_link_errors(entrypoint))
        errors.extend(code_path_errors(entrypoint))
        for markdown in (p for p in authored_files(skill_dir) if p.suffix == ".md"):
            if markdown != entrypoint:
                errors.extend(local_link_errors(markdown))
                errors.extend(code_path_errors(markdown))

    try:
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
        catalog = [skill for group in manifest["groupings"] for skill in group["skills"]]
    except (OSError, KeyError, TypeError, json.JSONDecodeError) as error:
        errors.append(f"invalid skills.sh.json: {error}")
        catalog = []

    duplicates = sorted({skill for skill in catalog if catalog.count(skill) > 1})
    errors.extend(f"duplicate catalog entry: {skill}" for skill in duplicates)
    errors.extend(f"missing from skills.sh.json: {skill}" for skill in sorted(set(installable) - set(catalog)))
    errors.extend(f"catalog entry has no SKILL.md: {skill}" for skill in sorted(set(catalog) - set(installable)))

    migration_path = ROOT / 'docs/refactor-map.json'
    try:
        migration = json.loads(migration_path.read_text(encoding='utf-8'))
        for old, target in migration.items():
            base = ROOT if target.startswith(('runtime/', 'docs/')) else SKILLS_DIR
            destination = (base / target).resolve()
            try:
                destination.relative_to(base.resolve())
            except ValueError:
                errors.append(f'migration {old} escapes its source root')
                continue
            if not destination.is_file():
                errors.append(f'migration {old} points to missing {target}')
    except (OSError, TypeError, ValueError) as error:
        errors.append(f'invalid migration map: {error}')

    if errors:
        print("Skill library validation failed:")
        print("\n".join(f"- {error}" for error in errors))
        return 1
    print(
        f"Skill library valid: {len(installable)} skills, catalog parity confirmed."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
