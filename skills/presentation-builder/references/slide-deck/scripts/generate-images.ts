#!/usr/bin/env bun
/**
 * Generate one slide image per prompt.
 *
 * Use the canonical studio-imagegen CLI through --command '<shell>'
 * (or $SLIDE_IMAGE_COMMAND). It runs once per attempt and reads:
 *         SLIDE_PROMPT_FILE  the slide's prompt file (read it, never write it)
 *         SLIDE_OUTPUT       where the image must be written (a temporary path)
 *         SLIDE_ASPECT       "16:9"
 *         SLIDE_NUMBER       the two-digit slide number
 *
 * The first slide runs alone. If it fails, nothing else is spent. The rest then
 * run a few at a time, and a failure that would hit every slide stops the batch.
 *
 * An image replaces a slide only once it is complete and 16:9; the old one is
 * backed up. A slide is redone when it is missing, broken, or its prompt changed.
 *
 * `--check` validates slide images generated through studio-imagegen or prepared
 * elsewhere, without making provider calls.
 *
 * Usage:
 *   bun generate-images.ts <slide-deck-dir> --command CMD
 *       [--only 01,03] [--concurrency 4] [--timeout-min 4] [--retries 1] [--force] [--dry-run]
 *   bun generate-images.ts <slide-deck-dir> --check [--only 01,03]
 */
import { spawn, type ChildProcess } from "child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "fs";
import { basename, join, resolve as resolvePath } from "path";
import { parseArgs, positiveNumber, slideList, UsageError, wholeNumber } from "./cli";
import {
  ASPECT,
  backupIfPresent,
  imageCandidates,
  isSlideShape,
  readImageFile,
  readManifest,
  recordSlide,
  selectPrompts,
  slideKey,
  slideState,
  type ImageSize,
} from "./slides";

/** `costUsd` is what the backend said this attempt cost. Absent means unknown, not free. */
export type AttemptOutcome = ({ ok: true } | { ok: false; reason: string; retry: boolean; fatal: boolean }) & {
  costUsd?: number;
};

/** Everything a backend needs to make one image. */
export interface SlideJob {
  /** Two-digit slide number. */
  number: string;
  promptPath: string;
  /** Temporary path to write; it becomes the slide only if the image is good. */
  output: string;
  /** The slide file this will become. */
  finalOutput: string;
  logPath: string;
  signal: AbortSignal;
}

export type Backend = (job: SlideJob) => Promise<AttemptOutcome>;

export interface AttemptOptions {
  command: string;
  args: string[];
  /** Extra environment for the child, merged over the current one. */
  env?: Record<string, string>;
  stdin?: string;
  outputPath: string;
  logPath: string;
  timeoutMs: number;
  pollMs?: number;
  graceMs?: number;
  signal?: AbortSignal;
}

export type AttemptStatus = "ok" | "timeout" | "no-output" | "interrupted";

export interface AttemptResult {
  status: AttemptStatus;
  pid: number | undefined;
  exitCode: number | null;
  elapsedMs: number;
}

/** A command may write the path it was given, or the same name as a JPEG. */
function outputVariants(path: string): string[] {
  return [path, path.replace(/\.png$/, ".jpg"), path.replace(/\.png$/, ".jpeg")];
}

/** The first complete image the backend wrote, whatever its shape. */
function completedOutput(path: string): string | null {
  return outputVariants(path).find((candidate) => readImageFile(candidate)) ?? null;
}

function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    // The group is already gone.
  }
}

/**
 * Run one attempt as a process group and watch its output file. Resolves once a
 * complete image lands, the command exits, time runs out or the run is
 * interrupted, and never leaves a stray group behind. Killing the group, not
 * just the parent, is what stops a stalled image call from hanging the batch.
 */
