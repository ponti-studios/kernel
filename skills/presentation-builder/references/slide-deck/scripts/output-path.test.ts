import { describe, expect, test } from "bun:test";
import { join } from "path";
import { resolveOutput } from "./output-path";

const DECK = "/decks/my-deck";

describe("resolveOutput", () => {
  test("defaults to the deck folder with the given name", () => {
    expect(resolveOutput(DECK, undefined, "my-deck.pdf")).toBe(join(DECK, "my-deck.pdf"));
  });

  test("keeps a bare --output name inside the deck folder", () => {
    expect(resolveOutput(DECK, "final.pdf", "my-deck.pdf")).toBe(join(DECK, "final.pdf"));
  });

  test("keeps a relative path with a slash as given", () => {
    expect(resolveOutput(DECK, "out/final.pdf", "my-deck.pdf")).toBe("out/final.pdf");
  });

  test("keeps an absolute path as given", () => {
    expect(resolveOutput(DECK, "/tmp/final.pptx", "my-deck.pptx")).toBe("/tmp/final.pptx");
  });
});
