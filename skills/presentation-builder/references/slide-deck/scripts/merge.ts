/**
 * What both merge scripts share. The slide list comes from the prompts (see
 * collectDeck), so backups never sneak in and a deck with a missing or bad
 * slide is refused instead of quietly coming out short.
 */
import { renameSync, writeFileSync } from "fs";
import { basename, dirname, resolve } from "path";
import { parseArgs, UsageError } from "./cli";
import { resolveOutput } from "./output-path";
import { collectDeck, type DeckSlide } from "./slides";

export const AUTHOR = "presentation-builder";
export const SUBJECT = "Generated Slide Deck";

export interface Io {
  out(line: string): void;
  err(line: string): void;
}

export const CONSOLE: Io = { out: (line) => console.log(line), err: (line) => console.error(line) };

export interface Format {
  extension: "pdf" | "pptx";
  build(slides: DeckSlide[]): Promise<Uint8Array>;
}

/** A deck folder literally called "slide-deck" is named after its parent. */
function deckName(dir: string): string {
  const path = resolve(dir);
  return basename(path) === "slide-deck" ? basename(dirname(path)) : basename(path);
}

/** Returns the exit code: 0 merged, 1 deck not ready or write failed, 2 bad usage. */
export async function runMerge(argv: string[], format: Format, io: Io = CONSOLE): Promise<number> {
  const { extension } = format;
  const script = `merge-to-${extension}`;
  try {
    const { dir, flags } = parseArgs(argv, { "--output": "value" }, { "-o": "--output" });
    const output = flags["--output"];
    // Also stops --output from landing on a slide or prompt.
    if (output && !output.toLowerCase().endsWith(`.${extension}`)) {
      throw new UsageError(`--output must end in .${extension}, got '${output}'`);
    }
    const { slides, extras } = collectDeck(dir);
    if (extras.length > 0) {
      io.err(`warning: left out images that no prompt owns: ${extras.join(", ")}`);
    }
    const target = resolveOutput(dir, output, `${deckName(dir)}.${extension}`);
    const bytes = await format.build(slides);
    writeFileSync(`${target}.part`, bytes);
    renameSync(`${target}.part`, target);
    for (const slide of slides) io.out(`Added: ${basename(slide.imagePath)}`);
    io.out(`\nCreated: ${target}`);
    io.out(`Total slides: ${slides.length}`);
    return 0;
  } catch (error) {
    io.err(`${script}: ${(error as Error).message}`);
    if (error instanceof UsageError) {
      io.err(`Usage: bun ${script}.ts <slide-deck-dir> [--output filename.${extension}]`);
      return 2;
    }
    return 1;
  }
}
