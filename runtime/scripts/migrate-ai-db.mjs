#!/usr/bin/env node
// Import the retired hominem ledger's events table (~/.hominem/ai.db) into the
// ledger_events fact table in that same ai.db file, once, without guessing.
//
// The studio ledger is append-only and keyed by dedupe_key, so this is
// idempotent: a second run adds nothing. Facts come across as generation
// events; the old domain/kind travel in tags so reports can still separate the
// app's chat calls from media renders.
//
// Defaults to a dry run: it reads both databases and prints what it would do.
// Pass --apply to write. There is no --force: corrections are new events.
//
//   node scripts/migrate-ai-db.mjs --from ~/.hominem/ai.db
//   node scripts/migrate-ai-db.mjs --from ~/.hominem/ai.db --apply
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";

import { appendEvent, dedupeKey, normalizeEvent, roots } from "./lib/ledger.mjs";

const { values } = parseArgs({
  options: {
    from: { type: "string" },
    apply: { type: "boolean", default: false },
  },
});

const source = resolve(
  (values.from ?? join(homedir(), ".hominem", "ai.db")).replace(/^~(?=\/|$)/, homedir()),
);
if (!existsSync(source)) {
  console.error(`no such ledger: ${source}`);
  process.exit(2);
}

const src = new DatabaseSync(source, { readOnly: true });
const rows = src.prepare("select * from events order by ts_utc").all();
src.close();

const money = (n) => `$${n.toFixed(4)}`;

/** One ai.db row as a studio event. */
function toEvent(row) {
  const tags = [`legacy:ai-db`, `domain:${row.domain ?? "unknown"}`];
  if (row.kind) tags.push(`kind:${row.kind}`);
  if (row.project) tags.push(`project:${row.project}`);
  const cost =
    typeof row.cost_usd === "number"
      ? {
          usd: row.cost_usd,
          source: row.cost_source ?? "reported",
          price_book: row.price_book ?? null,
          basis: "imported from ~/.hominem/ai.db",
        }
      : {
          usd: null,
          source: "unknown",
          price_book: row.price_book ?? null,
          basis: "no measured rate in ai.db",
        };

  return {
    ts: row.ts_utc,
    // a generation is a row with a model; anything else keeps its old kind so
    // the read model does not pretend it was a render
    kind: row.model ? "generation" : (row.kind ?? "legacy"),
    tool: row.tool ?? "legacy-ai-db",
    surface: "legacy",
    stage: row.kind ?? null,
    provider: row.provider ?? null,
    model: row.model ?? null,
    project_id: row.project ?? null,
    prompt_sha256: row.prompt_sha256 ?? null,
    params: { legacy_id: row.id },
    tokens: { in: row.tokens_in ?? 0, out: row.tokens_out ?? 0 },
    latency_ms: row.latency_ms ?? null,
    status: row.status ?? "succeeded",
    error: row.error ?? null,
    cost,
    idem: `legacy:${row.id}`,
    provider_request_id: row.request_id ?? null,
    tags,
  };
}

const events = [];
const byKey = new Map();
let bad = 0;
for (const row of rows) {
  try {
    events.push(normalizeEvent(toEvent(row)));
  } catch (err) {
    bad += 1;
    if (bad <= 5) console.error(`skipped ${row.id}: ${err.message}`);
  }
}

// Existing keys, read once: a per-row dry run would reopen the store 5,000 times.
const index = roots().indexPath;
const storeKeys = new Set();
if (existsSync(index)) {
  const db = new DatabaseSync(index, { readOnly: true });
  try {
    // a fresh ai.db has the hominem tables but no ledger_events yet
    for (const r of db.prepare("select dedupe_key from ledger_events").all())
      storeKeys.add(r.dedupe_key);
  } catch {
    // no ledger tables yet: every row is new
  } finally {
    db.close();
  }
}

// ai.db reuses one request id across pairs of rows that each carry their own
// cost. The studio ledger keys on the request id, so the second row would be
// swallowed as a duplicate — and $2.39 of spend with it. Repeats therefore drop
// the request id and keep their own idem key: one request id cannot name two
// spends.
const seenRequests = new Set();
for (const event of events) {
  if (!event.provider_request_id) continue;
  if (seenRequests.has(event.provider_request_id)) event.provider_request_id = null;
  else seenRequests.add(event.provider_request_id);
}

const seen = new Set(storeKeys);
const fresh = [];
const inStore = [];
const repeated = [];
for (const event of events) {
  const key = dedupeKey(event);
  if (seen.has(key)) {
    (storeKeys.has(key) ? inStore : repeated).push(event);
    continue;
  }
  seen.add(key);
  fresh.push(event);
}

const tally = (list) => {
  const byDomain = {};
  let priced = 0;
  let unpriced = 0;
  let failed = 0;
  for (const e of list) {
    const domain = (e.tags.find((t) => t.startsWith("domain:")) ?? "domain:unknown").slice(7);
    byDomain[domain] = (byDomain[domain] ?? 0) + 1;
    if (typeof e.cost.usd === "number") priced += e.cost.usd;
    else unpriced += 1;
    if (e.status === "failed") failed += 1;
  }
  return { byDomain, priced, unpriced, failed };
};

const all = tally(events);
const todo = tally(fresh);

console.log(`source:     ${source}`);
console.log(`target:     ${index}`);
console.log(`rows read:  ${rows.length}`);
console.log(`importable: ${events.length}${bad ? `  (${bad} skipped)` : ""}`);
console.log(`in ledger:  ${inStore.length}`);
console.log(`same key:   ${repeated.length}  (repeated request id inside ai.db)`);
console.log(`new:        ${fresh.length}`);
console.log("");
console.log("domain       rows    priced      unpriced  failed");
for (const [domain, n] of Object.entries(all.byDomain).sort((a, b) => b[1] - a[1])) {
  const d = fresh.filter((e) => e.tags.includes(`domain:${domain}`));
  const t = tally(d);
  console.log(
    `${domain.padEnd(12)} ${String(n).padStart(5)}  ${money(t.priced).padStart(10)}  ${String(t.unpriced).padStart(9)}  ${String(t.failed).padStart(6)}`,
  );
}
console.log(
  `${"total".padEnd(12)} ${String(events.length).padStart(5)}  ${money(all.priced).padStart(10)}  ${String(all.unpriced).padStart(9)}  ${String(all.failed).padStart(6)}`,
);
console.log("");
console.log(
  `would add:  ${fresh.length} events, ${money(todo.priced)} priced, ${todo.unpriced} unpriced`,
);

if (!values.apply) {
  console.log("\nDry run — nothing written. Re-run with --apply to import.");
  process.exit(0);
}

let written = 0;
for (const event of fresh) {
  const { event: stored, duplicate } = appendEvent(event);
  if (!duplicate) written += 1;
}
console.log(`\nwritten:    ${written} events. Run \`cli.mjs index\` before reading the report.`);
