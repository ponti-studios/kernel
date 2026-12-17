#!/usr/bin/env bash
# Canonical noninteractive pytest runner for python-debugpy diagnostics.
#
# Usage: scripts/run_tests.sh tests/path/to/test_file.py [--showlocals --tb=long ...]
#
# Runs each test file in its own subprocess with credentials stripped from
# the environment and HOME pointing at a fresh temp dir, so a bug that
# depends on user config or real API keys will NOT reproduce here -- debug
# with raw pytest first to repro, then re-confirm under this wrapper.
#
# Because output is captured per file, --pdb/--trace cannot provide an
# interactive prompt under this runner. Run pytest directly on a single
# file for interactive debugging.
set -uo pipefail

targets=()
passthrough=()
for arg in "$@"; do
  case "$arg" in
    *.py | *::*) targets+=("$arg") ;;
    *) passthrough+=("$arg") ;;
  esac
done

tmp_home="$(mktemp -d)"
trap 'rm -rf "$tmp_home"' EXIT

# Resolve the interpreter the caller would get, before touching HOME/env:
# shims (mise) need the real HOME to find their installs, and a stripped
# environment can otherwise resolve a different python with no pytest.
python_bin="$(python3 -c 'import sys; print(sys.executable)' 2>/dev/null || command -v python3)"

# Unset credential-shaped variables; inherit everything else as-is.
unset_args=()
while IFS='=' read -r name _; do
  case "$name" in
    *KEY* | *TOKEN* | *SECRET* | *PASSWORD* | *PASSPHRASE* | *CREDENTIAL*)
      unset_args+=(-u "$name")
      ;;
  esac
done < <(env)

run_pytest() {
  env "${unset_args[@]}" HOME="$tmp_home" "$python_bin" -m pytest "$@"
}

if [ "${#targets[@]}" -eq 0 ]; then
  run_pytest "${passthrough[@]}"
  exit $?
fi

status=0
for target in "${targets[@]}"; do
  echo "== $target"
  run_pytest "$target" "${passthrough[@]}" || status=1
done
exit "$status"
