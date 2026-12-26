"""Compile real NovaUI declarations in a separate consumer package."""
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[3]
SOURCE = '''module kanban_min
import ui.{Fields, FieldAttributes, FieldSettings, Ui, textField, flagField}

#attr(field)
type Writable { reason str = "" }

type Edit[T] value {
    for f in T {
        if Writable in f.attrs {
            ro f f.type
        }
    }
}

type Card {
    #writable
    #ui(label: "Title", hidden: false, maxLength: 160)
    #serde(rename: "task_title")
    title str
    done bool
    future int
    #serde(skip)
    internal int
}

fn main() -> () {
    ro edit Edit[Card] = { title: "change" }
    assert(edit.title == "change")
    ro f Fields[Card] = Fields {}
    ro attrs FieldAttributes[Card] = FieldAttributes {}
    ro defaults FieldSettings[Card] = FieldSettings {}
    assert(attrs.title.is_some())
    assert(!attrs.done.is_some())
    ro settings Ui = defaults.title
    assert(!settings.hidden)
    assert(defaults.title.maxLength == 160)
    assert(f.title.source == "title")
    assert(f.title.wire == "task_title")
    ro _ = textField(f.title)
    ro _ = flagField(f.done)
    println("bound")
}
'''


def verify(library=ROOT):
    with tempfile.TemporaryDirectory(prefix='ui public ') as temp:
        root = Path(temp)
        subprocess.run(['git', 'init', '-q', temp], check=True)
        shutil.copy(library / 'nova.toml', root)
        shutil.copytree(library / 'src', root / 'src')
        app = root / 'examples/kanban_min'
        (app / 'src').mkdir(parents=True)
        shutil.copy(ROOT / 'examples/kanban_min/nova.toml', app)
        src = app / 'src/kanban_min.nv'
        src.write_text(SOURCE, encoding='utf8')
        exe = app / 'test-ui.exe'
        subprocess.run(['nova', 'build', '--toolchain', 'clang', str(src), '-o', str(exe)],
                       cwd=app, check=True, timeout=240)
        assert subprocess.check_output([exe], cwd=app, timeout=15).strip() == b'bound'
        for old, new, code in [
            ('edit.title', 'edit.future', 'E7320'),
            ('edit.title', 'edit.done', 'E7320'),
            ('textField(f.title)', 'textField(f.done)', 'E7301'),
            ('flagField(f.done)', 'flagField(f.title)', 'E7301'),
            ('f.title.source', 'f.internal.source', 'E7320'),
            ('type Card', '#ui\ntype Card', 'E_ATTR_TARGET_MISMATCH'),
            ('    done bool', '    #ui\n    #ui\n    done bool', 'E_ATTR_REPEATED'),
        ]:
            variant = SOURCE.replace(old, new)
            src.write_text(variant, encoding='utf8')
            result = subprocess.run(['nova', 'check', str(src)], cwd=app, capture_output=True,
                                    encoding='utf8', timeout=60)
            diagnostic = result.stdout + result.stderr
            if result.returncode != 1 or '[' + code + ']' not in diagnostic:
                raise RuntimeError(f'{new}: expected {code}, got {diagnostic}')
            print('PASS', new, code)


if __name__ == '__main__':
    verify()
