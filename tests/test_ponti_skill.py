import contextlib
import io
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from scripts import ponti_skill as ps

ROOT = Path(__file__).resolve().parents[1]


def make_skill(base: Path, name: str = "demo") -> Path:
    skill = base / name
    skill.mkdir(parents=True)
    (skill / "SKILL.md").write_text("---\nname: demo\ndescription: demo\n---\n", encoding="utf-8")
    return skill


def run_cli(*argv: str) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = ps.main(list(argv))
    return code, out.getvalue(), err.getvalue()


class ResolveSkillTests(unittest.TestCase):
    def test_resolves_a_directory_and_a_name(self):
        with TemporaryDirectory() as temp:
            skill = make_skill(Path(temp) / "skills")
            self.assertEqual(ps.resolve_skill(str(skill)), skill.resolve())
            self.assertEqual(ps.resolve_skill("demo", Path(temp) / "skills"), skill.resolve())

    def test_unknown_skill_is_a_trial_error(self):
        with TemporaryDirectory() as temp:
            with self.assertRaises(ps.TrialError):
                ps.resolve_skill("nope", Path(temp))


class CommandTests(unittest.TestCase):
    def test_pi_loads_only_the_skill_under_test(self):
        argv = ps.pi_command(Path("/s/demo"), "do it", "some-model")
        self.assertEqual(argv[0], "pi")
        for flag in ("-p", "--no-session", "--no-context-files", "--no-mcp", "--no-extensions", "--no-skills"):
            self.assertIn(flag, argv)
        self.assertEqual(argv[argv.index("--skill") + 1], "/s/demo")
        self.assertEqual(argv[argv.index("--model") + 1], "some-model")
        self.assertEqual(argv[-2:], ["--", "do it"])

    def test_custom_harness_runs_through_sh(self):
        argv = ps.harness_command(Path("/s/demo"), "p", None, "echo hi")
        self.assertEqual(argv, ["sh", "-c", "echo hi"])


class EvaluateTests(unittest.TestCase):
    files = [{"path": "a/01.jpg", "bytes": 1}, {"path": ".scratch/x.log", "bytes": 1}]

    def test_without_expect_nothing_is_unexpected(self):
        self.assertTrue(ps.evaluate(self.files, [], []).ok)

    def test_flags_files_outside_expect(self):
        verdict = ps.evaluate(self.files, ["*.jpg"], [])
        self.assertEqual(verdict.unexpected, [".scratch/x.log"])

    def test_require_must_match_and_is_also_allowed(self):
        self.assertEqual(ps.evaluate(self.files, [], ["*.pdf"]).missing, ["*.pdf"])
        verdict = ps.evaluate(self.files, ["*.log"], ["*.jpg"])
        self.assertTrue(verdict.ok)


class SandboxTests(unittest.TestCase):
    def test_sandbox_is_empty_and_redirects_state(self):
        with TemporaryDirectory() as temp:
            box = ps.make_sandbox(Path(temp))
            self.assertEqual(ps.manifest(box.work), [])
            for key in ps.STATE_ENV:
                self.assertTrue(box.env[key].startswith(str(box.root)))
                self.assertTrue(Path(box.env[key]).is_dir())

    def test_manifest_includes_dotfiles_and_nested_files(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "d").mkdir()
            (root / "d" / ".hidden").write_text("x")
            (root / "top.txt").write_text("yy")
            self.assertEqual(
                ps.manifest(root),
                [{"path": "d/.hidden", "bytes": 1}, {"path": "top.txt", "bytes": 2}],
            )


class RunTrialTests(unittest.TestCase):
    def trial(self, temp: str, command: str, *extra: str):
        skill = make_skill(Path(temp) / "skills")
        return run_cli(
            "test", str(skill), "go", "--harness-command", command,
            "--sandbox-parent", temp, "--json", *extra,
        )

    def test_clean_run_passes_and_reports_files(self):
        with TemporaryDirectory() as temp:
            code, out, _ = self.trial(temp, 'echo hi > out.txt', "--expect", "out.txt", "--require", "out.txt")
            report = json.loads(out)
            self.assertEqual(code, 0)
            self.assertEqual([f["path"] for f in report["produced"]], ["out.txt"])

    def test_stray_files_fail_the_trial(self):
        with TemporaryDirectory() as temp:
            code, out, _ = self.trial(temp, "echo a > out.txt; echo b > scratch.log", "--expect", "out.txt")
            self.assertEqual(code, 1)
            self.assertEqual(json.loads(out)["unexpected"], ["scratch.log"])

    def test_harness_gets_skill_dir_prompt_and_isolated_state(self):
        with TemporaryDirectory() as temp:
            command = 'echo "$PROMPT" > p.txt; test -d "$SKILL_DIR"; echo u > "$HOMINEM_HOME/u"'
            code, out, _ = self.trial(temp, command)
            report = json.loads(out)
            self.assertEqual(code, 0)
            self.assertEqual(Path(report["work_dir"], "p.txt").read_text().strip(), "go")
            self.assertEqual([f["path"] for f in report["state_written"]], ["hominem/u"])
            self.assertEqual([f["path"] for f in report["produced"]], ["p.txt"])

    def test_nonzero_exit_fails(self):
        with TemporaryDirectory() as temp:
            code, out, _ = self.trial(temp, "exit 3")
            self.assertEqual(code, 1)
            self.assertEqual(json.loads(out)["exit_code"], 3)

    def test_timeout_kills_the_whole_process_group(self):
        with TemporaryDirectory() as temp:
            marker = Path(temp) / "child-survived"
            command = f"(sleep 2; touch {marker}) & sleep 60"
            code, out, _ = self.trial(temp, command, "--timeout-min", "0.02")
            report = json.loads(out)
            self.assertEqual(code, 1)
            self.assertTrue(report["timed_out"])
            import time
            time.sleep(2.5)
            self.assertFalse(marker.exists())

    def test_unknown_skill_exits_2(self):
        code, _, err = run_cli("test", "no-such-skill-xyz", "go")
        self.assertEqual(code, 2)
        self.assertIn("no skill", err)

    def test_clean_removes_the_sandbox(self):
        with TemporaryDirectory() as temp:
            _, out, _ = self.trial(temp, "true", "--clean")
            self.assertFalse(Path(json.loads(out)["sandbox"]).exists())

    def test_launcher_runs_the_cli(self):
        result = subprocess.run(
            [str(ROOT / "bin" / "ponti-skill"), "test", "--help"],
            capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 0)
        self.assertIn("--harness-command", result.stdout)


if __name__ == "__main__":
    unittest.main()
