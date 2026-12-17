# Studio runtime

> Paths below are relative to `runtime/` in the kernel repo.
> This document lives in repo docs and is not bundled into installed packages.

The shared library the studio procedures and the studio CLI import: OpenRouter providers (text,
image, video, speech), usage parsing, the one user-config parser, and the
ffmpeg/ffprobe helpers for the video stage.

**No npm dependencies.** ESM only, Node 24 built-ins (`fetch`, `node:fs`,
`node:path`, `node:os`, `node:child_process`, `node:crypto`). No build step:
copy the directory and it runs standalone.

## When to use

Use when calling OpenRouter from a studio skill — generating text, images,
video clips or speech — or when a skill needs provider cost, the user config
file, or the ffmpeg assembly helpers.

## Layout

| File                             | Exports                                                                                                                                                                                |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/lib/settings.mjs`       | `parseConfig`, `config`, `setting`, `configPath`, `configFileIsGroupOrWorldReadable`, `apiKey`, `outputDir`, `loadEnv`                                                                 |
| `scripts/lib/usage.mjs`          | `normalizeUsage`, `mergeUsage`, `hasReportedCost`                                                                                                                                      |
| `scripts/lib/text.mjs`           | `OpenRouterTextModel`, `OpenRouterError`                                                                                                                                               |
| `scripts/lib/images.mjs`         | `OpenRouterImageModel`, `OpenRouterImageError`                                                                                                                                         |
| `scripts/lib/video.mjs`          | `OpenRouterVideoModel`, `OpenRouterVideoError`                                                                                                                                         |
| `scripts/lib/speech.mjs`         | `OpenRouterSpeechModel`, `OpenRouterSpeechError`                                                                                                                                       |
| `scripts/speak.mjs`              | CLI: one utterance; JSON on stdin, audio file out. The single speech entrypoint (the video pipeline calls it per turn).                                                                |
| `scripts/lib/ledger.mjs`         | `appendEvent`, `registerAsset`, `readEvents`, `readAssets`: the append-only spend and asset ledger (the `ai.db` file at `ledger_root`)                                                 |
| `scripts/lib/prices.mjs`         | `PRICE_BOOK`, `estimateImage`, `estimateText`: list prices, used only for backfilled logs                                                                                              |
| `scripts/lib/backfill.mjs`       | imports usage logs into the ledger                                                                                                                                                     |
| `scripts/lib/cli.mjs`            | CLI behind `studio ledger`: emit, asset, index, report, verify, backfill, gc, reprice, reprice-speech. See LEDGER.md                                                                   |
| `scripts/lib/ledger-bridge.mjs`  | `recordCall`, `recordImageCall`, `recordSpeech`, `ledgeredTextModel`: record a paid call; never throw, so bookkeeping cannot stop a render                                             |
| `scripts/lib/reprice-speech.mjs` | `repriceSpeech`: prices speech calls that were recorded before their generation record existed; each price is a repricing event, and reruns add nothing                                |
| `scripts/lib/media.mjs`          | `probeDuration`, `contactSheet`, `assembleVideo`, `defaultRun`                                                                                                                         |
| `scripts/studio.mjs`             | CLI: studio writing pipeline subcommands (script, scenes, clips, tweet, x-posts, linkedin, youtube, short-video); stage modules in `scripts/lib/studio/`; guidance in `STUDIO.md` here |
| `scripts/lib/run-stage.mjs`      | `runStage`, `main`, `StageError`: the shared stage CLI for the writing skills — one model call, one validated draft, one usage log                                                     |
| `bin/studio.mjs`                 | the `studio` dispatcher: image, video stages, podcast, speak, writing stages, universe, ledger — one installable CLI (`package.json` in `runtime/`)                                    |
| `scripts/image/`                 | image pipeline CLIs behind `studio image` / `studio check-image`: spec compile, batch preflight, generation, ledger bridge                                                             |
| `scripts/video/`                 | video pipeline stage CLIs behind `studio video <stage>` (voiceover, keyframes, animatic, clips, assemble, captions, deliver, timings, runs, check-media) plus `rules/video-rules.json` |
| `scripts/podcast/`               | podcast pipeline CLIs behind `studio podcast` / `studio check-podcast`: source segmentation, per-segment speech, splice to one episode                                                 |
| `scripts/lib/universe/`          | the universe compiler behind `studio universe compile                                                                                                                                  | list | check | init`: schemas, registry access, byte-exact compiler, and `template/`starter canon (user canon itself lives at`universe_root`, never in the package) |

Speech defaults to `google/gemini-3.8-flash-lite-tts` and DEFAULT_VOICE_ID to `Despina`. Gemini only returns PCM, so `speech.mjs` converts it to mp3 for the caller unless `responseFormat: "pcm"` is passed.

Speech errors carry a `code`: `empty`, `voice` (a voice that does not fit the model; Gemini names only work with `google/*` models and the reverse), `format` (a pcm body that is not whole 16-bit samples), `ffmpeg` (not on PATH, needed to convert Gemini PCM), `network`, `credits`, `http`. `scripts/speak.mjs` prints `{"error": {"code", "message"}}` to stderr and exits 1, with `usage` for bad input and `config` for a missing key. The voice-model check runs in `scripts/speak.mjs` (the entrypoint for the video pipeline and other tools); library callers pass voices through unchanged. Set the speech model and `DEFAULT_VOICE_ID` together.

Every model takes an injectable fetch as its last constructor argument, so a
caller (or a test) can pass a stub: `new OpenRouterImageModel(key, model, fakeFetch)`.
Defaults are `globalThis.fetch`.

## Config: one rule

One source: `~/.studio/config.yml`. No environment variables. Flat `key: value`
lines, `#` comments, `~` expansion at the start of a value and after a scheme
(`file:~/x`).

`setting(key, fallback)` is the lookup; `loadEnv()` returns the model and voice
keys under their familiar names; `apiKey()` reads `openrouter_api_key` and warns
when the file is group/world readable.

Optional keys, each with a built-in fallback: `ledger_root`, `usage_dir`,
`drafts_dir`, `output_dir`, `inbox`, `stage_dir`, `jobs_dir`, `video_runs_dir`,
`caption_font`, `text_entry`, `universe_root`, `universe_entry`, `studio_root`.

Tests point `HOME` at a scratch directory and write their own config file.

## Errors

Every provider throws one error class carrying a `code` a skill can branch on:

| code                             | meaning                                                  |
| -------------------------------- | -------------------------------------------------------- |
| `network`                        | fetch itself failed (DNS, socket, abort)                 |
| `http`                           | non-2xx, or an error body; text keeps `http` for 402 too |
| `credits`                        | 402 on image, video and speech                           |
| `shape`                          | the response is missing what the endpoint promises       |
| `empty`                          | no content / no bytes                                    |
| `failed`, `cancelled`, `expired` | video job terminal states                                |
| `timeout`                        | video job still running at the deadline                  |

## Usage: absent is not zero

`normalizeUsage()` reads raw snake_case and camelCase blocks alike and returns
`undefined` when the provider reported nothing. **A missing cost stays missing**
— never coerce it to `0`, or "unpriced" becomes indistinguishable from "free".
`hasReportedCost(usage)` is the only test for "the provider gave us a price".

For video, the cost arrives on the **poll**, not the submit:
`generateClipWithUsage()` merges submit and poll usage, first reported value wins.

## Tests

    node --test            # 82 tests across 7 files, from this skill directory
    node --test "test/*.test.mjs"

Tests stub `globalThis.fetch`; none of them touch the network, ffmpeg, or the
user's real config file.

> On Node 24.18 a bare directory argument (`node --test test/`) is resolved as a
> module path and fails with `Cannot find module …/test`. Use `node --test`
> (auto-discovery picks up `test/*.test.mjs`) instead.
