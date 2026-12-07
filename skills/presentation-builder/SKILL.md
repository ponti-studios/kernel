---
name: presentation-builder
description: "Build a presentation: an animated video from an idea, essay, or script plus audio; a slide deck of generated images (PDF/PPTX); a .pptx deck; or an HTML slide deck."
license: MIT
---

# Presentation builder

Choose the procedure matching the output the user asked for. Paths within a procedure are relative to that procedure's folder.

- [Animated video](references/video/WORKFLOW.md) — use to build a captioned 1920×1080 MP4 from an idea, an essay, or an existing script plus master audio, through the presentation-builder pipeline.
- [Slides to narrated video](references/slides/WORKFLOW.md) — use when finished slide PNGs (one per script turn, from the image slide deck procedure) should be timed to the narration and animated. The planner is skipped.
- [Image slide deck](references/slide-deck/WORKFLOW.md) — use to turn content into a deck of generated slide images, merged to PDF/PPTX, for reading and sharing.
- [PowerPoint deck](references/pptx/WORKFLOW.md) — use to create, read, edit or render a `.pptx` file with python-pptx.
- HTML slide deck — use the `claude-design` skill. A fixed-size HTML deck is one of its artifacts, and it owns the design process.

A presentation request does not authorize publishing, uploading or sending the result. Keep provider keys and repo paths in the environment, never in a procedure or the repo.
