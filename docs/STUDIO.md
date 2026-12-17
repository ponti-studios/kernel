# Studio CLI

> Paths below are relative to `runtime/` in the kernel repo.
> This document lives in repo docs and is not bundled into installed packages;
> the CLI itself lives in the repo at `runtime/scripts/studio.mjs`.

One procedure for the master script and everything derived from it. The
master script is the source: approve it first, then every derivative consumes
that approved script — a derivative retry never regenerates it to fix a
downstream draft; if the source itself is wrong, revise the Master script
stage's draft and re-approve it.

Ordinary essays, documents and scripts can use their own writing procedures
directly; this procedure is for the master-script-and-derivatives pipeline.

Stages: the master script (idea or rough draft to structured script JSON);
the shot list — the scene-by-scene handoff, with prompts, durations and
narration lines, that video generation reads; social clips (clip moments,
visuals and captions for an edit); social posts derived from a script or
episode — tweet threads, five X post options in different angles to choose
between, and LinkedIn posts; and video scripts
(YouTube structure and short-form beats). Each stage below states its input,
output and pitfalls.

## Use it

```bash
node runtime/scripts/studio.mjs script --brief "the idea"
node runtime/scripts/studio.mjs scenes --script <script>.json
node runtime/scripts/studio.mjs clips --script <script>.json
node runtime/scripts/studio.mjs tweet --script <script>.json
node runtime/scripts/studio.mjs x-posts --script <script>.json
node runtime/scripts/studio.mjs linkedin --script <script>.json
node runtime/scripts/studio.mjs youtube --script <script>.json
node runtime/scripts/studio.mjs short-video --script <script>.json
```

`--dry-run` resolves config and prints what would be sent, with no key and no
network. It works for every stage (shown here for `script`):

```bash
node runtime/scripts/studio.mjs script --brief "x" --dry-run
node runtime/scripts/studio.mjs --help
```

## Input

`--brief` for the Master script stage (the idea or rough draft; `@path` reads
a file); `--script` — the approved master script JSON — for every derivative
stage.

A master script is shaped like `{ "title": "…", "sections": [{ "title": "…", "body": "…" }] }`.
Produce one with the Master script stage below.

## Output

Drafts are written to `<drafts_dir>/<stage>-<timestamp>.json`, with one usage
log per call beside the other skills' logs. Each stage's own shape is listed
under [Stages](#stages); the Master script stage writes
`{ title, sections: [{ title, body }] }` — prose per section, not bullets.

## Configuration

Set these in `~/.studio/config.yml`; environment variables are not read.

| Key                  | Default                          | Used for                              |
| -------------------- | -------------------------------- | ------------------------------------- |
| `drafts_dir`         | `~/Documents/studio-drafts`      | where drafts are written              |
| `usage_dir`          | `~/.hominem/ai_usage`            | one JSON log per call                 |
| `model_text`         | `deepseek/deepseek-chat-v3-0324` | the model, unless `--model` overrides |
| `openrouter_api_key` | none                             | the call                              |

## Stages

### Master script (`script`)

Creates the master JSON consumed by the derivative stages below. Approve the
master content before generating derivatives; a derivative retry should not
regenerate its source.

- Input: `--brief` — the idea or rough draft; `@path` reads a file.
- Output: `{ title, sections: [{ title, body }] }` — prose per section, not
  bullets.
- Pitfalls:
  - A brief that is already well organised still gets restructured — say what
    to preserve if that matters.
  - The script is data, not an article: sections are the unit, and every
    fan-out skill reads them by title and body.

### Shot list (`scenes`)

The handoff to video generation: the `studio` CLI's image, video and
podcast pipelines all read this shape through the shared scene schema, so
the field names here are a contract.

- Input: `--script` — the master script JSON (produce one with the Master
  script stage).
- Output: `[{ id, prompt, duration_seconds?, dog?, voiceover?, voice?, voice_id?, seed? }]`
  — an array.
- Pitfalls:
  - This is the only stage that runs with `jsonMode: false` — the model is
    asked for a bare array, and the parser tolerates fenced output.
  - `seed` pins a deterministic take; leave it unset unless you are
    reproducing a specific render.
  - Field names are load-bearing: `duration_seconds`, not `duration`.
  - `framing` (wide / medium / close) and `camera` (static, slow push in,
    slow pull out, handheld follow, orbit, tilt up, tilt down) are part of
    the shot, not decoration: the animatic applies the move to the still, so
    the shot's intended motion is judged before any footage is bought.
  - Durations are **fitted to the narration**, not taken from the model: a
    speaking scene lasts its line at ~15 characters per second plus half a
    second of air. On real output the model asked 10s for a 5.6s line, which
    turned a 48s cut into 30s of silence. Silent scenes keep the model's
    number — there the instinct is all there is.

### Social clips (`social-clips`)

Metadata for an edit, not the edit: it names the moment in the script, the
visual to cut to, and the caption to burn in.

- Input: `--script` — the master script JSON (produce one with the Master
  script stage).
- Output: `{ tiktok_clips: [{ hook, timestamp, visual, caption }] }`.
- Pitfalls:
  - Timestamps are suggestions tied to the script's structure, not to a
    recording that does not exist yet.
  - An empty `tiktok_clips` array validates — a script with nothing
    clip-worthy is a real answer, not a failure.

### Social posts (`tweet` / `x-posts` / `linkedin`)

The five X options are deliberately different angles on the same script, not
five rewrites of one tweet — pick one; the point is the choice.

- Input: `--script` — the master script JSON (produce one with the Master
  script stage).
- Output:
  - `tweet`: `{ tweets: [string] }`
  - `x-posts`: `{ posts: [{ id, type, text }] }` — exactly five, each
    ≤280 characters
  - `linkedin`: `{ content }`
- Pitfalls:
  - `x-posts` validates exactly five entries and a 280-character ceiling: a
    sixth post or a long one fails validation, it is not silently trimmed.
  - The thread and the X batch are different artefacts. Generating both from
    one script is normal; publishing both is not.

### Video scripts (`youtube` / `short-video`)

Two shapes from one source: long-form structure for YouTube, beat-driven for
TikTok/Reels/Shorts. Both start from a hook because that is what decides
whether the rest is watched.

A short-form script from a raw idea — not from an approved master script —
belongs to the essay procedure's
video-script reference in writing-workflows' essay procedure, not to this `short-video` stage,
which derives from an approved script like every other derivative here.

- Input: `--script` — the master script JSON (produce one with the Master
  script stage).
- Output:
  - `youtube`: `{ title, hook, segments: [{ heading, script }], callToAction }`
  - `short-video`: `{ hook, beats: [string], callToAction }`
- Pitfalls:
  - `segments` is long-form only; a short-form script with beats will not
    render as a YouTube script.
  - The hook is rewritten per format — do not reuse the YouTube hook for a
    30-second cut.

## Definition of done

- The draft file exists and matches the shape for its stage.
- The usage log was written (it is what the ledger backfills from).
- For a fan-out stage, the draft traces back to the script it was given —
  never regenerate the script to fix a downstream draft.

## Tests

Run from the repo root:

```bash
node --test runtime/test/studio.test.mjs runtime/test/studio-timing.test.mjs
```
