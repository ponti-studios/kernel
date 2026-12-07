# Slide Deck Generator

Decks are designed for **reading and sharing** (self-explanatory slides, logical scroll flow, social-media-friendly), not live presentation — this drives every layout and density decision.

## User Input Tools

When this skill prompts the user, follow this tool-selection rule (priority order):

1. **Prefer built-in user-input tools** exposed by the current agent runtime — e.g., `AskUserQuestion`, `request_user_input`, `clarify`, `ask_user`, or any equivalent.
2. **Fallback**: if no such tool exists, emit a numbered plain-text message and ask the user to reply with the chosen number/answer for each question.
3. **Batching**: if the tool supports multiple questions per call, combine all applicable questions into a single call; if only single-question, ask them one at a time in priority order.

Concrete `AskUserQuestion` references below are examples — substitute the local equivalent in other runtimes.

## Image Generation Tools

The skill uses one image-generation flow: **studio-imagegen**. Its CLI receives the slide prompt, output path, and 16:9 aspect ratio. It reads `$SLIDE_PROMPT_FILE` (never writes it), writes `$SLIDE_OUTPUT`, and `$SLIDE_NUMBER` is available for logging.

  ```bash
  --command '<studio-imagegen>/scripts/generate-image.sh --prompt "@$SLIDE_PROMPT_FILE" --out "$SLIDE_OUTPUT" --aspect "$SLIDE_ASPECT" --format png'
  ```

If studio-imagegen is unavailable, report that dependency and stop before generation. Do not select another image CLI.

**⛔ Raster only**: never substitute SVG, HTML/CSS, canvas, or other code-based rendering for a raster image, even for diagram-like content. If no raster backend resolves, go to step 4.

**⛔ No bitmap text patching**: never use ImageMagick, Pillow, Canvas, SVG, HTML/CSS, OCR scripts, or any other overlay to cover, rewrite, erase, stroke, or replace slide titles, bullets, or any other text inside an already generated slide image. Regenerate from a corrected prompt, simplify the slide's on-image text, or ask the user which imperfect candidate to keep.

**Prompt files (hard)**: every image is made from its file under `prompts/` (`NN-slide-{slug}.md`), built from `outline.md` by `assemble-prompts.ts`. They are the reproducibility record and let you switch backends. Never hand-write or hand-edit them: the next assembly overwrites your change.

Set the pinned image generator via `## Changing Preferences` below.

## Batch Generation Policy

With `--command`, `generate-images.ts` owns the batch: the first slide runs alone (if it fails, nothing else is spent), the rest run `--concurrency` at a time (`generation_batch_size`, default `4`, clamp 1-8; the current request, e.g. "并行4张一起生成", overrides EXTEND.md), each failure is retried `--retries` times (default 1), and a failure that would hit every slide stops the run. Don't write your own loop around it.

The first slide runs alone, then up to `generation_batch_size` slides run in parallel. Retry a failed slide once and leave good ones alone.

- Do not use subagents merely to parallelize image rendering; use them only for separate prompt iteration or creative exploration.
- Merge only after every slide is ready (the merge scripts refuse otherwise).

## Confirmation Policy

Default behavior: **confirm before generation**.

- Treat explicit skill invocation, a file path, matched signals/presets, and `EXTEND.md` defaults as **recommendation inputs only**. None of them authorizes skipping confirmation.
- Do **not** start Step 3 or later until the user completes Step 2.
- Skip confirmation only when the current request explicitly says to do so, for example: "直接生成", "不用确认", "跳过确认", "按默认出幻灯片", or equivalent wording.
- If confirmation is skipped explicitly, state the assumed style / audience / slide-count / language / backend in the next user-facing update before generating.
- Images cost money. Run `--dry-run` (free) before a paid run and tell the user the image count and estimated cost. Ask first if there are more images than they confirmed or the price is unknown.
- Redo a slide that is already good only when the user asks.

## Language

Respond in the user's language across questions, progress reports, error messages, and the completion summary. Keep technical tokens (style names, file paths, code) in English.

