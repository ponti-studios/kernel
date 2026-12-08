#!/usr/bin/env python3
"""Per-skill test runner.

Tiers (see docs/skill-test-plan.md for the per-skill definitions):
  structural  frontmatter, links, backtick paths, catalog-safe packaging
  trigger     should-fire / near-miss prompts (not registered yet)
  hermetic    bundled-script syntax + registered test suites, $0/offline
  live        read-only probes against real tools/accounts
  paid        manual-only, budget-gated probes (not registered yet)
  judge       golden-fixture quality evals (not registered yet)

Examples:
    python3 scripts/test_skills.py                        # structural + hermetic, all skills
    python3 scripts/test_skills.py --skill pdf --skill arxiv
    python3 scripts/test_skills.py --tier live --skill arxiv
    python3 scripts/test_skills.py --tier structural --tier hermetic --write-status

Results merge into qa-output/test-skills/results.json with per-skill logs
beside it. Exit 1 if any executed check FAILs; SKIP (missing prereq, prose-
only skill, unregistered tier) never fails the run. structural+hermetic is
the pre-commit-safe default; live touches real accounts, paid spends money.
"""

from __future__ import annotations

import argparse
import ast
import json
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILLS_DIR = ROOT / "skills"
QA_DIR = ROOT / "qa-output" / "test-skills"
RESULTS_PATH = QA_DIR / "results.json"
STATUS_PATH = ROOT / "docs" / "skill-test-status.md"
TOOLBOX_DIR = Path(os.environ.get("TOOLBOX_DIR", ROOT.parent / "toolbox"))

sys.path.insert(0, str(ROOT))
from scripts.validate_skills import (  # noqa: E402
    authored_files,
    code_path_errors,
    frontmatter,
    frontmatter_contract,
    local_link_errors,
)

TIERS = ("structural", "trigger", "hermetic", "live", "paid", "judge")
DEFAULT_TIERS = ("structural", "hermetic")

# Hermetic suites: skill -> commands that must exit 0. Skills whose scripts
# moved to toolbox delegate to the toolbox suites (single source of truth).
def _officekit_suite(test_file: str) -> dict:
    return {
        "label": f"officekit:{test_file}",
        "argv": ["uv", "run", "pytest", f"tests/{test_file}", "-q"],
        "cwd": TOOLBOX_DIR / "apps/officekit",
        "prereq": "uv",
    }


SUITES: dict[str, list[dict]] = {
    "pdf": [_officekit_suite("test_pdf.py")],
    "docx": [_officekit_suite("test_docx.py")],
    "xlsx": [_officekit_suite("test_xlsx.py")],
    # presentation-builder's pptx procedure is officekit's pptx toolkit;
    # its slide-deck/video procedures have no registered suite yet.
    "presentation-builder": [_officekit_suite("test_pptx.py")],
    "writing-workflows": [
        {
            "label": "phrase-audit",
            "argv": ["uv", "run", "pytest", "-q"],
            "cwd": SKILLS_DIR / "writing-workflows/references/phrase-audit/scripts/phrase-audit",
            "prereq": "uv",
        }
    ],
    "studio-workflows": [
        {
            "label": "image-transparent",
            "argv": [sys.executable, "-m", "pytest", "tests/", "-q"],
            "cwd": SKILLS_DIR / "studio-workflows/references/image-transparent",
            "prereq": None,
        }
    ],
}

# Live probes: read-only, shape assertions only (live data drifts; assert
# fields exist, never exact values). Missing prereq binary -> SKIP.
LIVE_PROBES: dict[str, dict] = {
    "arxiv": {
        "label": "search returns a result with ID/authors",
        "argv": [sys.executable, "skills/arxiv/scripts/search_arxiv.py", "GRPO reinforcement learning", "--max", "1"],
        "cwd": ROOT,
        "expect": ["Found", "ID:"],
        "binary": None,
    },
    "maps": {
        "label": "geocode returns coordinates",
        "argv": [sys.executable, "skills/maps/scripts/maps_client.py", "search", "Statue of Liberty"],
        "cwd": ROOT,
        "expect": ['"lat"', '"lon"'],
        "binary": None,
    },
    "github": {
        "label": "gh is authenticated",
        "argv": ["gh", "auth", "status"],
        "cwd": ROOT,
        "expect": [],
        "binary": "gh",
    },
    "computer-workflows": {
        "label": "mac-kit disk inventory (read-only)",
        "argv": ["mac-kit", "disk-inventory", "/tmp"],
        "cwd": ROOT,
        "expect": ["Disk space inventory"],
        "binary": "mac-kit",
    },
}

UNREGISTERED_TIER_REASONS = {
    "trigger": "no trigger evals registered yet (add prompts to TRIGGER_EVALS)",
    "paid": "paid tier is manual-only; register budget-gated probes in PAID_PROBES",
    "judge": "no judge fixtures registered yet (add golden fixtures to JUDGE_FIXTURES)",
}


