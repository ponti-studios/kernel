import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// This module lives in runtime/scripts/image/, beside the image pipeline it
// serves. The shared runtime lives one directory up in runtime/scripts/lib/:
// config parsing, providers and usage handling all come from there.
import { apiKey, setting } from "../lib/settings.mjs";

export { setting };
export { apiKey };

const CORE = join(import.meta.dirname, "..", "lib");
const REPO = join(import.meta.dirname, "..", "..", "..");
// Locates the studio image toolchain.
//
// The ONLY place that knows where the implementation lives. At port time set
// these env vars at the ported modules and nothing else changes.

export function studioRoot() {
  return setting("studio_root", () => REPO);
}

// The canon lives under ~/.studio/universe unless configured otherwise.
export function universeRoot() {
  return setting("universe_root", () => join(homedir(), ".studio", "universe"));
}

const MODULES = {
  config: () => import(join(CORE, "settings.mjs")),
  providers: async () => ({
    ...(await import(join(CORE, "images.mjs"))),
    ...(await import(join(CORE, "video.mjs"))),
    ...(await import(join(CORE, "speech.mjs"))),
    ...(await import(join(CORE, "text.mjs"))),
    ...(await import(join(CORE, "media.mjs"))),
    ...(await import(join(CORE, "usage.mjs"))),
  }),
  editorial: () => import(join(CORE, "scene-schema.mjs")),
  universe: () => import(join(CORE, "universe", "compile.mjs")),
  "universe-registry": () => import(join(CORE, "universe", "registry.mjs")),
};

export async function load(which) {
  const mod = MODULES[which];
  if (!mod) throw new Error(`unknown module '${which}' (have: ${Object.keys(MODULES).join(", ")})`);
  return mod();
}

export const IMAGE_MIME = {
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

// A frame spec may be the bare spec or an artifact wrapper. Structural check
// only: the authoritative validation is the compiler's own validate(), which
// refuses with a named code — the ported compiler deliberately does not ship a
// duplicate schema.
export async function readSpec(path) {
  const { compileSpec, loadRegistry } = await load("universe");
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const candidate = raw?.frameSpec ?? raw?.draft ?? raw;
  if (!candidate || typeof candidate !== "object") {
    throw new Error(`${path} does not contain a frame spec object`);
  }
  for (const field of ["frame", "title", "master", "floorplan", "cast"]) {
    if (!(field in candidate)) {
      throw new Error(`${path} is not a frame spec: missing ${field}`);
    }
  }
  return candidate;
}

// Validate a spec against a registry, reporting the compiler's named code.
export async function validateSpec(spec) {
  const { validate, loadRegistry } = await load("universe");
  validate(spec, loadRegistry(universeRoot()));
}
