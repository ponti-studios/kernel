# Studio ledger

> Paths below are relative to `runtime/` in the kernel repo.
> This document lives in repo docs and is not bundled into installed packages.

The ledger records **what was generated, with what, from what, and what it cost**.
The image renderer has an automatic ledger bridge. Writing generators emit usage
JSON logs; use the backfill command to import those logs. Do not assume every
media command already records a ledger event: inspect its output and integration
before claiming complete spend coverage.

Plain ESM, **no dependencies** — `node:sqlite` holds everything. The facts are append-only rows in
`ai.db`; the read tables beside them (`runs`, `asset_index`, `asset_links`, `v_cost_by_tool`) are
rebuilt from those facts.

## Layout

```text
~/.hominem/                       (ledger_root in ~/.studio/config.yml)
  ai.db                           the one ledger file. ledger_events + ledger_assets are the
                                  source of truth (runs, asset_index, asset_links are a rebuildable
                                  read model). The hominem app's own tables (events, assets, prices,
                                  jobs, usage_daily, views) still live in this file, untouched.
                                  Back this file up. Deleting it loses the entire history.
  ledger/*.jsonl                  legacy segments, imported once on first open and left in place
  blobs/<sha256>                  the bytes, addressable by hash (new writes; older asset rows
                                  carry absolute paths into ~/.studio/blobs, which still works)
```

Move the root with `ledger_root` in `~/.studio/config.yml`. The file inside the root is always
named `ai.db`.

## Commands

```bash
node scripts/lib/cli.mjs emit    # append one generation event (JSON on stdin)
node scripts/lib/cli.mjs asset   # register an output file by hash
node scripts/lib/cli.mjs index   # rebuild the read tables from the ledger facts
node scripts/lib/cli.mjs report  # totals by tool, model and month
node scripts/lib/cli.mjs verify  # check the read tables agree with the facts
node scripts/lib/cli.mjs backfill # import legacy usage logs
node scripts/lib/cli.mjs gc      # drop unreferenced blobs
node scripts/lib/cli.mjs reprice # re-price historical events with a newer price book
node scripts/lib/cli.mjs reprice-speech [--dry-run] # real cost for speech calls whose generation record was not ready when they ran
```

## Rules

- **Absent cost is unpriced, never zero.** A model with no measured rate records `usd: null` and
  `source: 'unknown'`; it is not free and must not be summed as free.
- **Corrections are new events**, never edits. Repricing writes a `repricing` event that wins by
  `dedupeKey` (`repricing:<ref>` → `req:<id>` → event id).
- **The read tables are disposable, the file is not.** Rebuild `runs`/`asset_index` with `index` rather than
  repairing them. Never delete `ai.db`: the fact tables live in it. (The read-model table is
  `asset_index`, not `assets` — `assets` in this file is the hominem app's own table and must not
  be dropped by a rebuild.)
- **Bookkeeping never breaks a generation.** A ledger failure is reported, not thrown.

## Cost sources

`cost.source` is exactly one of:

| Source      | Meaning                                                                                                  |
| ----------- | -------------------------------------------------------------------------------------------------------- |
| `reported`  | the provider returned a price in the response (chat, image, video), or in the generation record (speech) |
| `estimated` | from `prices.mjs`, carrying `price_book` and `basis` so the number is explainable later                  |
| `unknown`   | no measured rate: `usd` stays `null`, and reports count it separately                                    |

Read the response for cost. Don't call a second endpoint to guess it. `/generation` returns 404 for
image generations, so a path that calls it leaves every render unpriced while looking correct.
Provider shapes and the one reader are in [PROVIDER-USAGE.md](PROVIDER-USAGE.md).

## Pitfalls

- **The minimum billable unit sets the price, not the duration you asked for.** A short clip can be
  billed at the provider's minimum. Price each item at `max(requested, provider minimum) × rate`, and
  when the budget is tight, cut the number of items rather than their length.
- **Video reports usage on the completed poll, not the submit.** Merge the blocks and keep the first
  reported value per field, or a finished job looks unpriced.
