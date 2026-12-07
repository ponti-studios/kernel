import { describe, expect, test } from "bun:test";
import { speakerNotes } from "./notes";

describe("speakerNotes", () => {
  test("is the slide's own prompt, trimmed", () => {
    expect(speakerNotes("\n## SLIDE 01\nText.\n")).toBe("## SLIDE 01\nText.");
  });

  test("is undefined when there is no prompt", () => {
    expect(speakerNotes(undefined)).toBeUndefined();
    expect(speakerNotes("   ")).toBeUndefined();
  });

  test("never includes the base template scaffolding", () => {
    const notes = speakerNotes("## SLIDE 02\nFilename: 02-slide-x.png");
    expect(notes).not.toContain("[Insert slide-specific content");
    expect(notes).not.toContain("Core Persona");
  });
});
