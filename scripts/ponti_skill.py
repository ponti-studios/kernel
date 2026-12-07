#!/usr/bin/env python3
"""ponti-skill: tools for working on Kernel skills.

  ponti-skill test <skill> "<prompt>" [--expect GLOB ...] [--require GLOB ...]

`test` runs one prompt against one skill in a throwaway sandbox, through an
agent harness (pi by default), then reports every file the run produced. A skill
that leaves files a production run would not leave (scratch folders, stray logs,
backups) fails the trial.

What the sandbox isolates, honestly:
  * the working directory is a fresh, empty folder, so nothing is picked up from
    a checkout and every file written there is the skill's own doing;
  * the ledger, usage logs and studio state are redirected into the sandbox, so
    the trial neither pollutes nor depends on the real ones;
  * the harness loads only the skill under test, with no project context files,
    MCP servers, extensions or session history.
It is not a filesystem or network jail: a harness with a shell can still write
elsewhere. Treat the report as evidence about the skill, not a security boundary.
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# Where each trial's state lands, so a run never touches the real ledger.
STATE_ENV = {
    "HOMINEM_HOME": "state/hominem",
    "STUDIO_LEDGER_ROOT": "state/studio",
    "OPENROUTER_IMAGE_USAGE_DIR": "state/usage",
    "STUDIO_USAGE_DIR": "state/studio-usage",
}


class TrialError(Exception):
    """A usage or setup problem, as opposed to a failed trial."""


def resolve_skill(spec: str, skills_dir: Path | None = None) -> Path:
    """A skill directory from a path, or from a name under the skills folder."""
    candidate = Path(spec).expanduser()
    if candidate.is_dir() and (candidate / "SKILL.md").is_file():
        return candidate.resolve()
    base = skills_dir or ROOT / "skills"
    named = base / spec
    if named.is_dir() and (named / "SKILL.md").is_file():
        return named.resolve()
    raise TrialError(f"no skill '{spec}': not a skill directory, and not found under {base}")


@dataclass
class Sandbox:
    root: Path
    work: Path
    env: dict[str, str]

    @property
    def log(self) -> Path:
        return self.root / "harness.log"


def make_sandbox(parent: Path | None = None) -> Sandbox:
    root = Path(tempfile.mkdtemp(prefix="ponti-skill-", dir=parent))
    work = root / "work"
    work.mkdir()
    env = {key: str(root / rel) for key, rel in STATE_ENV.items()}
    for value in env.values():
        Path(value).mkdir(parents=True, exist_ok=True)
    return Sandbox(root=root, work=work, env=env)


def pi_command(skill: Path, prompt: str, model: str | None = None) -> list[str]:
    """pi, non-interactive, loading only the skill under test."""
    argv = [
        "pi", "-p", "--no-session", "--no-context-files", "--no-mcp",
        "--no-extensions", "--no-skills", "--skill", str(skill),
    ]
    if model:
        argv += ["--model", model]
    return [*argv, "--", prompt]


def harness_command(skill: Path, prompt: str, model: str | None, custom: str | None) -> list[str]:
    """argv for the harness. A custom command reads $SKILL_DIR and $PROMPT."""
    if custom:
        return ["sh", "-c", custom]
    return pi_command(skill, prompt, model)


@dataclass
class RunResult:
    exit_code: int | None
    timed_out: bool
    seconds: float


def run_harness(argv: list[str], sandbox: Sandbox, extra_env: dict[str, str], timeout: float) -> RunResult:
    """Run the harness in the sandbox as its own process group; kill the group on timeout."""
    env = {**os.environ, **sandbox.env, **extra_env}
    started = time.monotonic()
    with open(sandbox.log, "wb") as log:
        child = subprocess.Popen(
            argv, cwd=sandbox.work, env=env, stdin=subprocess.DEVNULL,
            stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
        )
        timed_out = False
        try:
            child.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            timed_out = True
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            child.wait()
    return RunResult(None if timed_out else child.returncode, timed_out, time.monotonic() - started)


def manifest(directory: Path) -> list[dict]:
    """Every file under a directory, dotfiles included, as relative paths with sizes."""
    files = []
    for path in sorted(directory.rglob("*")):
        if path.is_file():
            files.append({"path": path.relative_to(directory).as_posix(), "bytes": path.stat().st_size})
    return files


def matches(path: str, patterns: list[str]) -> bool:
    name = path.rsplit("/", 1)[-1]
    return any(fnmatch.fnmatch(path, pat) or fnmatch.fnmatch(name, pat) for pat in patterns)


@dataclass
class Verdict:
    unexpected: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.unexpected and not self.missing


def evaluate(files: list[dict], expect: list[str], require: list[str]) -> Verdict:
    """
    --require patterns must each match a produced file.
    --expect (plus --require) lists what a production run may leave; with no
    --expect, nothing is judged unexpected and the report is informational.
    """
    paths = [f["path"] for f in files]
    verdict = Verdict()
    verdict.missing = [pat for pat in require if not any(matches(p, [pat]) for p in paths)]
    if expect:
        allowed = [*expect, *require]
        verdict.unexpected = [p for p in paths if not matches(p, allowed)]
    return verdict


def build_report(skill: Path, sandbox: Sandbox, result: RunResult, files: list[dict],
                 state_files: list[dict], verdict: Verdict) -> dict:
    return {
        "skill": skill.name,
        "sandbox": str(sandbox.root),
        "work_dir": str(sandbox.work),
        "harness_log": str(sandbox.log),
        "exit_code": result.exit_code,
        "timed_out": result.timed_out,
        "seconds": round(result.seconds, 1),
        "produced": files,
        "state_written": state_files,
        "unexpected": verdict.unexpected,
        "missing": verdict.missing,
        "passed": verdict.ok and not result.timed_out and result.exit_code == 0,
    }


def run_test(args: argparse.Namespace) -> int:
    skill = resolve_skill(args.skill, Path(args.skills_dir) if args.skills_dir else None)
    sandbox = make_sandbox(Path(args.sandbox_parent) if args.sandbox_parent else None)
    extra = {"SKILL_DIR": str(skill), "PROMPT": args.prompt}
    argv = harness_command(skill, args.prompt, args.model, args.harness_command)
    try:
        result = run_harness(argv, sandbox, extra, args.timeout_min * 60)
    except FileNotFoundError:
        shutil.rmtree(sandbox.root, ignore_errors=True)
        raise TrialError(f"harness not found: {argv[0]}. Install it, or pass --harness-command.")

    files = manifest(sandbox.work)
    state_files = manifest(sandbox.root / "state")
    verdict = evaluate(files, args.expect, args.require)
    report = build_report(skill, sandbox, result, files, state_files, verdict)

    if args.json:
        print(json.dumps(report, indent=2))
    else:
        print(render(report))
    if args.clean:
        shutil.rmtree(sandbox.root, ignore_errors=True)
    return 0 if report["passed"] else 1


def render(report: dict) -> str:
    lines = [
        f"{'PASS' if report['passed'] else 'FAIL'}  {report['skill']}  ({report['seconds']}s, exit {report['exit_code']})",
    ]
    if report["timed_out"]:
        lines.append("  the harness timed out and its process group was killed")
    lines.append(f"  produced {len(report['produced'])} file(s) in {report['work_dir']}")
    for item in report["produced"]:
        flag = "  ?? " if item["path"] in report["unexpected"] else "     "
        lines.append(f"{flag}{item['path']}  ({item['bytes']} bytes)")
    if report["unexpected"]:
        lines.append("  not expected in a production run: " + ", ".join(report["unexpected"]))
    if report["missing"]:
        lines.append("  required but not produced: " + ", ".join(report["missing"]))
    if report["state_written"]:
        lines.append(f"  state written (ledger, usage logs): {len(report['state_written'])} file(s)")
        for item in report["state_written"]:
            lines.append(f"     state/{item['path']}")
    lines.append(f"  harness transcript: {report['harness_log']}")
    return "\n".join(lines)


def parser() -> argparse.ArgumentParser:
    top = argparse.ArgumentParser(prog="ponti-skill", description="Tools for working on Kernel skills.")
    sub = top.add_subparsers(dest="command", required=True)
    test = sub.add_parser("test", help="run one prompt against a skill in a throwaway sandbox")
    test.add_argument("skill", help="skill name under skills/, or a skill directory")
    test.add_argument("prompt", help="what to ask the harness; name the skill the way a user would")
    test.add_argument("--expect", action="append", default=[], metavar="GLOB",
                      help="files a production run may leave (repeatable); anything else fails the trial")
    test.add_argument("--require", action="append", default=[], metavar="GLOB",
                      help="files that must exist afterwards (repeatable)")
    test.add_argument("--model", help="model for the harness, passed through as --model")
    test.add_argument("--timeout-min", type=float, default=30, help="kill the harness after this many minutes")
    test.add_argument("--harness-command", metavar="SHELL",
                      help="use another harness: a shell command reading $SKILL_DIR and $PROMPT (default: pi)")
    test.add_argument("--skills-dir", help="where skill names resolve (default: this checkout's skills/)")
    test.add_argument("--sandbox-parent", help="create the sandbox under this folder (default: system temp)")
    test.add_argument("--clean", action="store_true", help="delete the sandbox after reporting")
    test.add_argument("--json", action="store_true", help="print the report as JSON")
    test.set_defaults(func=run_test)
    return top


def main(argv: list[str] | None = None) -> int:
    args = parser().parse_args(argv)
    try:
        return args.func(args)
    except TrialError as error:
        print(f"ponti-skill: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
