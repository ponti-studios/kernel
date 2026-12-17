import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { join } from "path";
import { PDFDocument } from "pdf-lib";
import { makeDeck, makeJpeg, makePng, outline } from "./fixtures";
import { assemblePrompts } from "./assemble-prompts";
import { runMerge, type Format } from "./merge";
import { PDF } from "./merge-to-pdf";
import { PPTX } from "./merge-to-pptx";
import { recordSlide } from "./slides";

/** A finished two-slide deck: one PNG, one JPEG. */
function finished(): string {
  const dir = makeDeck(["a", "b"]);
  writeFileSync(join(dir, "01-slide-a.png"), makePng());
  writeFileSync(join(dir, "02-slide-b.jpg"), makeJpeg());
  return dir;
}

async function merge(argv: string[], format: Format) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runMerge(argv, format, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const unzip = (...args: string[]) => Bun.spawnSync(["unzip", ...args]).stdout.toString();
const pages = async (path: string) => (await PDFDocument.load(readFileSync(path))).getPages().map((page) => page.getSize());
const merged = (dir: string) => readdirSync(dir).filter((name) => /\.(pdf|pptx|part)$/.test(name));
const nameOf = (dir: string) => dir.split("/").pop()!;

describe("merging a finished deck", () => {
  test("PDF has one page per prompt, in order", async () => {
    const dir = finished();
    expect((await merge([dir], PDF)).code).toBe(0);
    expect(await pages(join(dir, `${nameOf(dir)}.pdf`))).toEqual([
      { width: 320, height: 180 },
      { width: 2048, height: 1152 },
    ]);
  });

  test("PPTX has the slides, media typed by content, and prompt notes", async () => {
    const dir = finished();
    // A JPEG hiding behind a .png name is still embedded as a JPEG.
    writeFileSync(join(dir, "01-slide-a.png"), makeJpeg());
    expect((await merge([dir], PPTX)).code).toBe(0);
    const path = join(dir, `${nameOf(dir)}.pptx`);
    const files = unzip("-Z1", path).split("\n");
    expect(files.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))).toHaveLength(2);
    const media = files.filter((name) => /^ppt\/media\/.+\..+$/.test(name));
    expect(media).toHaveLength(2);
    expect(media.every((name) => /\.jpe?g$/.test(name))).toBe(true);
    expect(unzip("-p", path, "ppt/notesSlides/notesSlide1.xml")).toContain("A single lighthouse");
  });

  test("names a 'slide-deck' folder after its parent", async () => {
    const parent = finished();
    const dir = join(parent, "slide-deck");
    mkdirSync(dir);
    for (const name of ["outline.md", "prompts", "01-slide-a.png", "02-slide-b.jpg"]) {
      renameSync(join(parent, name), join(dir, name));
    }
    expect((await merge([`${dir}/`], PDF)).code).toBe(0);
    expect(existsSync(join(dir, `${nameOf(parent)}.pdf`))).toBe(true);
  });

  test("takes -o, and warns about images no prompt owns", async () => {
    const dir = finished();
    writeFileSync(join(dir, "01-slide-a-v2.png"), makePng());
    writeFileSync(join(dir, "01-slide-a-backup-20260101-000000.png"), makePng());
    const result = await merge([dir, "-o", "talk.pdf"], PDF);
    expect(result.code).toBe(0);
    expect(await pages(join(dir, "talk.pdf"))).toHaveLength(2);
    expect(result.err).toContain("01-slide-a-v2.png");
    expect(result.err).not.toContain("backup");
  });
});

describe("a deck that is not ready", () => {
  const broken: [string, (dir: string) => void, string][] = [
    ["a missing slide", (dir) => renameSync(join(dir, "02-slide-b.jpg"), join(dir, "gone")), "02-slide-b: no image yet"],
    ["a square slide", (dir) => writeFileSync(join(dir, "01-slide-a.png"), makePng(200, 200)), "200x200"],
    ["a truncated slide", (dir) => writeFileSync(join(dir, "01-slide-a.png"), makePng().subarray(0, 40)), "truncated"],
    [
      "a slide older than its prompt",
      (dir) => {
        recordSlide(dir, "01-slide-a.md", join(dir, "01-slide-a.png"));
        writeFileSync(join(dir, "outline.md"), outline(["a", "b"]).replace("learn more", "learn lots"));
        assemblePrompts(dir);
      },
      "prompt changed",
    ],
  ];
  for (const [label, breakIt, message] of broken) {
    for (const format of [PDF, PPTX]) {
      test(`${format.extension} refuses ${label} and writes nothing`, async () => {
        const dir = finished();
        breakIt(dir);
        const result = await merge([dir], format);
        expect(result.code).toBe(1);
        expect(result.err).toContain(message);
        expect(merged(dir)).toEqual([]);
      });
    }
  }
});

describe("flags", () => {
  const bad: [string, string[]][] = [
    ["an unknown flag", ["--out", "x.pdf"]],
    ["--output without a value", ["--output"]],
    ["an output that would clobber a slide", ["--output", "01-slide-a.png"]],
  ];
  for (const [label, argv] of bad) {
    test(`rejects ${label}`, async () => {
      const dir = finished();
      expect((await merge([dir, ...argv], PDF)).code).toBe(2);
      expect(readFileSync(join(dir, "01-slide-a.png"))).toEqual(makePng());
      expect(merged(dir)).toEqual([]);
    });
  }
});
