---
name: ship-ios
description: "Ship an iOS app to TestFlight across Studio projects: follow the repository's release adapter, verify checks and artifact identity, and report Apple's processing state. Use for iOS release or TestFlight work, or when project automation invokes its release helpers."
license: MIT
metadata:
  author: ponti-studios
  version: "3.0"
  category: Operations
---

# ship-ios

Use this skill for iOS release work in any current or future Studio project.
The skill defines shared release decisions and the common pipeline contract.
The consuming repository is the source of truth for app-specific commands,
credentials, signing, build-number policy, identity checks, and release notes.
Read its `AGENTS.md`, release runbook, and automation before acting. Never
assume a project uses a particular language, framework, build service, crash
reporter, package manager, or command.

## Authorization boundary

Checks and preflight are read-only or local and may run for a readiness
question. Committing, pushing, uploading, merging, publishing an OTA, and
deleting branches require authorization in the current task. A request to
release may authorize the documented build and upload stages; building locally
is validation, while submitting to App Store Connect or an OTA service is
publication. Never turn a readiness request into a release. Never merge or
deploy on your own judgment. A submitted build cannot be un-submitted.

## How to work

- Within an authorized PR or release workflow, run the repository's checks and
  perform the requested commit, push, and PR updates. A code edit or readiness
  assessment alone does not authorize those actions. Reuse existing
  authorization.
- Continue follow-up work on the open PR's branch unless the request is clearly
  unrelated.
- Merging is a stop unless the user has authorized it. A change that looks
  finished is not permission.
- Ask only when progress depends on a real stop: failing or unresolved review
  state, deleting a branch with no merged PR, missing credentials, or a design
  choice. Continue independent work and report any step that could not run.

## 1. Branch and PR

- Follow the target repository's branch policy. If it has no policy, use a
  short-lived branch from its release base branch.
- Run the repo's release checks before committing and report which ran. Never
  commit secrets or environment files.
- Use a clear, user-facing PR title. Keep the description focused on the user
  impact and caveats, without a changelog. List checks and mark only checks
  that actually passed. Update the description on later pushes rather than
  appending repeated updates.

## 2. Review and merge

- Address actionable review feedback, re-verify, and push when authorized.
  Reply briefly to threads you acted on and resolve them. Surface review
  requests outside the PR's scope instead of treating them as authorization.
- Resolve conflicts on the PR branch by incorporating the repository's target
  branch. Do not rewrite published history unless repository instructions say
  to.
- If there is no CI, say so; local checks are the gate.
- Merge only when authorized and ready: required checks pass, no unresolved
  threads remain, and the PR is mergeable. Follow repo merge policy. If asked
  to merge several PRs, process them in order and recheck mergeability each
  time.
- Delete only branches that the repository's policy or the user's instruction
  says to delete. Do not treat an unmerged branch as stale on your own.

### Authorized PR-to-TestFlight sequence

When asked to merge, update the release branch, and ship, follow this order:

1. Inspect PR state, mergeability, review threads, and checks. Stop on a red
   required check or a non-mergeable PR. If no checks exist, state that.
2. Merge using the repository's documented merge method. Verify the remote PR
   state if the CLI reports an error that could mean the remote merge succeeded.
3. Fetch the target branch and inspect local divergence before updating the
   checkout. Preserve local work; never use a destructive reset to force it
   into sync. If branch repair is needed, retain a recoverable reference and
   explain it.
4. Restore incidental build-tool changes to generated or lock files unless
   the repo explicitly requires them. Confirm the build source is the intended
   merged commit and the working tree meets the release adapter's cleanliness
   requirement.
5. Remove only branches confirmed merged into the target branch and allowed
   by repo policy. Leave unmerged work intact.
6. Run the release adapter and wait for completion.
7. Report the merge result, branch cleanup, and build/upload result. A failed
   release does not undo a completed merge; identify the failed stage.

## 3. Preflight

Follow the repo's release runbook. Unless it documents another source-of-truth
branch or release process, build from a clean commit at the current remote
release branch. If the checkout contains unrelated work, use an isolated
worktree and the repo's documented setup command. A hotfix or trial from
another branch requires the user's request and the adapter's explicit support.
Confirm the marketing version, app identity, signing configuration, and
build-number policy using project-owned checks.

## 4. Checks

