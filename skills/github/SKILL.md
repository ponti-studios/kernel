---
name: github
description: "Work GitHub end to end via the gh CLI (REST fallback): authentication, issues, the PR lifecycle (branch, commits, open, watch CI, merge), carrying an issue to a verified PR, reviewing other people's PRs with inline comments and formal verdicts, triaging incoming review comments (verify each claim, reply on the original thread, resolve only addressed threads, REST vs GraphQL ID handling), repo management, releases, and CI troubleshooting. Commit discipline included: explicit staging (never blanket add), staged diff must match the message, Conventional Commits format, validation before committing, and push/history-rewrite only within authorisation — every remote-state claim backed by a fresh gh read."
version: 2.0.0
author: Ben Barclay (benbarclay), Hermes Agent
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [github, gh, git, pull-requests, issues, code-review, repos, auth, ci]
    category: software-development
    related_skills: [kernel-audit-review]
---

# GitHub

Work GitHub end to end with the `gh` CLI (REST fallback where noted): auth,
issues, the PR lifecycle, issue-to-PR delivery, code review, and repo
management. This skill consolidates six former skills; each workflow lives
complete in its reference file — ALWAYS read the matching reference before
starting that workflow, the body below only routes.

## Routing

| Task                                                                             | Read first                      |
| -------------------------------------------------------------------------------- | ------------------------------- |
| Auth broken / new machine / token or SSH setup / gh login                        | `references/auth.md`            |
| Create, triage, label, assign, close issues; move issues between repos           | `references/issues.md`          |
| Branch, commit, open PR, watch CI, merge                                         | `references/pr-workflow.md`     |
| Carry an ISSUE to a verified PR (full delivery loop)                             | `references/issue-to-pr.md`     |
| Review someone's PR: diffs, inline comments, verdict                             | `references/code-review.md`     |
| Address review feedback on your PR: verify, reply, resolve threads              | `references/pr-comment-triage.md` |
| Commit discipline: staging, message format, validate-before-commit, pushing     | `references/commit-discipline.md` |
| Clone/create/fork repos, remotes, releases, consolidate repos, change visibility | `references/repo-management.md` |

Supporting assets: `scripts/gh-env.sh` + `scripts/git-credential-token.py`
(auth helpers), `templates/` (PR bodies, bug report, feature request),
`references/ci-troubleshooting.md`, `references/conventional-commits.md`,
`references/github-api-cheatsheet.md`, `references/review-output-template.md`.

## Core discipline (applies to every workflow)

- Preflight once per session: `gh auth status` — if it fails, go to
  `references/auth.md` before anything else.
- Prefer `gh` over raw REST; drop to `gh api` only for endpoints the
  porcelain lacks (the cheatsheet lists them).
- Never report CI green without checking `gh pr checks` yourself; never
  claim merged without verifying `state,mergedAt`.
- Read full context before writing: `gh issue view --comments` /
  `gh pr view --comments` — decisions live in threads, not titles.
- Sweep for duplicates before creating anything:
  `gh pr list --search` / `gh issue list --search`.

## Verification

- The workflow's own reference file defines done for that task.
- Cross-cutting: every claim about remote state (CI, merge, release,
  issue state) is backed by a fresh `gh` read, never memory.
- A push is claimed only with the three-way read-back agreeing on one SHA: the
  local branch's `git rev-parse`, `git ls-remote origin <branch>`, and the
  API's own head (`gh api repos/<o>/<r>/commits/<branch> --jq .sha`). A push
  command that printed a summary line is not evidence the branch moved, and
  "is it pushed to main?" deserves the read-back rather than a recollection.
