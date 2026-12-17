# studio

Generate images, video, speech and scripts via OpenRouter — one CLI, one
ledger. Zero npm dependencies; Node ≥ 24 built-ins only. Needs `ffmpeg` on
PATH for video assembly and captions.

## Install

```sh
cd runtime          # this package lives in the kernel repo's runtime/
npm link            # or: npm pack && npm i -g ./studio-*.tgz
studio --help
```

## Configure

Configuration is one file, `~/.studio/config.yml` — the only place settings
come from. Minimal example:

```yaml
openrouter_api_key: sk-or-...
model_text: deepseek/deepseek-chat-v3-0324
model_image: qwen/qwen-image-2.1-turbo
model_video: kwaivgi/kling-v3.0-std
model_speech: google/gemini-3.8-flash-lite-tts
ledger_root: ~/.hominem # the ai.db ledger file lives here
universe_root: ~/.studio/universe
output_dir: ~/Documents/studio/output
```

## Use

```sh
studio image --spec frame-spec.json --dry-run   # compile + preview, no spend
studio image --spec frame-spec.json             # generate, ledger-recorded
studio video keyframes --scenes scenes.json     # pipeline stages:
studio video voiceover|animatic|clips|assemble|captions|deliver|timings|runs|check-media
studio podcast --source script.md --out episode.mp3
studio script --brief "rough idea"              # master script, then derivatives:
studio scenes|clips|short-video --script script.json
studio universe init                            # starter character canon
studio universe list                            # see your cast
studio universe compile frame-spec.json         # spec -> prompt, against your cast
studio ledger report                            # everything ever generated, what it cost
```

Local Python tools (no provider, no spend) run through the same CLI — put the
tool's venv first on PATH so its `python3` is used:

```sh
studio upscale in.jpg out.png --outscale 2 --arch srvgg --weights <pth>
studio transparent photo.jpg                    # -> photo-transparent.png + verification line
```

Manifests live in `scripts/tools/requirements-*.txt`; model weights are
machine-local beside the scripts (gitignored).

Every generation — image, video, speech, text — is appended to the ledger in
`ai.db` (`ledger_events`), with the spend the provider reported where
available, an estimate from the price book where not, and `unknown` (never
zero) where no rate exists. `studio ledger verify` proves the report is a
pure function of those facts.

## Universe

`studio universe init` copies a starter template (one placeholder character,
valid by the shipped schemas) to `universe_root`. Edit
`registry/registry.json` and add character bibles under `bibles/<character>/`
to build your own cast; `studio universe compile` turns frame specs into
prompts with the right characters, outfits and references attached. The
compiler is byte-exact against its fixture baseline (`studio universe check`).

## Develop

```sh
npm test    # node --test over test/ — fake fetch, scratch HOME, no network, no spend
```
