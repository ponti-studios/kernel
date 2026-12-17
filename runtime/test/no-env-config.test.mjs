// Config comes from ~/.studio/config.yml. This keeps the next script from quietly
// growing a new environment variable.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

// The runtime lives at runtime/ in this repo and is the only copy of the
// generation code; skills are thin wrappers that invoke the studio CLI.
const core = join(import.meta.dirname, "..");
const parent = join(core, "..");

function scripts(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (["node_modules", "test", ".build"].includes(entry.name)) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return scripts(path);
    return path.endsWith(".mjs") ? [path] : [];
  });
}

const roots = [core];

// Two documented rollback knobs stay environment-driven because a run needs
// them without editing ~/.studio/config.yml: STUDIO_LEGS=off turns retries off,
// STUDIO_STAGE_DIR points the reference cache somewhere else.
const ROLLBACK_ENV = /process\.env\.(STUDIO_LEGS|STUDIO_STAGE_DIR)\b/;

test("no script reads a STUDIO_ or OPENROUTER_ environment variable", () => {
  const files = roots.flatMap(scripts);
  assert.ok(files.length > 50, `scan matched only ${files.length} scripts — layout changed?`);
  const offenders = files.flatMap((path) =>
    readFileSync(path, "utf8")
      .split("\n")
      .map((line, i) => [line, `${relative(parent, path)}:${i + 1}`])
      .filter(([line]) => /process\.env(\.|\[["'`])(STUDIO_|OPENROUTER_)/.test(line))
      .filter(([line]) => !ROLLBACK_ENV.test(line))
      .map(([, where]) => where),
  );
  assert.deepEqual(offenders, []);
});
