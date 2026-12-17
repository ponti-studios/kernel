#!/usr/bin/env python3
"""Exercise the shared runtime and its skill entrypoints in this repo.

The runtime (runtime/) is the installable `studio` CLI package and the only
copy of the generation code; skills are thin wrappers that invoke it. Its
entrypoints are checked in place. An empty HOME means no
~/.studio/config.yml and no API key is reachable.
"""

import os
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    with tempfile.TemporaryDirectory(prefix='kernel-runtime-') as temp:
        home = Path(temp) / 'home'
        home.mkdir()
        env = {**os.environ, 'HOME': str(home)}
        env.pop('OPENROUTER_API_KEY', None)

        tests = sorted(str(p) for p in (ROOT / 'runtime' / 'test').glob('*.test.mjs'))
        result = subprocess.run(['node', '--test', *tests], cwd=ROOT, env=env,
                                capture_output=True, text=True)
        if result.returncode:
            raise SystemExit(result.stdout + result.stderr)

        # Studio CLI preflight through the packaged dispatcher.
        studio = ROOT / 'runtime/bin/studio.mjs'
        subprocess.run(['node', str(studio),
                        'script', '--brief', 'A script preflight', '--dry-run'],
                       cwd=ROOT, env=env, check=True, capture_output=True)
        no_args = subprocess.run(['node', str(studio)], cwd=ROOT, env=env,
                                 capture_output=True, text=True)
        if no_args.returncode != 2 or 'usage: studio' not in no_args.stderr:
            raise SystemExit('studio dispatcher usage handling failed:\n' + no_args.stderr)
        subprocess.run(['node', str(studio), 'universe', 'check'],
                       cwd=ROOT, env=env, check=True, capture_output=True)

        podcast = ROOT / 'runtime/scripts/podcast/podcast.mjs'
        invalid = subprocess.run(['node', str(podcast)], cwd=ROOT, env=env,
                                 capture_output=True, text=True)
        if invalid.returncode != 2 or 'usage: podcast.mjs' not in invalid.stderr:
            raise SystemExit('Podcast CLI argument handling failed:\n' + invalid.stderr)

        # The pipeline loaders must reach the runtime providers and scene schema.
        for module in ('image', 'video', 'podcast'):
            source = ROOT / 'runtime/scripts' / module / 'resolve.mjs'
            subprocess.run(['node', '--input-type=module', '-e',
                            f"const m=await import({str(source.as_uri())!r}); await m.load('providers'); await m.load('editorial');"],
                           cwd=ROOT, env=env, check=True, capture_output=True)
        print(f'runtime tests and entrypoints passed ({len(tests)} test files)')


if __name__ == '__main__':
    main()
