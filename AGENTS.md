# Working on Kernel

Kernel is the canonical source of the skills installed from ponti-studios/kernel.
The catalog is flat: every skill is a top-level package under `skills/<name>/`
with its `SKILL.md` at the root — there are no domain routers. Consumers pull
updates explicitly.

## Authoring

A new skill is a new top-level directory `skills/<name>/SKILL.md` with a short,
selection-grade frontmatter description (≤1024 chars). Keep detailed schemas,
examples and resources beside it under `references/`, `scripts/`, `templates/`
or `assets/`. Do not add nested SKILL.md files or symlinks: they create extra
discovery entries or unsafe packages. Add the name to `skills.sh.json` (the
validator enforces catalog parity) and record any rename in
`docs/refactor-map.json`.

All writing belongs to the writing skills (`write-docs`, `essay`, `copy`,
`phrase-audit`, `workshop-design`), including documentation, scripts, social
derivatives, podcast copy and written scenes. The studio production skills own
non-writing production and operations and run through the `studio` CLI.
Production consumes approved writing; text revisions return to the writing skills.

Keep domain expertise and demonstrated failure modes. Remove generic advice,
duplicated rules, stale machine paths and historical anecdotes without an active
consequence. Current user instructions and target repository rules precede
Kernel defaults. A workflow does not grant new authorization for external actions.

## Runtime

Maintain shared generation code in runtime/ — it is the only copy. runtime/
is the installable `studio` CLI package (`package.json` `bin`); the
image/video/podcast pipelines and the universe compiler live there
(`scripts/image/`, `scripts/video/`, `scripts/podcast/`,
`scripts/lib/universe/`). Skills are thin wrappers that invoke `studio ...`
commands; they carry no generation code and no bundled runtime copies.

## Validation

After a change, run the checks relevant to it. Before publication:

```sh
python3 scripts/validate_skills.py
python3 -m unittest discover -s tests
python3 scripts/check_runtime_entrypoints.py
```

The structure validator checks catalog parity, names, metadata limits, links,
nested entrypoints and symlinks. The runtime entrypoint check exercises the
runtime tests, the studio CLI preflight, and the pipeline loaders in this
repo, with an empty HOME and mocked providers rather
than paid generation.
These checks do not replace review of instruction quality or intended routing.

Keep README, skills.sh.json and docs/refactor-map.json consistent with moves.
Runtime changes trigger CI checks as well as skill changes.

## Publication and consumers

Changes to main are the published source. Validate first. Commit and push only
within the user's authorization; preserve unrelated working changes. Follow the
repository's direct-main convention when publishing an authorized change.

Install through npx skills, using only the packages each consumer needs. Review
installed-only modifications before replacing an install. Catalog renames are
breaking changes: install replacements explicitly and remove obsolete names
through the installer so agent links and source records are reconciled.

Project release automation can keep ship-ios and studio-dev pinned separately.
Resolve installed helpers from the consuming repository or explicit paths;
never require a particular Kernel checkout location.
