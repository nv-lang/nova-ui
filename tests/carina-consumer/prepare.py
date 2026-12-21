"""Build a portable input bundle from two committed trees."""
import hashlib
import io
from pathlib import Path
import subprocess
import sys
import zipfile

UI = 'd74a741a847e4c00f24fa75fdc4e65d87b829a59'
JS = '1e955695098e998d60707fc068f6fc61d71c9d1e'
here = Path(__file__).resolve().parent
dest = Path(sys.argv[2])
with zipfile.ZipFile(dest, 'x', zipfile.ZIP_DEFLATED) as out:
    def put(name, data):
        entry = zipfile.ZipInfo(name)
        entry.compress_type = zipfile.ZIP_DEFLATED
        out.writestr(entry, data)

    def tree(repo, revision, prefix, *paths):
        data = subprocess.check_output(['git', '-c', 'core.autocrlf=false', '-C', repo, 'archive', '--format=zip', revision, *paths])
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            for path in z.namelist():
                if not path.endswith('/'):
                    put(prefix + '/' + path, z.read(path))

    tree(here.parents[1], UI, 'ui', 'client', 'nova.toml', 'src/ui.nv',
         'examples/field', 'tests/field-consumer', 'examples/threads/workspace/policy/read.json')
    tree(sys.argv[1], JS, 'alula')
    put('verify.py', (here / 'verify.py').read_bytes().replace(b'\r\n', b'\n'))
    put('versions.txt', f'nova-ui {UI}\nalula-js {JS}\n'.encode())
print(hashlib.sha256(dest.read_bytes()).hexdigest())
