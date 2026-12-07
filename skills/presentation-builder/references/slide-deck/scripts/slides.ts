/**
 * The one place that knows what a slide is: which prompts exist, which image
 * belongs to each, and whether that image is actually good. The assembler,
 * generator and both merge scripts all ask here, so they can't disagree.
 */
import { createHash } from "crypto";
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { basename, join } from "path";

export const ASPECT = "16:9";

export interface ImageSize {
  width: number;
  height: number;
}

export type ImageFormat = "png" | "jpg";
export type ImageInfo = ImageSize & { format: ImageFormat };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A complete PNG: signature, IHDR first, at least one IDAT, and a whole IEND. */
function readPng(bytes: Uint8Array): ImageSize | null {
  if (!PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = PNG_SIGNATURE.length;
  let size: ImageSize | null = null;
  let hasData = false;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const next = offset + 12 + length;
    if (next > bytes.length) return null;
    if (!size) {
      if (type !== "IHDR" || length !== 13) return null;
      size = { width: view.getUint32(offset + 8), height: view.getUint32(offset + 12) };
    }
    if (type === "IDAT") hasData = true;
    if (type === "IEND") return hasData ? size : null;
    offset = next;
  }
  return null;
}

/**
 * A complete JPEG: a frame header (size), a start of scan, and an end marker
 * after it. Segments are skipped by length, so a thumbnail tucked inside a
 * metadata block (generated images often carry a 64KB one) can't fool this.
 */
function readJpeg(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  let size: ImageSize | null = null;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      offset++;
      continue;
    }
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (offset + 2 + length > bytes.length) return null;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) {
      size = { width: (bytes[offset + 7] << 8) | bytes[offset + 8], height: (bytes[offset + 5] << 8) | bytes[offset + 6] };
    }
    if (marker === 0xda) {
      for (let end = offset + 2 + length; end + 1 < bytes.length; end++) {
        if (bytes[end] === 0xff && bytes[end + 1] === 0xd9) return size;
      }
      return null;
    }
    offset += 2 + length;
  }
  return null;
}

/** What a complete image is, whatever its extension says. Null if truncated or not an image. */
export function readImage(bytes: Uint8Array): ImageInfo | null {
  const png = readPng(bytes);
  if (png) return { ...png, format: "png" };
  const jpg = readJpeg(bytes);
  return jpg ? { ...jpg, format: "jpg" } : null;
}

export function readImageFile(path: string): ImageInfo | null {
  return existsSync(path) ? readImage(new Uint8Array(readFileSync(path))) : null;
}

/** The shape matches 16:9 within 2%. */
export function isSlideShape(size: ImageSize | null, aspect = 16 / 9, tolerance = 0.02): boolean {
  if (!size || size.width === 0 || size.height === 0) return false;
  return Math.abs(size.width / size.height - aspect) / aspect <= tolerance;
}

const PROMPT_NAME = /^\d{2}-slide-.+\.md$/;
const IMAGE_NAME = /^\d{2}-slide-.+\.(png|jpe?g)$/i;
/** Matches the stamp backupIfPresent writes, not a slug that merely says "backup". */
const BACKUP_NAME = /-backup-\d{8}-\d{6}(-\d+)?\.[a-z]+$/i;

/** Move a file aside so nothing is ever overwritten. Returns the backup path. */
export function backupIfPresent(path: string, now = new Date()): string | null {
  if (!existsSync(path)) return null;
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
  const dot = path.lastIndexOf(".");
  const name = (suffix: string) => `${path.slice(0, dot)}-backup-${stamp}${suffix}${path.slice(dot)}`;
  let backup = name("");
  for (let n = 2; existsSync(backup); n++) backup = name(`-${n}`);
  renameSync(path, backup);
  return backup;
}

/** Current prompt file names, backups excluded, in order. Empty if there are none. */
export function listPrompts(deckDir: string): string[] {
  const promptsDir = join(deckDir, "prompts");
  if (!existsSync(promptsDir)) return [];
  return readdirSync(promptsDir)
    .filter((name) => PROMPT_NAME.test(name) && !BACKUP_NAME.test(name))
    .sort();
}

/**
 * The slide prompts to work on. Fails on anything that would waste a paid call
 * or silently do less than asked: two prompts for one number, or an --only
 * number that doesn't exist.
 */
export function selectPrompts(deckDir: string, only?: string[]): string[] {
  const all = listPrompts(deckDir);
  if (all.length === 0) {
    throw new Error(`no slide prompts in ${join(deckDir, "prompts")}; run assemble-prompts first`);
  }
  const numbers = all.map((name) => name.slice(0, 2));
  const doubled = all.filter((name) => numbers.indexOf(name.slice(0, 2)) !== numbers.lastIndexOf(name.slice(0, 2)));
  if (doubled.length > 0) {
    throw new Error(`more than one prompt per slide number: ${doubled.join(", ")}; rerun assemble-prompts`);
  }
  if (!only) return all;
  const unknown = only.filter((number) => !numbers.includes(number));
  if (unknown.length > 0) {
    throw new Error(`no slide ${unknown.join(", ")} in this deck (have ${numbers.join(", ")})`);
  }
  return all.filter((name) => only.includes(name.slice(0, 2)));
}