export function runAttempt(options: AttemptOptions): Promise<AttemptResult> {
  const pollMs = options.pollMs ?? 2000;
  const graceMs = options.graceMs ?? 5000;
  const started = Date.now();
  if (options.signal?.aborted) {
    return Promise.resolve({ status: "interrupted", pid: undefined, exitCode: null, elapsedMs: 0 });
  }
  const logFd = openSync(options.logPath, "w");

  return new Promise((resolve) => {
    const child = spawn(options.command, options.args, {
      detached: true,
      env: { ...process.env, ...options.env },
      stdio: ["pipe", logFd, logFd],
    });
    closeSync(logFd);

    let settled = false;
    let exitCode: number | null = null;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const exited = () => child.exitCode !== null || child.signalCode !== null;

    const finish = (status: AttemptStatus) => {
      if (settled) return;
      settled = true;
      clearInterval(poll);
      clearTimeout(deadline);
      clearTimeout(grace);
      options.signal?.removeEventListener("abort", interrupt);
      resolve({ status, pid: child.pid, exitCode, elapsedMs: Date.now() - started });
    };

    // Kill the group and resolve only once the leader is reaped, so a killed
    // child never lingers as a zombie that looks alive.
    const reap = (status: AttemptStatus) => {
      if (settled) return;
      const running = !exited();
      killGroup(child, "SIGKILL");
      if (!running) return finish(status);
      clearInterval(poll);
      clearTimeout(deadline);
      clearTimeout(grace);
      child.removeAllListeners("exit");
      const cap = setTimeout(() => finish(status), 1000);
      child.once("exit", (code) => {
        exitCode = code;
        clearTimeout(cap);
        finish(status);
      });
    };

    child.on("error", () => finish("no-output"));
    child.on("exit", (code) => {
      exitCode = code;
      reap(completedOutput(options.outputPath) ? "ok" : "no-output");
    });
    child.stdin?.on("error", () => {
      // The child may exit before reading its prompt; the output check decides.
    });
    child.stdin?.end(options.stdin ?? "");

    const interrupt = () => reap("interrupted");
    options.signal?.addEventListener("abort", interrupt, { once: true });

    const poll = setInterval(() => {
      if (!completedOutput(options.outputPath)) return;
      clearInterval(poll);
      // Give a clean exit a moment, then clear whatever is still running.
      grace = setTimeout(() => reap("ok"), graceMs);
    }, pollMs);

    const deadline = setTimeout(() => {
      reap(completedOutput(options.outputPath) ? "ok" : "timeout");
    }, options.timeoutMs);
  });
}

/** The end of an attempt's log, so a failure says why. */
function logTail(path: string, limit = 400): string {
  if (!existsSync(path)) return "";
  const text = readFileSync(path, "utf8").trim();
  return text ? `; log: ${text.slice(-limit)}` : "";
}

export function commandBackend(
  command: string,
  timeoutMs: number,
  runner: (options: AttemptOptions) => Promise<AttemptResult> = runAttempt,
): Backend {
  return async (job) => {
    const prompt = readFileSync(job.promptPath);
    const result = await runner({
      command: "sh",
      args: ["-c", command],
      env: {
        SLIDE_PROMPT_FILE: job.promptPath,
        SLIDE_OUTPUT: job.output,
        SLIDE_ASPECT: ASPECT,
        SLIDE_NUMBER: job.number,
      },
      outputPath: job.output,
      logPath: job.logPath,
      timeoutMs,
      signal: job.signal,
    });
    // studio-imagegen prints "cost:  $0.0123"; read it now, a good slide deletes its log.
    const printed = existsSync(job.logPath) ? /^cost:\s+\$(\d+(?:\.\d+)?)/m.exec(readFileSync(job.logPath, "utf8")) : null;
    const spent = printed ? { costUsd: Number(printed[1]) } : {};
    const failed = (reason: string, retry: boolean, fatal = false): AttemptOutcome => ({
      ...spent,
      ok: false,
      reason: reason + logTail(job.logPath),
      retry,
      fatal,
    });

    if (!existsSync(job.promptPath) || !readFileSync(job.promptPath).equals(prompt)) {
      writeFileSync(job.promptPath, prompt);
      return failed("the command changed the prompt file (restored); check its argument order", false, true);
    }
    if (result.status === "interrupted") return { ok: false, reason: "interrupted", retry: false, fatal: true };
    if (result.status === "ok") return { ok: true, ...spent };
    if (result.exitCode === 126 || result.exitCode === 127) {
      return failed(`the command could not run (exit ${result.exitCode})`, false, true);
    }
    if (result.status === "timeout") return failed(`timed out after ${Math.round(timeoutMs / 1000)}s`, true);
    return failed(`the command exited ${result.exitCode ?? "on a signal"} without a complete image`, true);
  };
}