def installable_skills() -> list[str]:
    return sorted(path.parent.name for path in SKILLS_DIR.glob("*/SKILL.md"))


def script_files(skill_dir: Path) -> list[Path]:
    files = []
    for path in authored_files(skill_dir):
        if not path.is_file() or path.suffix not in {".py", ".sh", ".mjs", ".js"}:
            continue
        if "__pycache__" in path.parts or "data" in path.relative_to(skill_dir).parts:
            continue
        files.append(path)
    return sorted(files)


NODE_PARSE_SNIPPET = (
    "import vm from 'node:vm'; import fs from 'node:fs'; "
    "const src = fs.readFileSync(process.argv[1],'utf8').replace(/^#!.*\\n/, ''); "
    "new vm.SourceTextModule(src)"
)


def syntax_errors(skill_dir: Path) -> tuple[list[str], int, int]:
    """(errors, checked, skipped) for bundled scripts; parse-only, no execution."""
    errors: list[str] = []
    checked = 0
    skipped = 0
    node = shutil.which("node")
    for path in script_files(skill_dir):
        rel = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path
        if path.suffix == ".py":
            checked += 1
            try:
                ast.parse(path.read_text(encoding="utf-8", errors="ignore"), filename=str(path))
            except SyntaxError as error:
                errors.append(f"{rel}: {error.msg} (line {error.lineno})")
        elif path.suffix == ".sh":
            checked += 1
            proc = subprocess.run(["bash", "-n", str(path)], capture_output=True, text=True, timeout=60, check=False)
            if proc.returncode != 0:
                errors.append(f"{rel}: bash -n failed: {proc.stderr.strip().splitlines()[:1]}")
        else:
            if node is None:
                skipped += 1
                continue
            checked += 1
            proc = subprocess.run(
                [node, "--experimental-vm-modules", "--input-type=module", "-e", NODE_PARSE_SNIPPET, str(path)],
                capture_output=True, text=True, timeout=60, check=False,
            )
            if proc.returncode != 0:
                detail = (proc.stderr or proc.stdout).strip().splitlines()
                errors.append(f"{rel}: node parse failed: {detail[-1] if detail else 'unknown'}")
    return errors, checked, skipped


def structural_errors(skill_dir: Path) -> list[str]:
    errors: list[str] = []
    entrypoint = skill_dir / "SKILL.md"
    values, parse_errors = frontmatter(entrypoint)
    errors.extend(f"{entrypoint.relative_to(ROOT)}: {error}" for error in parse_errors)
    errors.extend(f"{entrypoint.relative_to(ROOT)}: {error}" for error in frontmatter_contract(values))
    declared = values.get("name", "")
    if declared != skill_dir.name:
        errors.append(f"{entrypoint.relative_to(ROOT)}: name '{declared}' does not match directory '{skill_dir.name}'")
    authored = list(authored_files(skill_dir))
    errors.extend(
        f"{path.relative_to(ROOT)}: nested discoverable skill; use WORKFLOW.md"
        for path in authored if path.name == "SKILL.md" and path != entrypoint
    )
    errors.extend(
        f"{path.relative_to(ROOT)}: symlink is not a portable package resource"
        for path in authored if path.is_symlink()
    )
    for markdown in (path for path in authored if path.suffix == ".md"):
        errors.extend(local_link_errors(markdown))
        errors.extend(code_path_errors(markdown))
    return errors


def run_command(argv: list[str], cwd: Path, timeout: int) -> tuple[int | None, str]:
    try:
        proc = subprocess.run(argv, cwd=str(cwd), capture_output=True, text=True, timeout=timeout, check=False)
        return proc.returncode, (proc.stdout or "") + (proc.stderr or "")
    except subprocess.TimeoutExpired as error:
        output = (error.stdout or b"").decode(errors="ignore") if isinstance(error.stdout, bytes) else (error.stdout or "")
        return None, f"TIMEOUT after {timeout}s\n{output}"


def check_structural(skill_dir: Path, timeout: int) -> dict:
    errors = structural_errors(skill_dir)
    if errors:
        return {"status": "FAIL", "detail": "; ".join(errors[:3]), "log": "\n".join(errors)}
    return {"status": "PASS", "detail": "frontmatter, links, code paths, packaging clean", "log": "no errors"}


