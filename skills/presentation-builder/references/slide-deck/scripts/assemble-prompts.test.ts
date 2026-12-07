import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { assemblePrompts, BASE_PROMPT, buildPrompt, layoutGallery, LAYOUTS, parseOutline } from "./assemble-prompts";
import { outlineFromTemplate, slideBlock, outline } from "./fixtures";

const BASE = "Guidelines here.\n";

function deckWith(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), "assemble-"));
  writeFileSync(join(dir, "outline.md"), text);
  return dir;
}

describe("parseOutline", () => {
  test("reads the format documented in outline-template.md", () => {
    const { style, slides } = parseOutline(outlineFromTemplate());
    expect(style).toStartWith("<STYLE_INSTRUCTIONS>");
    expect(slides.map((slide) => [slide.number, slide.type, slide.filename])).toEqual([
      [1, "Cover", "01-slide-cover.png"],
      [2, "Content", "02-slide-the-problem.png"],
      [3, "Back Cover", "03-slide-back-cover.png"],
    ]);
  });

  test("keeps slide dividers out of the content", () => {
    const { slides } = parseOutline(outline(["one", "two"]));
    expect(slides[0].layout).not.toContain("---");
  });

  test("rejects the template left unfilled", () => {
    const template = readFileSync(join(import.meta.dir, "..", "references", "outline-template.md"), "utf8");
    const block = template.match(/## Content Slide Template\s+```markdown\n([\s\S]*?)```/)![1];
    const text = `<STYLE_INSTRUCTIONS>\nx\n</STYLE_INSTRUCTIONS>\n\n${block.replace("X of N", "1 of 1").replace("{NN}-slide-{slug}", "01-slide-a")}`;
    expect(() => parseOutline(text)).toThrow("unfilled template placeholder");
  });

  const broken: [string, string, string][] = [
    ["no style block", slideBlock(1, 1, "a"), "exactly one <STYLE_INSTRUCTIONS>"],
    ["no slides", "<STYLE_INSTRUCTIONS>\nx\n</STYLE_INSTRUCTIONS>\n", "no slide sections"],
    ["wrong total", outline(["a", "b"]).replace("2 of 2", "2 of 3"), "says 'of 3'"],
    ["gap in numbers", outline(["a", "b"]).replace("## Slide 2 of 2", "## Slide 3 of 2"), "must run 1..2"],
    ["nearly right heading", outline(["a", "b"]).replace("## Slide 2 of 2", "## Slide 2"), "bad slide heading"],
    ["old heading style", outline(["a"]) + "\n## 02 · Old\n", "bad slide heading"],
    ["missing filename", outline(["a"]).replace(/\*\*Filename\*\*.*\n/, ""), "Filename"],
    ["number mismatch", outline(["a"]).replace("01-slide-a", "02-slide-a"), "wrong number"],
    ["long slug", outline(["a".repeat(31)]), "over 30 characters"],
    ["repeated slug", outline(["a", "a"]), "more than one slide"],
    ["unknown type", outline(["a"]).replace("**Type**: Content", "**Type**: Intro"), "must be one of"],
    ["missing visual", outline(["a"]).replace("// VISUAL", "// PICTURE"), "'// VISUAL' is missing"],
  ];
  for (const [label, text, message] of broken) {
    test(`rejects ${label}`, () => {
      expect(() => parseOutline(text)).toThrow(message);
    });
  }

  test("reports every problem at once", () => {
    const text = outline(["a"]).replace("**Type**: Content", "**Type**: Intro").replace("// VISUAL", "// PICTURE");
    expect(() => parseOutline(text)).toThrow(/Type[\s\S]*VISUAL/);
  });
});

describe("buildPrompt", () => {
  const { style, slides } = parseOutline(outlineFromTemplate());

  test("keeps outline bookkeeping away from the image model", () => {
    const prompt = buildPrompt(BASE, style, slides[1], {});
    expect(prompt).not.toMatch(/\.png|Slide 2|\/\/ |\*\*Type|NARRATIVE GOAL|KEY CONTENT/);
    expect(prompt).toContain("Headline: Ship less, learn more");
    expect(prompt).toContain("never render this text");
  });

  test("swaps a gallery layout name for its description", () => {
    const prompt = buildPrompt(BASE, style, slides[0], layoutGallery(readFileSync(LAYOUTS, "utf8")));
    expect(prompt).toContain("Large centered title + subtitle");
    expect(prompt).not.toContain("title-hero");
  });

  test("the real base guidelines carry no placeholders or tool names", () => {
    const base = readFileSync(BASE_PROMPT, "utf8");
    expect(base).not.toMatch(/\[Insert|\[Extract|nano banana|SLIDE CONTENT/i);
    expect(base).toContain("style block wins");
  });
});

describe("assemblePrompts", () => {
  test("writes one prompt per slide, named by the outline", () => {
    const dir = deckWith(outline(["intro", "close"]));
    const result = assemblePrompts(dir, BASE, {});
    expect(result.written).toEqual(["01-slide-intro.md", "02-slide-close.md"]);
    expect(readdirSync(join(dir, "prompts")).sort()).toEqual(result.written);
  });

  test("a rerun with no changes touches nothing", () => {
    const dir = deckWith(outline(["intro"]));
    assemblePrompts(dir, BASE, {});
    const again = assemblePrompts(dir, BASE, {});
    expect(again.written).toEqual([]);
    expect(again.unchanged).toEqual(["01-slide-intro.md"]);
    expect(readdirSync(join(dir, "prompts"))).toHaveLength(1);
  });

  test("a changed slide keeps the old prompt as a backup", () => {
    const dir = deckWith(outline(["intro"]));
    assemblePrompts(dir, BASE, {});
    writeFileSync(join(dir, "outline.md"), outline(["intro"]).replace("learn more", "learn a lot more"));
    expect(assemblePrompts(dir, BASE, {}).written).toEqual(["01-slide-intro.md"]);
    expect(readdirSync(join(dir, "prompts")).filter((name) => name.includes("-backup-"))).toHaveLength(1);
  });

  test("retires prompts the outline no longer has", () => {
    const dir = deckWith(outline(["intro", "old"]));
    assemblePrompts(dir, BASE, {});
    writeFileSync(join(dir, "outline.md"), outline(["intro", "new"]));
    const result = assemblePrompts(dir, BASE, {});
    expect(result.retired).toEqual(["02-slide-old.md"]);
    expect(existsSync(join(dir, "prompts", "02-slide-old.md"))).toBe(false);
    expect(assemblePrompts(dir, BASE, {}).retired).toEqual([]);
  });

  test("a slug containing 'backup' is still a real slide", () => {
    const dir = deckWith(outline(["data-backup-plan"]));
    assemblePrompts(dir, BASE, {});
    expect(assemblePrompts(dir, BASE, {}).unchanged).toEqual(["01-slide-data-backup-plan.md"]);
  });

  test("writes nothing when the outline is broken", () => {
    const dir = deckWith(outline(["a", "a"]));
    expect(() => assemblePrompts(dir, BASE, {})).toThrow("more than one slide");
    expect(existsSync(join(dir, "prompts"))).toBe(false);
  });

  test("fails loud without an outline", () => {
    expect(() => assemblePrompts(mkdtempSync(join(tmpdir(), "no-outline-")), BASE, {})).toThrow("no outline.md");
  });
});
