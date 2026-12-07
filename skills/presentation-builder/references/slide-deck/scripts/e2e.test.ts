/**
 * The documented outline format all the way to merged files, through the real
 * command lines, with a fake image command. If the docs and the scripts drift
 * apart, this fails for free.
 */
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { makePng, outlineFromTemplate } from "./fixtures";

function script(name: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, join(import.meta.dir, name), ...args]);
  return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() };
}

test("template outline -> prompts -> images -> PDF and PPTX", () => {
  const root = mkdtempSync(join(tmpdir(), "e2e-"));
  const dir = mkdtempSync(join(root, "deck-"));
  const image = join(root, "image.png");
  writeFileSync(image, makePng());
  writeFileSync(join(dir, "outline.md"), outlineFromTemplate());

  const assembled = script("assemble-prompts.ts", dir);
  expect(assembled.err).toBe("");
  expect(JSON.parse(assembled.out).slides).toBe(3);

  const generate = ["generate-images.ts", dir, "--command", `cp '${image}' "$SLIDE_OUTPUT"`] as const;
  const dry = script(...generate, "--dry-run");
  expect(dry.code).toBe(0);
  expect(JSON.parse(dry.out).generate).toHaveLength(3);
  expect(script("merge-to-pdf.ts", dir).code).toBe(1);

  expect(script(...generate).code).toBe(0);
  expect(script("generate-images.ts", dir, "--check").code).toBe(0);
  expect(script("merge-to-pdf.ts", dir).code).toBe(0);
  expect(script("merge-to-pptx.ts", dir).code).toBe(0);

  // Exactly what a production run leaves behind, nothing else.
  const name = dir.split("/").pop()!;
  const slides = readdirSync(join(dir, "prompts")).map((prompt) => prompt.replace(/\.md$/, ".png"));
  expect(readdirSync(dir).sort()).toEqual(
    ["outline.md", "prompts", "generation.json", ...slides, `${name}.pdf`, `${name}.pptx`].sort(),
  );
  expect(existsSync(join(dir, `${name}.pdf`))).toBe(true);
});