def check_hermetic(skill_dir: Path, timeout: int) -> dict:
    name = skill_dir.name
    errors, checked, skipped = syntax_errors(skill_dir)
    log_lines = [f"syntax: checked={checked} skipped={skipped}"]
    log_lines.extend(errors)
    if errors:
        return {"status": "FAIL", "detail": f"syntax errors in bundled scripts: {errors[0]}", "log": "\n".join(log_lines)}
    suites = SUITES.get(name, [])
    if not suites:
        if checked == 0 and skipped == 0:
            return {"status": "SKIP", "detail": "prose-only skill; no bundled scripts, no registered suite", "log": "\n".join(log_lines)}
        detail = f"syntax ok ({checked} scripts"
        if skipped:
            detail += f", {skipped} skipped: node missing"
        detail += "); no test suite registered"
        return {"status": "PASS", "detail": detail, "log": "\n".join(log_lines)}
    suite_results = []
    for suite in suites:
        log_lines.append(f"$ {' '.join(suite['argv'])}  (cwd={suite['cwd']})")
        if suite.get("prereq") and shutil.which(suite["prereq"]) is None:
            return {"status": "SKIP", "detail": f"suite {suite['label']} needs {suite['prereq']} on PATH", "log": "\n".join(log_lines)}
        if not suite["cwd"].is_dir():
            return {"status": "SKIP", "detail": f"suite {suite['label']} cwd missing: {suite['cwd']}", "log": "\n".join(log_lines)}
        code, output = run_command(suite["argv"], suite["cwd"], timeout)
        log_lines.append(output.strip()[-3000:])
        if code != 0:
            tail = output.strip().splitlines()[-1:] or ["no output"]
            return {"status": "FAIL", "detail": f"suite {suite['label']} exited {code}: {tail[0]}", "log": "\n".join(log_lines)}
        suite_results.append(f"{suite['label']} ok")
    detail = f"syntax ok ({checked} scripts); " + ", ".join(suite_results)
    return {"status": "PASS", "detail": detail, "log": "\n".join(log_lines)}


def check_live(skill_dir: Path, timeout: int) -> dict:
    probe = LIVE_PROBES.get(skill_dir.name)
    if probe is None:
        return {"status": "SKIP", "detail": "no live probe registered", "log": "no live probe registered"}
    if probe["binary"] and shutil.which(probe["binary"]) is None:
        return {"status": "SKIP", "detail": f"prereq binary missing: {probe['binary']}", "log": f"{probe['binary']} not on PATH"}
    code, output = run_command(probe["argv"], probe["cwd"], timeout)
    log = f"$ {' '.join(probe['argv'])}\n{output.strip()[-3000:]}"
    if code != 0:
        tail = output.strip().splitlines()[-1:] or ["no output"]
        return {"status": "FAIL", "detail": f"{probe['label']}: exited {code}: {tail[0]}", "log": log}
    missing = [needle for needle in probe["expect"] if needle not in output]
    if missing:
        return {"status": "FAIL", "detail": f"{probe['label']}: output missing {missing}", "log": log}
    return {"status": "PASS", "detail": probe["label"], "log": log}


CHECKERS = {"structural": check_structural, "hermetic": check_hermetic, "live": check_live}


def merge_results(existing: dict, updates: dict[str, dict[str, dict]], ran_at: str) -> dict:
    merged = {"generated_at": ran_at, "skills": dict(existing.get("skills", {}))}
    for skill, tiers in updates.items():
        entry = dict(merged["skills"].get(skill, {}))
        for tier, result in tiers.items():
            entry[tier] = {**result, "ran_at": ran_at}
        merged["skills"][skill] = entry
    return merged


def render_status(results: dict) -> str:
    skills = results.get("skills", {})
    ran_at = results.get("generated_at", "")
    lines = [
        "# Skill test status",
        "",
        "<!-- GENERATED by `python3 scripts/test_skills.py --write-status`. -->",
        "<!-- Machine-readable source: qa-output/test-skills/results.json (gitignored). -->",
        f"<!-- Last run indexed: {ran_at} -->",
        "",
        "Tiers: structural (well-formed) · trigger (fires right) · hermetic ($0 suites/syntax) ·",
        "live (read-only real-account probes) · paid (manual, budget-gated) · judge (quality fixtures).",
        "SKIP = prereq missing, prose-only, or tier unregistered — never a pass. `—` = not run yet.",
        "Definitions per skill: docs/skill-test-plan.md. Runner: scripts/test_skills.py.",
        "",
        "| Skill | Structural | Trigger | Hermetic | Live | Paid | Judge |",
        "|---|---|---|---|---|---|---|",
    ]
    for skill in installable_skills():
        entry = skills.get(skill, {})
        cells = []
        for tier in TIERS:
            result = entry.get(tier)
            cells.append(result["status"] if result else "—")
        lines.append(f"| {skill} | " + " | ".join(cells) + " |")
    lines.append("")
    lines.append("## Manual notes (preserved from the hand-checked status)")
    lines.append("")
    manual, legacy = preserved_manual_notes()
    for skill, notes in manual.items():
        lines.append(f"### {skill}")
        lines.append("")
        lines.extend(notes)
        lines.append("")
    if legacy:
        lines.append("### Legacy entries (no longer a skill)")
        lines.append("")
        lines.extend(legacy)
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def preserved_manual_notes() -> tuple[dict[str, list[str]], list[str]]:
    """Hand-written checklist lines from the previous status file, grouped by skill."""
    if not STATUS_PATH.exists():
        return {}, []
    skills = set(installable_skills())
    manual: dict[str, list[str]] = {}
    legacy: list[str] = []
    current: str | None = None
    for line in STATUS_PATH.read_text(encoding="utf-8").splitlines():
        top = re.match(r"^- \[[ x]\] ([a-z0-9][a-z0-9-]*)", line)
        if top:
            current = top.group(1) if top.group(1) in skills else None
            (manual.setdefault(current, []) if current else legacy).append(line)
            continue
        if re.match(r"^\s+- \[", line):
            (manual.setdefault(current, []) if current else legacy).append(line)
    return manual, legacy


