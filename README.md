# Kernel

Agent skills from Ponti Studios. 117 flat skills, one repo — each skill is a
single self-contained package that loads only when needed. There are no
router indirection layers: what you install is exactly the procedure you get.

**House policy: whole set, no slices.** Take the full set, or individual
skills below when that is all you need.

## Skills by area

- **Apple & Swift:** `ios-app`, `ios-swiftui-review`, `macos-app`,
  `macos-distribution`, `swift-package`, `swift-style`, plus the Apple app
  wrappers (`apple-notes`, `apple-reminders`, `imessage`, `findmy`).
- **Engineering:** the `kernel-dev-*` procedures (api, auth, build, database,
  docker, react, react-native, typescript), `kernel-audit-*`, `code-cleanup`,
  `github`, `delegate-coding-agents`, `test-driven-development`, `react-doctor`,
  `dependabot-batch`, `agent-knowledge-loops`, `agent-sdlc-audit`,
  `llm-structured-extraction`,
  `project-quality-gates`, `kernel-ops-ship`, and the standalone debugging/
  review/release procedures.
- **Design:** `kernel-design`, `animation`, `brand-asset-sourcing`,
  `web-designs`, `tailwind-cdn-static-page`, `claude-design`, `design-md`,
  `architecture-diagram`.
- **Security:** `kernel-audit-security`, `kernel-audit-integration-security`,
  `security-guidance`, `securability-engineering`,
  `prd-securability-enhancement`.
- **Writing:** `write-docs`, `essay`, `copy`, `phrase-audit`, `workshop-design`
  — documents, PRDs, essays, interface and marketing copy, workshops, corpus
  work. All writing lives in these skills.
- **Studio production:** `generate-image`, `generate-video`, `generate-podcast`,
  `universe`, `upscale-image`, `image-transparent`, `film-production`,
  `programmatic-video`, `project-operations` — thin wrappers over the
  installable `studio` CLI in `runtime/` (see below).
- **Computer:** `computer-workflows` (macOS cleanup just toolbox),
  `disk-space-recovery`, `file-organization`, `macos-complete-uninstall`.
- **Standing packages:** `ponti-principles` (engineering preferences),
  `ship-ios` (executable iOS release integration), `studio-dev` (executable
  repository setup and shared development conventions), and the project
  tools (notion, google-workspace, maps, research, office formats, …).

## Take it home

Everything:

```sh
npx skills add ponti-studios/kernel --all -g --yes
```

Just one skill:

```sh
npx skills add ponti-studios/kernel --skill essay -g --yes
```

Projects with their own release pipeline can pin the helper packages:

```sh
npx skills add ponti-studios/kernel --skill ship-ios --skill studio-dev --yes
```

Consumers update explicitly. This repository is the source — edit here, validate,
then install through the skill installer. Hand editing an installed copy causes
staleness.

## How it works

Each skill is flat: `SKILL.md` at its root, with any scripts and resources
beside it under `scripts/`, `references/`, `templates/` or `assets/`, paths
relative to its own folder. A skill never depends on personal files or a
particular machine layout, and never links into another skill's package —
cross-references name the other skill instead.

All writing lives in the writing skills (`write-docs`, `essay`, `copy`,
`phrase-audit`, `workshop-design`). Studio production consumes approved text
and sends text revisions back to them.

The `studio` CLI lives in `runtime/` — an installable package (`package.json`,
`bin`) and the only copy of the generation code. The studio production skills
are thin wrappers that invoke `studio ...` commands; media generation does
not live in the skills.

## Previous catalog

This is a breaking change from ten router packages to flat skills (itself a
break from 60 specialist skills). [The migration map](docs/refactor-map.json)
shows where every old router, procedure and merged skill went. Existing
installations require an explicit migration; an ordinary update of an old
name must not be assumed to install its replacement. Review installed-only
changes before removing old packages, install the replacements, then remove
old entries through the installer so agent links are handled too.

## House rules

See [AGENTS.md](AGENTS.md) for validation and publication rules.

## Local commit gate

Run `lefthook install` once in a checkout to install the pre-commit hook. It runs
`python3 scripts/validate_skills.py` and blocks commits when the skill structure,
links, or catalog are invalid.

Licensed under MIT; vendored material retains its attribution and license notes.
