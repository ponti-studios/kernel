import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";

const scripts = resolve(import.meta.dirname, "../scripts/video");
const KEYFRAMES = join(scripts, "keyframes.mjs");

const tempDirs = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

// Stubbed at process start: the CLI builds its provider with globalThis.fetch, so
// one delayed fake serves the whole batch without a network call or any spend.
const STUB = `
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(String(init.body));
  await sleep(500);
  const headers = { "Content-Type": "application/json" };
  if (String(body.prompt).includes("FAIL")) {
    return new Response(JSON.stringify({ error: "rejected" }), { status: 400, headers });
  }
  headers["X-Generation-Id"] = "gen-" + Buffer.from(String(body.prompt)).toString("hex");
  return new Response(
    JSON.stringify({
      data: [{ b64_json: Buffer.from([7, 7, 7]).toString("base64"), media_type: "image/png" }],
      usage: { cost: 0.01, prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
    }),
    { status: 200, headers },
  );
};
`;

function configHome(dir, entries) {
  const home = join(dir, "home");
  mkdirSync(join(home, ".studio"), { recursive: true });
  writeFileSync(
    join(home, ".studio/config.yml"),
    Object.entries(entries).map(([k, v]) => `${k}: ${v}`).join("\n") + "\n",
  );
  return home;
}

async function fixture(scenes) {
  const dir = await mkdtemp(join(tmpdir(), "keyframes-cli-"));
  tempDirs.push(dir);
  const stub = join(dir, "fetch-stub.mjs");
  await writeFileSync(stub, STUB);
  const scenesPath = join(dir, "scenes.json");
  await writeFileSync(scenesPath, JSON.stringify(scenes));
  const home = configHome(dir, {
    openrouter_api_key: "test-key",
    ledger_root: join(dir, "ledger"),
    usage_dir: join(dir, "usage"),
    stage_dir: join(dir, "refs"),
  });
  return { dir, home, stub, scenesPath, out: join(dir, "out"), usage: join(dir, "usage") };
}

function run(f, args, env = {}) {
  return spawnSync(process.execPath, ["--import", f.stub, KEYFRAMES, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: f.home,
      ...env,
    },
  });
}

const scene = (id, prompt = `a still of ${id}`) => ({ id, prompt, duration_seconds: 2 });