## Script Directory

`{baseDir}` = this WORKFLOW.md's directory. Resolve `${BUN_X}`: prefer `bun`; else `npx -y bun`; else suggest `brew install oven-sh/bun/bun`.

| Script | Purpose |
|--------|---------|
| `scripts/assemble-prompts.ts` | Step 5: check the whole `outline.md`, then build `prompts/` from it. Unchanged prompts stay; changed or removed ones are backed up. |
| `scripts/generate-images.ts` | Step 7: call studio-imagegen for slides that are missing, broken or out of date, then check aspect ratio, retries, and completeness. `--check` validates prepared slides without generating. |
| `scripts/merge-to-pptx.ts` | Step 8: merge slides into PowerPoint. Speaker notes are each slide's prompt. |
| `scripts/merge-to-pdf.ts` | Step 8: merge slides into PDF |

Run the scripts with `bun`. Install the merge dependencies once with `bun install` in `scripts/`. Tests (no paid calls): `bun test scripts/` from this procedure's folder.

```bash
bun {baseDir}/scripts/assemble-prompts.ts <slide-deck-dir>
bun {baseDir}/scripts/generate-images.ts <slide-deck-dir> --command '<studio-imagegen command>' --dry-run
bun {baseDir}/scripts/generate-images.ts <slide-deck-dir> --command '<studio-imagegen command>'
bun {baseDir}/scripts/generate-images.ts <slide-deck-dir> --check                          # validate prepared slides
bun {baseDir}/scripts/merge-to-pdf.ts <slide-deck-dir>
bun {baseDir}/scripts/merge-to-pptx.ts <slide-deck-dir>
```

Generator flags: `--only 01,03`, `--concurrency 4` (1-8), `--timeout-min 4`, `--retries 1` (0-5), `--force`, `--dry-run`. `--check` takes only `--only`. A command can also come from `SLIDE_IMAGE_COMMAND`.

Slides live in the deck root as `NN-slide-{slug}.png` or `.jpg`, whichever the model returned. The merge scripts read them from there.

## Options

| Option | Description |
|--------|-------------|
| `--style <name>` | Preset (see Presets below), `custom`, or custom style name |
| `--audience <type>` | beginners / intermediate / experts / executives / general |
| `--lang <code>` | Output language (en, zh, ja, ...) |
| `--slides <N>` | Target slide count (8-25 recommended, max 30) |
| `--ref <files...>` | Reference images applied per slide (style / palette / composition / subject) |
| `--batch-size <n>` | Temporary slide image generation batch size for this run. Default: `generation_batch_size` from EXTEND.md, otherwise 4. Clamp to 1-8. |
| `--outline-only` | Stop after outline |
| `--prompts-only` | Stop after prompts (skip image generation) |
| `--images-only` | Skip to Step 7; requires existing `outline.md` and `prompts/` |
| `--regenerate <N>` | Redo specific slide(s), `3` or `2,5,8`: run the generator with `--only <N> --force`. Never `--force` without `--only` unless the whole deck should be paid for again. |

## Style System

Each preset combines four dimensions (texture / mood / typography / density). If the user picks "Custom dimensions" in Round 1, Round 2 asks one question per dimension (copy in `references/confirmation.md`).

### Presets (17)

| Preset | Dimensions | Best For |
|--------|------------|----------|
| `blueprint` (Default) | grid + cool + technical + balanced | Architecture, system design |
| `chalkboard` | organic + warm + handwritten + balanced | Education, tutorials |
| `corporate` | clean + professional + geometric + balanced | Investor decks, proposals |
| `minimal` | clean + neutral + geometric + minimal | Executive briefings |
| `sketch-notes` | organic + warm + handwritten + balanced | Educational, tutorials |
| `hand-drawn-edu` | organic + macaron + handwritten + balanced | Educational diagrams, process explainers |
| `watercolor` | organic + warm + humanist + minimal | Lifestyle, wellness |
| `dark-atmospheric` | clean + dark + editorial + balanced | Entertainment, gaming |
| `notion` | clean + neutral + geometric + dense | Product demos, SaaS |
| `bold-editorial` | clean + vibrant + editorial + balanced | Product launches, keynotes |
| `editorial-infographic` | clean + cool + editorial + dense | Tech explainers, research |
| `fantasy-animation` | organic + vibrant + handwritten + minimal | Educational storytelling |
| `intuition-machine` | clean + cool + technical + dense | Technical docs, academic |
| `pixel-art` | pixel + vibrant + technical + balanced | Gaming, developer talks |
| `scientific` | clean + cool + technical + dense | Biology, chemistry, medical |
| `vector-illustration` | clean + vibrant + humanist + balanced | Creative, children's content |
| `vintage` | paper + warm + editorial + balanced | Historical, heritage |

