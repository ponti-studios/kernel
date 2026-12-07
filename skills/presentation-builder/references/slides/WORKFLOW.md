# Slides to narrated video

Use when the picture for each beat already exists as a finished slide (from
the [image slide deck](../slide-deck/WORKFLOW.md) procedure or any other generator) and you want it timed to the
narration as an animated video. The planner does not run in this mode. Timing
comes from the narration audio, and each slide gets the same choreography.

## Contract

- One slide per script turn, in order. `N` turns means exactly `N` slides.
- Files are named `NN-slide-<anything>.png`, numbered `01` to `NN`. Other files
  in the folder are ignored.
- The script comes first. The slide count is set by the script, not the other
  way round.

## Steps

1. Create the episode and write the script. Approve the script checkpoint.

   ```bash
   presentation-builder new <slug> --mode essay --input essay.md
   presentation-builder script <slug> --provider command
   presentation-builder approve <slug> script --by <you>
   ```

2. Produce master audio and align it. Approve nothing here; these stages are
   mechanical.

   ```bash
   presentation-builder audio <slug>
   presentation-builder align <slug>
   ```

3. Generate the slides with the [image slide deck](../slide-deck/WORKFLOW.md) procedure. Give it the numbered turns from
   `script.md` and say: one slide per turn, in order, no extra title or closing
   slide, and the slide for turn `k` carries that turn's message. Keep its
   output folder; the `.pptx` and `.pdf` it also writes are not used here.
   Image generation costs money through its backend, so confirm the budget
   before a full run.

4. Ingest the slides. This checks the count and names, then copies them into
   the episode as `slides/01.png` and so on, with an index that maps each slide
   to its turn.

   ```bash
   presentation-builder slides <slug> --from /path/to/slide-folder
   ```

   A mismatch fails loud: `found slide numbers [...]; need N`. Regenerate the
   missing ones rather than renaming to fit.

5. Build the specs and manifest, then the contact sheet. The contact sheet is
   tiled from the slides themselves, so approving it approves what the video
   will show.

   ```bash
   presentation-builder specs <slug>
   presentation-builder stills <slug>
   presentation-builder approve <slug> stills --by <you>
   presentation-builder render <slug>
   ```

## Choreography in V1

Every slide gets the same motion, set in `presentation_builder/slides.py`:

- Fade in over 15 frames at the start of its turn, using the shared `rise`
  helper with no travel distance.
- Camera drifts linearly from 1.00 to 1.06 across the slide's full narration span.

Cue-timed beats (a zoom or highlight landing on a named word) are not in V1. They
need region boxes inside each slide, which the generator does not emit. The
planner can own them once slides carry such boxes.

## Gates that still apply

- Stale slides: changing `slides/` marks `specs`, `stills` and `render` stale.
  Re-run `specs` after re-ingesting.
- Script changes after ingest: `specs` refuses when the slide turn ids no
  longer match the script. Re-run `slides` against the new slide set.
- Duration: the manifest must match the master audio within one frame.

## Not in this procedure

- Writing the slide prompts or the narration. Narration is `script`; slide
  design is the generator's job.
- Publishing or uploading the render. A presentation request does not authorize
  that.
