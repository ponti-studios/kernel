#!/usr/bin/env bun
/**
 * Build one image prompt per slide from outline.md, the deck's single source of
 * truth. The outline format is the one in references/outline-template.md.
 *
 * Each prompt is the base guidelines, the outline's STYLE_INSTRUCTIONS block and
 * that slide's content, with the outline's bookkeeping (slide numbers,
 * filenames, section markers) left out so the image model can't render it.
 *
 * The whole outline is checked before anything is written. A prompt is only
 * rewritten when it changed, and a prompt the outline no longer has is moved to
 * a backup, so rerunning never leaves extra slides to pay for.
 *
 * Usage: bun assemble-prompts.ts <slide-deck-dir>
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { parseArgs, UsageError } from "./cli";
import { backupIfPresent, listPrompts } from "./slides";

export const BASE_PROMPT = join(import.meta.dir, "..", "references", "base-prompt.md");
export const LAYOUTS = join(import.meta.dir, "..", "references", "layouts.md");

const STYLE_PATTERN = /<STYLE_INSTRUCTIONS>([\s\S]*?)<\/STYLE_INSTRUCTIONS>/g;
const SLIDE_HEADING = /^## Slide (\d+) of (\d+)[ \t]*$/gm;
const SLIDE_TYPES = ["Cover", "Content", "Back Cover"];
const FILENAME = /^(\d{2})-slide-([a-z0-9]+(?:-[a-z0-9]+)*)\.png$/;
const MAX_SLUG = 30;
const SECTION = /^\/\/ (NARRATIVE GOAL|KEY CONTENT|VISUAL|LAYOUT)[ \t]*$/gm;
/** A line that is still the template's "[describe this]" stand-in. */
const PLACEHOLDER = /^[ \t]*(?:[-*][ \t]+)?(?:[A-Za-z -]+:[ \t]*)?\[[^\]]*\][ \t]*$/;

export interface Slide {
  number: number;
  type: string;
  filename: string;
  narrative: string;
  content: string;
  visual: string;
  layout: string;
}

function placeholders(text: string): string[] {
  return text.split("\n").filter((line) => PLACEHOLDER.test(line)).map((line) => line.trim());
}

function parseSlide(number: number, body: string, problems: string[]): Slide {
  const label = `slide ${number}`;
  const field = (name: string) => body.match(new RegExp(`^\\*\\*${name}\\*\\*:[ \\t]*(.*)$`, "m"))?.[1].trim() ?? "";
  const type = field("Type");
  const filename = field("Filename");

  const marks = [...body.matchAll(SECTION)];
  const sections: Record<string, string> = {};
  marks.forEach((mark, index) => {
    const start = (mark.index ?? 0) + mark[0].length;
    const end = index + 1 < marks.length ? marks[index + 1].index ?? body.length : body.length;
    if (mark[1] in sections) problems.push(`${label}: '// ${mark[1]}' appears twice`);
    // The `---` between slides is a divider, not content.
    sections[mark[1]] = body.slice(start, end).replace(/^---[ \t]*$/gm, "").trim();
  });

  if (!SLIDE_TYPES.includes(type)) {
    problems.push(`${label}: '**Type**:' must be one of ${SLIDE_TYPES.join(", ")}; got '${type}'`);
  }
  const file = filename.match(FILENAME);
  if (!file) {
    problems.push(`${label}: '**Filename**:' must look like 01-slide-short-slug.png; got '${filename}'`);
  } else {
    if (Number(file[1]) !== number) problems.push(`${label}: filename ${filename} starts with the wrong number`);
    if (file[2].length > MAX_SLUG) problems.push(`${label}: slug '${file[2]}' is over ${MAX_SLUG} characters`);
  }
  for (const name of ["NARRATIVE GOAL", "KEY CONTENT", "VISUAL"]) {
    if (!sections[name]) problems.push(`${label}: '// ${name}' is missing or empty`);
  }
  for (const line of Object.values(sections).flatMap(placeholders)) {
    problems.push(`${label}: unfilled template placeholder: ${line}`);
  }

  return {
    number,
    type,
    filename,
    narrative: sections["NARRATIVE GOAL"] ?? "",
    content: sections["KEY CONTENT"] ?? "",
    visual: sections["VISUAL"] ?? "",
    layout: sections["LAYOUT"] ?? "",
  };
}

