import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";

import { ledgeredTextModel, recordImageCall, recordSpeech } from "../scripts/lib/ledger-bridge.mjs";

const saved = process.env.STUDIO_LEDGER_LIB;
const dirs = [];
afterEach(async () => {
  if (saved === undefined) delete process.env.STUDIO_LEDGER_LIB;
  else process.env.STUDIO_LEDGER_LIB = saved;
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const base = { tool: "studio-test", model: "m", promptSha256: "hash", params: {}, generationId: "g", outputPath: "/tmp/out.png" };

describe("shared ledger bridge", () => {
  it("reports a missing ledger and returns null instead of throwing", async () => {
    process.env.STUDIO_LEDGER_LIB = join(tmpdir(), "no-such-ledger-dir-for-test");
    const errors = [];
    const original = console.error;
    console.error = (line) => errors.push(String(line));
    try {
      const result = await recordImageCall({ ...base, costUsd: 0.01 });
      assert.equal(result, null);
    } finally {
      console.error = original;
    }
    assert.match(errors.join("\n"), /^ledger: /);
  });

  it("tags each event with the tool that rendered it and never estimates a missing price", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bridge-ledger-"));
    dirs.push(dir);
    await writeFile(
      join(dir, "ledger.mjs"),
      `export function appendEvent(event) { globalThis.__event = event; return { event: { id: "e1" } }; }
       export function registerAsset() { return { asset: { sha256: "abc" } }; }`,
    );
    await writeFile(
      join(dir, "prices.mjs"),
      `export const PRICE_BOOK = "test"; export function estimateImage() { throw new Error("must not estimate"); }`,
    );
    process.env.STUDIO_LEDGER_LIB = dir;
    const unpriced = await recordImageCall({ ...base, tool: "studio-videogen", costUsd: null });
    assert.equal(globalThis.__event.tool, "studio-videogen");
    assert.deepEqual(unpriced.cost, { usd: null, source: "unknown", price_book: "test", basis: "provider did not report a price" });
  });

  it("gives a speech call with no generation id its own idempotency key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bridge-ledger-"));
    dirs.push(dir);
    await writeFile(
      join(dir, "ledger.mjs"),
      `export function appendEvent(event) { (globalThis.__events ??= []).push(event); return { event: { id: "e1" } }; }
       export function registerAsset() { return { asset: { sha256: "abc" } }; }`,
    );
    await writeFile(join(dir, "prices.mjs"), `export const PRICE_BOOK = "test";`);
    process.env.STUDIO_LEDGER_LIB = dir;
    globalThis.__events = [];
    const speech = { tool: "studio-speech", model: "m", voice: "v", text: "hi", costUsd: 0.01, outputPath: "/tmp/a.mp3" };
    await recordSpeech(speech);
    await recordSpeech(speech);
    const [first, second] = globalThis.__events;
    assert.ok(first.idem && second.idem && first.idem !== second.idem);
    assert.equal(first.provider_request_id, null);
    await recordSpeech({ ...speech, generationId: "gen-1" });
    assert.equal(globalThis.__events[2].idem, "gen-1");
  });

  it("records every text call, failed ones included, and passes the outcome through", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bridge-ledger-"));
    dirs.push(dir);
    await writeFile(
      join(dir, "ledger.mjs"),
      `export function appendEvent(event) { globalThis.__text.push(event); return { event: { id: "e" + globalThis.__text.length } }; }
       export function registerAsset() { throw new Error("text has no asset"); }`,
    );
    await writeFile(join(dir, "prices.mjs"), `export const PRICE_BOOK = "test";`);
    process.env.STUDIO_LEDGER_LIB = dir;
    globalThis.__text = [];
    const reply = { content: "not json", providerRequestId: "r1", usage: { promptTokens: 3, completionTokens: 4, costUsd: 0.002 } };
    const failure = Object.assign(new Error("openrouter text 500"), { providerRequestId: "r2" });
    const replies = [async () => reply, async () => { throw failure; }];
    const model = ledgeredTextModel({ generate: () => replies.shift()() }, { tool: "studio-script", stage: "script", model: "m" });

    assert.equal(await model.generate({ user: "idea" }), reply);
    await assert.rejects(model.generate({ user: "idea" }), failure);

    const [good, bad] = globalThis.__text;
    assert.deepEqual([good.status, good.cost.usd, good.tokens, good.provider_request_id], ["succeeded", 0.002, { in: 3, out: 4 }, "r1"]);
    assert.deepEqual([bad.status, bad.error, bad.cost.usd, bad.provider_request_id], ["failed", "openrouter text 500", null, "r2"]);
    assert.deepEqual(model.eventIds, ["e1", "e2"]);
    assert.ok(good.prompt_sha256 && !JSON.stringify(good).includes("idea"));
  });
});
