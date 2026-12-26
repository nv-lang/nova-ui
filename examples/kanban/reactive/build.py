"""Build a standalone static board using Oracle and local Alula.js sources."""
from pathlib import Path
import argparse
import base64
import hashlib
import json
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
UI = HERE.parents[2]


def compile_board(source=HERE / 'board.nv'):
    with tempfile.TemporaryDirectory(prefix='nova board ') as tmp:
        root = Path(tmp)
        subprocess.run(['git', 'init', '-q', tmp], check=True, timeout=20)
        package = root / 'examples/kanban_min'
        (package / 'src').mkdir(parents=True)
        shutil.copy(UI / 'nova.toml', root)
        shutil.copytree(UI / 'src', root / 'src')
        shutil.copy(UI / 'examples/kanban_min/nova.toml', package)
        shutil.copy(source, package / 'src/kanban_min.nv')
        subprocess.run(['nova', 'build', '--toolchain', 'clang', 'src/kanban_min.nv',
                        '-o', 'board'], cwd=package, check=True, timeout=240)
        return subprocess.check_output([package / 'board'], cwd=package, timeout=10)


def export(out, alula, output):
    markup, handlers = output.decode().split('\n', 1)
    out.mkdir(parents=True, exist_ok=True)
    (out / 'handlers.js').write_text(handlers, encoding='utf8')
    for name in ['board.css', 'machines.mjs', 'main.mjs']:
        shutil.copy(HERE / name, out)
    for name in ['model.mjs', 'reactive.js', 'browser.js', 'field.js', 'keyed-list.js']:
        shutil.copy(UI / 'client' / name, out)
    shutil.copy(UI / 'tests/kanban-reactivity/node_modules/@preact/signals-core/dist/signals-core.mjs',
                out / 'signals.js')
    shutil.copy(UI / 'tests/kanban-reactivity/node_modules/@preact/signals-core/LICENSE',
                out / 'signals.LICENSE.txt')
    exports = json.loads((alula / 'package.json').read_text('utf8'))['exports']
    imports = {'alula' + key[1:]: './alula/' + Path(exports[key]).name
               for key in ['.', './session', './contract']}
    shutil.copytree(alula / 'src', out / 'alula')
    for tree in ['kanban/task.json', 'move/move.json']:
        shutil.copy(alula / 'fixtures' / tree, out)
    integrity = {
        './' + asset.relative_to(out).as_posix():
        'sha384-' + base64.b64encode(hashlib.sha384(asset.read_bytes()).digest()).decode('ascii')
        for asset in sorted(out.rglob('*')) if asset.suffix in {'.js', '.mjs'}
    }
    page = (HERE / 'index.html').read_text('utf8').replace(
        '<!--imports-->', json.dumps({'imports': imports, 'integrity': integrity}))
    page = page.replace('<!--main-integrity-->', integrity['./main.mjs'])
    (out / 'index.html').write_text(page.replace('<!--board-->', markup), encoding='utf8')


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    cli.add_argument('alula', type=Path)
    cli.add_argument('out', type=Path)
    args = cli.parse_args()
    if args.out.exists() and any(args.out.iterdir()):
        cli.error('Output directory must be empty')
    export(args.out, args.alula, compile_board())
