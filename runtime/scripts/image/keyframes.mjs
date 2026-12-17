#!/usr/bin/env node
// Compatibility entrypoint; scene keyframe orchestration belongs to Videogen.
// (Was generate-image/scripts/keyframes.sh, which exec'd the video stage.)
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const result = spawnSync(
  "node",
  [join(import.meta.dirname, "..", "video", "keyframes.mjs"), ...process.argv.slice(2)],
  {
    stdio: "inherit",
  },
);
process.exit(result.status ?? 1);
