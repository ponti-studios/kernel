# GitHub Packages gotchas — the 2026-11 ui/auth migration

Field notes from migrating `@ponti-studios/ui` (and later `auth`) from npmjs to
GitHub Packages across 4 repos. Each entry: symptom → root cause → fix. Ordered
roughly by how expensive they were to find.

## Registry behavior

### Auth required for every read, even public packages
- **Symptom**: `curl https://npm.pkg.github.com/@org/pkg` → 401 while the identical
  request to registry.npmjs.org → 200. CI installs of a *public* org package fail
  without a token.
- **Cause**: GitHub Packages authenticates all npm registry requests, public or not.
- **Fix**: every consumer needs a token; scope mapping + host auth in `.npmrc`.

### The `/-/` tarball path redirects to npmjs, scope stripped
- **Symptom**: `GET https://npm.pkg.github.com/@ponti-studios/ui/-/ui-3.0.1.tgz` →
  302 → `https://registry.npmjs.com/ui/-/ui-3.0.1.tgz` (unscoped name!) → 404.
  Happens for packages that exist on GH, even with a valid token.
- **Cause**: the `/-/` route isn't GitHub's real tarball path — the canonical one is
  `/download/<owner>/<pkg>/<version>/<hash>` (what the packument's
  `dist.tarball` advertises).
- **Fix**: make clients use the packument URL. For npm that's automatic; for pnpm
  see the lockfile entry below. When probing by hand, use the `/download/` URL.

### workflow_dispatch needs the workflow on the default branch
- **Symptom**: `gh workflow run <w> --ref <branch>` → "workflow not found on the
  default branch", right after pushing the workflow to that branch.
- **Fix**: merge to main first (or cherry-pick the workflow onto main). Plan the
  merge before planning the dispatch.

### dist-tag guard on backfills
- **Symptom**: `npm publish` of an old version fails: "Cannot implicitly apply the
  'latest' tag because previously published version X is higher".
- **Fix**: publish historical versions with `--tag backfill`; publish the highest
  version (which may legally move `latest` forward) without a custom tag.

### npm's local packument cache lies
- **Symptom**: `npm view <pkg>@<ver>` → E404 while the version is live on the
  registry (verified via the raw packument JSON and `time` field).
- **Cause**: npm caches packuments locally; stale cache outlives registry changes.
- **Fix**: `curl https://registry.npmjs.org/<pkg> | jq '.time'` or `npm view
  --prefer-online` before concluding a version doesn't exist.

## pnpm behavior

### GITHUB_TOKEN isn't a shell env var
- **Symptom**: npmrc line `//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}` written
  literally into `~/.npmrc`; npm errors ENEEDAUTH.
- **Cause**: Actions exposes the token as a *context*, not an environment variable.
- **Fix**:
  ```yaml
  env:
    GH_PACKAGES_TOKEN: ${{ github.token }}
  run: echo "//npm.pkg.github.com/:_authToken=${GH_PACKAGES_TOKEN}" >> ~/.npmrc
  ```

### Integrity-only lockfile entries break frozen installs of GH packages
- **Symptom**: CI `pnpm install --frozen-lockfile` →
  `ERR_PNPM_FETCH_404 GET https://npm.pkg.github.com/@org/pkg/-/pkg-x.y.z.tgz`
  while the package exists and npm/pack tooling resolves it fine.
- **Cause**: entries recorded against the default registry store only integrity;
  pnpm then constructs the unencoded `/-/` URL, which GH mishandles. A local
  install "passes" because the store already holds the tarball (same integrity →
  no fetch).
- **Fix (primary)**: use `gh:`-prefixed specifiers — `"@org/pkg":
  "gh:@org/pkg@^1.2.3"`. The lockfile key becomes `@org/pkg@gh:1.2.3` (pinned to
  the registry) and records the `/download/` tarball URL. pnpm ≥11.1; on pnpm 10 the
  `gh:` prefix is treated as `link:` (broken) — record the tarball URL by hand
  instead: add `tarball: https://npm.pkg.github.com/download/<owner>/<pkg>/<ver>/<hash>`
  to the resolution line, the hash from `npm view <pkg>@<ver> dist.tarball`.

### Republished tarballs have different bytes than source builds
- **Symptom**: after migrating, frozen install fails
  `ERR_PNPM_TARBALL_INTEGRITY` on the GH tarball.
- **Cause**: the lockfile's integrity was recorded from the *npmjs-era* artifact;
  the GH artifact was built from source (different gzip, different bytes).
- **Fix**: update the lockfile's integrity to the new registry's
  `dist.integrity`. Lock the artifact, not the memory of one.

