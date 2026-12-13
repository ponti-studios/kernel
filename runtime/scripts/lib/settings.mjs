// Configuration for the studio skills.
//
// One source and one only: ~/.studio/config.yml. There is no environment
// variable, no dotenv, no $STUDIO_CONFIG, no search path and no default held in
// code — what the file says is what you get. Change a model, a path or the key
// by editing that file.
//
// Keys are flat: `model_image: qwen/qwen-image-2.1-turbo`. A missing key is
// missing; callers pass their own fallback when a tool cannot run without one.
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function configPath() {
  return join(homedir(), ".studio", "config.yml");
}

export function parseConfig(text) {
  const out = {};
  for (const raw of String(text).split("\n")) {
    const line = raw.replace(/(^|\s)#.*$/, "").trim();
    if (!line || !line.includes(":")) continue;
    const at = line.indexOf(":");
    const key = line.slice(0, at).trim();
    let value = line.slice(at + 1).trim();
    if (!key || !value) continue;
    // ~ expands at the start of the value and after a scheme prefix like file:
    value = value
      .replace(/^["']|["']$/g, "")
      .replace(/(^|:)~(?=\/|$)/g, (_m, lead) => lead + homedir());
    out[key] = value;
  }
  return out;
}

/** The whole config file as flat keys. Absent file means absent config. */
export function config(path = configPath()) {
  return existsSync(path) ? parseConfig(readFileSync(path, "utf8")) : {};
}

/** One key from the file, or the caller's fallback when the key is absent. */
export function setting(key, fallback) {
  const value = config()[key];
  if (value) return value;
  return typeof fallback === "function" ? fallback() : fallback;
}

/** True when the config file is readable by anyone but the owner. */
export function configFileIsGroupOrWorldReadable(path = configPath()) {
  if (!existsSync(path)) return false;
  return (statSync(path).mode & 0o077) !== 0;
}

/**
 * The key, or a message that says exactly where to put it. Skills call this
 * instead of reading the file themselves so the warning about a world-readable
 * file is issued once, in one place.
 */
export function apiKey(path = configPath()) {
  const key = config(path).openrouter_api_key;
  if (key) {
    if (configFileIsGroupOrWorldReadable(path)) {
      console.error(`warning: ${path} holds a key and is readable by other users — chmod 600 it`);
    }
    return key;
  }
  throw new Error(`openrouter_api_key is not set in ${path}`);
}

/** The one root for every generated media file; each kind is a subfolder. */
export function outputDir(...parts) {
  return join(
    setting("output_dir", () => join(homedir(), "Documents", "studio", "output")),
    ...parts,
  );
}

// Every environment name a skill still reads, and the config key behind it.
// Nothing here consults process.env: the right-hand side is the whole story.
const ENV_KEYS = {
  NODE_ENV: "node_env",
  STUDIO_ROOT: "studio_root",
  OPENROUTER_API_KEY: "openrouter_api_key",
  OPENROUTER_TEXT_MODEL: "model_text",
  OPENROUTER_VIDEO_MODEL: "model_video",
  OPENROUTER_SPEECH_MODEL: "model_speech",
  PETER_VOICE_ID: "peter_voice_id",
  STEWIE_VOICE_ID: "stewie_voice_id",
  DEFAULT_VOICE_ID: "default_voice_id",
  STUDIO_PRESS_ROOT: "press_root",
};

const NODE_ENVS = ["development", "test", "production"];

/**
 * The config as the object shape skills already expect, so a model id or a
 * voice id keeps arriving under its familiar name. Image model is deliberately
 * absent: image callers read `setting("model_image")`.
 */
export function loadEnv() {
  const file = config();
  const env = {};
  for (const [name, key] of Object.entries(ENV_KEYS)) {
    if (file[key] !== undefined) env[name] = file[key];
  }
  if (env.NODE_ENV !== undefined && !NODE_ENVS.includes(env.NODE_ENV)) {
    throw new Error(`node_env must be one of ${NODE_ENVS.join(", ")} (got "${env.NODE_ENV}")`);
  }
  return env;
}
