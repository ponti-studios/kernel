# Slop Cleanup

Use this skill to clean AI-generated code slop without drifting scope or changing intended behavior. This is the bounded cleanup workflow for code that works but feels bloated, repetitive, weakly tested, or over-abstracted.

## Two tiers — pick by scope

**Quick tier (branch-diff pass).** Scope is this branch's diff only and the slop is style-level. No plan, no test-locking ceremony; report in 1–3 sentences. Escalate to the full tier below the moment the pass needs a plan, regression tests, or reaches beyond the diff.

What to remove in the quick tier:

- Extra comments that a human wouldn't add or are inconsistent with the rest of the file
- Extra defensive checks or try/catch blocks that are abnormal for that area of the codebase (especially if called by trusted/validated codepaths)
- Casts to `any` to get around type issues
- Inline imports in Python (move to top of file with other imports)
- Any other style that is inconsistent with the file

Quick-tier process:

1. Get the diff against main: `git diff main...HEAD`
2. Review each changed file for slop patterns
3. Remove identified slop while preserving legitimate changes
4. Report a 1–3 sentence summary of what was changed


### Diff-scoped simplify pass (four angles, risk tiers)

For a small, style-level diff, the quick tier above gains a structured
review pass. Run the four angles yourself, sequentially, in this context —
the same search standards, no delegation overhead. Fan out to four parallel
reviewer subagents (complete diff + repo path to each) only when the diff is
roughly >1000 changed lines, spans several subsystems, or the user asked for
parallel reviewers; if delegation is unavailable, fall back inline — never
skip angles to save the fan-out.

The four angles:

- **Reuse** — new code duplicating a utility, helper, constant or pattern
  that already exists in the codebase (search before flagging).
- **Quality** — redundant/derived state, parameter sprawl, copy-paste with
  variation, leaky abstractions, stringly-typed code where a registry exists,
  nested conditionals (flatten with guard clauses), AI-slop patterns.
- **Efficiency** — redundant work, N+1 patterns, missed concurrency,
  hot-path bloat, TOCTOU pre-checks, unbounded growth/leaks, silent failures
  (empty catches hide bugs; log before swallowing).
- **Altitude** — band-aids layered on shared infrastructure (special-case
  branches, magic-value escape hatches, wrappers that avoid the real fix).
  Name the mechanism being dodged and the deeper fix; honestly flag when the
  deep fix deserves its own task. `git blame` first (Chesterton's Fence):
  what looks like a band-aid is sometimes a deliberate boundary.

Each finding carries its concrete cost (what's duplicated/wasted/harder to
maintain — a finding that can't articulate cost is probably a nit) and a risk
tier: **SAFE** (proven behavior-neutral: unused imports, dead comments,
pass-through wrappers — auto-apply), **CAREFUL** (semantic-preserving:
renames, flattening, extraction — apply with test verification), **RISKY**
(may change behavior or break contracts: N+1 restructuring, public API
changes — flag for human review, do not auto-apply). Skip nits and
style-only churn.

Aggregate: dedupe overlapping findings, drop false positives silently, and
resolve conflicts in the order **correctness > user focus > readability/
reuse > micro-perf**. Apply SAFE first, then CAREFUL one file at a time
(running tests after each), and present RISKY findings for a human decision.
Verify with targeted tests and the repo linter/typecheck; revert any fix
that breaks a test and report it. Say in the summary whether the pass was
inline or fanned out.

**Full tier.** Everything below (When to Use, Execution Posture, Workflow) is the full tier: plan first, lock behavior with tests, delete-first passes, evidence-dense report, optional `--review` writer/reviewer separation.

## When to Use

Use this skill when:

- the user explicitly says `deslop`, `anti-slop`, or `AI slop`
- the request is to clean up or refactor code that feels noisy, repetitive, or overly abstract
- follow-up implementation left duplicate logic, dead code, wrapper layers, boundary leaks, or weak regression coverage
- the user wants a reviewer-only anti-slop pass via `--review`
- the goal is simplification and cleanup, not new feature delivery

## When Not to Use

Do not use this skill when:

- the task is mainly a new feature build or product change
- the user wants a broad redesign instead of an incremental cleanup pass
- the request is a generic refactor with no simplification or anti-slop intent
- behavior is too unclear to protect with tests or a concrete verification plan

## Execution Posture

- Preserve behavior unless the user explicitly asks for behavior changes.
- Lock behavior with focused regression tests first whenever practical.
- Write a cleanup plan before editing code.
- Prefer deletion over addition.
- Reuse existing utilities and patterns before introducing new ones.
- Avoid new dependencies unless the user explicitly requests them.
- Keep diffs small, reversible, and smell-focused.
- Stay concise and evidence-dense: inspect, edit, verify, and report.
- Treat new user instructions as local scope updates without dropping earlier non-conflicting constraints.

## Review Mode (`--review`)

`--review` is a reviewer-only pass after cleanup work is drafted. It exists to preserve explicit writer/reviewer separation for anti-slop work.

- **Writer pass**: make the cleanup changes with behavior locked by tests.
- **Reviewer pass**: inspect the cleanup plan, changed files, and verification evidence.
- The same pass must not both write and self-approve high-impact cleanup without a separate review step.

In review mode:

1. Do **not** start by editing files.
2. Review the cleanup plan, changed files, and regression coverage.
3. Check specifically for:
   - leftover dead code or unused exports
   - duplicate logic that should have been consolidated
   - needless wrappers or abstractions that still blur boundaries
   - missing tests or weak verification for preserved behavior
   - cleanup that appears to have changed behavior without intent
4. Produce a reviewer verdict with required follow-ups.
5. Hand needed changes back to a separate writer pass instead of fixing and approving in one step.

## Workflow

1. **Protect current behavior first**
   - Identify what must stay the same.
   - Add or run the narrowest regression tests needed before editing.
   - If tests cannot come first, record the verification plan explicitly before touching code.

2. **Write a cleanup plan before code**
   - Bound the pass to the requested files or feature area.
   - List the concrete smells to remove.
   - Order the work from safest deletion to riskier consolidation.

3. **Classify the slop before editing**
   - **Duplication** — repeated logic, copy-paste branches, redundant helpers
   - **Dead code** — unused code, unreachable branches, stale flags, debug leftovers
   - **Needless abstraction** — pass-through wrappers, speculative indirection, single-use helper layers
   - **Boundary violations** — hidden coupling, misplaced responsibilities, wrong-layer imports or side effects
   - **Missing tests** — behavior not locked, weak regression coverage, edge-case gaps

4. **Run one smell-focused pass at a time**
   - **Pass 1: Dead code deletion**
   - **Pass 2: Duplicate removal**
   - **Pass 3: Naming and error-handling cleanup**
   - **Pass 4: Test reinforcement**
   - Re-run targeted verification after each pass.
   - Do not bundle unrelated refactors into the same edit set.

5. **Run the quality gates**
   - Keep regression tests green.
   - Run the relevant lint, typecheck, and unit/integration tests for the touched area.
   - Run existing static or security checks when available.
   - If a gate fails, fix the issue or back out the risky cleanup instead of forcing it through.

6. **Close with an evidence-dense report**
   Always report:
   - **Changed files**
   - **Simplifications**
   - **Behavior lock / verification run**
   - **Remaining risks**

## Good Fits

**Good:** `deslop this module: too many wrappers, duplicate helpers, and dead code`

**Good:** `cleanup the AI slop in src/auth and tighten boundaries without changing behavior`

**Bad:** `refactor auth to support SSO`

**Bad:** `clean up formatting`