export interface PlanOptions {
  only?: string[];
  /** Regenerate slides that already have a good image; the old file is backed up. */
  force?: boolean;
}

export interface Plan {
  generate: { prompt: string; why: string }[];
  keep: { prompt: string; path: string; recorded: boolean }[];
}

/** What a run would do. Reads only, so a dry run can use it. */
export function planSlides(deckDir: string, options: PlanOptions = {}): Plan {
  const manifest = readManifest(deckDir);
  const plan: Plan = { generate: [], keep: [] };
  const ambiguous: string[] = [];
  for (const prompt of selectPrompts(deckDir, options.only)) {
    const state = slideState(deckDir, prompt, manifest);
    if (options.force) {
      plan.generate.push({ prompt, why: "forced" });
    } else if (state.state === "ready") {
      plan.keep.push({ prompt, path: state.path, recorded: state.recorded });
    } else if (state.state === "ambiguous") {
      ambiguous.push(`${slideKey(prompt)}: ${state.why}`);
    } else {
      plan.generate.push({ prompt, why: state.why });
    }
  }
  if (ambiguous.length > 0) {
    // Redoing these would spend money on a slide that may already be fine.
    throw new Error(`settle these first (or use --force):\n  ${ambiguous.join("\n  ")}`);
  }
  return plan;
}

export interface SlideResult {
  slide: string;
  status: "ok" | "exists" | "failed" | "skipped";
  attempts: number;
  bytes?: number;
  size?: ImageSize;
  reason?: string;
  /** Total reported across every attempt, failed ones included. */
  costUsd?: number;
}

export interface GenerateOptions extends PlanOptions {
  /** Not needed when every selected slide is already good. */
  backend?: Backend;
  concurrency?: number;
  retries?: number;
  retryDelayMs?: number;
  signal?: AbortSignal;
  /** Called as each slide finishes, so a long batch shows progress. */
  onResult?: (result: SlideResult) => void;
}

function removeAll(paths: string[]): void {
  for (const path of paths) rmSync(path, { force: true });
}

