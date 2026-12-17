---
name: pdf
description: "PDF files: create, read, merge, fill, OCR, edit text."
version: 1.1.0
author: Nous Research
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags:
      [pdf, documents, forms, ocr, text-extraction, reportlab, pypdf, pdfplumber, pymupdf, marker]
    category: productivity
    related_skills: [docx, xlsx, presentation-builder]
---

# PDF Skill

Create PDFs from structured specs, build and fill AcroForm forms (with layout linting and visual overlays), extract text/tables/metadata, merge/split/rotate/watermark/stamp pages, export page images, manage metadata and attachments, and encrypt/decrypt — using pypdf, reportlab, and pdfplumber. Two absorbed capabilities live in references/ (read the matching file before those tasks):

- **Scanned/image-only PDFs and OCR** (pymupdf fast path, marker-pdf quality path, officekit pdf extract_pymupdf + officekit pdf extract_marker): `references/ocr-extraction.md`
- **Editing text inside an existing PDF via natural-language prompts** (nano-pdf CLI): `references/nano-pdf-editing.md`

## When to Use

- Generate a report, invoice, or multi-page document as PDF.
- Build a fillable AcroForm (text/checkbox/radio/dropdown) from a JSON spec, linting the layout first.
- Pull text, tables (JSON/CSV), metadata, or form-field values out of a PDF.
- Merge, split, rotate, extract page subsets, watermark, stamp text/images at coordinates, bookmark, or compress PDFs.
- Export pages as PNGs for visual review or for OCR hand-off; set/clear document metadata; add/extract file attachments.
- Fill or flatten AcroForm forms; encrypt or decrypt with passwords.
- NOT for scanned/image-only PDFs (use `references/ocr-extraction.md`) and NOT for pixel-perfect HTML-to-PDF rendering (use a headless browser).

## Prerequisites

- `officekit` from toolbox, installed once with `just install officekit` in
  `~/Developer/toolbox` (bundles Python + all document dependencies in its
  own venv). Without the install, prefix commands with
  `uv run --project ~/Developer/toolbox/apps/officekit officekit ...`.
- Optional, for page rasterization (`officekit pdf pdf_page_image`, overlay rendering): pypdfium2 ships with officekit; poppler's `pdftoppm` on PATH is the fallback. Scripts fall back pypdfium2 → pdftoppm and report `{"rendered": false, "missing": [...]}` (exit 0) when neither exists.
- Each helper script checks imports lazily and prints an install hint if a dependency is missing.

## How to Run

All helpers are `officekit pdf <script>` commands (toolbox) — run them with the `terminal` tool; every one supports `--help`. They read/write JSON strictly as UTF-8, print JSON results to stdout, and exit non-zero on failure.

```bash
officekit pdf pdf_create spec.json -o out.pdf         # build PDF from JSON spec
officekit pdf pdf_make_form formspec.json -o form.pdf # build fillable AcroForm from JSON spec
officekit pdf pdf_form_layout formspec.json           # lint form layout BEFORE building
officekit pdf pdf_form_layout formspec.json --render-overlay boxes.png [--pdf form.pdf]
officekit pdf pdf_read doc.pdf --text                 # per-page text (JSON)
officekit pdf pdf_read doc.pdf --tables --csv-dir t/  # tables to JSON + CSV files
officekit pdf pdf_read doc.pdf --meta                 # metadata, page sizes, encrypted/scanned flags
officekit pdf pdf_read form.pdf --fields              # form fields: name, type, value
officekit pdf pdf_merge a.pdf b.pdf -o merged.pdf [--bookmarks]
officekit pdf pdf_split doc.pdf --pages 1-3,7 -o part.pdf [--rotate 90]
officekit pdf pdf_fill_form form.pdf --fields-json values.json -o filled.pdf [--flatten]
officekit pdf pdf_secure doc.pdf --encrypt -o enc.pdf --user-password your-password
officekit pdf pdf_secure enc.pdf --decrypt -o dec.pdf --password your-password
officekit pdf pdf_watermark doc.pdf --stamp mark.pdf -o stamped.pdf [--under]
officekit pdf pdf_stamp doc.pdf -o out.pdf --text "DRAFT" --x 150 --y 400 \
    --font-size 60 --rotation 45 --opacity 0.3 --color "#cc0000" [--pages 1-3]
officekit pdf pdf_stamp doc.pdf -o out.pdf --image sig.png --x 400 --y 60 --width 120
officekit pdf pdf_page_image doc.pdf --pages 1-3 --dpi 150 --out-dir imgs/
officekit pdf pdf_meta doc.pdf --set-meta --title "T" --author "A" -o out.pdf
officekit pdf pdf_meta doc.pdf --attach data.csv -o out.pdf
officekit pdf pdf_meta doc.pdf --list-attachments | --extract-attachments dir/
```

