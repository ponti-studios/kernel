---
name: computer-workflows
description: "macOS cleanup toolbox — the installable `computer-workflows` just command: disk and uninstall inventory, Xcode cache cleanup, Full Disk Access and login-item (BTM) inspection and removal, and post-removal verification. Companion procedure skills: disk-space-recovery, macos-complete-uninstall, file-organization."
license: MIT
---

# Computer Workflows — macOS cleanup toolbox

An installable `just` command wrapping `mac-kit` and the FDA/BTM helper
scripts in this package. The procedures that drive it are separate skills:
`disk-space-recovery`, `macos-complete-uninstall`, and `file-organization`.

## Install

```sh
just --justfile <this-skill-dir>/justfile install   # puts `computer-workflows` on PATH
computer-workflows inventory ExampleApp
```

`just` is required, as is `mac-kit` — the toolbox CLI from `~/Developer/toolbox/apps/mac-kit` (on this machine resolved via a mise shim; install it from that repo on a fresh machine). Recipes run from this skill's folder
(`just <recipe> ...`) or through the installed `computer-workflows` command.

## Recipes

| Recipe                                       | What it does                                                                                                                                      |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `install`                                    | Install the entry point under `/usr/local/bin`                                                                                                    |
| `clean-xcode [--yes] [--include-simulators]` | Clear Xcode caches (DerivedData, old DeviceSupport). Dry run by default; `--yes` trashes; simulators only with `--include-simulators` (permanent) |
| `disk-inventory`                             | Read-only: home sizes, caches, build dirs, files older than 180 days                                                                              |
| `inventory <term>`                           | Evidence-based uninstall inventory for an app or binary name (`mac-kit uninstall-inventory`)                                                      |
| `app-info <target>`                          | Bundle path, identity, version, signature, size (or inspect a command)                                                                            |
| `verify-removed <term>`                      | Read-only check for remaining traces: paths, PATH, processes, launchd, BTM                                                                        |
| `fda`                                        | Open Full Disk Access settings                                                                                                                    |
| `fda-remove[-row] <name> [--yes]`            | Remove FDA row(s) naming an app; preview by default, row rechecked before removal                                                                 |
| `fda-remove-preview <name>`                  | Preview matching FDA rows, no changes                                                                                                             |
| `login-items`                                | Open Login Items / Allow in Background settings                                                                                                   |
| `btm <term>`                                 | Show matching Background Task Management records (read-only)                                                                                      |
| `btm-disable[-preview] <name> [--yes]`       | Turn off one exact Allow-in-Background item; preview by default, never edits the BTM database directly                                            |

Destructive recipes preview by default and apply only with `--yes`.
