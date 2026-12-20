#!/usr/bin/env bash
# Reproducible acceptance of an independent consumer of the installed nova-ui-client and alula
# packages. Both are packed from clean git archives, installed offline into two fresh directories
# and exercised in Chromium twice. Fails closed: a missing tool or input is an error, not a skip.
#
# usage: run.sh --nova-ui REPO [--nova-ui-ref REF] --alula-js DIR [--alula-ref REF]
#               [--nova-sdk-env FILE] [--python FILE] [--scratch DIR] [--composer-controls]
#   --alula-js     git checkout of alula-js (default: ALULA_JS; required)
#   --alula-ref    commit or branch to archive (default: ALULA_JS_REF or 349386b7fd329c2bacdf9d5157db83a0f11ea75d, the commit with loadSession and data: [])
#   --nova-sdk-env setup-env.sh of the Nova SDK. With it the fragment is built by the real Nova
#                  toolchain (examples/daemons/ssr/run.sh and examples/textarea/run.sh); without it the
#                  committed fragment.html files are used and the report says so.
#   --python       interpreter with Playwright and Chromium (default: PYTHON or python3)
#   --composer-controls  also run the negative controls of the composer page
#   --scratch      new working directory (default: under ~/.bb-scratch/<BB_THREAD_ID>/ or mktemp)
#   --nova-ui      git repository whose nova-ui sources are archived (default: NOVA_UI or the
#                  checkout holding this script; a plain git archive of it has no .git and fails)
#   --nova-ui-ref  commit or branch of nova-ui to archive (default: HEAD)
# Both library sources and fixture inputs come from the resolved commits.
# The harness (server and consumer app) is taken from the directory holding this script.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
root=$(cd -- "$here/../.." && pwd)
nova_ui=${NOVA_UI:-$root}
nova_ui_ref=HEAD
alula_js=${ALULA_JS:-}
alula_ref=${ALULA_JS_REF:-349386b7fd329c2bacdf9d5157db83a0f11ea75d}
nova_env=${NOVA_SDK_ENV:-}
python=${PYTHON:-python3}
controls=
scratch=
while [[ $# -gt 0 ]]; do
    case "$1" in
        --alula-js|--alula-ref|--nova-ui|--nova-ui-ref|--nova-sdk-env|--python|--scratch)
            [[ $# -ge 2 ]] || { echo "run.sh: $1 needs a value" >&2; exit 2; }
            case "$1" in
                --alula-js) alula_js=$2 ;;
                --nova-ui) nova_ui=$2 ;;
                --nova-ui-ref) nova_ui_ref=$2 ;;
                --alula-ref) alula_ref=$2 ;;
                --nova-sdk-env) nova_env=$2 ;;
                --python) python=$2 ;;
                --scratch) scratch=$2 ;;
            esac
            shift 2 ;;
        --composer-controls) controls=--composer-controls; shift ;;
        *) echo "run.sh: unknown argument $1" >&2; exit 2 ;;
    esac
done
[[ -n "$alula_js" ]] || { echo 'run.sh: --alula-js is required' >&2; exit 2; }
# Resolve once so a moving branch cannot change the archive or its attribution.
ui_sha=$(git -C "$nova_ui" rev-parse --verify --quiet --end-of-options "$nova_ui_ref^{commit}") || {
    echo "run.sh: $nova_ui is not a git repository with ref $nova_ui_ref" >&2; exit 2; }
alula_sha=$(git -C "$alula_js" rev-parse --verify --quiet --end-of-options "$alula_ref^{commit}") || {
    echo "run.sh: $alula_js has no commit $alula_ref" >&2; exit 2; }
command -v npm >/dev/null || { echo 'run.sh: npm is not in PATH' >&2; exit 2; }
node_bin="$(dirname "$(command -v node)")"
[[ "$(node -p 'process.versions.node.split(".")[0]')" == 24 ]] || {
    echo 'run.sh: Node.js 24 is required' >&2; exit 2; }
[[ -x "$python" ]] || python="$(command -v "$python" || true)"
[[ -n "$python" ]] || { echo 'run.sh: Python interpreter not found' >&2; exit 2; }
"$python" -c 'import playwright.sync_api' 2>/dev/null || {
    echo "run.sh: $python has no Playwright" >&2; exit 2; }
[[ -z "$nova_env" || -f "$nova_env" ]] || { echo "run.sh: $nova_env not found" >&2; exit 2; }

if [[ -z "$scratch" ]]; then
    base=${BB_THREAD_ID:+$HOME/.bb-scratch/$BB_THREAD_ID}
    base=${base:-${TMPDIR:-/tmp}}
    mkdir -p -- "$base"
    scratch=$(mktemp -d "$base/nova-ui-consumer.XXXXXXXX")
else
    [[ ! -e "$scratch" ]] || { echo "run.sh: $scratch already exists" >&2; exit 2; }
    mkdir -- "$scratch"
