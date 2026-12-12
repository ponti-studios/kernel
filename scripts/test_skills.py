#!/usr/bin/env python3
"""Per-skill test runner.

Tiers (see docs/skill-test-plan.md for the per-skill definitions):
  structural  frontmatter, links, backtick paths, catalog-safe packaging
  trigger     should-fire / near-miss prompts from tests/trigger_evals.json;
              lexical TF-IDF routing by default, --llm uses a model router
  hermetic    bundled-script syntax + registered test suites, $0/offline
  live        read-only probes against real tools/accounts
  paid        money-spending skills: $0 dry-run quotes always; live probes
              only with --spend --budget-usd (refuses quotes over budget)
  judge       golden-fixture cases from tests/judge/cases.json; fixture
              integrity always, agent runs with --llm

Examples:
    python3 scripts/test_skills.py                        # structural + hermetic, all skills
    python3 scripts/test_skills.py --skill pdf --skill arxiv
    python3 scripts/test_skills.py --tier live --skill arxiv
    python3 scripts/test_skills.py --tier trigger         # lexical routing, $0
    python3 scripts/test_skills.py --tier trigger --llm   # model router (OpenRouter)
    python3 scripts/test_skills.py --tier trigger --hop2          # procedure-level inside routers, lexical
    python3 scripts/test_skills.py --tier trigger --hop2 --llm    # procedure-level inside routers, model
    python3 scripts/test_skills.py --tier judge --llm --skill humanizer
    python3 scripts/test_skills.py --tier paid                       # $0 dry-run quotes only
    python3 scripts/test_skills.py --tier paid --spend --budget-usd 1 --skill claude-code
    python3 scripts/test_skills.py --tier structural --tier hermetic --write-status

Results merge into qa-output/test-skills/results.json with per-skill logs
beside it. Exit 1 if any executed check FAILs; SKIP (missing prereq, prose-
only skill, unregistered tier) never fails the run. structural+hermetic is
the pre-commit-safe default; live touches real accounts, paid spends money,
--llm spends a few cents of OpenRouter credit (SKILL_TEST_MODEL, default
openai/gpt-4o-mini).
"""

from __future__ import annotations

import argparse
import ast
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILLS_DIR = ROOT / "skills"
QA_DIR = ROOT / "qa-output" / "test-skills"
RESULTS_PATH = QA_DIR / "results.json"
STATUS_PATH = ROOT / "docs" / "skill-test-status.md"
TOOLBOX_DIR = Path(os.environ.get("TOOLBOX_DIR", ROOT.parent / "toolbox"))
TRIGGER_EVALS_PATH = ROOT / "tests/trigger_evals.json"
PROCEDURE_EVALS_PATH = ROOT / "tests/procedure_evals.json"
JUDGE_CASES_PATH = ROOT / "tests/judge/cases.json"
PAID_CASES_PATH = ROOT / "tests/paid/cases.json"
TRIGGER_CACHE_PATH = QA_DIR / "trigger-cache.json"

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


def check_structural(skill_dir: Path, opts: dict) -> dict:
    errors = structural_errors(skill_dir)
    if errors:
        return {"status": "FAIL", "detail": "; ".join(errors[:3]), "log": "\n".join(errors)}
    return {"status": "PASS", "detail": "frontmatter, links, code paths, packaging clean", "log": "no errors"}


def check_hermetic(skill_dir: Path, opts: dict) -> dict:
    timeout = opts["timeout"]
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


def check_live(skill_dir: Path, opts: dict) -> dict:
    timeout = opts["timeout"]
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


# ---------------------------------------------------------------------------
# Shared LLM helper (trigger --llm routing + judge agent runs)
# ---------------------------------------------------------------------------

def llm_model() -> str:
    return os.environ.get("SKILL_TEST_MODEL", "openai/gpt-4o-mini")


def openrouter_available() -> bool:
    return bool(os.environ.get("OPENROUTER_API_KEY"))


LAST_USAGE: dict = {}


