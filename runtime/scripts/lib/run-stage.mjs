// One stage, one model call, one validated draft on disk.
//
// The shared CLI for the studio writing skills (studio-script, studio-clips,
// studio-social, studio-video, studio-scenes). Each skill ships a thin run.mjs
// that passes its tool name, stages and generators here, plus any
// post-generation fixup; argument handling, the usage log and the console
// report live once, here.
//
// Runs on plain Node (24+) with no build step and no npm install: the prompts and
// schema are local, and the text model and config come from the runtime,
// resolved lazily so --dry-run needs neither a key nor the module.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { apiKey, setting } from "./settings.mjs";
import { DEFAULT_TEXT_MODEL, createLazyTextModel } from "./drafts.mjs";

/** A usage error: main() prints it and exits with its code, no stack trace. */
export class StageError extends Error {
  constructor(message) {
    super(message);
    this.exitCode = 2;
  }
}

const readArg = (raw) => (raw.startsWith("@") ? readFileSync(raw.slice(1), "utf8") : raw);

// A script artifact may be the bare draft or an artifact wrapper; take either.
function asScriptInput(raw, sourceLabel) {
  const parsed = JSON.parse(raw);
  const candidate = parsed?.draft && parsed.draft.sections ? parsed.draft : parsed;
  if (!candidate?.title || !Array.isArray(candidate.sections) || candidate.sections.length === 0) {
    throw new StageError(
      `error: ${sourceLabel} is not a master script (need {title, sections:[…]})`,
    );
  }
  return { title: candidate.title, sections: candidate.sections };
}

/**
 * Run one stage end to end and return what was written.
 * @param {object} options
 * @param {string|Function} options.tool usage-log tool name, e.g. "studio-script",
 *   or a lookup `(stage) => tool` for a CLI that serves several tools
 * @param {string[]} options.stages stage names this CLI accepts
 * @param {Record<string, Function>} options.generators stage -> generator(text, input, options)
 * @param {string} [options.briefStage] stage that takes --brief instead of --script
 * @param {(result: object, stage: string) => object|void} [options.afterGenerate]
 *   fixup applied to the generator result before the draft is written
 * @param {{generate: Function}} [options.textModel] injected model (tests); default is lazy
 * @param {string[]} [options.argv] defaults to process.argv.slice(2)
 * @param {string} [options.usageDir] defaults to the `usage_dir` setting
 */
export async function runStage({
  tool,
  stages,
  generators,
  briefStage = "script",
  afterGenerate,
  textModel,
  argv = process.argv.slice(2),
  usageDir = setting("usage_dir", () => join(homedir(), ".hominem", "ai_usage")),
} = {}) {
  const { values } = parseArgs({
    args: argv,
    options: {
      stage: { type: "string" },
      brief: { type: "string" },
      script: { type: "string" },
      out: {
        type: "string",
        default: setting("drafts_dir", () => join(homedir(), "Documents", "studio-drafts")),
      },
      model: { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });

  const stage = values.stage ?? (stages.length === 1 ? stages[0] : undefined);
  if (!stage) {
    throw new StageError(
      `usage: run.mjs --stage <${stages.join("|")}> (--brief <text|@file> | --script <json>)`,
    );
  }
  if (!stages.includes(stage)) {
    throw new StageError(`error: unknown stage '${stage}' (have: ${stages.join(", ")})`);
  }

  const model = values.model ?? setting("model_text", DEFAULT_TEXT_MODEL);
  // The key resolves on first use: --dry-run must not require one.
  let lazyModel;
  const text = textModel ?? {
    async generate(input) {
      lazyModel ??= createLazyTextModel({
        model,
        apiKey: apiKey(),
      });
      return lazyModel.generate(input);
    },
  };
  const options = values.model ? { model: values.model } : {};

  const generator = generators[stage];
  let input;
  let inputLabel;

  if (stage === briefStage) {
    if (!values.brief) {
      throw new StageError(`error: stage \`${stage}\` needs --brief (the idea or rough draft)`);
    }
    input = readArg(values.brief);
    inputLabel = `brief:${input.length}chars`;
  } else {
    if (!values.script) {
      throw new StageError(
        `error: stage \`${stage}\` needs --script <approved master script json>`,
      );
    }
    input = asScriptInput(readFileSync(values.script, "utf8"), values.script);
    inputLabel = `script:${input.title}`;
  }

  if (values["dry-run"]) {
    console.log(JSON.stringify({ stage, model, inputLabel }, null, 2));
    return { stage, model, inputLabel, dryRun: true };
  }

  let result = await generator(text, input, options);

  if (afterGenerate) {
    const adjusted = afterGenerate(result, stage);
    if (adjusted !== undefined) result = adjusted;
  }

  mkdirSync(values.out, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outPath = join(values.out, `${stage}-${stamp}.json`);
  writeFileSync(outPath, JSON.stringify(result.draft, null, 2));

  // One log per call, in the same directory every studio skill writes to, so one
  // place answers "what did this cost?".
  const toolName = typeof tool === "function" ? tool(stage) : tool;
  mkdirSync(usageDir, { recursive: true });
  const logPath = join(usageDir, `${stamp}-${toolName}-${stage}.json`);
  writeFileSync(
    logPath,
    JSON.stringify(
      {
        kind: "editorial-text",
        tool: toolName,
        stage,
        model,
        input: inputLabel,
        provider_request_id: result.providerRequestId ?? null,
        usage: result.usage ?? null,
        output: outPath,
      },
      null,
      2,
    ),
  );

  console.log(`stage:    ${stage}`);
  console.log(`model:    ${model}`);
  console.log(`draft:    ${outPath}`);
  console.log(`log:      ${logPath}`);
  if (result.usage) {
    const { promptTokens, completionTokens, costUsd } = result.usage;
    console.log(
      `usage:    ${promptTokens ?? "?"} in / ${completionTokens ?? "?"} out` +
        (costUsd === undefined ? "" : ` — $${costUsd.toFixed(4)}`),
    );
  }
  console.log("--- draft ---");
  console.log(JSON.stringify(result.draft, null, 2));

  return { stage, model, inputLabel, draft: result.draft, outPath, logPath };
}

/** CLI entrypoint for a skill's run.mjs: usage errors exit 2, the rest throw. */
export async function main(options) {
  try {
    await runStage(options);
  } catch (error) {
    if (!(error instanceof StageError)) throw error;
    console.error(error.message);
    process.exit(error.exitCode);
  }
}