describe("keyframes batch CLI", () => {
  it("keeps the successes, lists the failure and exits 0 when only one job fails", async () => {
    const f = await fixture([scene("one"), scene("two"), scene("three"), scene("FAIL")]);
    const result = run(f, ["--scenes", f.scenesPath, "--out", f.out, "--yes"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /generated: 3\/4/);
    assert.match(result.stdout, /failed:\s+1/);
    assert.match(result.stdout, /FAIL: .*\(http\)/);
    const [name] = await readdir(f.usage);
    const log = JSON.parse(await readFile(join(f.usage, name), "utf8"));
    assert.equal(log.kind, "videogen-keyframes");
    assert.equal(log.scenes.length, 3);
    assert.equal(log.failed.length, 1);
    assert.equal(log.cost_usd_reported, 0.03);
    for (const call of log.scenes) assert.equal(call.attempts, 1);
    const db = new DatabaseSync(join(f.dir, "ledger", "ai.db"));
    try {
      const events = db.prepare("select body from ledger_events order by seq").all();
      assert.equal(events.length, 4);
      for (const row of events) {
        const event = JSON.parse(row.body);
        assert.equal(event.tool, "studio-videogen");
        assert.equal(event.stage, "render");
      }
    } finally {
      db.close();
    }
  });

  it("exits 1 when every job fails", async () => {
    const f = await fixture([scene("FAIL"), scene("FAIL2"), scene("FAIL3"), scene("FAIL4")]);
    const result = run(f, ["--scenes", f.scenesPath, "--out", f.out, "--yes"]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /generated: 0\/4/);
    assert.match(result.stdout, /failed:\s+4/);
  });

  it("completes four delayed jobs at the default concurrency inside 1.6s", async () => {
    const f = await fixture([scene("a"), scene("b"), scene("c"), scene("d")]);
    const started = Date.now();
    const result = run(f, ["--scenes", f.scenesPath, "--out", f.out, "--yes"]);
    const elapsed = Date.now() - started;
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /generated: 4\/4/);
    assert.ok(elapsed < 1600, `four 500ms jobs took ${elapsed}ms`);
  });

  it("renders in submission order at concurrency 1", async () => {
    const f = await fixture([scene("a"), scene("b"), scene("c")]);
    const result = run(f, [
      "--scenes",
      f.scenesPath,
      "--out",
      f.out,
      "--yes",
      "--concurrency",
      "1",
    ]);
    assert.equal(result.status, 0, result.stderr);
    const order = ["a:", "b:", "c:"].map((id) => result.stdout.indexOf(`  ${id}`));
    assert.ok(order.every((at) => at >= 0), result.stdout);
    assert.deepEqual([...order].sort((x, y) => x - y), order);
  });

  it("delivers files and usage even when the ledger cannot be written", async () => {
    const f = await fixture([scene("one")]);
    // A file where the ledger root directory should be makes the ledger fail.
    const blocked = join(f.dir, "not-a-dir");
    await writeFileSync(blocked, "x");
    const home = configHome(f.dir, {
      openrouter_api_key: "test-key",
      ledger_root: blocked,
      usage_dir: f.usage,
    });
    const result = run(f, ["--scenes", f.scenesPath, "--out", f.out, "--yes"], { HOME: home });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /generated: 1\/1/);
    const [name] = await readdir(f.usage);
    assert.ok(name);
    assert.match(result.stderr, /ledger:/);
  });

  it("flushes queued ledger events even when usage logging fails", async () => {
    const f = await fixture([scene("one")]);
    // A regular file where the usage directory should be makes usage logging fail
    // after the image is written. The paid call still needs its ledger event.
    const blocked = join(f.dir, "not-a-usage-dir");
    await writeFileSync(blocked, "x");
    const home = configHome(f.dir, {
      openrouter_api_key: "test-key",
      ledger_root: join(f.dir, "ledger-blocked-usage"),
      usage_dir: blocked,
    });
    const result = run(f, ["--scenes", f.scenesPath, "--out", f.out, "--yes"], { HOME: home });
    assert.notEqual(result.status, 0);
    assert.equal((await readFile(join(f.out, "one.png"))).length, 3);
    const db = new DatabaseSync(join(f.dir, "ledger-blocked-usage", "ai.db"));
    try {
      const events = db.prepare("select body from ledger_events order by seq").all();
      assert.equal(events.length, 1);
      const event = JSON.parse(events[0].body);
      assert.equal(event.tool, "studio-videogen");
      assert.equal(event.stage, "render");
      assert.equal(event.status, "succeeded");
    } finally {
      db.close();
    }
  });

  it("stages references only with --stage-refs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "keyframes-stage-"));
    tempDirs.push(dir);
    const plate = join(dir, "plate.png");
    writeFileSync(plate, "plate-bytes");
    const scenesPath = join(dir, "scenes.json");
    writeFileSync(
      scenesPath,
      JSON.stringify([{ id: "one", prompt: "a still", references: ["plate.png"] }]),
    );
    const stub = join(dir, "fetch-stub.mjs");
    writeFileSync(stub, STUB);
    const home = configHome(dir, {
      openrouter_api_key: "test-key",
      ledger_root: join(dir, "ledger"),
      usage_dir: join(dir, "usage"),
      stage_dir: join(dir, "refs"),
    });
    const staged = spawnSync(
      process.execPath,
      ["--import", stub, KEYFRAMES, "--scenes", scenesPath, "--out", join(dir, "out"), "--yes", "--stage-refs"],
      { encoding: "utf8", env: { ...process.env, HOME: home, PATH: "/usr/bin:/bin" } },
    );
    assert.equal(staged.status, 0, staged.stderr);
    assert.match(staged.stdout, /staged: passthrough/);

    const full = spawnSync(
      process.execPath,
      ["--import", stub, KEYFRAMES, "--scenes", scenesPath, "--out", join(dir, "out2"), "--yes", "--no-stage-refs"],
      { encoding: "utf8", env: { ...process.env, HOME: home, PATH: "/usr/bin:/bin" } },
    );
    assert.equal(full.status, 0, full.stderr);
    assert.doesNotMatch(full.stdout, /staged:/);
  });
});
