// Config comes from ~/.studio/config.yml. This keeps the next script from quietly
// growing a new environment variable.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

// The runtime lives at runtime/ in this repo; skills import it by repo-relative path.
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

// The runtime itself, plus the studio procedures that import it in this repo.
const roots = [core, join(parent, "skills", "studio-workflows", "references")];

test("no script reads a STUDIO_ or OPENROUTER_ environment variable", () => {
  const offenders = roots.flatMap(scripts).flatMap((path) =>
    readFileSync(path, "utf8")
      .split("\n")
      .map((line, i) => [line, `${relative(parent, path)}:${i + 1}`])
      .filter(([line]) => /process\.env(\.|\[["'`])(STUDIO_|OPENROUTER_)/.test(line))
      .map(([, where]) => where),
  );
  assert.deepEqual(offenders, []);
});
