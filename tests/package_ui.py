"""Build the private NovaUI library kit and exercise both installed packages."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tests/kanban-reactivity/reflect'))
from public_fields import verify

CHECK = """import {model} from 'nova-ui-client/model'
const edit = model({title: {wire: 'task_title', nonblank: true}, note: {nullable: true}}).partial()
const saved = {title: 'Plan', note: 'Old'}
const result = edit.parse('{"note":null}', saved)
if (result.issues || result.value.title !== 'Plan' || result.value.note !== null ||
    edit.encode(result.value).task_title !== 'Plan' || saved.note !== 'Old') throw Error('patch')
if (!edit.parse('{"note":null,"note":"bad"}').issues) throw Error('duplicate key')
if (!edit['~standard'].validate({task_title: ' '}).issues) throw Error('blank')
"""


def smoke(root, project, npm):
    project.mkdir()
    (project / 'package.json').write_text('{"private":true}', encoding='ascii')
    archive, = root.glob('*.tgz')
    shutil.copyfile(archive, project / archive.name)
    subprocess.run([npm, 'install', '--offline', '--ignore-scripts', '--no-fund',
                    '--no-audit', '--no-package-lock', './' + archive.name],
                   cwd=project, check=True)
    (project / 'check.mts').write_text(CHECK, encoding='utf8')
    subprocess.run(['node', ROOT / 'tests/kanban-donors/node_modules/typescript/bin/tsc',
                    '--strict', '--module', 'nodenext', '--target', 'es2022',
                    '--noEmit', 'check.mts'], cwd=project, check=True)
    (project / 'check.mjs').write_text(CHECK + """
import {bind} from 'nova-ui-client'
import {bindReactive} from 'nova-ui-client/reactive'
import {setFieldLabel} from 'nova-ui-client/model'
import {bindForm} from 'nova-ui-client/form'
for (const fn of [bind, bindReactive, setFieldLabel, bindForm])
  if (typeof fn !== 'function') throw Error('missing export')
""", encoding='utf8')
    subprocess.run(['node', 'check.mjs'], cwd=project, check=True)
    print('PASS offline npm install, ESM, TypeScript, model', flush=True)
    verify(root / 'ui')


def build(output):
    npm = shutil.which('npm.cmd' if sys.platform == 'win32' else 'npm')
    if not npm:
        raise RuntimeError('npm required')
    if output.suffix != '.zip' or output.exists() or output.with_suffix('.zip.sha256').exists():
        raise ValueError('Choose a new .zip file')
    with tempfile.TemporaryDirectory(prefix='ui kit ') as work:
        stage = Path(work)
        info, = json.loads(subprocess.check_output(
            [npm, 'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', str(stage)],
            cwd=ROOT / 'client'))
        name = info['filename']
        if Path(name).name != name or not name.endswith('.tgz'):
            raise ValueError(name)
        files = {name: (stage / name).read_bytes(),
                 'README.md': (ROOT / 'docs/install-ui.md').read_bytes(),
                 'browser.md': (ROOT / 'client/README.md').read_bytes()}
        for path in ['nova.toml', 'src/ui.nv', 'src/ui_test.nv']:
            files['ui/' + path] = (ROOT / path).read_bytes()
        candidate = stage / 'kit.zip'
        with ZipFile(candidate, 'x') as out:
            for path, data in files.items():
                out.writestr(ZipInfo(path), data, compress_type=ZIP_DEFLATED)
        with ZipFile(candidate) as packed:
            packed.extractall(stage / 'installed')
        smoke(stage / 'installed', stage / 'consumer', npm)
        data = candidate.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        output.parent.mkdir(parents=True, exist_ok=True)
        with output.open('xb') as out:
            out.write(data)
        with output.with_suffix('.zip.sha256').open('x', encoding='ascii') as out:
            out.write(f'{digest}  {output.name}\n')
        print(digest)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    build(parser.parse_args().archive.resolve())
