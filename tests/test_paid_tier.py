import unittest
from pathlib import Path

from scripts.test_skills import (
    ROOT,
    SKILLS_DIR,
    budget_allows,
    check_paid,
    installable_skills,
    load_paid_cases,
)


class PaidCasesTests(unittest.TestCase):
    def test_cases_reference_real_skills_and_files(self):
        skills = set(installable_skills())
        cases = load_paid_cases()
        self.assertTrue(cases)
        for case in cases:
            self.assertIn(case["skill"], skills, case["id"])
            self.assertIn(case["kind"], {"dry_run", "live", "unavailable"}, case["id"])
            if case["kind"] == "live":
                self.assertGreater(case["est_usd"], 0, case["id"])
            if case["kind"] == "unavailable":
                self.assertTrue(case.get("reason"), case["id"])
            for arg in case.get("argv", []):
                if arg.startswith(("skills/", "tests/")):
                    self.assertTrue((ROOT / arg).exists(), f"{case['id']}: {arg}")

    def test_budget_gate(self):
        self.assertFalse(budget_allows(0.0, 0.5, 0.0))
        self.assertFalse(budget_allows(0.0, 0.5, 0.4))
        self.assertTrue(budget_allows(0.0, 0.5, 0.5))
        self.assertTrue(budget_allows(0.5, 0.5, 1.0))
        self.assertFalse(budget_allows(0.6, 0.5, 1.0))


class PaidGateTests(unittest.TestCase):
    def _opts(self, **overrides):
        opts = {"timeout": 60, "llm": False, "model": "unused", "spend": False, "budget": 0.0}
        opts.update(overrides)
        return opts

    def test_live_case_refused_without_spend_flag(self):
        result = check_paid(SKILLS_DIR / "claude-code", self._opts())
        self.assertEqual(result["status"], "SKIP")
        self.assertIn("--spend", result["detail"])

    def test_live_case_refused_when_quote_exceeds_budget(self):
        result = check_paid(SKILLS_DIR / "claude-code", self._opts(spend=True, budget=0.1))
        self.assertEqual(result["status"], "SKIP")
        self.assertIn("refused", result["detail"])

    def test_unavailable_case_skips_with_reason(self):
        result = check_paid(SKILLS_DIR / "baoyu-infographic", self._opts())
        self.assertEqual(result["status"], "SKIP")
        self.assertIn("unavailable", result["detail"])


if __name__ == "__main__":
    unittest.main()
