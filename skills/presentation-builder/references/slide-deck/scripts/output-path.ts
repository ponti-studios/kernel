import { isAbsolute, join } from "path";

/**
 * Where a merge script writes its result.
 *
 * No --output: the deck folder, named after the folder.
 * A bare name (no slash): inside the deck folder, so the deck is self-contained.
 * Anything with a slash or an absolute path: as given.
 */
export function resolveOutput(deckDir: string, output: string | undefined, defaultName: string): string {
  if (!output) return join(deckDir, defaultName);
  if (isAbsolute(output) || output.includes("/")) return output;
  return join(deckDir, output);
}
