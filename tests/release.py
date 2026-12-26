"""Local release acceptance. Requires the pinned tools in docs/kanban-donors.ru.md."""
import argparse
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
BOARD = ROOT / 'examples/kanban/reactive'
REFLECT = ROOT / 'tests/kanban-reactivity/reflect'


def run(*cmd):
    print('+', *cmd, flush=True)
    subprocess.run(cmd, check=True, cwd=ROOT)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--baseline', type=Path, help='Previous exported board for visual comparison')
    args = parser.parse_args()
    archive = args.archive.resolve()
    if archive.exists():
        parser.error('Choose a new archive name')
    for key in ('ALULA_JS', 'ALULA_CLI', 'CANOPUS'):
        if not os.environ.get(key) or not Path(os.environ[key]).exists():
            parser.error('Provide ' + key)
        os.environ[key] = str(Path(os.environ[key]).resolve())
    alula = os.environ['ALULA_JS']
    py = [sys.executable, '-B']
    run('nova', 'test', 'src', '--toolchain', 'clang')
    run(*py, REFLECT / 'membership/verify.py')
    run(*py, REFLECT / 'check_fields.py', '--toolchain', 'clang')
    run(*py, REFLECT / 'public_fields.py')
    run(os.environ.get('DONOR_PYTHON', sys.executable), '-B', 'tests/kanban-donors/verify.py')
    files = sorted(str(p.relative_to(ROOT)) for base in ('tests', 'examples')
                   for p in (ROOT / base).rglob('*.test.mjs')
                   if not {'node_modules', 'target', '.venv'}.intersection(p.parts))
    if not files:
        raise RuntimeError('No Node tests found')
    report = subprocess.run(['node', '--test', '--test-reporter=tap', *files],
                            cwd=ROOT, stdout=subprocess.PIPE)
    sys.stdout.buffer.write(report.stdout)
    report.check_returncode()
    for key in ('skipped', 'todo', 'cancelled'):
        if not re.search(rf'^# {key} 0\r?$', report.stdout.decode('utf8', 'replace'), re.M):
            raise RuntimeError('Missing or nonzero Node counter ' + key)
    run(*py, 'examples/threads/verify_canopus.py')
    run(*py, 'examples/threads/verify_outbox.py')
    run(*py, 'tests/kanban-reactivity/verify.py', alula)
    run(*py, BOARD / 'limit.py', alula)
    with tempfile.TemporaryDirectory() as work:
        root = Path(work)
        staged = root / archive.name
        site = root / 'unpacked/site'
        run(*py, BOARD / 'build.py', alula, root / 'build')
        run(*py, BOARD / 'package_board.py', root / 'build', staged)
        with ZipFile(staged) as bundle:
            bundle.extractall(site.parent)
        run(*py, BOARD / 'verify.py', site)
        run(*py, BOARD / 'races.py', site)
        if args.baseline:
            run(*py, REFLECT / 'compare_fields.py', args.baseline.resolve(), site)
        archive.parent.mkdir(parents=True, exist_ok=True)
        with archive.open('xb') as out:
            out.write(staged.read_bytes())
        archive.with_suffix('.zip.sha256').write_bytes(staged.with_suffix('.zip.sha256').read_bytes())


if __name__ == '__main__':
    main()
