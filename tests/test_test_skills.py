import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from scripts.test_skills import (
    LIVE_PROBES,
    SUITES,
    installable_skills,
    merge_results,
    render_status,
    structural_errors,
    syntax_errors,
)


class RegistryTests(unittest.TestCase):
    def test_suites_reference_real_skills(self):
        for skill in SUITES:
            self.assertIn(skill, installable_skills())

    def test_in_repo_suite_cwds_exist(self):
        root = Path(__file__).resolve().parents[1]
        for suites in SUITES.values():
            for suite in suites:
                if suite["cwd"].is_relative_to(root):
                    self.assertTrue(suite["cwd"].is_dir(), suite["cwd"])

    def test_live_probes_reference_real_skills(self):
        for skill in LIVE_PROBES:
            self.assertIn(skill, installable_skills())


class SyntaxTests(unittest.TestCase):
    def test_flags_bad_python_and_shell_but_not_good_python(self):
        with TemporaryDirectory() as temp:
            scripts = Path(temp) / "scripts"
            scripts.mkdir()
            (scripts / "good.py").write_text("x = 1\n")
            (scripts / "bad.py").write_text("def broken(:\n")
            (scripts / "bad.sh").write_text("if then\n")
            errors, checked, _ = syntax_errors(Path(temp))
        self.assertGreaterEqual(checked, 3)
        self.assertEqual(len(errors), 2, errors)
        self.assertTrue(any("bad.py" in e for e in errors))
        self.assertTrue(any("bad.sh" in e for e in errors))


class StructuralRunnerTests(unittest.TestCase):
    def test_minimal_valid_skill_passes(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            package = root / "skills/example"
            package.mkdir(parents=True)
            (package / "SKILL.md").write_text(
                "---\nname: example\ndescription: An example skill.\n---\nInstructions.\n"
            )
            with patch("scripts.validate_skills.ROOT", root), patch(
                "scripts.validate_skills.SKILLS_DIR", root / "skills"
            ):
                self.assertEqual(structural_errors(package), [])

    def test_missing_backtick_path_fails_structural(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            package = root / "skills/example"
            package.mkdir(parents=True)
            (package / "SKILL.md").write_text(
                "---\nname: example\ndescription: An example skill.\n---\nRun `scripts/gone.py`.\n"
            )
            with patch("scripts.validate_skills.ROOT", root), patch(
                "scripts.validate_skills.SKILLS_DIR", root / "skills"
            ):
                errors = structural_errors(package)
            self.assertTrue(any("scripts/gone.py" in e for e in errors), errors)


class MergeRenderTests(unittest.TestCase):
    def test_merge_preserves_unrun_tiers(self):
        existing = {"skills": {"pdf": {"live": {"status": "PASS", "detail": "x", "seconds": 1}}}}
        updates = {"pdf": {"structural": {"status": "PASS", "detail": "y", "seconds": 0}}}
        merged = merge_results(existing, updates, "2026-01-01T00:00:00+00:00")
        self.assertEqual(merged["skills"]["pdf"]["live"]["status"], "PASS")
        self.assertEqual(merged["skills"]["pdf"]["structural"]["ran_at"], "2026-01-01T00:00:00+00:00")

    def test_render_status_table_and_preserved_notes(self):
        results = {
            "generated_at": "2026-01-01T00:00:00+00:00",
            "skills": {"pdf": {"structural": {"status": "PASS"}, "hermetic": {"status": "PASS"}}},
        }
        with TemporaryDirectory() as temp:
            status = Path(temp) / "skill-test-status.md"
            status.write_text("# old\n\n- [x] pdf\n  - [x] manual sub-check that mattered\n")
            with patch("scripts.test_skills.STATUS_PATH", status):
                text = render_status(results)
        self.assertIn("| pdf | PASS | — | PASS |", text)
        self.assertIn("manual sub-check that mattered", text)


if __name__ == "__main__":
    unittest.main()