Per-preset specs: `references/styles/<preset>.md`. Preset → dimension mapping: `references/dimensions/presets.md`.

### Dimensions (when "Custom dimensions" picked)

| Dimension | Options | Purpose |
|-----------|---------|---------|
| **Texture** | clean, grid, organic, pixel, paper | Background treatment |
| **Mood** | professional, warm, cool, vibrant, dark, neutral, macaron | Color temperature |
| **Typography** | geometric, humanist, handwritten, editorial, technical | Headline/body styling |
| **Density** | minimal, balanced, dense | Information per slide |

Full per-dimension specs: `references/dimensions/*.md`.

### Auto-Selection

Pick the first row whose signal keywords appear in the source; fall back to `blueprint`.

| Signals in source | Preset |
|-------------------|--------|
| tutorial, learn, education, guide, beginner | `sketch-notes` |
| hand-drawn, infographic, diagram, process, onboarding | `hand-drawn-edu` |
| classroom, teaching, school, chalkboard | `chalkboard` |
| architecture, system, data, analysis, technical | `blueprint` |
| creative, children, kids, cute | `vector-illustration` |
| briefing, academic, research, bilingual | `intuition-machine` |
| executive, minimal, clean, simple | `minimal` |
| saas, product, dashboard, metrics | `notion` |
| investor, quarterly, business, corporate | `corporate` |
| launch, marketing, keynote, magazine | `bold-editorial` |
| entertainment, music, gaming, atmospheric | `dark-atmospheric` |
| explainer, journalism, science communication | `editorial-infographic` |
| story, fantasy, animation, magical | `fantasy-animation` |
| gaming, retro, pixel, developer | `pixel-art` |
| biology, chemistry, medical, scientific | `scientific` |
| history, heritage, vintage, expedition | `vintage` |
| lifestyle, wellness, travel, artistic | `watercolor` |

### Slide Count Heuristic

| Source length | Recommended slides |
|---------------|--------------------|
| < 1000 words | 5-10 |
| 1000-3000 words | 10-18 |
| 3000-5000 words | 15-25 |
| > 5000 words | 20-30 (consider splitting) |

## Reference Images

User-supplied images guide style, palette, layout, or subject.

**Intake** via `--ref <files...>` or file paths / pasted images in conversation:
- File path → copy to `{slide-deck-dir}/refs/NN-ref-{slug}.{ext}`
- Pasted image with no path → ask for the path, or extract style traits verbally as a text fallback

**Usage modes** (per reference):

| Usage | Effect |
|-------|--------|
| `direct` | Pass the file to the backend as a reference image for each slide |
| `style` | Extract style traits (line treatment, texture, mood) into the outline |
| `palette` | Extract hex colors into the outline |

Prompts come from the outline, so traits go there: deck-wide ones in `STYLE_INSTRUCTIONS`, slide-specific ones in that slide's `// VISUAL`. Note the files in the outline header for the record (header lines never reach the prompts):

```markdown
**References**: refs/01-ref-brand.png (direct)
```

`direct` needs a backend that accepts reference images. The canonical studio-imagegen command in this workflow passes the prompt and aspect ratio only; if references are required, use the studio-imagegen skill directly and attach them there. Otherwise fall back to `style`/`palette` traits. Check the files exist before generating.

## File Layout

