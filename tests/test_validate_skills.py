import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from scripts.validate_skills import (
    code_path_errors,
    frontmatter,
    frontmatter_contract,
    local_link_errors,
)


class FrontmatterContractTests(unittest.TestCase):
    def test_frontmatter_parser_reads_top_level_values_only(self):
        content = """---
name: example-skill
description: Build an example skill.
metadata:
  version: internal metadata value
---
Instructions.
"""
        with TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "SKILL.md"
            path.write_text(content, encoding="utf-8")

            values, errors = frontmatter(path)

        self.assertEqual(errors, [])
        self.assertEqual(values["name"], "example-skill")
        self.assertEqual(values["description"], "Build an example skill.")

    def test_accepts_any_top_level_fields(self):
        errors = frontmatter_contract(
            {
                "name": "example-skill",
                "description": "Build an example skill.",
                "version": "1.0.0",
                "author": "Example Author",
                "platforms": ["macos"],
                "disable-model-invocation": True,
            }
        )

        self.assertEqual(errors, [])

    def test_rejects_missing_name_and_description(self):
        errors = frontmatter_contract({"license": "MIT"})

        self.assertIn("missing frontmatter key 'name'", errors)
        self.assertIn("'description' must be a non-empty string", errors)

    def test_rejects_bad_name(self):
        errors = frontmatter_contract(
            {"name": "Bad_Name", "description": "Has a description."}
        )

        self.assertIn(
            "'name' must be 1-64 lowercase letters, numbers, or hyphens", errors
        )

    def test_description_limit(self):
        self.assertEqual(frontmatter_contract({'name': 'example', 'description': 'x' * 1024}), [])
        self.assertIn("'description' must be at most 1024 characters",
                      frontmatter_contract({'name': 'example', 'description': 'x' * 1025}))

    def test_rejects_unclosed_frontmatter(self):
        content = """---
name: example-skill
description: Never closed.
"""
        with TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "SKILL.md"
            path.write_text(content, encoding="utf-8")

            _, errors = frontmatter(path)

        self.assertEqual(errors, ["missing frontmatter closer"])


