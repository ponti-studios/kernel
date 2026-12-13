// Root resolution: the user's own canon is the canon. Configuration comes from
// ~/.studio/config.yml (`universe_root`), defaulting to ~/.studio/universe —
// never to shipped package data. Every case points HOME at a scratch directory
// holding that file and imports a fresh module.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import {
  FIXTURES_DIR,
  FIXTURE_UNIVERSE_DIR,
  TEMPLATE_DIR,
} from "../scripts/lib/universe/resolve.mjs";

const scratch = mkdtempSync(join(tmpdir(), "universe-resolve-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const fixtureRegistry = join(FIXTURE_UNIVERSE_DIR, "registry", "registry.json");

/** Import a fresh copy of resolve.mjs with HOME pointed at `home`. */
async function withConfig(text, fn) {
  const home = mkdtempSync(join(scratch, "home-"));
  mkdirSync(join(home, ".studio"), { recursive: true });
  if (text !== undefined) writeFileSync(join(home, ".studio", "config.yml"), text);
  const previous = process.env.HOME;
  process.env.HOME = home;
  try {
    const mod = await import(`../scripts/lib/universe/resolve.mjs?fresh=${Math.random()}`);
    return await fn(mod, home);
  } finally {
    process.env.HOME = previous;
  }
}

test("with no configuration at all, canon resolves to the user canon directory", async () => {
  await withConfig(undefined, async (mod, home) => {
    const expected = join(home, ".studio", "universe");
    assert.equal(mod.defaultUniverseRoot(), expected);
    assert.equal(mod.universeRoot(), expected);
    assert.match(mod.universeRootSource(expected), /user canon/);
  });
});

test("a configured root is honoured verbatim — there is no package-data fallback", async () => {
  const gone = join(scratch, "gone");
  await withConfig(`universe_root: ${gone}\n`, async (mod) => {
    assert.equal(mod.universeRoot(), gone);
    assert.notEqual(mod.universeRoot(), TEMPLATE_DIR);
    assert.equal(mod.hasRegistry(mod.universeRoot()), false);
    assert.throws(() => mod.loadRegistry(mod.universeRoot()), /no registry found/);
  });

  // Even a populated default user canon does not shadow an explicit setting.
  await withConfig(`universe_root: ${gone}\n`, async (mod, home) => {
    const def = join(home, ".studio", "universe");
    mkdirSync(join(def, "registry"), { recursive: true });
    copyFileSync(fixtureRegistry, join(def, "registry", "registry.json"));
    assert.equal(mod.universeRoot(), gone);
  });
});

test("a valid configured universe_root (flat layout) is honoured", async () => {
  const root = join(scratch, "flat-universe");
  mkdirSync(root, { recursive: true });
  copyFileSync(fixtureRegistry, join(root, "registry.json"));
  await withConfig(`universe_root: ${root}\n`, async (mod) => {
    assert.equal(mod.universeRoot(), root);
    assert.equal(mod.registryPath(root), join(root, "registry.json"));
  });
});

test("a config-file universe_root (nested registry/ layout) is honoured and labelled", async () => {
  const root = join(scratch, "configured-universe");
  mkdirSync(join(root, "registry"), { recursive: true });
  copyFileSync(fixtureRegistry, join(root, "registry", "registry.json"));

  await withConfig(`universe_root: ${root}\n`, async (mod) => {
    assert.equal(mod.universeRoot(), root);
    assert.match(mod.universeRootSource(root), /config universe_root/);
  });
});

test("the default user canon is used when it holds a registry and nothing is configured", async () => {
  await withConfig(undefined, async (mod, home) => {
    const def = join(home, ".studio", "universe");
    mkdirSync(join(def, "registry"), { recursive: true });
    copyFileSync(fixtureRegistry, join(def, "registry", "registry.json"));
    assert.equal(mod.universeRoot(), def);
    assert.deepEqual(mod.listCharacters(mod.loadRegistry(def)), [
      "example-hero",
      "example-costume",
    ]);
  });
});

test("setting: the file wins, and the environment is not consulted", async () => {
  const previous = process.env.STUDIO_ROOT;
  process.env.STUDIO_ROOT = "/from-the-env";
  try {
    await withConfig("studio_root: ~/from-the-file\n", async (mod, home) => {
      const expanded = join(home, "from-the-file");
      assert.equal(mod.setting("studio_root", "/default"), expanded);
      assert.equal(
        mod.setting("studio_root", () => "/computed"),
        expanded,
      );
      assert.equal(mod.setting("missing_key", "/default"), "/default");
    });
  } finally {
    if (previous === undefined) delete process.env.STUDIO_ROOT;
    else process.env.STUDIO_ROOT = previous;
  }
});

test("the fixture baseline and template resolve inside the runtime package", async () => {
  await withConfig(undefined, async (mod) => {
    assert.equal(mod.FIXTURES_DIR, FIXTURES_DIR);
    assert.equal(mod.fixturesDir(), FIXTURE_UNIVERSE_DIR);
    assert.ok(mod.FIXTURES_DIR.startsWith(join(import.meta.dirname, "..")));
    assert.equal(
      TEMPLATE_DIR,
      join(import.meta.dirname, "..", "scripts", "lib", "universe", "template"),
    );
    assert.equal(mod.COMPILER_PATH, join(mod.LIB_DIR, "compile.mjs"));
  });
});
