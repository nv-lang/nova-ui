#!/bin/sh
# Builds the native Commit worker from the Nova-Alula 0.34.1 sources and compiles the
# Commit tree with its manifest pins. Nothing here is committed as a binary: the recipe
# is the record.
#
#   ALULA_SRC=/path/to/nova-alula sh tests/native-commit/worker/build.sh <configDir>
#
# `ALULA_SRC` holds `src/`, `nova.toml` and (when present) `nova.lock.toml`; the tree is
# not modified, a private copy is built. Needs the Nova Oracle SDK in the environment
# (`source <sdk>/setup-env.sh`), Clang, and the `alula` CLI of the same version on PATH
# as `ALULA_CLI` (default: `alula`).
set -eu

root=$(cd "$(dirname "$0")/../../.." && pwd)
# The parent may be missing and the path relative: made absolute before any cd.
mkdir -p "$1"
config=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
: "${ALULA_SRC:?set ALULA_SRC to the Nova-Alula sources}"
alula=${ALULA_CLI:-alula}

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp -R "$ALULA_SRC/src" "$ALULA_SRC/nova.toml" "$stage/"
[ ! -f "$ALULA_SRC/nova.lock.toml" ] || cp "$ALULA_SRC/nova.lock.toml" "$stage/"
cp "$root/tests/native-commit/worker/commit_worker.nv" "$stage/src/"
cp "$root/tests/executor-boundary/commit.alula.md" "$stage/"

(cd "$stage" && nova build --toolchain clang src/commit_worker.nv -o "$config/worker")

# The worker loads the plain tree; the manifest variant (with the codec block) is only
# the source of the pins.
# Both compiles read the same host tables.
registry="$root/tests/executor-boundary/registry.md"
journal="$root/tests/executor-boundary/journal.md"
(cd "$stage" && "$alula" compile commit.alula.md --force --registry "$registry" --journal "$journal" \
    -o "$config/tree.json")
(cd "$stage" && "$alula" compile commit.alula.md --manifest manifest.json --force \
    --registry "$registry" --journal "$journal" 2> "$config/pins" > /dev/null)

# Pins of the Commit machine: the worker reads `contract` and `artifact` as whole strings.
sed -n 's/^.*manifest contract \(sha256:[a-f0-9]\{64\}\).*$/\1/p' "$config/pins" > "$config/contract"
sed -n 's/^.*manifest artifact \(sha256:[a-f0-9]\{64\}\).*$/\1/p' "$config/pins" > "$config/artifact"
cp "$root/tests/executor-boundary/registry.md" "$root/tests/executor-boundary/journal.md" "$config/"
