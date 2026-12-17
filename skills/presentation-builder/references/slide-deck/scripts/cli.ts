/**
 * Strict argument parsing shared by the deck scripts. An unknown or half-typed
 * flag stops the run: a silently ignored `--dry-run` once meant real, paid
 * generation.
 */
export class UsageError extends Error {}

export type FlagKind = "boolean" | "value";

export interface ParsedArgs {
  dir: string;
  flags: Record<string, string>;
}

export function parseArgs(
  argv: string[],
  spec: Record<string, FlagKind>,
  aliases: Record<string, string> = {},
): ParsedArgs {
  const flags: Record<string, string> = {};
  const positional: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const raw = argv[index];
    if (!raw.startsWith("-")) {
      positional.push(raw);
      continue;
    }
    const name = aliases[raw] ?? raw;
    const kind = spec[name];
    if (!kind) throw new UsageError(`unknown flag ${raw} (known: ${Object.keys(spec).join(", ")})`);
    if (name in flags) throw new UsageError(`${name} given twice`);
    if (kind === "boolean") {
      flags[name] = "true";
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--") || value.trim() === "") {
      throw new UsageError(`${name} needs a value`);
    }
    flags[name] = value;
    index++;
  }
  if (positional.length !== 1) {
    throw new UsageError(
      positional.length === 0 ? "give the slide-deck directory" : `expected one directory, got: ${positional.join(" ")}`,
    );
  }
  return { dir: positional[0].replace(/\/+$/, "") || "/", flags };
}

export function wholeNumber(flags: Record<string, string>, name: string, fallback: number, min: number, max: number): number {
  const raw = flags[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min || value > max) {
    throw new UsageError(`${name} must be a whole number from ${min} to ${max}, got '${raw}'`);
  }
  return value;
}

export function positiveNumber(flags: Record<string, string>, name: string, fallback: number): number {
  const raw = flags[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!/^\d+(\.\d+)?$/.test(raw) || value <= 0) {
    throw new UsageError(`${name} must be a number above 0, got '${raw}'`);
  }
  return value;
}

/** "1, 03" -> ["01", "03"] */
export function slideList(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const parts = value.split(",").map((part) => part.trim());
  const bad = parts.filter((part) => !/^\d{1,2}$/.test(part) || Number(part) === 0);
  if (bad.length > 0) throw new UsageError(`--only takes slide numbers like 01,03; got '${value}'`);
  return [...new Set(parts.map((part) => part.padStart(2, "0")))];
}