- **Speech has no price in its body.** Record measured characters as the unit and the generation id
  for reconciliation. Cost stays `reported` only when the generation record supplied it. Otherwise
  `reprice-speech` fills it in later, and an estimate keeps its basis.
- **Repricing needs its own identity.** Key each repricing event `repricing:<original ref>`, or a batch
  collapses into one row. `buildIndex` must count only generation rows, or every correction doubles the
  run count it was meant to fix.
- **One reader.** Every skill uses the runtime's usage normaliser. A hand-rolled `usage.cost ?? 0`
  elsewhere quietly records free renders, and nothing fails.
- **Timestamps differ by store.** Filenames use hyphenated times that `Number()` reads as `NaN`, and some
  database rows hold unix seconds. Both land in the wrong month on import. Check one round-trip date
  against its source row before importing the rest.
- **Catalogue old media in place.** A backfill should cost no disk, so copy into the blob store only for
  new writes.
- **Unattributed assets are honest.** `run_id: null` on files that predate the ledger beats a guessed link.
- **Keep the per-tool logs during migration.** They live at `usage_dir` from the config file, and every writer
  resolves that key, not a literal home path. Don't delete a source before its import is verified.
- **Reads must notice staleness.** Run `index` after new events; never let a read trust a stale index.

## Migration status

The config migration is done: configuration lives only in `~/.studio/config.yml`
(see [RUNTIME.md](RUNTIME.md)), no `STUDIO_*` or `OPENROUTER_*` environment
variable is read anywhere, and `test/no-env-config.test.mjs` fails if one
reappears. The store root comes from `ledger_root`; there is no `ledger_db` key or residual env read. Two items from that work are still outstanding: deleting the
old `~/.pontistudios.studio.yml`, and a paid proof render.

The ledger consolidation is **done (2026-12-12)** — in the opposite direction
from the original plan. Instead of importing ai.db into `~/.studio/index.sqlite`
and retiring ai.db, `~/.hominem/ai.db` is the permanent home: one file for all
history and all future generations. `ledger_root: ~/.hominem` in the config,
and the engine's file inside the root is named `ai.db`.

What was done, with backups taken first (`ai.db.pre-merge-2026-12-12.bak`,
`index.sqlite.pre-merge-2026-12-12.bak`):

1. **Backfill precondition.** `backfill.mjs` now skips usage logs that carry a
   `ledger_event_id` (already bridged into the ledger), or those calls would
   count twice. Done before importing.
2. The studio ledger's 68 events and 76 asset registrations were copied raw
   into ai.db's `ledger_events`/`ledger_assets` tables (ids and dedupe keys
   preserved verbatim).
3. The historical `events` table (5,072 rows, 2026-03-05 → 2026-11-28:
   4,153 app/chat, 487 images, 360 text, 23 speech, …; $106.63 — 4,552
   reported, 418 estimated, 102 unknown) was imported into `ledger_events` by
   `scripts/migrate-ai-db.mjs` under `legacy:` dedupe keys, tagged
   `domain: app|media` so reports can separate the retired app's chat calls
   from media generations. Idempotent: a re-run adds nothing.
4. `backfill` was run: 3 bridged usage logs skipped, no app DB on disk, inbox
   and studio-media empty — nothing else to import.

Acceptance, verified by `index`/`verify`/`report`:

- **Facts: 5,140** `ledger_events` rows = 5,072 historical + 68 studio.
- **Runs: 5,124** — 16 historical rows had no model, so they imported as
  non-generation facts and the read model excludes them, by design.
- **Priced spend: $107.2091** = $106.6263 historical + $0.5828 studio.
- `verify` passes: the read model rebuilds identically from the facts.
- The hominem app's own tables in ai.db (`events`, `assets`, `prices`,
  `jobs`, `usage_daily`, views) are untouched.

`~/.studio/index.sqlite` is no longer written; it remains only as the
pre-merge backup above. Rollback is restoring the `.pre-merge-*.bak` files and
the old `ledger_root`.
