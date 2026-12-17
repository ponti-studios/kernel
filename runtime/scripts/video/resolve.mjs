import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

// The shared runtime lives beside this file: video code sits in
// runtime/scripts/video/, the shared libraries in runtime/scripts/lib/.
// Config parsing, providers and usage handling all come from there.
import { apiKey, setting } from "../lib/settings.mjs";

export { setting };
export { apiKey };

const CORE = join(import.meta.dirname, "..", "lib");
// Locates the studio media toolchain.
//
// The ONLY place that knows where the implementation lives. At port time set
// these env vars at the ported modules and nothing else changes.

export function studioRoot() {
  return setting("studio_root", () => join(homedir(), "Developer", "studio"));
}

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

// Voice resolution, mirroring the app (apps/web/src/lib/server/api.ts):
// an explicit voice_id wins; the named voices fall back to the default when
// their env var is unset or empty.
export function voiceIdForScene(scene, env) {
  if (scene.voice_id) return { id: scene.voice_id, why: "scene.voice_id" };
  if (scene.voice === "peter" && env.PETER_VOICE_ID) {
    return { id: env.PETER_VOICE_ID, why: "PETER_VOICE_ID" };
  }
  if (scene.voice === "stewie" && env.STEWIE_VOICE_ID) {
    return { id: env.STEWIE_VOICE_ID, why: "STEWIE_VOICE_ID" };
  }
  const fellBack = scene.voice ? ` (scene asked for '${scene.voice}', not configured)` : "";
  return { id: env.DEFAULT_VOICE_ID, why: `DEFAULT_VOICE_ID${fellBack}` };
}

// A scenes draft is a top-level JSON array of scene objects; accept an artifact
// wrapper too, and validate through the editorial schema.
export async function readScenes(path) {
  const { scenesDraftSchema } = await load("editorial");
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const candidate = Array.isArray(raw) ? raw : (raw.scenes ?? raw.draft);
  let scenes;
  try {
    scenes = scenesDraftSchema.parse(candidate);
  } catch (err) {
    throw new Error(`${path} is not a scenes draft: ${err.message}`);
  }
  const base = dirname(resolve(path));
  const ids = new Set();
  scenes.forEach((scene) => {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(scene.id) || ids.has(scene.id)) {
      throw new Error(
        `${path}: scene id must be unique and contain only letters, numbers, underscores or hyphens: ${scene.id}`,
      );
    }
    ids.add(scene.id);
    if (Boolean(scene.prompt) === Boolean(scene.spec)) {
      throw new Error(`${path}: scene '${scene.id}' needs exactly one of prompt or spec`);
    }
    if (scene.spec) scene.specPath = resolve(base, scene.spec);
  });
  return scenes;
}
