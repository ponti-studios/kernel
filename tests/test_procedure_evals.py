import unittest

from scripts.test_skills import (
    SKILLS_DIR,
    check_procedure,
    lexical_procedure_ranking,
    load_procedure_evals,
    resolve_procedure_pick,
    router_index,
    router_procedures,
)


class ProcedureEvalsTests(unittest.TestCase):
    def test_evals_cover_every_indexed_procedure(self):
        evals = load_procedure_evals()
        self.assertEqual(
            set(evals),
            {
                "engineering-workflows",
                "apple-workflows",
                "design-workflows",
                "security-workflows",
                "studio-workflows",
                "writing-workflows",
            },
        )
        for router, entry in evals.items():
            procedures = router_procedures(router)
            self.assertTrue(procedures, router)
            self.assertEqual(set(entry["should"]), set(procedures), router)
            for leaf, prompts in entry["should"].items():
                self.assertGreaterEqual(len(prompts), 2, f"{router}/{leaf}")
                self.assertEqual(len(set(prompts)), len(prompts), f"{router}/{leaf}")
            for near in entry["near_miss"]:
                self.assertIn(near["procedure"], procedures, router)

    def test_security_index_is_the_hop2_granularity(self):
        # Modes nested inside kernel-audit-security are hop-3; the router
        # index publishes exactly five entries.
        self.assertEqual(
            set(router_procedures("security-workflows")),
            {
                "kernel-audit-security",
                "kernel-audit-integration-security",
                "security-guidance",
                "securability-engineering",
                "prd-securability-enhancement",
            },
        )

    def test_picker_resolves_titles_paths_and_leaf_names(self):
        self.assertEqual(
            resolve_procedure_pick("engineering-workflows", '{"procedure": "Better Auth integration"}'),
            "kernel-dev-auth",
        )
        self.assertEqual(
            resolve_procedure_pick("engineering-workflows", "references/kernel-dev-build/WORKFLOW.md"),
            "kernel-dev-build",
        )
        self.assertEqual(
            resolve_procedure_pick("writing-workflows", '{"procedure": "Corpus pipeline"}'),
            "corpus-pipeline",
        )
        self.assertEqual(
            resolve_procedure_pick("studio-workflows", "Image Transparent — image to transparent-background PNG"),
            "image-transparent",
        )
        self.assertEqual(resolve_procedure_pick("apple-workflows", "nothing fits here"), "NONE")

    def test_lexical_procedure_ranking_finds_swift_package(self):
        ranking = lexical_procedure_ranking("apple-workflows", "verify this Swift package builds on iOS too")
        self.assertIn("swift-package", ranking[:3])

    def test_non_router_skips(self):
        opts = {"timeout": 60, "llm": False, "hop2": True, "model": "unused", "spend": False, "budget": 0.0}
        result = check_procedure(SKILLS_DIR / "pdf", opts)
        self.assertEqual(result["status"], "SKIP")
        self.assertIn("not a router", result["detail"])


if __name__ == "__main__":
    unittest.main()
