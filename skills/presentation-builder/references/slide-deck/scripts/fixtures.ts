/** Test-only builders: real, complete images and outlines. */
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { deflateSync } from "zlib";
import { assemblePrompts } from "./assemble-prompts";

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(Bun.hash.crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A complete grey PNG that PDF and PPTX libraries can embed. */
export function makePng(width = 320, height = 180): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x80)]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Structurally complete JPEG (frame, scan, end marker); the scan data is a stub. */
export function makeJpeg(width = 2048, height = 1152): Buffer {
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff,
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    0x12, 0x34, 0xff, 0xd9,
  ]);
}

export function slideBlock(number: number, total: number, slug: string): string {
  const prefix = String(number).padStart(2, "0");
  return `## Slide ${number} of ${total}

**Type**: Content
**Filename**: ${prefix}-slide-${slug}.png

// NARRATIVE GOAL
Move the story along

// KEY CONTENT
Headline: Ship less, learn more

// VISUAL
A single lighthouse

// LAYOUT
Layout: title-hero

---
`;
}

export function outline(slugs: string[]): string {
  const slides = slugs.map((slug, index) => slideBlock(index + 1, slugs.length, slug)).join("\n");
  return `# Slide Deck Outline\n\n<STYLE_INSTRUCTIONS>\nDesign Aesthetic: calm\n</STYLE_INSTRUCTIONS>\n\n---\n\n${slides}`;
}

/**
 * An outline built from the code blocks in references/outline-template.md, with
 * every placeholder filled. If the documented format and the parser drift apart,
 * the tests that use this fail.
 */
export function outlineFromTemplate(): string {
  const template = readFileSync(join(import.meta.dir, "..", "references", "outline-template.md"), "utf8");
  const block = (heading: string) => template.match(new RegExp(`## ${heading}\\s+\`\`\`markdown\\n([\\s\\S]*?)\`\`\``))![1];
  const fill = (text: string, layout: string) =>
    text
      .replace(/^Layout: \[.*\]$/m, `Layout: ${layout}`)
      .replace(/^(\s*(?:- |[A-Za-z -]+: ))\[.*\]$/gm, "$1Ship less, learn more")
      .replace(/^\[.*\]$/gm, "A plain description");

  const header = block("Outline Format")
    .replace(/<STYLE_INSTRUCTIONS>[\s\S]*<\/STYLE_INSTRUCTIONS>/, "<STYLE_INSTRUCTIONS>\nDesign Aesthetic: calm\n</STYLE_INSTRUCTIONS>")
    .replace("[Slide entries follow...]", "");
  const cover = fill(block("Cover Slide Template"), "title-hero").replace("1 of N", "1 of 3");
  const content = fill(block("Content Slide Template"), "bullet-list")
    .replace("X of N", "2 of 3")
    .replace("{NN}-slide-{slug}", "02-slide-the-problem");
  const back = fill(block("Back Cover Slide Template"), "key-stat")
    .replace("N of N", "3 of 3")
    .replace("{NN}", "03");
  return [header, cover, "---\n", content, "---\n", back].join("\n");
}

/** A temporary deck with an outline and assembled prompts, as a real run has. */
export function makeDeck(slugs: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "deck-"));
  writeFileSync(join(dir, "outline.md"), outline(slugs));
  assemblePrompts(dir);
  return dir;
}
