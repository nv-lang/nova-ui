#!/usr/bin/env bash
# Independent acceptance of the public browser controls of nova-ui-client without Canopus: bindCombobox,
# bindDialog, choiceForm and bindDraftForm from the installed package, with the installed alula,
# alula/contract and alula/session. Both libraries are packed from clean git archives of two exact commits
# and installed offline into two fresh directories whose names contain a space. Every step is exercised
# in Chromium on one page of ordinary server markup. Fails closed: a missing tool or input is an error.
#
# usage: run.sh --nova-ui REPO --nova-ui-ref SHA --alula-js REPO --alula-ref SHA --python FILE --scratch NEW-DIR
#   --nova-ui, --nova-ui-ref    git repository holding the nova-ui sources and the full commit to archive
#   --alula-js, --alula-ref     git repository holding alula-js and the full commit to archive
#   --python                    interpreter with Playwright and Chromium; it is started with -B only
#   --scratch                   directory that does not exist yet, under an existing parent
# The harness (page, fixture module, checks) is taken from the directory holding this script. The two
# Alula trees come from the nova-ui archive: examples/threads/ask/policy/route.json and attempt.json.
set -euo pipefail

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
nova_ui= alula_js= nova_ui_ref= alula_ref= python= scratch=
need() { echo "run.sh: $1 needs a value" >&2; exit 2; }
while [[ $# -gt 0 ]]; do
    case "$1" in
        --nova-ui|--nova-ui-ref|--alula-js|--alula-ref|--python|--scratch)
            [[ $# -ge 2 && -n "$2" ]] || need "$1"
            case "$1" in
                --nova-ui) nova_ui=$2 ;; --nova-ui-ref) nova_ui_ref=$2 ;;
                --alula-js) alula_js=$2 ;; --alula-ref) alula_ref=$2 ;;
                --python) python=$2 ;; --scratch) scratch=$2 ;;
            esac
            shift 2 ;;
        *) echo "run.sh: unknown argument $1" >&2; exit 2 ;;
    esac
done
for name in nova_ui alula_js nova_ui_ref alula_ref python scratch; do
    [[ -n "${!name}" ]] || { echo "run.sh: --${name//_/-} is required" >&2; exit 2; }
done
[[ ! -e "$scratch" ]] || { echo "run.sh: $scratch already exists" >&2; exit 2; }

# Exact commits only: a full SHA that the repository has. Resolved once, used for every archive.
sha() { [[ "$2" =~ ^[0-9a-f]{40}$ ]] && [[ "$(git -C "$1" rev-parse --verify --quiet --end-of-options "$2^{commit}" 2>/dev/null)" == "$2" ]]; }
sha "$nova_ui" "$nova_ui_ref" || { echo "run.sh: $nova_ui is not a git repository with commit $nova_ui_ref" >&2; exit 2; }
sha "$alula_js" "$alula_ref" || { echo "run.sh: $alula_js is not a git repository with commit $alula_ref" >&2; exit 2; }
command -v npm >/dev/null || { echo "run.sh: npm is not in PATH" >&2; exit 2; }
[[ "$(node -p 'process.versions.node.split(".")[0]')" == 24 ]] || { echo "run.sh: Node.js 24 is required" >&2; exit 2; }
[[ -x "$python" ]] || { echo "run.sh: $python is not an executable interpreter" >&2; exit 2; }
"$python" -B -c 'import playwright.sync_api' 2>/dev/null || { echo "run.sh: $python has no Playwright" >&2; exit 2; }

mkdir -- "$scratch"
scratch="$(cd -- "$scratch" && pwd)"
for dir in tmp src/alula src/nova-ui "tar balls" inputs harness "install a" "install b" report; do mkdir -p "$scratch/$dir"; done
export TMPDIR="$scratch/tmp"

git -C "$alula_js" archive "$alula_ref" | tar -x -C "$scratch/src/alula"
git -C "$nova_ui" archive "$nova_ui_ref" | tar -x -C "$scratch/src/nova-ui"
cp -- "$here/page.html" "$here/app.mjs" "$scratch/harness/"
for tree in route attempt; do cp -- "$scratch/src/nova-ui/examples/threads/ask/policy/$tree.json" "$scratch/inputs/"; done

# Packing runs no script and reaches no registry: offline, a local cache and a loopback discard address.
export npm_config_registry=http://127.0.0.1:9/ npm_config_update_notifier=false
npm_common=(--ignore-scripts --offline --no-audit --no-fund --no-progress --loglevel=error)
pack() { npm pack "$1" --json --pack-destination "$scratch/tar balls" --cache "$scratch/npm-cache-pack" "${npm_common[@]}"; }
pack "$scratch/src/alula" >"$scratch/pack-alula.json"
pack "$scratch/src/nova-ui/client" >"$scratch/pack-client.json"
tgz() { node -p 'require(process.argv[1])[0].filename' "$1"; }
alula_tgz="$scratch/tar balls/$(tgz "$scratch/pack-alula.json")"
client_tgz="$scratch/tar balls/$(tgz "$scratch/pack-client.json")"
shopt -s nullglob
files=("$scratch/tar balls/"*.tgz)
[[ ${#files[@]} == 2 && -f "$alula_tgz" && -f "$client_tgz" ]] || { echo "run.sh: expected two tarballs in $scratch/tar balls" >&2; exit 1; }

for i in a b; do
    install="$scratch/install $i"
    # Relative to the dependent package: no absolute path, space or quote reaches npm.
    node - "$(basename -- "$alula_tgz")" "$(basename -- "$client_tgz")" "$install/package.json" <<'JS'
const [alula, client, out] = process.argv.slice(2)
require('node:fs').writeFileSync(out, JSON.stringify({name: `consumer-${process.pid}`, private: true,
  dependencies: {alula: '../tar balls/' + alula, 'nova-ui-client': '../tar balls/' + client}}, null, 2))
JS
    # Its own empty cache and a fresh tree: the two installs share nothing.
    npm install --prefix "$install" --cache "$scratch/npm-cache-$i" "${npm_common[@]}" >"$scratch/npm-install-$i.log" 2>&1
    node "$here/install-check.mjs" "$install" >"$scratch/install-check-$i.json"
done

# One start of the interpreter, without bytecode; its temporary files stay in the scratch directory.
"$python" -B "$here/check.py" \
    --install "a=$scratch/install a" --install "b=$scratch/install b" \
    --check "a=$scratch/install-check-a.json" --check "b=$scratch/install-check-b.json" \
    --inputs "$scratch/inputs" --harness "$scratch/harness" --tarballs "$scratch/tar balls" \
    --report "$scratch/report"
echo "OK controls consumer: alula=$alula_ref nova-ui=$nova_ui_ref scratch=$scratch"