export async function generateSlides(deckDir: string, options: GenerateOptions = {}): Promise<SlideResult[]> {
  const deck = resolvePath(deckDir);
  const plan = planSlides(deck, options);
  const { backend } = options;
  if (plan.generate.length > 0 && !backend) {
    throw new Error(
      "no image backend: pass --command '<studio-imagegen command>' (or set SLIDE_IMAGE_COMMAND). " +
        "Use the studio-imagegen CLI through --command or SLIDE_IMAGE_COMMAND.",
    );
  }
  const attempts = 1 + (options.retries ?? 1);
  const retryDelayMs = options.retryDelayMs ?? 2000;
  const signal = options.signal ?? new AbortController().signal;
  const results: SlideResult[] = [];
  const report = (result: SlideResult) => {
    results.push(result);
    options.onResult?.(result);
  };

  for (const kept of plan.keep) {
    if (!kept.recorded) recordSlide(deck, kept.prompt, kept.path);
    report({ slide: basename(kept.path), status: "exists", attempts: 0, bytes: statSync(kept.path).size });
  }

  let stopped: string | null = null;

  const makeSlide = async (prompt: string): Promise<SlideResult> => {
    const key = slideKey(prompt);
    const number = prompt.slice(0, 2);
    const temporary = join(deck, `.generating-${number}.png`);
    const leftovers = [...outputVariants(temporary), `${temporary}.part`];
    let reason = "interrupted";
    let attempt = 0;
    let costUsd: number | undefined;
    const cost = () => (costUsd === undefined ? {} : { costUsd });

    while (attempt < attempts && !signal.aborted) {
      attempt++;
      removeAll(leftovers);
      let outcome: AttemptOutcome;
      try {
        outcome = await backend!({
          number,
          promptPath: join(deck, "prompts", prompt),
          output: temporary,
          finalOutput: join(deck, `${key}.png`),
          logPath: join(deck, `.generate-${number}-${attempt}.log`),
          signal,
        });
      } catch (error) {
        outcome = { ok: false, reason: (error as Error).message, retry: false, fatal: false };
      }
      if (outcome.costUsd !== undefined) costUsd = (costUsd ?? 0) + outcome.costUsd;
      if (outcome.ok) {
        const made = completedOutput(temporary);
        const image = made ? readImageFile(made) : null;
        if (made && image && isSlideShape(image)) {
          const final = join(deck, `${key}.${image.format}`);
          for (const old of imageCandidates(deck, prompt)) backupIfPresent(old);
          renameSync(made, final);
          recordSlide(deck, prompt, final);
          removeAll(leftovers);
          removeAll(
            readdirSync(deck)
              .filter((name) => new RegExp(`^\\.generate-${number}-\\d+\\.log$`).test(name))
              .map((name) => join(deck, name)),
          );
          return {
            slide: basename(final),
            status: "ok",
            attempts: attempt,
            ...cost(),
            bytes: statSync(final).size,
            size: { width: image.width, height: image.height },
          };
        }
        // The same request would come back the same shape, so don't pay for it twice.
        outcome = image
          ? { ok: false, reason: `the image is ${image.width}x${image.height}, not ${ASPECT}`, retry: false, fatal: false }
          : { ok: false, reason: "the backend reported success but left no complete image", retry: true, fatal: false };
      }

      reason = outcome.reason;
      if (outcome.fatal) stopped ??= `skipped: ${key} failed in a way that would hit every slide`;
      if (!outcome.retry || outcome.fatal) break;
      if (attempt < attempts && !signal.aborted) await Bun.sleep(retryDelayMs * attempt);
    }
    removeAll(leftovers);
    return { slide: `${key}.png`, status: "failed", attempts: attempt, reason, ...cost() };
  };

  const queue = plan.generate.map((entry) => entry.prompt);
  const worker = async () => {
    while (queue.length > 0 && !stopped && !signal.aborted) {
      report(await makeSlide(queue.shift()!));
    }
  };

  // The first slide goes alone: a bad setup should cost one slide, not the deck.
  const canary = queue.shift();
  if (canary) {
    const first = await makeSlide(canary);
    report(first);
    if (first.status === "failed") stopped = "skipped: the first slide failed";
    const concurrency = Math.min(options.concurrency ?? 4, queue.length);
    await Promise.all(Array.from({ length: concurrency }, worker));
  }
  for (const prompt of queue) {
    const why = signal.aborted ? "skipped: interrupted" : stopped ?? "skipped";
    report({ slide: `${slideKey(prompt)}.png`, status: "skipped", attempts: 0, reason: why });
  }
  return results.sort((a, b) => a.slide.localeCompare(b.slide));
}

export interface CheckResult {
  ready: string[];
  /** Slides that still need generating, and why. */
  pending: { slide: string; why: string }[];
}