```
slide-deck/{topic-slug}/
├── source.md
├── analysis.md
├── outline.md
├── refs/                       # only with reference images
├── prompts/NN-slide-{slug}.md
├── NN-slide-{slug}.png|jpg
├── generation.json             # which prompt made which image
├── {topic-slug}.pptx
└── {topic-slug}.pdf
```

A failed `--command` attempt also leaves `.generate-NN-K.log`; it goes away once that slide succeeds. Create nothing else in the deck folder.

**Slug**: 2-4 words, kebab-case, extracted from topic. "Introduction to Machine Learning" → `intro-machine-learning`.

**Backup rule** (all steps): if a file about to be written already exists, rename it to `<name>-backup-YYYYMMDD-HHMMSS.<ext>` first. The scripts do this for prompts and slide images.

## Workflow

```
- [ ] Step 1: Setup & analyze
- [ ] Step 2: Confirmation ⚠️ REQUIRED (Round 1; Round 2 only if "Custom dimensions")
- [ ] Step 3: Generate outline
- [ ] Step 4: Review outline (conditional)
- [ ] Step 5: Generate prompts
- [ ] Step 6: Review prompts (conditional)
- [ ] Step 7: Generate images
- [ ] Step 8: Merge to PPTX/PDF
- [ ] Step 9: Output summary
```

### Step 1: Setup & Analyze

**1.1 Load EXTEND.md** — check these paths in order; first hit wins:

| Path | Scope |
|------|-------|
| `.hominem/slide-deck/EXTEND.md` | Project |
| `${HOMINEM_HOME:-$HOME/.hominem}/slide-deck/EXTEND.md` | User |

If found, read, parse, and print a summary (style / audience / language / review / generation batch size). If not, proceed with defaults — first-time setup is not blocking for this skill. Schema: `references/config/preferences-schema.md`.

**1.2 Analyze content** — follow `references/analysis-framework.md`: classify content, detect language, note signals for style selection, estimate slide count from length (see the **Slide Count Heuristic** in Style System above), generate topic slug. Save source as `source.md` (honor backup rule if one exists).

**1.3 Check existing output** ⚠️ REQUIRED before Step 2. If `slide-deck/{topic-slug}/` exists, ask how to proceed — four options (regenerate outline / regenerate images / backup and regenerate / exit), verbatim copy in `references/confirmation.md`.

Save findings to `analysis.md`: topic, audience, signals, recommended style and slide count, language detection.

### Step 2: Confirmation ⚠️ REQUIRED