def print_registry() -> None:
    print(f"skills: {len(installable_skills())}")
    print("\nhermetic suites:")
    for skill, suites in sorted(SUITES.items()):
        for suite in suites:
            print(f"  {skill}: {suite['label']} -> {' '.join(suite['argv'])}")
    print("\nlive probes:")
    for skill, probe in sorted(LIVE_PROBES.items()):
        print(f"  {skill}: {probe['label']}")
    print("\nunregistered tiers:")
    for tier, reason in UNREGISTERED_TIER_REASONS.items():
        print(f"  {tier}: {reason}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--skill", action="append", default=[], help="skill name (repeatable; default: all)")
    parser.add_argument("--tier", action="append", default=[], choices=TIERS, help="tier (repeatable; default: structural hermetic)")
    parser.add_argument("--timeout", type=int, default=600, help="per-command timeout seconds")
    parser.add_argument("--write-status", action="store_true", help="regenerate docs/skill-test-status.md from merged results")
    parser.add_argument("--list", action="store_true", help="print registered suites/probes and exit")
    args = parser.parse_args(argv)

    if args.list:
        print_registry()
        return 0

    names = args.skill or installable_skills()
    unknown = [name for name in names if name not in installable_skills()]
    if unknown:
        print(f"unknown skill(s): {', '.join(unknown)}", file=sys.stderr)
        return 2
    tiers = args.tier or list(DEFAULT_TIERS)

    QA_DIR.mkdir(parents=True, exist_ok=True)
    updates: dict[str, dict[str, dict]] = {}
    counts = {"PASS": 0, "FAIL": 0, "SKIP": 0}
    for name in names:
        skill_dir = SKILLS_DIR / name
        updates[name] = {}
        for tier in tiers:
            started = time.monotonic()
            if tier in UNREGISTERED_TIER_REASONS:
                raw = {"status": "SKIP", "detail": UNREGISTERED_TIER_REASONS[tier], "log": UNREGISTERED_TIER_REASONS[tier]}
            else:
                raw = CHECKERS[tier](skill_dir, args.timeout)
            seconds = round(time.monotonic() - started, 2)
            log_text = raw.get("log", "")
            result = {"status": raw["status"], "detail": raw["detail"], "seconds": seconds}
            updates[name][tier] = result
            counts[result["status"]] += 1
            skill_log_dir = QA_DIR / name
            skill_log_dir.mkdir(parents=True, exist_ok=True)
            (skill_log_dir / f"{tier}.log").write_text(log_text + "\n", encoding="utf-8")
            suffix = "" if result["status"] == "PASS" else f" — {result['detail']}"
            print(f"[{result['status']}] {name} {tier} ({seconds:.2f}s){suffix}")
    # strip log bodies from stored results (logs live in per-skill .log files)
    stored_updates = {
        skill: {tier: {k: v for k, v in result.items()} for tier, result in tiers_map.items()}
        for skill, tiers_map in updates.items()
    }
    existing: dict = {}
    if RESULTS_PATH.exists():
        try:
            existing = json.loads(RESULTS_PATH.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            existing = {}
    ran_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    merged = merge_results(existing, stored_updates, ran_at)
    RESULTS_PATH.write_text(json.dumps(merged, indent=2) + "\n", encoding="utf-8")
    total = sum(counts.values())
    print(f"\nSummary: {counts['PASS']} passed, {counts['SKIP']} skipped, {counts['FAIL']} failed ({total} checks)")
    print(f"Results: {RESULTS_PATH.relative_to(ROOT)}")
    if args.write_status:
        STATUS_PATH.write_text(render_status(merged), encoding="utf-8")
        print(f"Status regenerated: {STATUS_PATH.relative_to(ROOT)}")
    return 1 if counts["FAIL"] else 0


if __name__ == "__main__":
    sys.exit(main())