/** Validate the images a harness produced itself, without running a backend. */
export function checkSlides(deckDir: string, only?: string[]): CheckResult {
  const result: CheckResult = { ready: [], pending: [] };
  for (const prompt of selectPrompts(deckDir, only)) {
    const state = slideState(deckDir, prompt);
    if (state.state === "ready") {
      if (!state.recorded) recordSlide(deckDir, prompt, state.path);
      result.ready.push(basename(state.path));
    } else {
      result.pending.push({ slide: `${slideKey(prompt)}.png`, why: state.why });
    }
  }
  return result;
}

export const USAGE = `Usage: bun generate-images.ts <slide-deck-dir> --command '<studio-imagegen command>'
         [--only 01,03] [--concurrency 4] [--timeout-min 4] [--retries 1] [--force] [--dry-run]
       bun generate-images.ts <slide-deck-dir> --check [--only 01,03]`;

export interface Io {
  env: Record<string, string | undefined>;
  out: (line: string) => void;
  err: (line: string) => void;
  signal?: AbortSignal;
}

async function run(argv: string[], io: Io): Promise<number> {
  const { dir, flags } = parseArgs(argv, {
    "--command": "value",
    "--only": "value",
    "--concurrency": "value",
    "--timeout-min": "value",
    "--retries": "value",
    "--force": "boolean",
    "--dry-run": "boolean",
    "--check": "boolean",
  });
  const only = slideList(flags["--only"]);
  const name = basename(resolvePath(dir));

  if (flags["--check"]) {
    const extra = Object.keys(flags).filter((flag) => flag !== "--check" && flag !== "--only");
    if (extra.length > 0) throw new UsageError(`--check only takes --only; remove ${extra.join(", ")}`);
    const { ready, pending } = checkSlides(dir, only);
    io.out(JSON.stringify({ ready, pending }));
    io.err(`${name}: ${ready.length}/${ready.length + pending.length} slides ready`);
    return pending.length ? 1 : 0;
  }

  const concurrency = wholeNumber(flags, "--concurrency", 4, 1, 8);
  const retries = wholeNumber(flags, "--retries", 1, 0, 5);
  const timeoutMs = positiveNumber(flags, "--timeout-min", 4) * 60_000;
  const command = flags["--command"] ?? io.env.SLIDE_IMAGE_COMMAND;
  const options = { only, force: Boolean(flags["--force"]) };
  const plan = planSlides(dir, options);
  const count = plan.generate.length;

  const backend: Backend | undefined = command ? commandBackend(command, timeoutMs) : undefined;

  if (flags["--dry-run"]) {
    io.out(
      JSON.stringify({
        generate: plan.generate.map((entry) => ({ slide: `${slideKey(entry.prompt)}.png`, why: entry.why })),
        keep: plan.keep.map((entry) => basename(entry.path)),
        estimatedCostUsd: null,
      }),
    );
    io.err(`${name}: dry run, nothing generated or written (${count} to generate, ${plan.keep.length} up to date)`);
    return 0;
  }

  const results = await generateSlides(dir, {
    ...options,
    backend,
    concurrency,
    retries,
    signal: io.signal,
    onResult: (result) => io.out(JSON.stringify(result)),
  });
  const ready = results.filter((result) => result.status === "ok" || result.status === "exists").length;
  io.err(`${name}: ${ready}/${results.length} slides ready`);
  return ready === results.length ? 0 : 1;
}

/** Returns the exit code: 0 all ready, 1 something isn't, 2 bad arguments. */
export async function main(argv: string[], io: Io): Promise<number> {
  try {
    return await run(argv, io);
  } catch (error) {
    io.err(`generate-images: ${(error as Error).message}`);
    if (!(error instanceof UsageError)) return 1;
    io.err(USAGE);
    return 2;
  }
}

if (import.meta.main) {
  const interrupted = new AbortController();
  for (const name of ["SIGINT", "SIGTERM"] as const) {
    process.on(name, () => interrupted.abort());
  }
  const code = await main(process.argv.slice(2), {
    env: process.env,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    signal: interrupted.signal,
  });
  process.exit(interrupted.signal.aborted ? 130 : code);
}
