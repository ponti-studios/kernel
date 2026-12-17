// The real ledger code against a throwaway root. Nothing touches ~/.studio.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";

const script = join(import.meta.dirname, "../scripts/record-call.mjs");
let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "record-call-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function record(input, { ledgerRoot = join(dir, "ledger") } = {}) {
  const home = await mkdtemp(join(dir, "home-"));
  await mkdir(join(home, ".studio"));
  await writeFile(join(home, ".studio", "config.yml"), `ledger_root: ${ledgerRoot}\n`);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { env: { PATH: process.env.PATH, HOME: home } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(typeof input === "string" ? input : JSON.stringify(input));
  });
}

function rows(table) {
  const db = new DatabaseSync(join(dir, "ledger/ai.db"));
  try {
    return db.prepare(`select body from ${table} order by seq`).all().map((row) => JSON.parse(row.body));
  } finally {
    db.close();
  }
}

const call = { tool: "studio-imagegen", model: "some/model", prompt: "A lighthouse", latencyMs: 1200 };

describe("record-call", () => {
  it("writes a successful call and keeps the image under its final name", async () => {
    const temporary = join(dir, ".generating-01.png");
    await writeFile(temporary, "pixels");
    const final = join(dir, "01-slide-cover.jpg");
    const result = await record({ ...call, ok: true, costUsd: 0.018, outputPath: temporary, displayPath: final });
    assert.equal(result.code, 0, result.stderr);

    const [event] = rows("ledger_events");
    assert.equal(event.status, "succeeded");
    assert.equal(event.cost.usd, 0.018);
    assert.equal(event.cost.source, "reported");
    assert.equal(event.latency_ms, 1200);
    assert.ok(event.prompt_sha256);
    assert.ok(!JSON.stringify(event).includes("A lighthouse"), "the ledger keeps a hash, not the prompt");

    const [asset] = rows("ledger_assets");
    assert.deepEqual(asset.display_paths, [final]);
    assert.equal(asset.mime, "image/jpeg");
    assert.equal(asset.run_id, event.id);
    assert.ok(existsSync(asset.blob));
  });

  it("records failures without inventing a price, one row per call", async () => {
    const failed = { ...call, ok: false, error: "HTTP 503: oops" };
    await record(failed);
    await record(failed);
    const events = rows("ledger_events");
    assert.equal(events.length, 2);
    assert.equal(events[0].status, "failed");
    assert.equal(events[0].error, "HTTP 503: oops");
    assert.deepEqual([events[0].cost.usd, events[0].cost.source], [null, "unknown"]);
  });

  it("keeps the price of a call that was billed but returned nothing", async () => {
    await record({ ...call, ok: false, error: "no image", costUsd: 0.018 });
    assert.equal(rows("ledger_events")[0].cost.usd, 0.018);
  });

  it("keeps the event when the image can't be filed", async () => {
    const result = await record({ ...call, ok: true, outputPath: join(dir, "missing.png") });
    assert.equal(result.code, 0);
    assert.match(result.stderr, /image was not/);
    assert.equal(rows("ledger_events").length, 1);
  });

  it("exits 1 and says why when nothing could be recorded", async () => {
    const blocked = join(dir, "a-file");
    await writeFile(blocked, "");
    for (const result of [await record("not json"), await record(call, { ledgerRoot: blocked })]) {
      assert.equal(result.code, 1);
      assert.match(result.stderr, /ledger: /);
    }
  });

  it("survives many calls at once", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => record({ ...call, ok: false })));
    assert.deepEqual(results.map((r) => r.code), Array(8).fill(0), results.map((r) => r.stderr).join(""));
    assert.equal(rows("ledger_events").length, 8);
  });
});
