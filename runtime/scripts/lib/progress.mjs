// Job progress for image and video generation.
//
// Each generation writes a small JSON file to the jobs folder.
//
// Video progress is an estimate: the provider reports status, not percent, so the bar
// fills against the expected length and stops at 95% until the clip is back.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { setting } from "./settings.mjs";

export const JOBS_DIR = setting("jobs_dir", () =>
  join(homedir(), "Documents", "studio", "runtime", "jobs"),
);

// Typical wait per kind, in seconds. Used only to fill the estimate bar.
const EXPECT = { image: 40, video: 240 };

function writeAtomic(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, path);
}

// Start a job. Returns an id to update or finish it with.
export function startJob({ kind, label, model }) {
  const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  writeAtomic(join(JOBS_DIR, `${id}.json`), {
    id,
    kind,
    label,
    model,
    status: "running",
    detail: "queued",
    started_at: now,
    updated_at: now,
    pid: process.pid,
    expect_seconds: EXPECT[kind] ?? 60,
  });
  return id;
}

export function updateJob(id, patch) {
  const path = join(JOBS_DIR, `${id}.json`);
  if (!existsSync(path)) return;
  const job = JSON.parse(readFileSync(path, "utf8"));
  writeAtomic(path, { ...job, ...patch, updated_at: new Date().toISOString() });
}

export function finishJob(id, { ok, detail }) {
  updateJob(id, {
    status: ok ? "done" : "failed",
    detail: detail ?? (ok ? "done" : "failed"),
    progress: ok ? 1 : undefined,
  });
}

// Run fn as a job: the job is finished done or failed, and the error still propagates.
export async function withJob(opts, fn) {
  const id = startJob(opts);
  try {
    const result = await fn(id);
    finishJob(id, { ok: true });
    return result;
  } catch (err) {
    finishJob(id, { ok: false, detail: err?.message ?? "failed" });
    throw err;
  }
}