/** "01-slide-cover.md" -> "01-slide-cover" */
export function slideKey(promptName: string): string {
  return promptName.replace(/\.md$/, "");
}

export function hashFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export const MANIFEST = "generation.json";

/** Which prompt produced which image, so an edited prompt is noticed. */
export type Manifest = Record<string, { prompt: string; image: string }>;

export function readManifest(deckDir: string): Manifest {
  const path = join(deckDir, MANIFEST);
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Manifest;
  } catch {
    throw new Error(`${path} is not valid JSON; fix or delete it`);
  }
}

export function recordSlide(deckDir: string, promptName: string, imagePath: string): void {
  const manifest = readManifest(deckDir);
  manifest[slideKey(promptName)] = {
    prompt: hashFile(join(deckDir, "prompts", promptName)),
    image: hashFile(imagePath),
  };
  const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)));
  const path = join(deckDir, MANIFEST);
  writeFileSync(`${path}.tmp`, JSON.stringify(sorted, null, 2) + "\n");
  renameSync(`${path}.tmp`, path);
}

/** The files that could be this slide's image. */
export function imageCandidates(deckDir: string, promptName: string): string[] {
  return [".png", ".jpg", ".jpeg"]
    .map((extension) => join(deckDir, slideKey(promptName) + extension))
    .filter((path) => existsSync(path));
}

export type SlideState =
  | { state: "ready"; path: string; image: ImageInfo; recorded: boolean }
  | { state: "missing" | "invalid" | "ambiguous" | "stale"; why: string };

/**
 * ready: one complete 16:9 image that still matches its prompt.
 * stale: the prompt changed since this exact image was recorded. An image with
 * no record (made by hand or by a native tool) is accepted as is.
 */
export function slideState(deckDir: string, promptName: string, manifest = readManifest(deckDir)): SlideState {
  const found = imageCandidates(deckDir, promptName);
  if (found.length === 0) return { state: "missing", why: "no image yet" };

  const good = found
    .map((path) => ({ path, image: readImageFile(path) }))
    .filter((entry): entry is { path: string; image: ImageInfo } => isSlideShape(entry.image));
  if (good.length === 0) {
    const image = readImageFile(found[0]);
    const why = image
      ? `${basename(found[0])} is ${image.width}x${image.height}, not ${ASPECT}`
      : `${basename(found[0])} is truncated or not an image`;
    return { state: "invalid", why };
  }
  if (good.length > 1) {
    return { state: "ambiguous", why: `both ${good.map((entry) => basename(entry.path)).join(" and ")} exist; keep one` };
  }

  const { path, image } = good[0];
  const record = manifest[slideKey(promptName)];
  if (record && record.image === hashFile(path) && record.prompt !== hashFile(join(deckDir, "prompts", promptName))) {
    return { state: "stale", why: "the prompt changed after this image was made" };
  }
  return { state: "ready", path, image, recorded: record?.image === hashFile(path) };
}

export interface DeckSlide {
  number: number;
  promptPath: string;
  imagePath: string;
  image: ImageInfo;
}

/**
 * Every slide of the deck, in prompt order, for merging. A deck with any
 * missing or bad slide is refused whole: a silently shorter deck is worse than
 * an error. `extras` are slide-looking images that no prompt owns.
 */
export function collectDeck(deckDir: string): { slides: DeckSlide[]; extras: string[] } {
  if (!existsSync(deckDir)) throw new Error(`directory not found: ${deckDir}`);
  const prompts = selectPrompts(deckDir);
  const manifest = readManifest(deckDir);
  const slides: DeckSlide[] = [];
  const problems: string[] = [];

  prompts.forEach((name, index) => {
    if (Number(name.slice(0, 2)) !== index + 1) {
      problems.push(`slide numbers skip: expected ${String(index + 1).padStart(2, "0")}, found ${name}`);
    }
    const state = slideState(deckDir, name, manifest);
    if (state.state === "ready") {
      slides.push({
        number: Number(name.slice(0, 2)),
        promptPath: join(deckDir, "prompts", name),
        imagePath: state.path,
        image: state.image,
      });
    } else {
      problems.push(`${slideKey(name)}: ${state.why}`);
    }
  });
  if (problems.length > 0) {
    throw new Error(`deck is not ready to merge:\n  ${problems.join("\n  ")}`);
  }

  const owned = new Set(prompts.map(slideKey));
  const extras = readdirSync(deckDir).filter(
    (file) => IMAGE_NAME.test(file) && !BACKUP_NAME.test(file) && !owned.has(file.replace(/\.[^.]+$/, "")),
  );
  return { slides, extras: extras.sort() };
}