**Hard gate** per the [Confirmation Policy](#confirmation-policy): Steps 3+ wait for the user's answer here unless the current request explicitly opts out ("直接生成" or equivalent).

**Round 1 (always)** — batch five questions in one `AskUserQuestion` call: style, audience, slide count, review-outline?, review-prompts?. Verbatim options in `references/confirmation.md`.

Show before the questions: content type + topic, detected language, recommended style (from signals), recommended slide count (from length).

**Round 2 (only if "Custom dimensions" in Round 1)** — batch four questions: texture, mood, typography, density. Verbatim options in `references/confirmation.md`. The four answers replace the preset.

**After confirmation**: update `analysis.md` with final choices and store `skip_outline_review` / `skip_prompt_review` flags from Q4/Q5.

### Step 3: Generate Outline

Resolve style: preset → `references/styles/{preset}.md`; custom dimensions → combine files in `references/dimensions/`. Build `STYLE_INSTRUCTIONS` from the resolved style, apply confirmed audience + language + slide count, follow `references/outline-template.md`, and save as `outline.md`.

Stop here if `--outline-only`. Skip Step 4 if `skip_outline_review`.

### Step 4: Review Outline (Conditional)

Display a slide-by-slide table (`# | Title | Type | Layout`) along with total count and resolved style. Ask: proceed / edit outline first / regenerate — verbatim in `references/confirmation.md`.

On "Edit outline first", tell the user to edit `outline.md` and ask again when ready. On "Regenerate outline", return to Step 3.

### Step 5: Generate Prompts

```bash
${BUN_X} {baseDir}/scripts/assemble-prompts.ts <slide-deck-dir>
```

It joins `references/base-prompt.md`, the outline's `STYLE_INSTRUCTIONS`, each slide's content and the `references/layouts.md` description for its `Layout:`. If the outline breaks the format it lists every problem and writes nothing: fix `outline.md` (see `references/outline-template.md`) and rerun.

Stop here if `--prompts-only`. Skip Step 6 if `skip_prompt_review`.

### Step 6: Review Prompts (Conditional)

Display the prompts index (`# | Filename | Slide Title`) and ask: proceed / make changes first / regenerate — verbatim in `references/confirmation.md`. Changes go into `outline.md`, then rerun Step 5.

### Step 7: Generate Images

1. Resolve the canonical studio-imagegen command shown under Image Generation Tools.
2. Run `--dry-run` and report count and cost (see Confirmation Policy). On the native path, `--check` lists what is pending.
3. Generate per `## Batch Generation Policy`. The script prints one JSON line per slide (`ok`, `exists`, `failed`, `skipped`); report progress as `Generated X/N`. Exit codes: 0 all ready, 1 not, 2 bad arguments, 130 interrupted.
4. On failure, read the reason and fix the cause before running again. A blind re-run pays for the same failure twice. A re-run only makes what is still missing or out of date.

Report the model, cost and file paths. Don't judge the renders; the user does that.

`--regenerate N` jumps to this step with `--only N --force`. `--images-only` starts here with existing prompts.

### Step 8: Merge

```bash
${BUN_X} {baseDir}/scripts/merge-to-pptx.ts <slide-deck-dir>
${BUN_X} {baseDir}/scripts/merge-to-pdf.ts <slide-deck-dir>
```

Both refuse a deck with missing, broken, out-of-date or gapped slides and say which. They warn about images no prompt owns and leave them out. The file is named after the deck folder; `--output <name.pdf|.pptx>` changes it, and a bare name lands inside the deck folder.

### Step 9: Summary

```
Slide Deck Complete!
Topic: [topic]
Style: [preset or "custom: texture+mood+typography+density"]
Location: [directory]
Slides: N
Image cost: [reported by the run, or "unknown"]

- 01-slide-cover.[png|jpg]
- ...
- NN-slide-back-cover.[png|jpg]

Outline: outline.md
PPTX: {topic-slug}.pptx
PDF: {topic-slug}.pdf
```

## Slide Modification

`outline.md` is the source of truth. Every change is: edit it → assemble → generate → merge.

| Action | How |
|--------|-----|
| Edit | Change the slide in `outline.md`, then assemble and generate. Only out-of-date slides are redone. |
| Redo (same prompt) | `--only N --force` |
| Add / Delete | Change `outline.md`, renumber, rename the images of unchanged slides, then assemble and generate (steps in `references/modification-guide.md`) |

Text correction policy:

- If a slide's title, bullets, or any other rendered text is misspelled, garbled, hard to read, or visually weak, do not patch the bitmap with code.
- Fix or simplify the text in `outline.md`, or redo the slide with `--only N --force`. The old image is backed up for comparison.
- Post-processing is limited to crop, resize, compression, or format conversion that does not alter text or the main composition.

See `references/modification-guide.md` for full details.

## Other References

- `references/design-guidelines.md` — audience, typography, color selection
- `references/content-rules.md` — content and style rules

## Notes

- For sensitive public figures, prefer stylized alternatives to avoid likeness issues.
- Visual consistency comes from the shared `STYLE_INSTRUCTIONS` and the generated prompt files.

## Changing Preferences

EXTEND.md lives at the first matching path in Step 1.1.

- **Edit directly** — full schema: `references/config/preferences-schema.md`.
- **Common one-line edits**:
  - `preferred_image_backend: studio-imagegen` — the only supported image-generation flow.
  - `generation_batch_size: 4` — slides rendered at once (`--concurrency`, 1-8).
  - `preferred_style: blueprint`, `preferred_audience: experts`, `language: zh`.
