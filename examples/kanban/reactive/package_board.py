"""Package an exported board for local acceptance. No upload or deployment."""
import argparse
import hashlib
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED


def package(site, archive):
    files = {'serve.py': Path(__file__).with_name('serve.py').read_bytes(),
             'README.txt': ('Распакуйте архив и выполните python serve.py в каталоге с этим файлом.\n'
                            'Откройте http://127.0.0.1:8080/ в современном Chromium.\n'
                            'Для остановки нажмите Ctrl+C. Данные хранятся в этом профиле браузера '
                            'по этому адресу. Смена порта откроет другое хранилище.\n'
                            'Локальная приёмочная сборка NovaUI с Alula.js. Для внутренней проверки.\n').encode()}
    for name in ('index.html', 'main.mjs', 'signals.LICENSE.txt', 'model.mjs', 'handlers.js'):
        if not (site / name).is_file():
            raise ValueError(f'Missing {name}')
    for path in sorted(site.rglob('*')):
        if path.is_symlink() or path.name.startswith('.'):
            raise ValueError(f'Unexpected asset {path}')
        if path.is_file():
            if path.suffix not in {'.js', '.mjs', '.json', '.css', '.html', '.txt'}:
                raise ValueError(f'Unexpected asset {path}')
            files['site/' + path.relative_to(site).as_posix()] = path.read_bytes()
    archive.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(archive, 'x') as out:
        for name, data in files.items():
            out.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    archive.with_suffix('.zip.sha256').write_text(f'{digest}  {archive.name}\n', encoding='ascii')
    print(digest)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('site', type=Path)
    parser.add_argument('archive', type=Path)
    args = parser.parse_args()
    package(args.site, args.archive)
