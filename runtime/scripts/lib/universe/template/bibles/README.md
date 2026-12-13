# Universe canon layout (template)

This directory is a starter canon. Copy it (see `universe init` in the
dispatcher) into the user canon directory — `~/.studio/universe/` by default,
or wherever `universe_root` points in `~/.studio/config.yml` — then replace
the example character with your own cast. The compiler never reads this
template as live canon.

Layout of a user canon:

```
<universe_root>/
  registry/
    registry.json          pointers, extraction rules, structured data
  bibles/
    <character-id>/
      PROMPT.md            the bible: every character fact, verbatim blocks
      …reference images…   anything registry.json points at (optional)
```

Rules the compiler relies on:

- `registry/registry.json` holds pointers and extraction rules only — never
  copy bible prose into it ("one fact, one home"). A flat `registry.json`
  directly under the root is also accepted (tried first).
- Each character entry names its bible (`bibles/<id>/PROMPT.md`, relative to
  the root — absolute bible paths are refused) and an `identity_block`
  extraction rule: `start_marker` / `end_marker` plus optional
  `strip_outer_quotes` / `strip_blockquote_prefix`.
- In the bible, wrap the verbatim identity text in that marker pair, e.g.
  `<!-- PROMPT-BLOCK-START: <id> -->` … `<!-- PROMPT-BLOCK-END: <id> -->`.
  The compiler extracts marker-to-marker and ships it word for word.
- Optional per-character data: `height_cm`, `proportions`, `constants`,
  `reference_images`, `plates`, `outfits` (`<character-id>.<outfit>` entries
  with `short` + `description`, one optionally `default: true`), `tails`
  (extra extraction rules into the same bible), and `mask_negative_block`.
- `shared_blocks.render_grade_animated`, when present, is appended verbatim
  to every compiled frame.

A registry must declare at least one character to validate (see
`schemas.mjs`); the template ships one `example-character` entry and matching
stub bible so the copied canon validates before you edit it. Rename or
replace both together, keeping the `character` id, the bible path, and the
markers in agreement.