## Quick Reference

| Task                                   | Tool                  | Command / API                                               |
| -------------------------------------- | --------------------- | ----------------------------------------------------------- |
| Create doc (headings, tables, images)  | reportlab platypus    | `officekit pdf pdf_create spec.json -o out.pdf`                        |
| Build fillable form                    | reportlab acroForm    | `officekit pdf pdf_make_form formspec.json -o form.pdf`                |
| Lint form layout / overlay image       | pure python + PIL     | `officekit pdf pdf_form_layout formspec.json [--render-overlay o.png]` |
| Per-page text                          | pdfplumber            | `officekit pdf pdf_read f.pdf --text`                                  |
| Tables → JSON/CSV                      | pdfplumber            | `officekit pdf pdf_read f.pdf --tables`                                |
| Metadata / sizes / encrypted / scanned | pypdf + pdfplumber    | `officekit pdf pdf_read f.pdf --meta`                                  |
| Merge (+ outline)                      | pypdf                 | `officekit pdf pdf_merge a.pdf b.pdf -o m.pdf`                         |
| Split / extract / rotate               | pypdf                 | `officekit pdf pdf_split f.pdf --pages 2-5 --rotate 90`                |
| List / fill / flatten form             | pypdf                 | `officekit pdf pdf_read --fields`, `officekit pdf pdf_fill_form`                  |
| Encrypt / decrypt (AES-256)            | pypdf                 | `officekit pdf pdf_secure --encrypt/--decrypt`                         |
| Watermark / stamp PDF page             | pypdf                 | `officekit pdf pdf_watermark f.pdf --stamp w.pdf`                      |
| Stamp text/image at coordinates        | reportlab + pypdf     | `officekit pdf pdf_stamp f.pdf --text "Sign here" --x 400 --y 60`      |
| Pages → PNG (review / OCR hand-off)    | pypdfium2 or pdftoppm | `officekit pdf pdf_page_image f.pdf --pages 1-3 --out-dir imgs/`       |
| Set/clear metadata, attachments        | pypdf                 | `officekit pdf pdf_meta --set-meta / --attach / --extract-attachments` |
| Compress content streams               | pypdf                 | `officekit pdf pdf_split f.pdf --pages 1-N --compress`                 |

## Procedure

