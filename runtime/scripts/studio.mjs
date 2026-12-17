#!/usr/bin/env node
// studio — the studio writing CLI: the master script (`script`, from
// --brief) and its derivatives (`scenes`, `social-clips`, `tweet` /
// `x-posts` / `linkedin`, `youtube` / `short-video`, from an approved master
// script). The shared stage runner (arguments, usage log, console report)
// lives in runtime/scripts/lib; this entry only maps subcommands to stages and
// generators. Per-stage tool names preserve the usage-log identity each
// stage had as a separate CLI (studio-script, studio-scenes, studio-clips,
// studio-social, studio-video), and the scenes stage still fits scene
// durations to their narration before the draft is written.
import { main } from "./lib/run-stage.mjs";
import {
  STAGES as scriptStages,
  generators as scriptGenerators,
} from "./lib/studio/script-generate.mjs";
import {
  STAGES as scenesStages,
  generators as scenesGenerators,
} from "./lib/studio/scenes-generate.mjs";
import {
  STAGES as clipsStages,
  generators as clipsGenerators,
} from "./lib/studio/clips-generate.mjs";
import {
  STAGES as socialStages,
  generators as socialGenerators,
} from "./lib/studio/social-generate.mjs";
import {
  STAGES as videoStages,
  generators as videoGenerators,
} from "./lib/studio/video-generate.mjs";
import { fitDurations } from "./lib/studio/timing.mjs";

const stages = [...scriptStages, ...scenesStages, ...clipsStages, ...socialStages, ...videoStages];

const generators = {
  ...scriptGenerators,
  ...scenesGenerators,
  ...clipsGenerators,
  ...socialGenerators,
  ...videoGenerators,
};

const TOOLS = {
  script: "studio-script",
  scenes: "studio-scenes",
  "social-clips": "studio-clips",
  tweet: "studio-social",
  "x-posts": "studio-social",
  linkedin: "studio-social",
  youtube: "studio-video",
  "short-video": "studio-video",
};

const ALIASES = { clips: "social-clips" };

const USAGE = `usage: studio <stage> [options]
       studio --help

Stages (each takes --script <master-script.json> unless noted):
  script        --brief <text|@file>   master script from an idea or rough draft
  scenes        shot list for video generation
  clips         social clip metadata (stage: social-clips)
  tweet         tweet thread options
  x-posts       five X post options
  linkedin      LinkedIn post
  youtube       YouTube video script structure
  short-video   short-form video script beats

Options: --out <dir>, --model <model>, --dry-run`;

const [command, ...rest] = process.argv.slice(2);
const stage = ALIASES[command] ?? command;

if (command === "--help" || command === "-h") {
  console.log(USAGE);
  process.exit(0);
}
if (!stage || !(stage in TOOLS)) {
  console.error(USAGE);
  process.exit(2);
}

await main({
  tool: (stage) => TOOLS[stage],
  briefStage: "script",
  stages,
  generators,
  afterGenerate(result, stage) {
    if (stage !== "scenes") return;
    // A scene lasts as long as the line spoken over it. The model guesses; the
    // narration knows. Without this, the cut truncates speech or runs silent.
    const fitted = fitDurations(result.draft);
    const changed = fitted.filter(
      (s, i) => s.duration_seconds !== result.draft[i].duration_seconds,
    );
    if (changed.length)
      console.error(
        `timing:   ${changed.length} scene duration(s) fitted to their narration ` +
          `(${fitted.map((s) => s.duration_seconds).join("s, ")}s total ${fitted.reduce((a, s) => a + s.duration_seconds, 0)}s)`,
      );
    result.draft = fitted;
  },
  argv: ["--stage", stage, ...rest],
});
