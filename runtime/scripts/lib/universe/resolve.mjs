// Locating canon: this is the ONE place that knows where anything lives.
//
// The compiler ships in the runtime package (`runtime/scripts/lib/universe/`)
// but the canon does NOT: end users create their own character references, so
// canon is user data, resolved from `~/.studio/config.yml`:
//
//   universe_root                                     explicit canon root (when set)
//   ~/.studio/universe/                               the default user canon
//     registry/registry.json   (or flat registry.json)  pointers + rules + data
//     bibles/<character-id>/PROMPT.md                   the facts, verbatim blocks
//
// `runtime/scripts/lib/universe/template/` is the starter canon `universe init`
// copies into that user directory; it is never read as live canon. The test
// fixture canon lives at `runtime/test/fixtures-universe/` (see
// `FIXTURE_UNIVERSE_DIR` below) and is used only by the tests / fixture harness.
//
// A studio checkout is still *understood* for app-parity checks (the optional
// TypeScript dist build), but it is never a fallback canon root.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { apiKey, config, configPath, setting } from "../settings.mjs";

export { apiKey, config, configPath, setting };

export {
  SchemaError,
  validateCastEntry,
  validateCharacter,
  validateExtractionRule,
  validateFrameSpec,
  validateOutfit,
  validatePlate,
  validateProp,
  validateRegistry,
} from "./schemas.mjs";
export {
  REGISTRY_CANDIDATES,
  biblePath,
  character,
  hasCharacter,
  hasRegistry,
  listCharacters,
  listOutfits,
  listTails,
  loadRegistry,
  referenceImagesForSpec,
  referencedFiles,
  registryPath,
} from "./registry.mjs";

// ---------------------------------------------------------------------------
// where this package lives (no skill directory any more)
// ---------------------------------------------------------------------------

/** This directory: `runtime/scripts/lib/universe/`. */
export const LIB_DIR = dirname(fileURLToPath(import.meta.url));
/** The runtime package root: `runtime/`. */
export const RUNTIME_DIR = join(LIB_DIR, "..", "..", "..");
/** The ported compiler in this package — byte-exact against the TS original. */
export const COMPILER_PATH = join(LIB_DIR, "compile.mjs");
/** Starter canon copied to the user canon dir by `universe init`. */
export const TEMPLATE_DIR = join(LIB_DIR, "template");
/** Fixture canon used by the tests and the fixture harness. */
export const FIXTURE_UNIVERSE_DIR = join(RUNTIME_DIR, "test", "fixtures-universe");
/** The fixture baseline: `<dir>/specs/*.json` + `<dir>/expected/*.prompt.txt`. */
export const FIXTURES_DIR = FIXTURE_UNIVERSE_DIR;

// ---------------------------------------------------------------------------
// the studio checkout (optional, app parity only)
// ---------------------------------------------------------------------------

/** Where a studio checkout would be, if there is one. */
export function studioRoot() {
  return setting("studio_root", () => join(homedir(), "Developer", "studio"));
}

/**
 * The built TypeScript compiler, when a checkout with a build is present.
 * @returns {string | null} null means "no app-parity check possible here"
 */
export function distCompilerEntry() {
  const candidates = [
    setting("universe_entry"),
    join(studioRoot(), "packages/universe/dist/index.js"),
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) ?? null;
}

/**
 * @returns {string} the dist entry
 * @throws when no build exists — says how to get one, never guesses
 */
export function universeEntry() {
  const found = distCompilerEntry();
  if (found) return found;
  throw new Error(
    "the TypeScript compiler is not available — this package compiles prompts from its own\n" +
      "compile.mjs, so nothing is broken. Only app-parity checks (--compiler dist) need\n" +
      "the original build:\n" +
      `  expected ${join(studioRoot(), "packages/universe/dist/index.js")}\n` +
      "  or set universe_entry in ~/.studio/config.yml to a built dist/index.js",
  );
}

// ---------------------------------------------------------------------------
// the universe root (the user's canon)
// ---------------------------------------------------------------------------

/** The default user canon directory when `universe_root` is not configured. */
export function defaultUniverseRoot() {
  return join(homedir(), ".studio", "universe");
}

/**
 * Why this root was chosen — `config`, `user`, or `explicit --root`. Reporting
 * code prints it so "which canon did that prompt come from?" is answerable.
 * @param {string} root
 */
export function universeRootSource(root) {
  if (config().universe_root && root === config().universe_root)
    return `config universe_root (${configPath()})`;
  if (root === defaultUniverseRoot()) return "user canon (~/.studio/universe)";
  if (root === join(studioRoot(), "universe")) return "studio checkout";
  return "explicit --root";
}

/**
 * Where the canon is: the `universe_root` config key, or the user canon
 * directory `~/.studio/universe`. This is a pure setting lookup — it does not
 * probe for a registry and never falls back to shipped package data (there is
 * none: the template is a starter, not a canon). If the directory holds no
 * registry, `loadRegistry`/`registryPath` fail naming every candidate tried,
 * which is the `universe init` prompt.
 *
 * @returns {string} absolute universe root
 */
export function universeRoot() {
  return setting("universe_root", () => defaultUniverseRoot());
}

/** The fixture baseline directory: `<dir>/specs/` + `<dir>/expected/`. */
export function fixturesDir() {
  return FIXTURE_UNIVERSE_DIR;
}

// ---------------------------------------------------------------------------
// compilers
// ---------------------------------------------------------------------------

const REQUIRED_EXPORTS = ["compileSpec", "loadRegistry", "loadSpec", "validate"];

async function assertCompiler(mod, label) {
  for (const fn of REQUIRED_EXPORTS) {
    if (typeof mod[fn] !== "function") throw new Error(`${label} is missing ${fn}()`);
  }
  return mod;
}

/**
 * The ported compiler in this package. Supports both voices; needs no build and
 * no checkout. Loaded by package-relative path, so "compile a prompt" cannot
 * quietly start depending on a monorepo.
 */
export async function loadLocalCompiler() {
  const mod = await import(COMPILER_PATH);
  return assertCompiler(mod, "the local compiler (runtime/scripts/lib/universe/compile.mjs)");
}

/** The original TypeScript build — legacy voice only, for app parity. */
export async function loadCompiler() {
  const entry = universeEntry();
  const mod = await import(entry);
  return assertCompiler(mod, `the dist compiler at ${entry} — wrong or stale build?`);
}
