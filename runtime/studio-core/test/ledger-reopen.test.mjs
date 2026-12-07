// One root that can't be opened must not poison later calls in the same process.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { appendEvent, readEvents } from "../scripts/lib/ledger.mjs";

const before = process.env.STUDIO_LEDGER_ROOT;
let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ledger-reopen-"));
});
afterEach(async () => {
  if (before === undefined) delete process.env.STUDIO_LEDGER_ROOT;
  else process.env.STUDIO_LEDGER_ROOT = before;
  await rm(dir, { recursive: true, force: true });
});

const event = { tool: "t", model: "m", stage: "render", provider: "openrouter" };

describe("ledger store", () => {
  it("keeps working after a root fails to open", async () => {
    const good = join(dir, "good");
    const bad = join(dir, "bad");
    await writeFile(bad, "a file, not a folder");

    process.env.STUDIO_LEDGER_ROOT = good;
    appendEvent({ ...event, idem: "one" });
    process.env.STUDIO_LEDGER_ROOT = bad;
    assert.throws(() => appendEvent({ ...event, idem: "two" }));
    process.env.STUDIO_LEDGER_ROOT = join(dir, "other");
    appendEvent({ ...event, idem: "three" });
    assert.equal(readEvents().length, 1);
    process.env.STUDIO_LEDGER_ROOT = good;
    assert.equal(readEvents().length, 1);
  });
});
