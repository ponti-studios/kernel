import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { makeDeck, makeJpeg, makePng, outline } from "./fixtures";
import { assemblePrompts } from "./assemble-prompts";
import {
  checkSlides,
  commandBackend,
  generateSlides,
  main,
  runAttempt,
  type AttemptOutcome,
  type Backend,
  type SlideJob,
} from "./generate-images";
import { readManifest } from "./slides";

const scratch = () => mkdtempSync(join(tmpdir(), "generate-"));

function fixture(name: string, bytes: Buffer): string {
  const path = join(scratch(), name);
  writeFileSync(path, bytes);
  return path;
}

const GOOD = fixture("good.png", makePng());
const SQUARE = fixture("square.png", makePng(200, 200));
const JPEG = fixture("good.jpg", makeJpeg());
const TRUNCATED = fixture("cut.png", makePng().subarray(0, 40));

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

function attempt(script: string, extra: { timeoutMs?: number; stdin?: string; signal?: AbortSignal } = {}) {
  const dir = scratch();
  const outputPath = join(dir, "out.png");
  return runAttempt({
    command: "sh",
    args: ["-c", script],
    env: { OUT: outputPath, DIR: dir },
    outputPath,
    logPath: join(dir, "log"),
    timeoutMs: extra.timeoutMs ?? 5000,
    pollMs: 20,
    graceMs: 50,
    stdin: extra.stdin,
    signal: extra.signal,
  }).then((result) => ({ ...result, dir, outputPath }));
}

describe("runAttempt", () => {
  test("accepts the image and kills a command that hangs afterwards", async () => {
    const result = await attempt(`sleep 30 & echo $! > "$DIR/child"; cp '${GOOD}' "$OUT"; sleep 30`);
    expect(result.status).toBe("ok");
    expect(result.elapsedMs).toBeLessThan(3000);
    expect(alive(result.pid!)).toBe(false);
    await Bun.sleep(50);
    expect(alive(Number(readFileSync(join(result.dir, "child"), "utf8")))).toBe(false);
  });

  test("times out and kills the group", async () => {
    const result = await attempt("sleep 30", { timeoutMs: 150 });
    expect(result.status).toBe("timeout");
    expect(alive(result.pid!)).toBe(false);
  });

  test("reports the exit code when nothing was written", async () => {
    const result = await attempt("exit 3");
    expect(result).toMatchObject({ status: "no-output", exitCode: 3 });
  });

  test("a truncated file is not output", async () => {
    expect((await attempt(`cp '${TRUNCATED}' "$OUT"`)).status).toBe("no-output");
  });

  test("passes stdin through", async () => {
    const result = await attempt(`cat > "$DIR/in"; cp '${GOOD}' "$OUT"`, { stdin: "hello" });
    expect(readFileSync(join(result.dir, "in"), "utf8")).toBe("hello");
  });

  test("an interrupt kills the group", async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const result = await attempt("sleep 30", { signal: controller.signal });
    expect(result.status).toBe("interrupted");
    expect(alive(result.pid!)).toBe(false);
  });
});

const command = (script: string) => commandBackend(script, 5000);
const copy = (from: string) => command(`cp '${from}' "$SLIDE_OUTPUT"`);
const run = (dir: string, backend: Backend, extra: object = {}) =>
  generateSlides(dir, { backend, retryDelayMs: 0, ...extra });
/** Files the generator itself leaves in the deck. */
const droppings = (dir: string) => readdirSync(dir).filter((name) => name.startsWith(".")).sort();

/** A backend that answers per call and remembers which slides it was asked for. */
function fake(answer: (job: SlideJob, call: number) => AttemptOutcome | Promise<AttemptOutcome>) {
  const calls: string[] = [];
  const backend: Backend = async (job) => {
    calls.push(job.number);
    return answer(job, calls.length);
  };
  return { backend, calls };
}
const succeed = (job: SlideJob): AttemptOutcome => {
  writeFileSync(job.output, makePng());
  return { ok: true };
};
const refuse = (retry: boolean, fatal = false): AttemptOutcome => ({ ok: false, reason: "refused", retry, fatal });