def openrouter_chat(messages: list[dict], model: str, timeout: int) -> str:
    payload = json.dumps({"model": model, "messages": messages, "temperature": 0}).encode()
    request = urllib.request.Request(
        "https://openrouter.ai/api/v1/chat/completions",
        data=payload,
        headers={
            "Authorization": f"Bearer {os.environ['OPENROUTER_API_KEY']}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            data = json.loads(response.read().decode())
            LAST_USAGE.clear()
            LAST_USAGE.update(data.get("usage") or {})
    except urllib.error.HTTPError as error:
        body = error.read().decode(errors="ignore")[:300]
        raise RuntimeError(f"OpenRouter HTTP {error.code}: {body}") from error
    return data["choices"][0]["message"]["content"]


def chat_with_retry(messages: list[dict], model: str, timeout: int) -> str:
    try:
        return openrouter_chat(messages, model, timeout)
    except (RuntimeError, urllib.error.URLError, TimeoutError):
        return openrouter_chat(messages, model, timeout)


# ---------------------------------------------------------------------------
# Trigger tier: does the right skill fire (and the wrong one not)?
# ---------------------------------------------------------------------------

STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "do", "for", "from", "has", "have", "how",
    "i", "in", "is", "it", "me", "my", "of", "on", "or", "so", "that", "the", "this", "to",
    "was", "what", "when", "with", "you", "your",
}


def tokenize(text: str) -> list[str]:
    tokens = []
    for tok in re.findall(r"[a-z0-9]+", text.lower()):
        if len(tok) < 2 or tok in STOPWORDS:
            continue
        # lite stemming so csvs/files/notes match csv/file/note prompts
        if len(tok) > 3 and tok.endswith("s"):
            tok = tok[:-1]
        tokens.append(tok)
    return tokens


def skill_tags(skill_dir: Path) -> list[str]:
    """Frontmatter metadata tags (user words routers may see), if present."""
    text = (skill_dir / "SKILL.md").read_text(encoding="utf-8")
    match = re.search(r"tags:\s*\[([^\]]*)\]", text, re.DOTALL)
    if not match:
        return []
    return [tag.strip().strip("\"'") for tag in match.group(1).replace("\n", " ").split(",") if tag.strip()]


def load_trigger_evals() -> dict:
    if not TRIGGER_EVALS_PATH.exists():
        return {}
    return json.loads(TRIGGER_EVALS_PATH.read_text(encoding="utf-8"))


def skill_corpus() -> tuple[dict[str, Counter], dict[str, float], dict[str, float]]:
    """TF-IDF corpus over skill names+descriptions. Returns (counters, norms, idf)."""
    counters: dict[str, Counter] = {}
    df: Counter = Counter()
    for name in installable_skills():
        values, _ = frontmatter(SKILLS_DIR / name / "SKILL.md")
        tokens = tokenize(values.get("description", "")) + tokenize(name.replace("-", " ")) * 3
        tokens += tokenize(" ".join(skill_tags(SKILLS_DIR / name)))
        counter = Counter(tokens)
        counters[name] = counter
        df.update(counter.keys())
    total = len(counters)
    idf = {tok: math.log((total + 1) / (count + 1)) + 1.0 for tok, count in df.items()}
    norms = {
        name: math.sqrt(sum((count * idf.get(tok, 1.0)) ** 2 for tok, count in counter.items())) or 1.0
        for name, counter in counters.items()
    }
    return counters, norms, idf


def _rank_scores(
    prompt: str,
    corpus: tuple[dict[str, Counter], dict[str, float], dict[str, float]],
    boost_tokens: dict[str, list[str]],
) -> list[str]:
    counters, norms, idf = corpus
    prompt_counter = Counter(tokenize(prompt))
    prompt_norm = math.sqrt(sum((c * idf.get(t, 1.0)) ** 2 for t, c in prompt_counter.items())) or 1.0
    scores: dict[str, float] = {}
    for name, counter in counters.items():
        dot = sum(
            prompt_count * counter.get(tok, 0) * idf.get(tok, 1.0) ** 2
            for tok, prompt_count in prompt_counter.items()
        )
        score = dot / (prompt_norm * norms[name])
        name_tokens = boost_tokens.get(name, [])
        if name_tokens:
            matched = sum(1 for tok in name_tokens if tok in prompt_counter)
            score += 0.35 * (matched / len(name_tokens))
        scores[name] = score
    return [name for name, _ in sorted(scores.items(), key=lambda item: -item[1])]


def lexical_ranking(prompt: str, corpus: tuple[dict[str, Counter], dict[str, float], dict[str, float]]) -> list[str]:
    counters, _, _ = corpus
    return _rank_scores(prompt, corpus, {name: tokenize(name.replace("-", " ")) for name in counters})


_trigger_cache: dict[str, str] | None = None


def trigger_cache() -> dict[str, str]:
    global _trigger_cache
    if _trigger_cache is None:
        _trigger_cache = {}
        if TRIGGER_CACHE_PATH.exists():
            try:
                _trigger_cache = json.loads(TRIGGER_CACHE_PATH.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                _trigger_cache = {}
    return _trigger_cache


def save_trigger_cache() -> None:
    if _trigger_cache is not None:
        QA_DIR.mkdir(parents=True, exist_ok=True)
        TRIGGER_CACHE_PATH.write_text(json.dumps(_trigger_cache, indent=2) + "\n", encoding="utf-8")


def catalog_text() -> str:
    return "\n".join(
        f"- {name}: {frontmatter(SKILLS_DIR / name / 'SKILL.md')[0].get('description', '')}"
        for name in installable_skills()
    )


def llm_pick_skill(prompt: str, model: str, timeout: int) -> str:
    cache = trigger_cache()
    catalog = catalog_text()
    catalog_hash = hashlib.sha1(catalog.encode()).hexdigest()[:12]
    key = hashlib.sha1(f"{model}:{catalog_hash}:{prompt}".encode()).hexdigest()
    if key in cache:
        return cache[key]
    catalog = catalog_text()
    messages = [
        {
            "role": "system",
            "content": (
                "You route a user request to exactly ONE skill from this catalog, or NONE if no "
                'skill matches. Reply with JSON only: {"skill": "<name>"}.\n' + catalog
            ),
        },
        {"role": "user", "content": prompt},
    ]
    reply = chat_with_retry(messages, model, timeout)
    match = re.search(r"\{[^}]*\}", reply)
    picked = "NONE"
    if match:
        try:
            picked = str(json.loads(match.group(0)).get("skill", "NONE"))
        except json.JSONDecodeError:
            picked = "NONE"
    cache[key] = picked
    return picked


# ---------------------------------------------------------------------------
# Hop-2 (procedure-level) trigger: after a router skill loads, does the
# agent pick the right nested procedure? Evals in tests/procedure_evals.json.
# ---------------------------------------------------------------------------

def load_procedure_evals() -> dict:
    if not PROCEDURE_EVALS_PATH.exists():
        return {}
    return json.loads(PROCEDURE_EVALS_PATH.read_text(encoding="utf-8"))


def router_index(router: str) -> dict[str, str]:
    """Display title -> leaf procedure, parsed from the router's index links."""
    skill_md = SKILLS_DIR / router / "SKILL.md"
    if not skill_md.exists():
        return {}
    text = skill_md.read_text(encoding="utf-8")
    index: dict[str, str] = {}
    for title, target in re.findall(r"\[([^\]]+)\]\((references/[^)]*WORKFLOW\.md)\)", text):
        index[title.strip()] = Path(target).parent.name
    return index


def router_procedures(router: str) -> dict[str, Path]:
    """Indexed leaf procedure -> WORKFLOW.md path, for a router skill.

    The router's selection index defines the discoverable procedure set
    (deepest modes under a procedure are hop-3, not hop-2). Falls back to
    top-level references/*/WORKFLOW.md when a router has no index links.
    """
    procedures: dict[str, Path] = {}
    for leaf in router_index(router).values():
        for workflow in (SKILLS_DIR / router / "references").rglob("WORKFLOW.md"):
            if workflow.parent.name == leaf:
                procedures.setdefault(leaf, workflow)
                break
    if procedures:
        return procedures
    references = SKILLS_DIR / router / "references"
    if references.is_dir():
        for workflow in sorted(references.glob("*/WORKFLOW.md")):
            procedures.setdefault(workflow.parent.name, workflow)
    return procedures


def _normalize_name(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")


def resolve_procedure_pick(router: str, reply: str) -> str:
    """Map a model reply (leaf, title, or path) to an indexed leaf, or NONE."""
    leaves = set(router_procedures(router))
    normalized_leaves = {_normalize_name(leaf): leaf for leaf in leaves}
    candidates = [reply]
    match = re.search(r"\{[^}]*\}", reply)
    if match:
        try:
            parsed = json.loads(match.group(0))
            if isinstance(parsed, dict) and parsed.get("procedure"):
                candidates.insert(0, str(parsed["procedure"]))
        except json.JSONDecodeError:
            pass
    titles = router_index(router)
    for candidate in candidates:
        path_match = re.search(r"references/(?:.*/)?([a-z0-9-]+)/WORKFLOW\.md", candidate)
        if path_match and path_match.group(1) in leaves:
            return path_match.group(1)
        normalized = _normalize_name(candidate)
        if normalized in normalized_leaves:
            return normalized_leaves[normalized]
        for title in sorted(titles, key=len, reverse=True):
            if _normalize_name(title) in normalized:
                return titles[title]
        for leaf in leaves:
            if _normalize_name(leaf) in normalized:
                return leaf
    return "NONE"


def procedure_corpus(router: str) -> tuple[dict[str, Counter], dict[str, float], dict[str, float]]:
    counters: dict[str, Counter] = {}
    df: Counter = Counter()
    titles_by_leaf = {leaf: title for title, leaf in router_index(router).items()}
    for leaf, workflow in router_procedures(router).items():
        text = workflow.read_text(encoding="utf-8", errors="ignore")[:3000]
        tokens = tokenize(leaf.replace("-", " ")) * 3 + tokenize(text)
        if leaf in titles_by_leaf:
            tokens += tokenize(titles_by_leaf[leaf]) * 2
        counter = Counter(tokens)
        counters[leaf] = counter
        df.update(counter.keys())
    total = len(counters) or 1
    idf = {tok: math.log((total + 1) / (count + 1)) + 1.0 for tok, count in df.items()}
    norms = {
        leaf: math.sqrt(sum((count * idf.get(tok, 1.0)) ** 2 for tok, count in counter.items())) or 1.0
        for leaf, counter in counters.items()
    }
    return counters, norms, idf


def lexical_procedure_ranking(router: str, prompt: str, corpus=None) -> list[str]:
    if corpus is None:
        corpus = procedure_corpus(router)
    counters, _, _ = corpus
    return _rank_scores(prompt, corpus, {leaf: tokenize(leaf.replace("-", " ")) for leaf in counters})


def llm_pick_procedure(router: str, prompt: str, model: str, timeout: int) -> str:
    leaves = sorted(router_procedures(router))
    router_text = (SKILLS_DIR / router / "SKILL.md").read_text(encoding="utf-8")
    cache = trigger_cache()
    catalog_hash = hashlib.sha1((router_text + ",".join(leaves)).encode()).hexdigest()[:12]
    key = hashlib.sha1(f"hop2v2:{router}:{model}:{catalog_hash}:{prompt}".encode()).hexdigest()
    if key in cache:
        return cache[key]
    messages = [
        {
            "role": "system",
            "content": (
                router_text
                + f"\n\nA user request follows. From the procedures indexed by this skill "
                f"({', '.join(leaves)}), choose the ONE procedure that fits the request, or NONE "
                'if none fit. Reply with JSON only: {"procedure": "<leaf name>"}'
            ),
        },
        {"role": "user", "content": prompt},
    ]
    reply = chat_with_retry(messages, model, timeout)
    picked = resolve_procedure_pick(router, reply)
    cache[key] = picked
    return picked


def check_procedure(skill_dir: Path, opts: dict) -> dict:
    router = skill_dir.name
    procedures = router_procedures(router)
    if not procedures:
        return {"status": "SKIP", "detail": "no indexed procedures (not a router)", "log": "no indexed procedures"}
    entry = load_procedure_evals().get(router)
    if entry is None:
        return {"status": "SKIP", "detail": "no procedure evals registered for this router", "log": "no procedure evals registered"}
    log_lines: list[str] = []
    failures: list[str] = []
    missing = sorted(set(procedures) - set(entry.get("should", {})))
    if missing:
        failures.append(f"procedures without evals: {', '.join(missing)}")
    jobs = [(prompt, proc) for proc, prompts in entry.get("should", {}).items() for prompt in prompts]
    jobs += [(item["prompt"], item["procedure"]) for item in entry.get("near_miss", [])]
    for prompt, expected in jobs:
        if expected not in procedures:
            failures.append(f"eval references unknown procedure {expected!r}: {prompt!r}")
    if opts["llm"]:
        if not openrouter_available():
            return {"status": "SKIP", "detail": "hop2 --llm needs OPENROUTER_API_KEY", "log": "no OPENROUTER_API_KEY"}
        model = opts["model"]

        def pick(job):
            prompt, expected = job
            try:
                return prompt, expected, llm_pick_procedure(router, prompt, model, opts["timeout"])
            except Exception as error:
                return prompt, expected, f"ERROR: {error}"

        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(pick, jobs))
        save_trigger_cache()
        for prompt, expected, picked in results:
            log_lines.append(f"expected={expected} picked={picked} :: {prompt}")
            if picked != expected:
                failures.append(f"expected {expected}, picked {picked}: {prompt!r}")
        mode = f"procedure router, llm ({model}, hop2)"
    else:
        corpus = procedure_corpus(router)
        soft_misses = 0
        should_prompts = {prompt for prompts in entry.get("should", {}).values() for prompt in prompts}
        for prompt, expected in jobs:
            if expected not in procedures:
                continue
            ranking = lexical_procedure_ranking(router, prompt, corpus)
            expected_rank = ranking.index(expected) + 1
            log_lines.append(f"expected={expected} rank={expected_rank} top3={ranking[:3]} :: {prompt}")
            if prompt in should_prompts:
                threshold = 5 if len(procedures) > 10 else 3
                if expected_rank > threshold:
                    failures.append(f"should-fire procedure ranked #{expected_rank} (want <={threshold}): {prompt!r} (want {expected})")
            elif expected_rank > 2:
                soft_misses += 1
        mode = f"lexical procedure lint, top-3 gate ({soft_misses} soft near-miss warning(s); use --llm for strict)"
    if failures:
        return {"status": "FAIL", "detail": failures[0], "log": "\n".join(log_lines + failures)}
    return {"status": "PASS", "detail": f"{mode}: {len(jobs)} prompts routed to the right procedure", "log": "\n".join(log_lines)}


def check_trigger(skill_dir: Path, opts: dict) -> dict:
    if opts.get("hop2"):
        return check_procedure(skill_dir, opts)
    name = skill_dir.name
    entry = load_trigger_evals().get(name)
    if entry is None:
        return {"status": "SKIP", "detail": "no trigger evals registered", "log": "no trigger evals registered"}
    jobs = [(prompt, name) for prompt in entry["should"]]
    jobs += [(item["prompt"], item["skill"]) for item in entry["near_miss"]]
    log_lines: list[str] = []
    failures: list[str] = []
    if opts["llm"]:
        if not openrouter_available():
            return {"status": "SKIP", "detail": "trigger --llm needs OPENROUTER_API_KEY", "log": "no OPENROUTER_API_KEY"}
        model = opts["model"]

        def pick(job):
            prompt, expected = job
            try:
                return prompt, expected, llm_pick_skill(prompt, model, opts["timeout"])
            except Exception as error:  # surfaced as FAIL detail below
                return prompt, expected, f"ERROR: {error}"

        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(pick, jobs))
        save_trigger_cache()
        for prompt, expected, picked in results:
            log_lines.append(f"expected={expected} picked={picked} :: {prompt}")
            if picked != expected:
                failures.append(f"expected {expected}, picked {picked}: {prompt!r}")
        mode = f"llm router ({model})"
    else:
        # Lexical mode is a keyword-coverage lint, not a router: fail only
        # should-fire prompts whose skill is lexically invisible. Near-miss
        # routing is the --llm mode's job; lexical softness is reported.
        corpus = skill_corpus()
        soft_misses = 0
        for prompt, expected in jobs:
            ranking = lexical_ranking(prompt, corpus)
            expected_rank = ranking.index(expected) + 1 if expected in ranking else 99
            target_rank = ranking.index(name) + 1
            log_lines.append(f"expected={expected} rank={expected_rank} target_rank={target_rank} top3={ranking[:3]} :: {prompt}")
            if prompt in entry["should"]:
                if target_rank > 10:
                    failures.append(f"should-fire ranked #{target_rank} (lexically invisible): {prompt!r}")
            elif expected_rank > 2 or target_rank == 1:
                soft_misses += 1
        mode = f"lexical TF-IDF coverage lint ({soft_misses} soft near-miss warning(s); use --llm for the strict gate)"
    if failures:
        return {"status": "FAIL", "detail": failures[0], "log": "\n".join(log_lines)}
    return {"status": "PASS", "detail": f"{mode}: {len(jobs)} prompts routed as expected", "log": "\n".join(log_lines)}


# ---------------------------------------------------------------------------
# Judge tier: golden fixtures. Integrity always runs; agent runs need --llm.
# ---------------------------------------------------------------------------

WATCHLIST_PATTERNS = [
    r"—", r"\bdelve\b", r"\btapestry\b", r"\blandscape\b", r"\bserves as\b", r"let'?s dive in",
    r"\bgame-?changer\b", r"\bunlock\b", r"\bharness\b", r"\belevate\b", r"\bseamless\b", r"\brobust\b",
    r"in today'?s fast-paced world", r"\bit'?s not just\b", r"\bmoreover\b", r"\bfurthermore\b",
    r"\bin conclusion\b", r"\bcutting-edge\b", r"\brevolutioniz\w*\b", r"\bstreamline\w*\b",
    r"\bempower\w*\b", r"thanks for reading",
]
WATCHLIST = [re.compile(pattern, re.IGNORECASE) for pattern in WATCHLIST_PATTERNS]


def watchlist_hits(text: str) -> int:
    return sum(len(pattern.findall(text)) for pattern in WATCHLIST)


def load_judge_cases() -> list[dict]:
    if not JUDGE_CASES_PATH.exists():
        return []
    return json.loads(JUDGE_CASES_PATH.read_text(encoding="utf-8"))


def judge_integrity_errors(case: dict) -> list[str]:
    """Fixture rot checks that need no model: planted markers must still exist."""
    errors = []
    if case["kind"] == "rewrite":
        hits = watchlist_hits(case["input"])
        if hits < 3:
            errors.append(f"{case['id']}: fixture input too clean ({hits} watchlist hits, want >=3)")
    if case.get("fixture_file"):
        fixture = ROOT / case["fixture_file"]
        if not fixture.exists():
            errors.append(f"{case['id']}: fixture missing: {case['fixture_file']}")
        elif case["id"].startswith("simplify") and fixture.read_text(encoding="utf-8").count("formatPrice") < 2:
            errors.append(f"{case['id']}: seeded duplicate formatPrice definitions missing")
    if case.get("fixture_dir"):
        fixture_dir = ROOT / case["fixture_dir"]
        for filename in case.get("expect_files", []):
            target = fixture_dir / filename
            if not target.exists():
                errors.append(f"{case['id']}: fixture file missing: {filename}")
                continue
            text = target.read_text(encoding="utf-8")
            if filename == "app.py":
                for marker in ("sk-live-", "eval(", "execute("):
                    if marker not in text:
                        errors.append(f"{case['id']}: planted marker {marker!r} missing from {filename}")
    return errors


def judge_case_material(case: dict) -> str:
    if case.get("fixture_file"):
        return (ROOT / case["fixture_file"]).read_text(encoding="utf-8")
    if case.get("fixture_dir"):
        fixture_dir = ROOT / case["fixture_dir"]
        parts = []
        for path in sorted(fixture_dir.rglob("*")):
            if path.is_file():
                parts.append(f"--- {path.name} ---\n{path.read_text(encoding='utf-8')}")
        return "\n".join(parts)
    return case.get("input", "")


def run_judge_case(case: dict, opts: dict) -> tuple[list[str], str, str]:
    """Run one case through the model. Returns (failures, log, summary)."""
    skill_text = (ROOT / case["skill_file"]).read_text(encoding="utf-8")
    material = judge_case_material(case)
    model, timeout = opts["model"], opts["timeout"]
    failures: list[str] = []
    log_lines: list[str] = []
    summary = case["id"]
    if case["kind"] == "rewrite":
        messages = [
            {"role": "system", "content": skill_text + "\n\nTask: apply this skill to the text below, following its full process including any self-audit and revision steps it prescribes. Output ONLY the final rewritten text, nothing else."},
            {"role": "user", "content": material},
        ]
        output = chat_with_retry(messages, model, timeout)
        hits_in, hits_out = watchlist_hits(material), watchlist_hits(output)
        log_lines.append(f"watchlist: input={hits_in} output={hits_out}")
        log_lines.append(f"usage(skill run)={dict(LAST_USAGE)}")
        log_lines.append(f"output:\n{output}")
        base_hits = None
        if case.get("baseline"):
            baseline = chat_with_retry(
                [
                    {"role": "system", "content": "Rewrite the following text so it sounds natural and human. Output ONLY the rewritten text."},
                    {"role": "user", "content": material},
                ],
                model, timeout,
            )
            base_hits = watchlist_hits(baseline)
            log_lines.append(f"baseline (no skill) watchlist hits={base_hits}; lift = {base_hits - hits_out:+d}")
        # Gate = the lift definition: big improvement over the input, no worse
        # than the no-skill baseline, and under a small absolute floor.
        if not (hits_out < hits_in and hits_out <= 3 and (base_hits is None or hits_out <= base_hits)):
            failures.append(
                f"{case['id']}: watchlist hits {hits_in} -> {hits_out} (baseline {base_hits}); want improved, <=3, and <= baseline"
            )
        summary += f": watchlist {hits_in}->{hits_out}" + (f" (baseline {base_hits}, lift {base_hits - hits_out:+d})" if base_hits is not None else "")
        for needle in case.get("must_keep", []):
            if needle.lower() not in output.lower():
                failures.append(f"{case['id']}: must-keep text lost: {needle!r}")
    else:
        task = case.get("task") or "Audit the following material following this skill. List findings with file:line evidence and concrete impact."
        if case.get("prompt_extra"):
            task += " " + case["prompt_extra"]
        messages = [
            {"role": "system", "content": skill_text + f"\n\nTask: {task}"},
            {"role": "user", "content": material},
        ]
        output = chat_with_retry(messages, model, timeout)
        log_lines.append(f"usage(skill run)={dict(LAST_USAGE)}")
        log_lines.append(f"output:\n{output}")
        lowered = output.lower()
        matched = 0
        for group in case.get("expect_groups", []):
            if any(needle.lower() in lowered for needle in group):
                matched += 1
            else:
                log_lines.append(f"missed group: {group}")
        if matched < case.get("min_groups", 1):
            failures.append(f"{case['id']}: matched {matched}/{len(case.get('expect_groups', []))} expected finding groups (want >={case.get('min_groups', 1)})")
        for filename in case.get("expect_files", []):
            if filename not in output:
                failures.append(f"{case['id']}: output never mentions {filename}")
        if case.get("expect_fileline") and not re.search(r"[A-Za-z0-9_./-]+\.[a-z]+:\d+", output):
            failures.append(f"{case['id']}: no file:line evidence in output")
        summary += f": {matched}/{len(case.get('expect_groups', []))} finding groups"
    return failures, "\n".join(log_lines), summary


def check_judge(skill_dir: Path, opts: dict) -> dict:
    cases = [case for case in load_judge_cases() if case["skill"] == skill_dir.name]
    if not cases:
        return {"status": "SKIP", "detail": "no judge fixtures registered", "log": "no judge fixtures registered"}
    log_lines: list[str] = []
    failures: list[str] = []
    summaries: list[str] = []
    ran_agent = False
    for case in cases:
        failures.extend(judge_integrity_errors(case))
    if opts["llm"] and openrouter_available():
        for case in cases:
            try:
                case_failures, case_log, case_summary = run_judge_case(case, opts)
            except Exception as error:
                case_failures, case_log, case_summary = [f"{case['id']}: model call failed: {error}"], str(error), case["id"]
            ran_agent = True
            failures.extend(case_failures)
            summaries.append(case_summary)
            log_lines.append(f"=== {case['id']} ===\n{case_log}")
    if failures:
        return {"status": "FAIL", "detail": failures[0], "log": "\n".join(log_lines + failures)}
    if ran_agent:
        return {"status": "PASS", "detail": f"{len(cases)} judge case(s) passed with {opts['model']}: " + "; ".join(summaries), "log": "\n".join(log_lines)}
    return {
        "status": "SKIP",
        "detail": "fixtures intact; agent judge needs --llm (OPENROUTER_API_KEY)",
        "log": "fixture integrity ok; agent runs skipped (no --llm or no key)",
    }


# ---------------------------------------------------------------------------
# Paid tier: $0 dry-run quotes always; live spend only behind --spend with a
# budget. Quotes over the remaining budget are refused (SKIP), money spent
# is reported against the cap (actual when the tool reports it).
# ---------------------------------------------------------------------------

def load_paid_cases() -> list[dict]:
    if not PAID_CASES_PATH.exists():
        return []
    return json.loads(PAID_CASES_PATH.read_text(encoding="utf-8"))


def budget_allows(spent_est: float, est_usd: float, budget_usd: float) -> bool:
    return budget_usd > 0 and spent_est + est_usd <= budget_usd


def resolve_binary(case: dict, argv: list[str]) -> list[str] | None:
    if "/" in argv[0]:
        return argv
    found = shutil.which(argv[0])
    if found is None and case.get("binary_fallback"):
        fallback = Path(case["binary_fallback"]).expanduser()
        found = str(fallback) if fallback.exists() else None
    if found is None:
        return None
    return [found, *argv[1:]]


def check_paid(skill_dir: Path, opts: dict) -> dict:
    cases = [case for case in load_paid_cases() if case["skill"] == skill_dir.name]
    if not cases:
        return {"status": "SKIP", "detail": "no paid cases registered", "log": "no paid cases registered"}
    spend, budget = opts.get("spend", False), opts.get("budget", 0.0)
    log_lines: list[str] = []
    failures: list[str] = []
    summaries: list[str] = []
    skip_reasons: list[str] = []
    ran = False
    spent_est = 0.0
    spent_actual = 0.0
    actual_known = 0
    for case in cases:
        cid = case["id"]
        if case["kind"] == "unavailable":
            summaries.append(f"{cid}: unavailable — {case.get('reason', 'no CLI')}")
            log_lines.append(f"=== {cid} ===\nunavailable: {case.get('reason', '')}")
            continue
        argv = resolve_binary(case, list(case["argv"]))
        if argv is None:
            skip_reasons.append(f"{cid}: binary missing ({case['argv'][0]})")
            continue
        est = float(case.get("est_usd", 0.0))
        if case["kind"] == "live":
            if not spend:
                skip_reasons.append(f"{cid}: live spend needs --spend --budget-usd")
                continue
            if not budget_allows(spent_est, est, budget):
                skip_reasons.append(
                    f"{cid}: quote ${est:.2f} refused — est ${spent_est:.2f} of ${budget:.2f} budget already committed"
                )
                continue
            spent_est += est
        with tempfile.TemporaryDirectory() as tmp:
            argv = [arg.replace("{tmp}", tmp) for arg in argv]
            cwd_spec = case.get("cwd", "{root}")
            if cwd_spec == "{tmp_git}":
                subprocess.run(["git", "init", "-q", tmp], check=False, capture_output=True)
                cwd = Path(tmp)
            elif cwd_spec == "{tmp}":
                cwd = Path(tmp)
            else:
                cwd = ROOT
            timeout = int(case.get("timeout_s", opts["timeout"]))
            code, output = run_command(argv, cwd, timeout)
            ran = True
            log_lines.append(f"=== {cid} ===\n$ {' '.join(argv)} (cwd={cwd})\nexit={code}\n{output.strip()[-2000:]}")
            if code != 0:
                tail = output.strip().splitlines()[-1:] or ["no output"]
                failures.append(f"{cid}: exited {code}: {tail[0]}")
                summaries.append(f"{cid}: FAILED exit {code}")
                continue
            for needle in case.get("expect_contains", []):
                if needle not in output:
                    failures.append(f"{cid}: output missing {needle!r}")
            summary = f"{cid}: ok"
            if case["kind"] == "live":
                summary += f" (est ${est:.2f})"
                field = case.get("cost_json_field")
                if field:
                    match = re.search(rf'"{field}"\s*:\s*([0-9.eE+-]+)', output)
                    if match:
                        actual = float(match.group(1))
                        spent_actual += actual
                        actual_known += 1
                        summary += f" actual ${actual:.4f}"
                        if spent_actual > budget:
                            failures.append(f"{cid}: actual spend ${spent_actual:.2f} exceeds budget ${budget:.2f}")
            if case.get("expect_file"):
                produced = Path(case["expect_file"].replace("{tmp}", tmp))
                if not (produced.exists() and produced.stat().st_size > 0):
                    failures.append(f"{cid}: expected output file missing/empty: {produced.name}")
            summaries.append(summary)
    if failures:
        return {"status": "FAIL", "detail": failures[0], "log": "\n".join(log_lines + failures)}
    if ran:
        detail = "; ".join(summaries)
        if spend and spent_est:
            detail += f" | est ${spent_est:.2f}"
            detail += f", actual ${spent_actual:.4f}" if actual_known else ", actual unknown"
            detail += f" of ${budget:.2f} budget"
        if skip_reasons:
            detail += " | skipped: " + "; ".join(skip_reasons)
        return {"status": "PASS", "detail": detail, "log": "\n".join(log_lines)}
    detail = "; ".join(skip_reasons + summaries) or "nothing runnable"
    return {"status": "SKIP", "detail": detail, "log": "\n".join(log_lines + skip_reasons)}


CHECKERS = {"structural": check_structural, "hermetic": check_hermetic, "live": check_live, "trigger": check_trigger, "judge": check_judge, "paid": check_paid}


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
    evals = load_trigger_evals()
    print(f"\ntrigger evals: {len(evals)} skills, {sum(len(v['should']) + len(v['near_miss']) for v in evals.values())} prompts")
    print(f"judge cases: {len(load_judge_cases())}")
    proc_evals = load_procedure_evals()
    print(f"procedure evals: {len(proc_evals)} routers, {sum(len(p) for r in proc_evals.values() for p in r.get('should', {}).values())} prompts")
    paid = load_paid_cases()
    print(f"paid cases: {len(paid)} ({sum(1 for c in paid if c['kind'] == 'live')} live-spend, {sum(1 for c in paid if c['kind'] == 'dry_run')} dry-run)")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--skill", action="append", default=[], help="skill name (repeatable; default: all)")
    parser.add_argument("--tier", action="append", default=[], choices=TIERS, help="tier (repeatable; default: structural hermetic)")
    parser.add_argument("--timeout", type=int, default=600, help="per-command timeout seconds")
    parser.add_argument("--llm", action="store_true", help="use OpenRouter model for trigger routing and judge agent runs (SKILL_TEST_MODEL)")
    parser.add_argument("--hop2", action="store_true", help="trigger tier: procedure-level routing inside router skills (needs evals in tests/procedure_evals.json)")
    parser.add_argument("--spend", action="store_true", help="allow paid-tier live probes to spend money (refused without --budget-usd)")
    parser.add_argument("--budget-usd", type=float, default=0.0, help="total estimated-spend cap for paid live probes")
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
            raw = CHECKERS[tier](
                skill_dir,
                {
                    "timeout": args.timeout,
                    "llm": args.llm,
                    "hop2": args.hop2,
                    "model": llm_model(),
                    "spend": args.spend,
                    "budget": args.budget_usd,
                },
            )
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
