#!/bin/sh
# Build the two-machine integration fixture against a private copy of Nova-Alula.
set -eu
: "${ALULA_SRC:?set ALULA_SRC to the Nova-Alula 0.34.1 source directory}"
: "${1:?usage: sh tests/composition/build.sh CONFIG_DIR}"
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$1"
config=$(cd "$1" && pwd)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp -R "$ALULA_SRC/src" "$ALULA_SRC/nova.toml" "$stage/"
if [ -f "$ALULA_SRC/nova.lock.toml" ]; then cp "$ALULA_SRC/nova.lock.toml" "$stage/"; fi
cp "$here/pair.nv" "$stage/src/"
(cd "$stage" && nova build --toolchain clang src/pair.nv -o "$config/worker")
sh "$here/flow/compile.sh" "${ALULA_CLI:-alula}" "$config"