describe("generateSlides", () => {
  test("hands the command the real prompt and records each slide", async () => {
    const dir = makeDeck(["intro", "close"]);
    const seen = join(scratch(), "seen");
    const results = await run(
      dir,
      command(`echo "$SLIDE_NUMBER $SLIDE_ASPECT" >> '${seen}'; grep -q 'Ship less' "$SLIDE_PROMPT_FILE" && cp '${GOOD}' "$SLIDE_OUTPUT"`),
    );
    expect(results.map((result) => [result.slide, result.status])).toEqual([
      ["01-slide-intro.png", "ok"],
      ["02-slide-close.png", "ok"],
    ]);
    expect(readFileSync(seen, "utf8").trim().split("\n").sort()).toEqual(["01 16:9", "02 16:9"]);
    expect(Object.keys(readManifest(dir))).toEqual(["01-slide-intro", "02-slide-close"]);
    expect(droppings(dir)).toEqual([]);
  });

  test("names a JPEG for what it is", async () => {
    const dir = makeDeck(["intro"]);
    const [result] = await run(dir, copy(JPEG));
    expect(result.slide).toBe("01-slide-intro.jpg");
    expect(existsSync(join(dir, "01-slide-intro.png"))).toBe(false);
  });

  test("does not pay twice for the wrong shape", async () => {
    const dir = makeDeck(["intro"]);
    const [result] = await run(dir, copy(SQUARE), { retries: 3 });
    expect(result).toMatchObject({ status: "failed", attempts: 1 });
    expect(result.reason).toContain("200x200");
    expect(existsSync(join(dir, "01-slide-intro.png"))).toBe(false);
  });

  test("a truncated image is retried and never kept; the log stays and says why", async () => {
    const dir = makeDeck(["intro"]);
    const [result] = await run(dir, command(`echo 'quota gone' >&2; cp '${TRUNCATED}' "$SLIDE_OUTPUT"`), { retries: 1 });
    expect(result).toMatchObject({ status: "failed", attempts: 2 });
    expect(result.reason).toContain("quota gone");
    expect(droppings(dir)).toEqual([".generate-01-1.log", ".generate-01-2.log"]);
    expect(existsSync(join(dir, "01-slide-intro.png"))).toBe(false);
  });

  test("a later success clears the failed attempt's log", async () => {
    const dir = makeDeck(["intro"]);
    const marker = join(scratch(), "tried");
    const [result] = await run(dir, command(`if [ -f '${marker}' ]; then cp '${GOOD}' "$SLIDE_OUTPUT"; else touch '${marker}'; exit 1; fi`));
    expect(result).toMatchObject({ status: "ok", attempts: 2 });
    expect(droppings(dir)).toEqual([]);
  });

  test("a failed first slide spends nothing else", async () => {
    const dir = makeDeck(["a", "b", "c"]);
    const { backend, calls } = fake(() => refuse(true));
    const results = await run(dir, backend, { retries: 1 });
    expect(calls).toEqual(["01", "01"]);
    expect(results.map((result) => result.status)).toEqual(["failed", "skipped", "skipped"]);
  });

  test("a command that cannot run is tried once", async () => {
    const dir = makeDeck(["a", "b"]);
    const results = await run(dir, command("definitely-not-a-command"), { retries: 3 });
    expect(results[0]).toMatchObject({ status: "failed", attempts: 1 });
    expect(results[0].reason).toContain("exit 127");
    expect(results[1].status).toBe("skipped");
  });

  test("restores a prompt the command overwrote, and stops", async () => {
    const dir = makeDeck(["a", "b"]);
    const prompt = join(dir, "prompts", "01-slide-a.md");
    const before = readFileSync(prompt, "utf8");
    const results = await run(dir, command(`cp '${GOOD}' "$SLIDE_PROMPT_FILE"`), { retries: 2 });
    expect(readFileSync(prompt, "utf8")).toBe(before);
    expect(results[0]).toMatchObject({ status: "failed", attempts: 1 });
    expect(results[0].reason).toContain("argument order");
    expect(results[1].status).toBe("skipped");
  });

  test("runs the rest a few at a time after the first", async () => {
    const dir = makeDeck(["a", "b", "c", "d", "e", "f"]);
    let active = 0;
    const peaks: number[] = [];
    const { backend } = fake(async (job) => {
      peaks.push(++active);
      await Bun.sleep(30);
      active--;
      return succeed(job);
    });
    const results = await run(dir, backend, { concurrency: 3 });
    expect(results.every((result) => result.status === "ok")).toBe(true);
    expect(peaks[0]).toBe(1);
    expect(Math.max(...peaks)).toBe(3);
  });

  test("a fatal failure mid-batch stops scheduling", async () => {
    const dir = makeDeck(["a", "b", "c", "d"]);
    const { backend, calls } = fake((job) => (job.number === "01" ? succeed(job) : refuse(false, true)));
    const results = await run(dir, backend, { concurrency: 1 });
    expect(calls).toEqual(["01", "02"]);
    expect(results.map((result) => result.status)).toEqual(["ok", "failed", "skipped", "skipped"]);
  });

  test("an ordinary failure mid-batch lets the others finish", async () => {
    const dir = makeDeck(["a", "b", "c"]);
    const { backend } = fake((job) => (job.number === "02" ? refuse(false) : succeed(job)));
    expect((await run(dir, backend)).map((result) => result.status)).toEqual(["ok", "failed", "ok"]);
  });

  test("a backend that throws is a failed slide, not a crash", async () => {
    const dir = makeDeck(["a"]);
    const { backend } = fake(() => {
      throw new Error("boom");
    });
    expect((await run(dir, backend))[0]).toMatchObject({ status: "failed", reason: "boom" });
  });

  test("adds up reported cost, failures included", async () => {
    const dir = makeDeck(["a"]);
    const { backend } = fake((job, call) =>
      call === 1 ? { ...refuse(true), costUsd: 0.01 } : { ...succeed(job), costUsd: 0.02 },
    );
    expect((await run(dir, backend))[0].costUsd).toBeCloseTo(0.03);
  });

  test("reruns only what changed, backing up what it replaces", async () => {
    const dir = makeDeck(["a", "b"]);
    await run(dir, fake(succeed).backend);
    writeFileSync(join(dir, "outline.md"), outline(["a", "b"]).replace("learn more", "learn lots"));
    assemblePrompts(dir);
    const { backend, calls } = fake(succeed);
    const results = await run(dir, backend);
    expect(calls).toEqual(["01"]);
    expect(results.map((result) => result.status)).toEqual(["ok", "exists"]);
    expect(readdirSync(dir).filter((name) => name.includes("-backup-"))).toHaveLength(1);
  });

  test("a failed redo leaves the old slide in place", async () => {
    const dir = makeDeck(["a"]);
    await run(dir, copy(GOOD));
    const [result] = await run(dir, copy(SQUARE), { force: true });
    expect(result.status).toBe("failed");
    expect(readFileSync(join(dir, "01-slide-a.png"))).toEqual(makePng());
    expect(readdirSync(dir).filter((name) => name.includes("-backup-"))).toEqual([]);
  });

  test("replaces a slide of the other format instead of leaving two", async () => {
    const dir = makeDeck(["a"]);
    await run(dir, copy(GOOD));
    await run(dir, copy(JPEG), { force: true });
    expect(existsSync(join(dir, "01-slide-a.png"))).toBe(false);
    expect(existsSync(join(dir, "01-slide-a.jpg"))).toBe(true);
  });

  test("refuses two images for one slide before spending anything", async () => {
    const dir = makeDeck(["a", "b"]);
    writeFileSync(join(dir, "02-slide-b.png"), makePng());
    writeFileSync(join(dir, "02-slide-b.jpg"), makeJpeg());
    const { backend, calls } = fake(succeed);
    await expect(run(dir, backend)).rejects.toThrow("keep one");
    expect(calls).toEqual([]);
  });

  test("an interrupt skips the rest and leaves no temporary files", async () => {
    const dir = makeDeck(["a", "b"]);
    const controller = new AbortController();
    const { backend, calls } = fake((job) => {
      writeFileSync(job.output, makePng().subarray(0, 40));
      controller.abort();
      return refuse(false, true);
    });
    const results = await run(dir, backend, { signal: controller.signal });
    expect(calls).toEqual(["01"]);
    expect(results[1]).toMatchObject({ status: "skipped", reason: "skipped: interrupted" });
    expect(droppings(dir)).toEqual([]);
  });

  test("needs no backend when every slide is good", async () => {
    const dir = makeDeck(["a"]);
    writeFileSync(join(dir, "01-slide-a.png"), makePng());
    expect((await generateSlides(dir))[0].status).toBe("exists");
    expect(readManifest(dir)["01-slide-a"]).toBeDefined();
  });
});

