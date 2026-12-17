import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

// The config path is resolved once, at import, from ~/.studio/config.yml. Each
// case therefore points HOME at a scratch directory, imports a fresh instance,
// and asserts with that home in place. Nothing reads the environment for
// values, so an exported variable must never change an answer.
let counter = 0;
let home;

async function withConfig(fn, { text } = {}) {
  const previousHome = process.env.HOME;
  process.env.HOME = home;
  try {
    if (text !== undefined) writeFileSync(join(home, ".studio", "config.yml"), text);
    return await fn(await import(`../scripts/lib/settings.mjs?case=${++counter}`));
  } finally {
    process.env.HOME = previousHome;
  }
}

const sample = [
  "# studio config",
  "inbox: ~/Pictures/_inbox",
  'press_root: "/tmp/press"   # trailing comment',
  "model_image: qwen/qwen-image-2.1-turbo",
  "drafts_dir: file:/tmp/out",
  "output_dir: ~/Documents/studio/output",
  "openrouter_api_key: from-file",
  "quoted: 'single'",
  "empty:",
  "key:with:colons",
  "not a pair",
].join("\n");

before(() => {
  home = mkdtempSync(join(tmpdir(), "studio-settings-"));
  mkdirSync(join(home, ".studio"), { recursive: true });
  writeFileSync(join(home, ".studio", "config.yml"), sample);
  chmodSync(join(home, ".studio", "config.yml"), 0o600);
});

after(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("parseConfig", () => {
  it("parses flat keys, comments, quotes and ~ expansion", async () => {
    await withConfig(({ parseConfig }) => {
      const parsed = parseConfig(sample);
      assert.equal(parsed.inbox, join(home, "Pictures/_inbox"));
      assert.equal(parsed.press_root, "/tmp/press");
      assert.equal(parsed.model_image, "qwen/qwen-image-2.1-turbo");
      assert.equal(parsed.drafts_dir, "file:/tmp/out");
      assert.equal(parsed["not a pair"], undefined);
    });
  });

  it("expands a tilde after a scheme prefix", async () => {
    await withConfig(({ parseConfig }) => {
      const parsed = parseConfig("usage_dir: file:~/usage\nvault: studio:~/vault");
      assert.equal(parsed.usage_dir, `file:${home}/usage`);
      assert.equal(parsed.vault, `studio:${home}/vault`);
    });
  });

  it("strips a pair of surrounding quotes and skips empty values", async () => {
    await withConfig(({ parseConfig }) => {
      const parsed = parseConfig('a: "quoted"\nb: \'single\'\nc: "mixed\nempty:\nkey:with:colons');
      assert.equal(parsed.a, "quoted");
      assert.equal(parsed.b, "single");
      assert.equal(parsed.c, "mixed");
      assert.equal(parsed.empty, undefined);
      assert.equal(parsed.key, "with:colons");
    });
  });
});

describe("configPath and config", () => {
  it("is ~/.studio/config.yml", async () => {
    await withConfig(({ configPath }) => {
      assert.equal(configPath(), join(home, ".studio", "config.yml"));
    });
  });

  it("reads the file, and returns {} when it is absent", async () => {
    await withConfig(({ config }) => {
      assert.equal(config().openrouter_api_key, "from-file");
      assert.deepEqual(config(join(home, "nope.yml")), {});
    });
  });
});

describe("setting", () => {
  it("reads the file and ignores the environment entirely", async () => {
    const previous = process.env.OPENROUTER_TEXT_MODEL;
    process.env.OPENROUTER_TEXT_MODEL = "from-env";
    try {
      await withConfig(
        ({ setting }) => assert.equal(setting("model_text", "fallback"), "fallback"),
        { text: sample },
      );
    } finally {
      if (previous === undefined) delete process.env.OPENROUTER_TEXT_MODEL;
      else process.env.OPENROUTER_TEXT_MODEL = previous;
    }
  });

  it("returns the file value, then a plain or computed fallback", async () => {
    await withConfig(({ setting }) => {
      assert.equal(setting("model_image", "fallback"), "qwen/qwen-image-2.1-turbo");
      assert.equal(setting("missing_key", "fallback"), "fallback");
      assert.equal(setting("missing_key", () => "/computed"), "/computed");
    });
  });
});

describe("apiKey", () => {
  it("reads the file and throws with the path when absent", async () => {
    await withConfig(({ apiKey }) => {
      assert.equal(apiKey(), "from-file");
      const empty = join(home, "empty.yml");
      writeFileSync(empty, "inbox: /tmp/in\n");
      assert.throws(() => apiKey(empty), /openrouter_api_key is not set/);
    });
  });
});

describe("configFileIsGroupOrWorldReadable", () => {
  it("flags a 644 file and passes a 600 file", async () => {
    const path = join(home, ".studio", "config.yml");
    await withConfig(({ configFileIsGroupOrWorldReadable }) => {
      chmodSync(path, 0o644);
      assert.equal(configFileIsGroupOrWorldReadable(), true);
      chmodSync(path, 0o600);
      assert.equal(configFileIsGroupOrWorldReadable(), false);
      assert.equal(configFileIsGroupOrWorldReadable(join(home, "nope.yml")), false);
    });
  });
});

describe("outputDir", () => {
  it("joins the configured root, and falls back to Documents/studio/output", async () => {
    await withConfig(({ outputDir }) => {
      assert.equal(outputDir("images"), join(home, "Documents/studio/output", "images"));
    }, { text: "output_dir: ~/Documents/studio/output\n" });
    await withConfig(({ outputDir }) => {
      assert.equal(outputDir("images"), join(home, "Documents", "studio", "output", "images"));
    }, { text: "model_text: x\n" });
  });
});

describe("loadEnv", () => {
  it("maps config keys to the names skills read, with no image model", async () => {
    await withConfig(({ loadEnv }) => {
      const env = loadEnv();
      assert.equal(env.OPENROUTER_TEXT_MODEL, "deepseek/deepseek-chat-v3-0324");
      assert.equal(env.OPENROUTER_VIDEO_MODEL, "kwaivgi/kling-v3.0-std");
      assert.equal(env.OPENROUTER_API_KEY, "from-file");
      assert.equal(env.NODE_ENV, "development");
      assert.equal("OPENROUTER_IMAGE_MODEL" in env, false);
    }, {
      text: [
        "node_env: development",
        "openrouter_api_key: from-file",
        "model_text: deepseek/deepseek-chat-v3-0324",
        "model_video: kwaivgi/kling-v3.0-std",
      ].join("\n"),
    });
  });

  it("rejects an invalid node_env", async () => {
    await withConfig(({ loadEnv }) => {
      assert.throws(() => loadEnv(), /node_env must be one of/);
    }, { text: "node_env: staging\n" });
  });
});