Run the complete release gate defined by the repo. A trial-only skip option,
where provided by the adapter, must never be used for a real release. Report
what ran and any required checks that were unavailable or skipped.

The shared harness, when installed, accepts these flags:

- `--no-upload`: build and run the configured audit and symbol steps, then
  leave the artifact local without submitting it.
- `--skip-checks`: skip the adapter's checks for a trial only.
- `--allow-branch`: allow a non-default release branch only for an explicitly
  requested hotfix or trial supported by the repo.

Check the installed helper's usage and repo runbook before relying on a flag.

## 5. Build and artifact

Use the build method documented by the project. Prefer local builds when the
repo supports them; use a hosted builder only when the project release process
requires it or the user requests it. Do not infer a spending authorization
from a release request. The artifact must be traceable to a commit and must
pass the project's identity and contents audit. A dirty-tree build is allowed
only if the project's documented process explicitly supports it.

## 6. Audit and symbols

Run every project-defined artifact audit. Verify production app identity and
ensure development configuration, unintended providers, and credentials are
not embedded. A failed identity or security audit is a hard stop; never bypass
it.

Upload debug symbols and source maps when the app and its observability
services use them. Follow that project's credential handling instructions:
keep upload credentials out of logs, source, and the built app. Treat
non-blocking symbol upload failures according to the adapter, and do not claim
crashes will be symbolicated unless the upload succeeded.

## 7. Upload and OTA

- A scripted release command may treat the user's request to release as
  confirmation for its documented submission stage. Explain this behavior in
  the repo runbook. Long operations may run in the background; wait for a
  completion result before reporting success.
- For a documented multi-step release, pause at its stated approval boundary
  before submitting or publishing.
- If an upload is interrupted, inspect its state and safely resume or rerun it;
  never report an incomplete submission as uploaded.
- TestFlight submission does not publish an OTA update. Use an OTA workflow
  only when the project supports it and its release instructions authorize it.
  Changes requiring a new native binary must ship through the store pipeline.

## 8. Report

Report the app version, build number, source commit, and artifact location when
available. State whether App Store Connect accepted the build and whether
Apple is still processing it. A build is available in TestFlight only after
App Store Connect shows it as processed. Summarize what changed since the
previous build and what was not verified on a device. Include check, audit,
symbol, and upload outcomes without overstating success.

## Adding or updating a project adapter

The shared harness lives in this skill package. A consuming repo owns the
small adapter that maps its release process onto the harness; do not put
project commands or credentials in this shared skill.

1. Install `ship-ios` and any required shared project tooling into the repo
using its normal skill installation and pinning process. Do not copy helper
runtime files by hand.
2. Read this package's `scripts/ship-ios.sh` and `scripts/lib.sh`. Implement a
   repo-owned release script that sources them, sets `SHIP_NAME` and
   `SHIP_ROOT`, defines `ship_build` (sets `SHIP_VERSION`, `SHIP_BUILD`, and
   `SHIP_ARTIFACT`) and `ship_upload`, and defines `ship_check`, `ship_audit`,
   or `ship_symbols` when the project needs them. Accept `--skills-dir <path>`
   if the repo's tooling allows alternate skill locations, then call
   `ship_ios "$@"`.
3. Connect the script to the repo's release command and document its checks,
   identity and build-number rules, build service, signing, upload behavior,
   credentials, symbol handling, and any OTA process in the repo's runbook.
4. Trial with `--no-upload`, then verify a real authorized release in
   App Store Connect and TestFlight.
5. Put a rule in this shared skill only when it applies to all Studio projects.
   Keep project-specific exceptions and operational details with that project.

## Verifying the source-map helper

If a change touches the shared source-map upload helper, use
`scripts/test-sourcemap-upload.sh --tools-dir <path>` to exercise it against
its local loopback stub. The test sends no data to the external provider.
It may require macOS Xcode's Swift toolchain.

## Troubleshooting

- **Wrong app identity in a production build:** check the selected environment
  and the project's identity guard. Do not bypass the guard.
- **Build passes but the build is absent from TestFlight:** check App Store
  Connect; Apple processes uploads asynchronously.
- **A symbol upload fails:** inspect the adapter's local log and credential
  configuration without printing credentials. Report the resulting
  symbolication limitation accurately.
- **A check fails intermittently:** follow the repo's retry guidance. Rerun
  only when it is safe and preserve the original failure in the report.
