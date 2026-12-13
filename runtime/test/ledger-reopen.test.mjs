// One root that can't be opened must not poison later calls in the same process.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { appendEvent, readEvents } from "../scripts/lib/ledger.mjs";

const home = process.env.HOME;
let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ledger-reopen-"));
  await mkdir(join(dir, ".studio"));
  process.env.HOME = dir;
});
afterEach(async () => {
  process.env.HOME = home;
  await rm(dir, { recursive: true, force: true });
});

const useRoot = (root) => writeFileSync(join(dir, ".studio", "config.yml"), `ledger_root: ${root}\n`);

const event = { tool: "t", model: "m", stage: "render", provider: "openrouter" };

describe("ledger store", () => {
  it("keeps working after a root fails to open", async () => {
    const good = join(dir, "good");
    const bad = join(dir, "bad");
    await writeFile(bad, "a file, not a folder");

    useRoot(good);
    appendEvent({ ...event, idem: "one" });
    useRoot(bad);
    assert.throws(() => appendEvent({ ...event, idem: "two" }));
    useRoot(join(dir, "other"));
    appendEvent({ ...event, idem: "three" });
    assert.equal(readEvents().length, 1);
    useRoot(good);
    assert.equal(readEvents().length, 1);
  });
});
