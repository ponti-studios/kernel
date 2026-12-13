import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { StageError, runStage } from "../scripts/lib/run-stage.mjs";

// Config comes from ~/.studio/config.yml, resolved at call time: point HOME
// at a scratch dir with its own config, as the settings tests do.
let home;
let outDir;
let usageDir;
const previousHome = process.env.HOME;

before(() => {
  home = mkdtempSync(join(tmpdir(), "studio-run-stage-"));
  usageDir = join(home, "usage");
  mkdirSync(join(home, ".studio"), { recursive: true });
  writeFileSync(
    join(home, ".studio", "config.yml"),
    `model_text: test-model\nusage_dir: ${usageDir}\n`,
  );
  chmodSync(join(home, ".studio", "config.yml"), 0o600);
  process.env.HOME = home;
  outDir = join(home, "out");
});

after(() => {
  process.env.HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
});

function scriptFile(contents) {
  const path = join(home, `script-${Math.random()}.json`);
  writeFileSync(path, JSON.stringify(contents));
  return path;
}

const SCRIPT = { title: "T", sections: [{ title: "S", body: "B" }] };

function fakeText() {
  const calls = [];
  return {
    calls,
    async generate(input) {
      calls.push(input);
      return { content: "{}", providerRequestId: "req-1" };
    },
  };
}

describe("runStage", () => {
  it("runs the brief stage, writes the draft and logs the call", async () => {
    const seen = [];
    const generators = {
      script: async (text, brief, options) => {
        seen.push({ brief, options });
        return {
          draft: { title: "Draft" },
          providerRequestId: "req-9",
          usage: { promptTokens: 3, completionTokens: 4, costUsd: 0.001 },
        };
      },
    };
    const result = await runStage({
      tool: "studio-script",
      briefStage: "script",
      stages: ["script"],
      generators,
      textModel: fakeText(),
      argv: ["--brief", "the idea", "--out", outDir],
    });
    assert.deepEqual(seen, [{ brief: "the idea", options: {} }]);
    assert.equal(result.draft.title, "Draft");
    assert.equal(JSON.parse(readFileSync(result.outPath, "utf8")).title, "Draft");

    const log = JSON.parse(readFileSync(result.logPath, "utf8"));
    assert.equal(log.kind, "editorial-text");
    assert.equal(log.tool, "studio-script");
    assert.equal(log.stage, "script");
    assert.equal(log.model, "test-model");
    assert.equal(log.input, "brief:8chars");
    assert.equal(log.provider_request_id, "req-9");
    assert.equal(log.output, result.outPath);
    assert.ok(result.logPath.endsWith("-studio-script-script.json"));
  });

  it("reads a --brief @file and passes --model through", async () => {
    const briefPath = join(home, "brief.txt");
    writeFileSync(briefPath, "from file");
    let options;
    const generators = {
      script: async (_text, brief, opts) => {
        options = opts;
        assert.equal(brief, "from file");
        return { draft: brief };
      },
    };
    const result = await runStage({
      tool: "studio-script",
      stages: ["script"],
      generators,
      textModel: fakeText(),
      argv: ["--brief", `@${briefPath}`, "--model", "m1", "--out", outDir],
    });
    assert.deepEqual(options, { model: "m1" });
    assert.equal(result.model, "m1");
  });

  it("unwraps a script artifact and strips it to title and sections", async () => {
    let input;
    const generators = {
      scenes: async (_text, script) => {
        input = script;
        return { draft: [] };
      },
    };
    const path = scriptFile({ draft: { ...SCRIPT, extra: 1 }, other: 2 });
    await runStage({
      tool: "studio-scenes",
      stages: ["scenes"],
      generators,
      textModel: fakeText(),
      argv: ["--script", path, "--out", outDir],
    });
    assert.deepEqual(input, SCRIPT);
  });

  it("--dry-run resolves the input but never calls the generator or the model", async () => {
    let generated = false;
    const generators = {
      script: async () => {
        generated = true;
      },
    };
    const textModel = fakeText();
    const result = await runStage({
      tool: "studio-script",
      stages: ["script"],
      generators,
      textModel,
      argv: ["--brief", "x", "--dry-run"],
    });
    assert.equal(result.dryRun, true);
    assert.equal(result.inputLabel, "brief:1chars");
    assert.equal(generated, false);
    assert.deepEqual(textModel.calls, []);
  });

  it("applies afterGenerate before writing the draft", async () => {
    const generators = {
      scenes: async () => ({ draft: [{ duration_seconds: 1 }] }),
    };
    const result = await runStage({
      tool: "studio-scenes",
      stages: ["scenes"],
      generators,
      textModel: fakeText(),
      afterGenerate(result) {
        result.draft = [{ duration_seconds: 9 }];
      },
      argv: ["--script", scriptFile(SCRIPT), "--out", outDir],
    });
    assert.deepEqual(result.draft, [{ duration_seconds: 9 }]);
    assert.deepEqual(JSON.parse(readFileSync(result.outPath, "utf8")), [{ duration_seconds: 9 }]);
  });

  it("rejects a multi-stage CLI called without --stage", async () => {
    await assert.rejects(
      runStage({
        tool: "studio-social",
        stages: ["tweet", "x-posts"],
        generators: {},
        textModel: fakeText(),
        argv: [],
      }),
      (error) => {
        assert.ok(error instanceof StageError);
        assert.equal(error.exitCode, 2);
        assert.equal(
          error.message,
          "usage: run.mjs --stage <tweet|x-posts> (--brief <text|@file> | --script <json>)",
        );
        return true;
      },
    );
  });

  it("rejects an unknown stage, a missing brief and a missing script", async () => {
    const base = {
      tool: "studio-script",
      stages: ["script"],
      generators: {},
      textModel: fakeText(),
    };
    await assert.rejects(
      runStage({ ...base, argv: ["--stage", "nope", "--brief", "x"] }),
      /unknown stage 'nope' \(have: script\)/,
    );
    await assert.rejects(runStage({ ...base, argv: [] }), /stage `script` needs --brief/);
    await assert.rejects(
      runStage({
        tool: "studio-scenes",
        stages: ["scenes"],
        generators: {},
        textModel: fakeText(),
        argv: ["--dry-run"],
      }),
      /stage `scenes` needs --script/,
    );
  });

  it("rejects a file that is not a master script", async () => {
    const path = scriptFile({ nope: true });
    await assert.rejects(
      runStage({
        tool: "studio-scenes",
        stages: ["scenes"],
        generators: {},
        textModel: fakeText(),
        argv: ["--script", path, "--dry-run"],
      }),
      new RegExp(`error: ${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} is not a master script`),
    );
  });

  it("resolves a per-stage tool lookup for the usage log", async () => {
    const tools = { script: "studio-script", scenes: "studio-scenes" };
    const generators = {
      scenes: async () => ({ draft: [] }),
    };
    const result = await runStage({
      tool: (stage) => tools[stage],
      stages: ["script", "scenes"],
      generators,
      textModel: fakeText(),
      argv: ["--stage", "scenes", "--script", scriptFile(SCRIPT), "--out", outDir],
    });
    assert.ok(result.logPath.endsWith("-studio-scenes-scenes.json"));
    assert.equal(JSON.parse(readFileSync(result.logPath, "utf8")).tool, "studio-scenes");
  });
});