1. **Inspect first.** Run `officekit pdf pdf_read file.pdf --meta`. Check `encrypted` (if true, decrypt first with `officekit pdf pdf_secure --decrypt`) and `likely_scanned_pages`. If pages are image-only, export them with `officekit pdf pdf_page_image --pages <scanned> --dpi 300 --out-dir imgs/` and hand the PNGs to the `references/ocr-extraction.md` skill — do not report empty text as "no content".
2. **Create.** Write a JSON spec with `write_file` (elements: `heading`, `paragraph`, `table`, `image`, `pagebreak`; optional `title`/`author` metadata; page numbers are added automatically), then run `officekit pdf pdf_create`. Verify visually with `vision_analyze` on a rendered page image if layout matters.
3. **Extract.** `--text` gives a JSON list of per-page strings; `--tables` gives row arrays per page and can also emit CSV files. Read results with `read_file`; never eyeball a binary PDF directly.
4. **Manipulate.** `officekit pdf pdf_merge` concatenates and can add one bookmark per source file; `officekit pdf pdf_split` handles page ranges (1-based, e.g. `1-3,5,9-`), rotation in 90° steps, and `--compress`. Watermark by preparing a single-page stamp PDF (e.g. via `officekit pdf pdf_create`) and overlaying it with `officekit pdf pdf_watermark`; for one-liner stamps ("sign here", diagonal DRAFT, corner labels) use `officekit pdf pdf_stamp` with text or an image at explicit coordinates.
5. **Build forms.** Write one form-spec JSON (fields with `label_box`/`entry_box` in PDF points — see `references/forms.md`), lint it with `officekit pdf pdf_form_layout` and fix every reported problem, optionally review the `--render-overlay` PNG with `vision_analyze`, then build with `officekit pdf pdf_make_form` and confirm with `officekit pdf pdf_read --fields`.
6. **Fill forms.** List fields (`--fields`) to learn exact names and types, write a UTF-8 JSON of `{"FieldName": "value"}` with `write_file` (checkboxes accept `true`/`false`; radio/choice values must match the field's export options), then `officekit pdf pdf_fill_form`. Re-read with `--fields` to confirm values landed.
7. **Metadata & attachments.** `officekit pdf pdf_meta --set-meta` writes Title/Author/Subject/Keywords (DocInfo); `--clear-meta` drops them; `--attach`/`--list-attachments`/`--extract-attachments` round-trip embedded files.
8. **Secure.** Encrypt with distinct user/owner passwords and AES-256. To remove a password you know, `--decrypt` writes an unencrypted copy.
9. **Verify** (see below) before reporting success.

## Pitfalls

- **Scanned PDFs**: empty `extract_text()` plus page images means there is no text layer. Route to `references/ocr-extraction.md`; do not fabricate text.
- **Flattening limits**: `officekit pdf pdf_fill_form --flatten` uses pypdf's flatten support, which converts widget appearances into page content. It is reliable for plain text fields and checkboxes but can drop or misrender exotic widgets (rich text, custom appearance streams, some radio groups). Verify the flattened output visually with `vision_analyze`; for bulletproof flattening use an external renderer (e.g. Ghostscript or `pdftoppm`+reassembly) as a fallback.
- **NeedAppearances**: after filling, viewers only render values if appearance streams exist. The fill script sets the AcroForm `NeedAppearances` flag so conforming viewers regenerate them; some minimal viewers ignore it — flatten if display fidelity matters.
- **Non-Latin form values**: values are stored correctly (UTF-16), but the field's default font may lack glyphs, so a viewer can show blanks even though the data round-trips. Verify with `--fields`, not just visually.
- **Compression expectations**: `--compress` only deflates content streams. Typical savings are 0–20%; it does nothing for PDFs dominated by images or already-compressed streams. It is not a substitute for image downsampling (Ghostscript territory).
- **Permission flags don't enforce**: owner-password permission bits (no-print, no-copy) are polite requests that viewers may honor; any library (including pypdf) can read and strip them. Only the user password actually gates content via encryption. Never present permission flags as security.
- **Table extraction is heuristic**: pdfplumber detects tables from ruling lines/word alignment; borderless or merged-cell tables may need `table_settings` tuning or manual cleanup.
- **Page indexing**: helper CLIs take 1-based pages; pypdf APIs are 0-based. The scripts convert — don't double-convert.
- **Rotated stamp text extraction**: pdfplumber's line grouping scrambles rotated glyphs (a 45° "DRAFT" extracts as stray letters); verify rotated stamps with `pypdf`'s `extract_text()` or a rendered image instead.
- **Radio groups**: reportlab needs ≥2 `radio()` widgets per group, fills need the slashed export value (`"/red"`), and flatten fidelity is worst for radios — see `references/forms.md`.
- **Metadata scope**: `officekit pdf pdf_meta` writes the classic DocInfo dictionary only; embedded XMP metadata (if any) is left untouched and may show different values in some viewers.
- **PDF/A is out of scope**: pypdf/reportlab cannot produce or validate conformant PDF/A. If archival conformance is required, run Ghostscript via the `terminal` tool (e.g. `gs -dPDFA=2 -dPDFACompatibilityPolicy=1 -sColorConversionStrategy=UseDeviceIndependentColor -sDEVICE=pdfwrite -o out.pdf in.pdf` with a suitable ICC profile) and validate with veraPDF — both are external installs, and the result still needs validation, not assumption.
- Rotation must be a multiple of 90; encrypted inputs must be decrypted before any other operation.

## Verification

- After create/merge/split: `officekit pdf pdf_read out.pdf --meta` — confirm `page_count`, and per-page `rotation` when you rotated.
- After extraction: check the JSON is non-empty and spot-check a known string or cell.
- Form design loop: `officekit pdf pdf_form_layout spec.json` must exit 0; then `--render-overlay boxes.png --pdf form.pdf` and review the PNG with `vision_analyze` (red = entry boxes with field names, blue = label boxes) asking about overlaps, misalignment, and labels detached from their fields. Iterate spec → lint → overlay until clean.
- After building a form: `officekit pdf pdf_read form.pdf --fields` lists every spec field with the right type and options.
- After form fill: `officekit pdf pdf_read filled.pdf --fields` and compare values (exact match, including non-ASCII).
- After stamping: re-extract text (pypdf for rotated stamps) or render the page with `officekit pdf pdf_page_image` and inspect with `vision_analyze`.
- After metadata/attachment edits: `officekit pdf pdf_read --meta` / `officekit pdf pdf_meta --list-attachments`, and re-extract an attachment to byte-compare.
- After encrypt: `--meta` shows `"encrypted": true` and opening without a password fails; after decrypt, text extraction matches the original.
- For anything visual (watermarks, flattened forms), render and inspect with `vision_analyze`.