/** Parse and check the whole outline, reporting every problem at once. */
export function parseOutline(outline: string): { style: string; slides: Slide[] } {
  const text = outline.replace(/\r\n/g, "\n");
  const problems: string[] = [];

  const styles = [...text.matchAll(STYLE_PATTERN)];
  if (styles.length !== 1) {
    problems.push(`expected exactly one <STYLE_INSTRUCTIONS> block, found ${styles.length}`);
  } else {
    if (!styles[0][1].trim()) problems.push("<STYLE_INSTRUCTIONS> is empty");
    for (const line of placeholders(styles[0][1])) {
      problems.push(`STYLE_INSTRUCTIONS: unfilled template placeholder: ${line}`);
    }
  }

  const headings = [...text.matchAll(SLIDE_HEADING)];
  // A heading that is nearly right would otherwise vanish into the slide above it.
  for (const line of text.match(/^##[ \t]+(?:Slide\b|\d{2} ·).*$/gm) ?? []) {
    if (!/^## Slide \d+ of \d+[ \t]*$/.test(line)) {
      problems.push(`bad slide heading '${line.trim()}'; use '## Slide 3 of 7'`);
    }
  }
  if (headings.length === 0) problems.push("no slide sections (expected '## Slide 1 of N')");
  if (headings.length > 99) problems.push("more than 99 slides");

  const slides = headings.map((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const end = index + 1 < headings.length ? headings[index + 1].index ?? text.length : text.length;
    const number = Number(match[1]);
    if (number !== index + 1) problems.push(`slide numbers must run 1..${headings.length}; found ${number} in position ${index + 1}`);
    if (Number(match[2]) !== headings.length) {
      problems.push(`slide ${number} says 'of ${match[2]}' but the outline has ${headings.length} slides`);
    }
    return parseSlide(number, text.slice(start, end), problems);
  });

  const slugs = slides.map((slide) => slide.filename.match(FILENAME)?.[2]).filter(Boolean);
  for (const slug of new Set(slugs.filter((slug, index) => slugs.indexOf(slug) !== index))) {
    problems.push(`slug '${slug}' is used by more than one slide`);
  }

  if (problems.length > 0) {
    throw new Error(`outline.md has problems:\n  ${problems.join("\n  ")}`);
  }
  return { style: styles[0][0], slides };
}

/** layout name -> what it looks like, from the gallery tables. */
export function layoutGallery(markdown: string): Record<string, string> {
  return Object.fromEntries(
    [...markdown.matchAll(/^\| `([a-z0-9-]+)` \| ([^|]+?) \|/gm)].map((match) => [match[1], match[2].trim()]),
  );
}

/** Swap a gallery name for its description: the model knows shapes, not our names. */
function describeLayout(layout: string, gallery: Record<string, string>): string {
  return layout
    .replace(/^Layout:[ \t]*`?([^`\n]*?)`?[ \t]*$/m, (_, name: string) => gallery[name] ?? name)
    .trim();
}

export function buildPrompt(base: string, style: string, slide: Slide, gallery: Record<string, string> = {}): string {
  const layout = describeLayout(slide.layout, gallery);
  return [
    base.trim(),
    "",
    style,
    "",
    "---",
    "",
    "# This slide",
    "",
    `Kind: ${slide.type.toLowerCase()} slide`,
    "",
    "## Purpose (context only, never render this text)",
    "",
    slide.narrative,
    "",
    "## Text on the slide",
    "",
    'Render only the text below. "Headline:", "Sub-headline:" and "Body:" say what role a line plays; never render those words.',
    "",
    slide.content,
    "",
    "## Visual",
    "",
    slide.visual,
    ...(layout ? ["", "## Layout", "", layout] : []),
    "",
  ].join("\n");
}

export interface AssembleResult {
  slides: number;
  written: string[];
  unchanged: string[];
  /** Prompts the outline no longer has, moved to backups. */
  retired: string[];
}

export function assemblePrompts(
  deckDir: string,
  base = readFileSync(BASE_PROMPT, "utf8"),
  gallery = layoutGallery(readFileSync(LAYOUTS, "utf8")),
): AssembleResult {
  const outlinePath = join(deckDir, "outline.md");
  if (!existsSync(outlinePath)) {
    throw new Error(`no outline.md in ${deckDir}`);
  }
  const { style, slides } = parseOutline(readFileSync(outlinePath, "utf8"));
  const promptsDir = join(deckDir, "prompts");
  mkdirSync(promptsDir, { recursive: true });

  const result: AssembleResult = { slides: slides.length, written: [], unchanged: [], retired: [] };
  const wanted = new Set<string>();
  for (const slide of slides) {
    const name = slide.filename.replace(/\.png$/, ".md");
    const path = join(promptsDir, name);
    const prompt = buildPrompt(base, style, slide, gallery);
    wanted.add(name);
    if (existsSync(path) && readFileSync(path, "utf8") === prompt) {
      result.unchanged.push(name);
      continue;
    }
    backupIfPresent(path);
    writeFileSync(path, prompt, "utf8");
    result.written.push(name);
  }
  for (const name of listPrompts(deckDir)) {
    if (wanted.has(name)) continue;
    backupIfPresent(join(promptsDir, name));
    result.retired.push(name);
  }
  return result;
}

if (import.meta.main) {
  try {
    const { dir } = parseArgs(process.argv.slice(2), {});
    console.log(JSON.stringify(assemblePrompts(dir)));
  } catch (error) {
    console.error(`assemble-prompts: ${(error as Error).message}`);
    if (error instanceof UsageError) console.error("Usage: bun assemble-prompts.ts <slide-deck-dir>");
    process.exit(error instanceof UsageError ? 2 : 1);
  }
}