describe("checkSlides", () => {
  test("lists what is ready and why the rest is not", () => {
    const dir = makeDeck(["a", "b", "c"]);
    writeFileSync(join(dir, "01-slide-a.png"), makePng());
    writeFileSync(join(dir, "02-slide-b.png"), makePng(200, 200));
    const { ready, pending } = checkSlides(dir);
    expect(ready).toEqual(["01-slide-a.png"]);
    expect(pending.map((entry) => entry.why)).toEqual(["02-slide-b.png is 200x200, not 16:9", "no image yet"]);
  });
});

async function cli(argv: string[], env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { env, out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out, err: err.join("\n") };
}

describe("command line", () => {
  const rejected: [string, string[], string][] = [
    ["an unknown flag", ["--dryrun"], "unknown flag"],
    ["a timeout with a unit", ["--timeout-min", "8m"], "above 0"],
    ["a spelled-out retry count", ["--retries", "one"], "whole number"],
    ["too much concurrency", ["--concurrency", "40"], "from 1 to 8"],
    ["the removed second backend", ["--backend", "openrouter"], "unknown flag"],
    ["a model override", ["--model", "x/y"], "unknown flag"],
    ["a flag with no value", ["--only"], "needs a value"],
    ["check with force", ["--check", "--force"], "only takes --only"],
  ];
  for (const [label, argv, message] of rejected) {
    test(`rejects ${label} without running anything`, async () => {
      const dir = makeDeck(["a"]);
      const ran = join(scratch(), "ran");
      const result = await cli([dir, "--command", `touch '${ran}'`, ...argv]);
      expect(result.code).toBe(2);
      expect(result.err).toContain(message);
      expect(existsSync(ran)).toBe(false);
    });
  }

  test("rejects a slide number the deck does not have", async () => {
    const result = await cli([makeDeck(["a"]), "--command", "true", "--only", "01,09"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("no slide 09");
  });

  test("a dry run runs nothing and writes nothing", async () => {
    const dir = makeDeck(["a", "b"]);
    writeFileSync(join(dir, "01-slide-a.png"), makePng());
    const ran = join(scratch(), "ran");
    const before = readdirSync(dir);
    const result = await cli([dir, "--command", `touch '${ran}'`, "--dry-run"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out[0])).toEqual({
      generate: [{ slide: "02-slide-b.png", why: "no image yet" }],
      keep: ["01-slide-a.png"],
      estimatedCostUsd: null,
    });
    expect(existsSync(ran)).toBe(false);
    expect(readdirSync(dir)).toEqual(before);
  });

  test("takes the command from the environment", async () => {
    const result = await cli([makeDeck(["a"])], { SLIDE_IMAGE_COMMAND: `cp '${GOOD}' "$SLIDE_OUTPUT"` });
    expect(result.code).toBe(0);
    expect(result.err).toContain("1/1 slides ready");
  });

  test("says what to do without a backend", async () => {
    const result = await cli([makeDeck(["a"])]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("--command '<studio-imagegen command>'");
  });

  test("exits 1 when a slide fails", async () => {
    const result = await cli([makeDeck(["a"]), "--command", "exit 1", "--retries", "0"]);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out[0]).status).toBe("failed");
  });
});