fi
for dir in tmp src src/alula src/nova-ui tarballs inputs harness harness/app report; do mkdir "$scratch/$dir"; done
scratch="$(cd "$scratch" && pwd)"
export TMPDIR="$scratch/tmp"
git -C "$alula_js" archive "$alula_sha" | tar -x -C "$scratch/src/alula"
git -C "$nova_ui" archive "$ui_sha" | tar -x -C "$scratch/src/nova-ui"
cp "$here"/server.mjs "$scratch/harness/"
cp "$here"/app/*.mjs "$here"/app/*.html "$scratch/harness/app/"
cp "$scratch/src/nova-ui/examples/daemons/policy/disclosure.json" "$scratch/inputs/"
cp "$scratch/src/alula/fixtures/move/move.json" "$scratch/inputs/"
cp "$scratch/src/nova-ui/examples/threads/composer/attempt/attempt.json" "$scratch/inputs/"

# The SSR fragments: the real Nova toolchain when its SDK is given, else the committed files.
src="$scratch/src/nova-ui"
fragment=fragment
composer=fragment
if [[ -n "$nova_env" ]]; then
    composer=nova
    (
        source "$nova_env"
        command -v nova >/dev/null || { echo 'run.sh: nova is not in PATH after the SDK script' >&2; exit 2; }
        bash "$src/examples/daemons/ssr/run.sh" "$scratch/nova-stage" >"$scratch/nova.log" 2>&1 ||
            { tail -20 "$scratch/nova.log" >&2; exit 2; }
        bash "$src/examples/textarea/run.sh" "$scratch/nova-stage-textarea" >>"$scratch/nova.log" 2>&1 ||
            { tail -20 "$scratch/nova.log" >&2; exit 2; }
    )
    cp "$scratch/nova-stage/examples/daemons/ssr/stdout.html" "$scratch/inputs/fragment.html"
    cp "$scratch/nova-stage-textarea/examples/textarea/stdout.html" "$scratch/inputs/composer.html"
    fragment=nova
else
    cp "$src/examples/daemons/ssr/fragment.html" "$scratch/inputs/fragment.html"
    echo 'NOTE: --nova-sdk-env is not given, the committed examples/daemons/ssr/fragment.html and examples/textarea/fragment.html are used' >&2
    cp "$src/examples/textarea/fragment.html" "$scratch/inputs/composer.html"
fi

npm_common=(--ignore-scripts --offline --no-audit --no-fund --no-progress --loglevel=error)
export npm_config_registry=http://127.0.0.1:9/ npm_config_update_notifier=false
pack() {
    npm pack "$1" --json --pack-destination "$scratch/tarballs" --cache "$scratch/npm-cache-pack" "${npm_common[@]}"
}
pack "$scratch/src/alula" >"$scratch/pack-alula.json"
pack "$src/client" >"$scratch/pack-client.json"
tgz() { node -p 'require(process.argv[1])[0].filename' "$1"; }
alula_tgz="$scratch/tarballs/$(tgz "$scratch/pack-alula.json")"
client_tgz="$scratch/tarballs/$(tgz "$scratch/pack-client.json")"
shopt -s nullglob
files=("$scratch/tarballs/"*.tgz)
[[ ${#files[@]} == 2 ]] || { echo "run.sh: expected two tarballs in $scratch/tarballs" >&2; exit 1; }

for i in a b; do
    install="$scratch/install-$i"
    mkdir "$install"
    node - "$(basename "$alula_tgz")" "$(basename "$client_tgz")" "$install/package.json" <<'JS'
const [name, client, out] = process.argv.slice(2)
// Relative to the dependent package: no absolute path, space or quote reaches npm.
const alula = '../tarballs/' + name
require('node:fs').writeFileSync(out, JSON.stringify({name: `consumer-${process.pid}`, private: true,
  dependencies: {alula, 'nova-ui-client': '../tarballs/' + client}}, null, 2))
JS
    # A separate empty cache per install: nothing is shared between the two.
    npm install --prefix "$install" --cache "$scratch/npm-cache-$i" "${npm_common[@]}"
done

for i in a b; do
    "$node_bin/node" "$here/node-check.mjs" "$scratch/install-$i" "$scratch/inputs" >"$scratch/node-check-$i.json"
done
"$python" -B "$here/browser_check.py" \
    --install "a=$scratch/install-a" --install "b=$scratch/install-b" \
    --node-check "a=$scratch/node-check-a.json" --node-check "b=$scratch/node-check-b.json" \
    --inputs "$scratch/inputs" --harness "$scratch/harness" --tarballs "$scratch/tarballs" \
    --report "$scratch/report" --node "$node_bin/node" $controls
echo "OK consumer acceptance: fragment=$fragment composer=$composer alula=$alula_sha nova-ui=$ui_sha scratch=$scratch"
