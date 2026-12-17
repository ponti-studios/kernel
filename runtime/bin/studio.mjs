#!/usr/bin/env node
// studio — generate images, video, speech and scripts via OpenRouter.
//
// One dispatcher over the pipeline CLIs in ../scripts. Configuration lives in
// ~/.studio/config.yml; every generation is recorded in the ai.db ledger
// (`ledger_root` in that config). Needs Node >= 24 and ffmpeg on PATH.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { setting } from "../scripts/lib/settings.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = join(HERE, "..", "scripts");

const TEXT_STAGES = [
  "script",
  "scenes",
  "clips",
  "social-clips",
  "tweet",
  "x-posts",
  "linkedin",
  "youtube",
  "short-video",
];
const VIDEO_STAGES = [
  "voiceover",
  "keyframes",
  "animatic",
  "clips",
  "assemble",
  "captions",
  "deliver",
  "timings",
  "runs",
  "check-media",
];

const USAGE = `usage: studio <command> [options]

generate (OpenRouter):
  image --spec <frame-spec.json> [--out <file>] [--dry-run] [--meta]
  video <stage> [options]        stages: ${VIDEO_STAGES.join(", ")}
  podcast --source <script> --out <episode.mp3> [--dry-run]
  speak                          one utterance: JSON on stdin, audio file out
  keyframes                      alias for: video keyframes
  check-image                    image toolchain readiness (no generation)
  check-podcast                  podcast toolchain readiness (no generation)

local tools (Python on PATH — put the tool's venv first, see the procedures):
  upscale <in> <out> [--outscale 2] [--arch srvgg|rrdb] [--weights <pth>]
  transparent <photo> [--out <png>] [--model <name>] [--trim] [--check <png>]

writing pipeline (master script and its derivatives):
  script --brief <text>          rough idea -> master script
  scenes|clips|social-clips|tweet|x-posts|linkedin|youtube|short-video --script <file>

universe (your character canon):
  universe init                  create a starter canon at universe_root
  universe compile <spec.json>   frame spec -> prompt, against your canon
  universe list                  characters, outfits and heights in your canon
  universe check                 byte-exact fixture check of the compiler

ledger (ai.db — every generation, past and future):
  ledger emit|asset|index|report|verify|backfill|gc|reprice|reprice-speech

config: ~/.studio/config.yml (openrouter_api_key, model_*, ledger_root, universe_root)
`;

function run(script, args) {
  const result = spawnSync(process.execPath, [script, ...args], { stdio: "inherit" });
  process.exit(result.status ?? 1);
}

function runPython(script, args) {
  const result = spawnSync("python3", [script, ...args], { stdio: "inherit" });
  if (result.error) {
    console.error(`studio: python3 not found on PATH (${result.error.message})`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

function universeInit() {
  const root = setting("universe_root", () => join(homedir(), ".studio", "universe"));
  const candidates = [join(root, "registry", "registry.json"), join(root, "registry.json")];
  const existing = candidates.find((p) => existsSync(p));
  if (existing) {
    console.error(`universe: a canon already exists at ${existing} — not overwriting.`);
    process.exit(1);
  }
  const template = join(SCRIPTS, "lib", "universe", "template");
  mkdirSync(root, { recursive: true });
  cpSync(template, root, { recursive: true });
  console.log(`universe: starter canon created at ${root}`);
  console.log("  edit registry/registry.json and bibles/, then: studio universe list");
}

const [command, ...rest] = process.argv.slice(2);

if (!command || command === "-h" || command === "--help") {
  (command ? process.stdout : process.stderr).write(USAGE);
  process.exit(command ? 0 : 2);
}

if (TEXT_STAGES.includes(command)) {
  run(join(SCRIPTS, "studio.mjs"), [command, ...rest]);
} else if (command === "image") {
  run(join(SCRIPTS, "image", "generate-image.mjs"), rest);
} else if (command === "check-image") {
  run(join(SCRIPTS, "image", "check-imagegen.mjs"), rest);
} else if (command === "keyframes") {
  run(join(SCRIPTS, "video", "keyframes.mjs"), rest);
} else if (command === "video") {
  const [stage, ...stageArgs] = rest;
  if (!VIDEO_STAGES.includes(stage)) {
    console.error(`usage: studio video <stage> [options]  (stages: ${VIDEO_STAGES.join(", ")})`);
    process.exit(2);
  }
  run(join(SCRIPTS, "video", `${stage}.mjs`), stageArgs);
} else if (command === "podcast") {
  run(join(SCRIPTS, "podcast", "podcast.mjs"), rest);
} else if (command === "check-podcast") {
  run(join(SCRIPTS, "podcast", "check-podcast.mjs"), rest);
} else if (command === "upscale") {
  runPython(join(SCRIPTS, "tools", "upscale.py"), rest);
} else if (command === "transparent") {
  runPython(join(SCRIPTS, "tools", "remove_background.py"), rest);
} else if (command === "speak") {
  run(join(SCRIPTS, "speak.mjs"), rest);
} else if (command === "record-call") {
  run(join(SCRIPTS, "record-call.mjs"), rest);
} else if (command === "ledger") {
  run(join(SCRIPTS, "lib", "cli.mjs"), rest);
} else if (command === "universe") {
  const [sub, ...subArgs] = rest;
  if (sub === "init") universeInit();
  else if (sub === "compile") run(join(SCRIPTS, "lib", "universe", "compile-frame.mjs"), subArgs);
  else if (sub === "list") run(join(SCRIPTS, "lib", "universe", "registry-report.mjs"), subArgs);
  else if (sub === "check") run(join(SCRIPTS, "lib", "universe", "check-fixtures.mjs"), subArgs);
  else {
    console.error("usage: studio universe init|compile|list|check [options]");
    process.exit(2);
  }
} else {
  console.error(`studio: unknown command '${command}'\n\n${USAGE}`);
  process.exit(2);
}
