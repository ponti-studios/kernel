# Slide Modification Guide

`outline.md` is the source of truth. `prompts/` is built from it, so a hand-edited prompt gets overwritten.

Every change ends the same way:

```bash
bun {baseDir}/scripts/assemble-prompts.ts <slide-deck-dir>
bun {baseDir}/scripts/generate-images.ts <slide-deck-dir> --command '<studio-imagegen command>' --dry-run
bun {baseDir}/scripts/generate-images.ts <slide-deck-dir> --command '<studio-imagegen command>'
bun {baseDir}/scripts/merge-to-pdf.ts <slide-deck-dir>
bun {baseDir}/scripts/merge-to-pptx.ts <slide-deck-dir>
```

Use studio-imagegen through `--command`. Check the dry run before generation: it should list only the slides you meant to change.

## Edit a Slide

1. Change its entry in `outline.md`. If the topic changed a lot, change the slug in `**Filename**` too.
2. Run the commands above. A changed prompt marks the slide out of date; its old image is backed up when the new one lands.

Same prompt, bad render? Run the generator with `--only 03 --force`.

## Add a Slide

1. Insert the entry in `outline.md`, then renumber every `## Slide N of M` heading and `**Filename**` prefix.
2. Rename the images of renumbered slides that didn't otherwise change (`04-slide-conclusion.png` → `05-slide-conclusion.png`), last slide first. Skip this and they get generated, and paid for, again.
3. Run the commands above.

## Delete a Slide

1. Rename its image with a backup suffix (`03-slide-key-findings-backup-YYYYMMDD-HHMMSS.png`).
2. Remove the entry from `outline.md`, then renumber headings and filename prefixes.
3. Rename the images of unchanged renumbered slides (`04-slide-conclusion.png` → `03-slide-conclusion.png`), first slide first.
4. Run the commands above. Assembly backs up the retired prompts.

Only rename an image if its slide's content is unchanged: a renamed image is accepted as is. For a slide that was renumbered *and* edited, leave the old name so it gets redone.

## Backups

Files named `*-backup-YYYYMMDD-HHMMSS*` are never merged. To restore one, move the current file aside, rename the backup to the slide's name, then run the generator with `--check`. A restored image is accepted as is, even if the outline has changed since it was made, so check that its content still matches.

## Naming

Files: `NN-slide-{slug}.png|jpg` and `prompts/NN-slide-{slug}.md` (e.g. `01-slide-cover`, `02-slide-problem-statement`).

| Rule | Description |
|------|-------------|
| Format | Kebab-case, slug 30 characters max |
| Source | Derived from slide title/content |
| Uniqueness | Unique within the deck |
| Renumbering | Only the `NN` prefix changes; slugs stay |
