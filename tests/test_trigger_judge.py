import json
import unittest
from pathlib import Path

from scripts.test_skills import (
    ROOT,
    installable_skills,
    judge_integrity_errors,
    lexical_ranking,
    load_judge_cases,
    load_trigger_evals,
    skill_corpus,
    tokenize,
    watchlist_hits,
)


class TriggerEvalsTests(unittest.TestCase):
    def test_every_skill_has_evals_with_valid_rivals(self):
        evals = load_trigger_evals()
        skills = set(installable_skills())
        self.assertEqual(set(evals), skills)
        for skill, entry in evals.items():
            self.assertGreaterEqual(len(entry["should"]), 2, skill)
            self.assertGreaterEqual(len(entry["near_miss"]), 2, skill)
            self.assertEqual(len(set(entry["should"])), len(entry["should"]), skill)
            for near in entry["near_miss"]:
                self.assertIn(near["skill"], skills, skill)
                self.assertNotEqual(near["skill"], skill)

    def test_lexical_ranking_finds_obvious_skills(self):
        corpus = skill_corpus()
        self.assertEqual(
            lexical_ranking("search arXiv papers by keyword and author", corpus)[0], "arxiv"
        )
        self.assertEqual(
            lexical_ranking("humanize this AI sounding draft text", corpus)[0], "humanizer"
        )

    def test_tokenize_stems_plurals(self):
        tokens = tokenize("CSVs and files and notes")
        self.assertIn("csv", tokens)
        self.assertIn("file", tokens)
        self.assertIn("note", tokens)


class JudgeFixtureTests(unittest.TestCase):
    def test_cases_reference_real_skills_and_files(self):
        skills = set(installable_skills())
        for case in load_judge_cases():
            self.assertIn(case["skill"], skills, case["id"])
            self.assertTrue((ROOT / case["skill_file"]).is_file(), case["id"])

    def test_fixture_integrity_holds(self):
        for case in load_judge_cases():
            self.assertEqual(judge_integrity_errors(case), [], case["id"])

    def test_watchlist_distinguishes_slop_from_clean(self):
        slop = "Let's dive in and delve into this seamless tapestry — a true game-changer!"
        clean = "We shipped the fix Tuesday. It cut p95 latency from 900ms to 300ms."
        self.assertGreaterEqual(watchlist_hits(slop), 4)
        self.assertEqual(watchlist_hits(clean), 0)

    def test_trigger_evals_json_is_the_committed_file(self):
        path = ROOT / "tests/trigger_evals.json"
        self.assertTrue(path.is_file())
        json.loads(path.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