### The scope mapping routes EVERY package in the scope
- **Symptom**: after adding `@ponti-studios:registry=…`, a consumer breaks on a
  *different* org package (`auth`) that was never migrated.
- **Fix**: inventory the org scope across all consumer lockfiles
  (`grep -oE "'@ponti-studios/[a-z-]+@[0-9.]+'" pnpm-lock.yaml | sort -u`) and make
  every referenced version exist on GH before the mapping lands. npmrc has
  scope-level granularity only — no per-package registries.

### minimumReleaseAge + backfill = fresh-timestamp rejection
- **Symptom**: `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` in CI for the just-migrated
  versions.
- **Cause**: pnpm ≥11 defaults `minimumReleaseAge` to 1 day; backfilled versions
  carry fresh publish timestamps on the new registry.
- **Fix**: `minimumReleaseAgeExclude: ['@ponti-studios/*']` in the consumer's
  pnpm-workspace.yaml (org packages resolve behind your own token; the age gate
  adds nothing there).

### Trust policy fetches packuments for the WHOLE lockfile
- **Symptom**: docker build fails 401 on a package **outside the filtered graph**:
  `ERR_PNPM_FETCH_401 GET https://npm.pkg.github.com/@org%2Fui: Unauthorized`
  despite `pnpm why` showing it's not a dependency.
- **Cause**: the repo sets `trustPolicy: no-downgrade` (off by default). With it on,
  pnpm fetches metadata for every lockfile entry — even outside `--filter` graphs —
  to check trust evidence. Check the repo's `pnpm-workspace.yaml` for the setting.
- **Fix**: the image build needs the token. Dockerfile:
  ```dockerfile
  RUN --mount=type=secret,id=gh_packages_token \
      if [ -f /run/secrets/gh_packages_token ]; then \
        echo "//npm.pkg.github.com/:_authToken=$(cat /run/secrets/gh_packages_token)" >> ~/.npmrc; \
      fi && \
      pnpm install --frozen-lockfile --filter @hominem/api...
  ```
  CI: `docker build --secret id=gh_packages_token,env=GH_PACKAGES_TOKEN` with
  `env: GH_PACKAGES_TOKEN: ${{ github.token }}`. Fly remote builder:
  `flyctl deploy --build-secret "gh_packages_token=${GH_PACKAGES_TOKEN}"`. Never a
  `--build-arg` — args bake into image history.

## Org hygiene

### Grants: which repos can read which packages
- Org package Settings → "Manage Actions access" → Add Repository. Consumers get
  Read; the publishing repo needs Write on its own package. Public visibility does
  NOT remove the grant requirement for Actions tokens.

### Permissions plumbing checklist (per workflow touching installs)
- `packages: read` at the right level (top-level `permissions:` applies to jobs
  without their own block; a job-level block *replaces* the top-level one).
- Deploy workflows that call reusable deploy workflows: the CALLER's job needs the
  permission — the callee's `github.token` is the caller's token.
- Publish workflows: `packages: write` (drop `id-token: write`/OIDC when leaving
  npmjs. Provenance on GH Packages is unverified; the release template doesn't use it).

### Idempotent publishes
- Guard every publish with `npm view <name>@<version> --registry <the-target>
  && skip`. Re-running a release workflow must never fail a deploy. npmjs-side
  symptom when unguarded: "You cannot publish over the previously published
  versions".

### A published package can't ship `workspace:*` dependencies
- **Symptom**: consumer install fails
  `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND: "@hominem/utils@workspace:*"` on a package
  pulled from the registry.
- **Cause**: the package's `package.json` declared an internal workspace dep; the
  publish step shipped it verbatim, and no registry can resolve `workspace:*`.
- **Fix**: inline what the published surface needs (or publish the internal dep as
  its own package). Prove the fix with `pnpm pack` + check the packed manifest's
  `dependencies` — a workspace protocol there means it will fail for consumers.
  Versions are immutable on both registries, so the fix is a version bump
  (0.2.0 was spent; 0.2.1 shipped clean).

### Dependabot bumps strip recorded tarball URLs
- **Symptom**: CI green after a lockfile migration, then failing again days later
  on dependabot PRs — the bumped lockfile entries came back integrity-only.
- **Cause**: dependabot re-resolves and rewrites lockfile entries from registry
  metadata; plain (non-qualified) keys lose the recorded tarball URL.
- **Fix**: the `gh:` specifier pattern (above) — registry-qualified keys survive
  dependabot re-resolution because the pin is part of the specifier itself.

### The one-login leftovers
- Registry deprecations (`npm deprecate <pkg>@<range> "moved"`) need a live login on
  the OLD registry — CI OIDC publishing means the local token rotted months ago.
  Name the leftover explicitly with the exact command; don't let it drop silently.
