#!/usr/bin/env bun
/**
 * Each slide is the full-bleed image, with its prompt as the speaker notes.
 *
 * Usage: bun merge-to-pptx.ts <slide-deck-dir> [--output filename.pptx]
 */
import { readFileSync } from "fs";
import PptxGenJS from "pptxgenjs";
import { AUTHOR, runMerge, SUBJECT, type Format } from "./merge";
import { speakerNotes } from "./notes";

export const PPTX: Format = {
  extension: "pptx",
  async build(slides) {
    const pptx = new PptxGenJS();
    pptx.layout = "LAYOUT_16x9";
    pptx.author = AUTHOR;
    pptx.subject = SUBJECT;
    for (const slide of slides) {
      const page = pptx.addSlide();
      const mime = slide.image.format === "png" ? "image/png" : "image/jpeg";
      page.addImage({
        data: `data:${mime};base64,${readFileSync(slide.imagePath).toString("base64")}`,
        x: 0,
        y: 0,
        w: "100%",
        h: "100%",
        sizing: { type: "cover", w: "100%", h: "100%" },
      });
      const notes = speakerNotes(readFileSync(slide.promptPath, "utf8"));
      if (notes) page.addNotes(notes);
    }
    return (await pptx.write({ outputType: "nodebuffer" })) as Uint8Array;
  },
};

if (import.meta.main) {
  process.exit(await runMerge(process.argv.slice(2), PPTX));
}