class PackageLinkTests(unittest.TestCase):
    def test_link_cannot_rely_on_sibling_package(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            package = root / 'skills/example'
            sibling = root / 'skills/other'
            package.mkdir(parents=True)
            sibling.mkdir()
            (sibling / 'reference.md').write_text('Exists only in another install.')
            entry = package / 'SKILL.md'
            entry.write_text('[Dependency](../other/reference.md)')
            with patch('scripts.validate_skills.ROOT', root), patch('scripts.validate_skills.SKILLS_DIR', root / 'skills'):
                errors = local_link_errors(entry)
            self.assertTrue(any('outside its installed package' in e for e in errors))

    def test_internal_reference_resolves(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            package = root / 'skills/example'
            (package / 'references').mkdir(parents=True)
            (package / 'references/guide.md').write_text('Bundled expertise.')
            entry = package / 'SKILL.md'
            entry.write_text('[Guide](references/guide.md)')
            with patch('scripts.validate_skills.ROOT', root), patch('scripts.validate_skills.SKILLS_DIR', root / 'skills'):
                self.assertEqual(local_link_errors(entry), [])


if __name__ == "__main__":
    unittest.main()


class AuthoredFilesTests(unittest.TestCase):
    def test_leaves_out_installed_dependency_folders(self):
        from scripts.validate_skills import authored_files

        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "scripts" / "node_modules" / "dep").mkdir(parents=True)
            (root / "scripts" / "node_modules" / "dep" / "README.md").write_text("[gone](docs/x.md)")
            (root / "SKILL.md").write_text("entry")
            (root / "scripts" / "tool.ts").write_text("code")
            kept = sorted(path.relative_to(root).as_posix() for path in authored_files(root))
            self.assertEqual(kept, ["SKILL.md", "scripts", "scripts/tool.ts"])


class CodePathTests(unittest.TestCase):
    def _package(self, root: Path) -> Path:
        package = root / 'skills/example'
        (package / 'scripts').mkdir(parents=True)
        (package / 'scripts/ok.py').write_text('pass\n')
        (root / 'scripts').mkdir(parents=True)
        (root / 'scripts/validate_skills.py').write_text('# kernel tooling\n')
        return package

    def test_missing_backtick_script_is_flagged(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            package = self._package(root)
            entry = package / 'SKILL.md'
            entry.write_text('Run `scripts/nope.py` now.')
            with patch('scripts.validate_skills.ROOT', root), patch('scripts.validate_skills.SKILLS_DIR', root / 'skills'):
                errors = code_path_errors(entry)
            self.assertTrue(any('references missing resource: scripts/nope.py' in e for e in errors), errors)

    def test_existing_and_skill_dir_paths_resolve(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            package = self._package(root)
            entry = package / 'SKILL.md'
            entry.write_text('Run `scripts/ok.py`, or `SKILL_DIR/scripts/ok.py`.')
            with patch('scripts.validate_skills.ROOT', root), patch('scripts.validate_skills.SKILLS_DIR', root / 'skills'):
                self.assertEqual(code_path_errors(entry), [])

    def test_kernel_root_script_reference_is_allowed(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            package = self._package(root)
            entry = package / 'SKILL.md'
            entry.write_text('Maintenance uses `scripts/validate_skills.py`.')
            with patch('scripts.validate_skills.ROOT', root), patch('scripts.validate_skills.SKILLS_DIR', root / 'skills'):
                self.assertEqual(code_path_errors(entry), [])

    def test_external_and_placeholder_paths_are_ignored(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            package = self._package(root)
            entry = package / 'SKILL.md'
            entry.write_text(
                'In a Hermes checkout `apps/desktop/scripts/eval.mjs` exists; '
                'here a template is `scripts/<name>.py` and output lands in `RELEASE_ID/assets`.\n'
            )
            with patch('scripts.validate_skills.ROOT', root), patch('scripts.validate_skills.SKILLS_DIR', root / 'skills'):
                self.assertEqual(code_path_errors(entry), [])

    def test_procedure_relative_script_resolves(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            package = self._package(root)
            proc_scripts = package / 'references/proc/scripts'
            proc_scripts.mkdir(parents=True)
            (proc_scripts / 'tool.sh').write_text('#!/usr/bin/env bash\n')
            workflow = package / 'references/proc/WORKFLOW.md'
            workflow.write_text('Run `scripts/tool.sh` first.')
            with patch('scripts.validate_skills.ROOT', root), patch('scripts.validate_skills.SKILLS_DIR', root / 'skills'):
                self.assertEqual(code_path_errors(workflow), [])

    def test_authored_files_excludes_venv(self):
        from scripts.validate_skills import authored_files

        with TemporaryDirectory() as temp:
            root = Path(temp)
            (root / '.venv/lib').mkdir(parents=True)
            (root / '.venv/lib/x.py').write_text('x = 1\n')
            (root / 'SKILL.md').write_text('entry')
            kept = sorted(path.relative_to(root).as_posix() for path in authored_files(root))
            self.assertEqual(kept, ['SKILL.md'])


class RelatedSkillsTests(unittest.TestCase):
    def test_related_skill_names_parses_inline_and_block_lists(self):
        from scripts.validate_skills import related_skill_names

        text = '''---
name: example
description: Example.
related_skills: [alpha, beta]
metadata:
  hermes:
    related_skills:
      - gamma
      - delta
---
Body.
'''
        self.assertEqual(related_skill_names(text), ['alpha', 'beta', 'gamma', 'delta'])

    def test_unknown_related_skill_is_flagged_by_main(self):
        import json

        from scripts.validate_skills import main

        with TemporaryDirectory() as temp:
            root = Path(temp)
            package = root / 'skills/example'
            package.mkdir(parents=True)
            (package / 'SKILL.md').write_text(
                '---\nname: example\ndescription: Example.\nrelated_skills: [ghost-skill]\n---\nBody.\n'
            )
            (root / 'skills.sh.json').write_text(
                json.dumps({'groupings': [{'title': 't', 'description': 'd', 'skills': ['example']}]})
            )
            (root / 'docs').mkdir()
            (root / 'docs/refactor-map.json').write_text('{}')
            with patch('scripts.validate_skills.ROOT', root), patch(
                'scripts.validate_skills.SKILLS_DIR', root / 'skills'
            ), patch('scripts.validate_skills.MANIFEST', root / 'skills.sh.json'):
                self.assertEqual(main([]), 1)
