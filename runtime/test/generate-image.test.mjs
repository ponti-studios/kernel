import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, describe, it } from "node:test";

import { solidPng } from "./support.mjs";

const GENERATE = fileURLToPath(new URL("../scripts/image/generate-image.mjs", import.meta.url));
const FIXTURE_UNIVERSE = fileURLToPath(new URL("./fixtures-universe", import.meta.url));

const tempDirs = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

// Delayed fake transport; the real ledger writes into the scratch HOME so the
// event shape and cost source can be asserted without touching ~/.studio.
const STUB = `
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
globalThis.fetch = async (url, init) => {
  await sleep(10);
  const body = JSON.parse(String(init.body));
  return new Response(
    JSON.stringify({
      data: [{ b64_json: Buffer.from([1, 2, 3, 4]).toString("base64"), media_type: "image/png" }],
      usage: { cost: 0.0184, prompt_tokens: 5, completion_tokens: 6, total_tokens: 11 },
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json", "X-Generation-Id": "gen-" + body.aspect_ratio },
    },
  );
};
`;

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "generate-image-cli-"));
  tempDirs.push(dir);
  const home = join(dir, "home");
  const ledgerRoot = join(dir, "ledger");
  mkdirSync(join(home, ".studio"), { recursive: true });
  writeFileSync(
    join(home, ".studio/config.yml"),
    [
      "openrouter_api_key: test-key",
      `inbox: ${join(dir, "inbox")}`,
      `usage_dir: ${join(dir, "usage")}`,
      `stage_dir: ${join(dir, "refs")}`,
      `ledger_root: ${ledgerRoot}`,
      `universe_root: ${FIXTURE_UNIVERSE}`,
    ].join("\n") + "\n",
  );
  const stub = join(dir, "stub.mjs");
  writeFileSync(stub, STUB);
  return {
    dir,
    home,
    ledgerRoot,
    stub,
    inbox: join(dir, "inbox"),
    usage: join(dir, "usage"),
  };
}

function run(f, args, env = {}) {
  return spawnSync(process.execPath, ["--import", f.stub, GENERATE, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: f.home,
      ...env,
    },
  });
}

function ledgerEvents(root) {
  const db = new DatabaseSync(join(root, "ai.db"));
  try {
    return db
      .prepare("select body from ledger_events order by seq")
      .all()
      .map((row) => JSON.parse(row.body));
  } finally {
    db.close();
  }
}

describe("generate-image single-shot CLI", () => {
  it("writes the image, sidecar, usage log and ledger event unchanged", async () => {
    const f = await fixture();
    const out = join(f.inbox, "frame.png");
    const result = run(f, ["--prompt", "a quiet beach", "--out", out, "--meta"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal((await stat(out)).size, 4);

    const sidecar = JSON.parse(await readFile(join(f.inbox, "frame.json"), "utf8"));
    assert.equal(sidecar.model, "qwen/qwen-image-2.1-turbo");
    assert.equal(sidecar.format_returned, "png");
    assert.equal(sidecar.generation_id, "gen-4:5");
    assert.equal(sidecar.attempts, 1);
    assert.equal(sidecar.cost_usd, 0.0184);
    assert.equal(sidecar.cost_source, "reported");
    assert.equal(sidecar.image_tokens, null);
    assert.deepEqual(sidecar.tokens, { prompt: 5, completion: 6, total: 11 });

    const [usageName] = await readdir(f.usage);
    const usage = JSON.parse(await readFile(join(f.usage, usageName), "utf8"));
    assert.equal(usage.kind, "imagegen");
    assert.equal(usage.attempts, 1);

    const event = ledgerEvents(f.ledgerRoot).at(-1);
    assert.equal(event.tool, "studio-imagegen");
    assert.equal(event.stage, "render");
    assert.equal(event.units.count, 1);
    assert.equal(event.cost.usd, 0.0184);
    assert.equal(event.cost.source, "reported");
  });

  it("keeps inbox naming when --out is omitted", async () => {
    const f = await fixture();
    const result = run(f, ["--prompt", "a quiet beach", "--format", "webp"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /out:\s+.*\/\d{8}-\d{6}_qwen-image-2\.1-turbo_prompt\.webp/,
    );
  });

  it("stages --ref plates with --stage-refs and leaves them full-size with --no-stage-refs", async () => {
    const f = await fixture();
    const plate = join(f.dir, "plate.png");
    await writeFileSync(plate, solidPng(2048, 1400));
    const staged = run(f, ["--prompt", "a plate", "--ref", plate, "--stage-refs", "--dry-run"]);
    assert.equal(staged.status, 0, staged.stderr);
    assert.match(staged.stdout, /references:\s+1/);
    // A machine without sharp or ImageMagick reports the passthrough instead of
    // pretending the plate was downscaled.
    const resized = staged.stdout.match(/staged: (\d+) → (\d+) bytes.*plate\.png/);
    if (resized) {
      assert.ok(Number(resized[2]) < Number(resized[1]), "the staged plate is smaller");
    } else {
      assert.match(staged.stdout, /staged: passthrough — .*plate\.png/);
    }

    const full = run(f, ["--prompt", "a plate", "--ref", plate, "--no-stage-refs", "--dry-run"]);
    assert.equal(full.status, 0, full.stderr);
    assert.match(full.stdout, /references:\s+1/);
    assert.doesNotMatch(full.stdout, /staged:/);
  });

  it("reports passthrough when no resizer is on the machine", async () => {
    const f = await fixture();
    const plate = join(f.dir, "plate.png");
    await writeFileSync(plate, solidPng(16, 16));
    // No sharp here, and a PATH without ImageMagick: staging must say so rather
    // than quietly sending full-size bytes.
    const result = run(
      f,
      ["--prompt", "a plate", "--ref", plate, "--stage-refs", "--dry-run"],
      { PATH: "/usr/bin:/bin" },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /staged: passthrough — .*plate\.png/);
  });

  it("stages the spec's own reference plates too", async () => {
    const f = await fixture();
    const canon = join(f.dir, "universe");
    cpSync(FIXTURE_UNIVERSE, canon, { recursive: true });
    const refs = ["bibles/example-hero/plate-one.png", "bibles/example-hero/plate-two.png", "bibles/example-hero/plate-three.png"];
    for (const ref of refs) writeFileSync(join(canon, ref), "plate-bytes");
    const spec = JSON.parse(
      await readFile(join(canon, "specs", "example-set--frame1-the-arrival.json"), "utf8"),
    );
    spec.references = refs;
    const specPath = join(f.dir, "frame.json");
    writeFileSync(specPath, JSON.stringify(spec));
    const config = join(f.home, ".studio/config.yml");
    writeFileSync(
      config,
      (await readFile(config, "utf8")).replace(
        `universe_root: ${FIXTURE_UNIVERSE}`,
        `universe_root: ${canon}`,
      ),
    );
    const result = run(f, ["--spec", specPath, "--stage-refs", "--dry-run"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /source:\s+spec 1 — THE ARRIVAL/);
    assert.match(result.stdout, /references:\s+3/);
    assert.equal((result.stdout.match(/^staged: /gm) ?? []).length, 3);
  });
});
