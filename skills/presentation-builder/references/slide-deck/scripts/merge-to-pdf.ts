#!/usr/bin/env bun
/** Usage: bun merge-to-pdf.ts <slide-deck-dir> [--output filename.pdf] */
import { readFileSync } from "fs";
import { PDFDocument } from "pdf-lib";
import { AUTHOR, runMerge, SUBJECT, type Format } from "./merge";

export const PDF: Format = {
  extension: "pdf",
  async build(slides) {
    const document = await PDFDocument.create();
    document.setAuthor(AUTHOR);
    document.setSubject(SUBJECT);
    for (const slide of slides) {
      const bytes = readFileSync(slide.imagePath);
      const image = slide.image.format === "png" ? await document.embedPng(bytes) : await document.embedJpg(bytes);
      const { width, height } = image;
      document.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
    }
    return document.save();
  },
};

if (import.meta.main) {
  process.exit(await runMerge(process.argv.slice(2), PDF));
}
