"""Verify that the generated form rejects invalid declarations before codegen."""
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[4] / 'examples/kanban/reactive'))
from build import HERE, UI


def main():
    source = (HERE / 'form_record.nv').read_text('utf8')
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        subprocess.run(['git', 'init', '-q', tmp], check=True, timeout=20)
        package = root / 'examples/kanban_min'
        (package / 'src').mkdir(parents=True)
        shutil.copy(UI / 'nova.toml', root)
        shutil.copytree(UI / 'src', root / 'src')
        shutil.copy(UI / 'examples/kanban_min/nova.toml', package)

        def reject(old, new, expression, code, detail):
            assert source.count(old) == 1
            trial = source.replace(old, new)
            line = trial[:trial.index(expression)].count('\n') + 1
            (package / 'src/kanban_min.nv').write_text(trial, encoding='utf8')
            check = subprocess.run(['nova', 'check', 'src/kanban_min.nv'], cwd=package,
                                   capture_output=True, timeout=160, encoding='utf8', errors='replace')
            log = check.stdout + check.stderr
            pattern = rf'kanban_min\.nv:{line}:\d+: error: \[{code}\].*{re.escape(detail)}'
            assert check.returncode == 1 and re.search(pattern, log), log
            print('PASS', code, detail, 'line', line)

        # Keep the exhaustiveness check independent of the automatic choices.
        reject('type Address {', """fn stale(status Status) -> int => match status {
    Planned => 0
    Active => 1
    Done => 2
}

type Address {""", 'match status', 'E_MATCH_NON_EXHAUSTIVE', 'Internal')
        reject('visibleStatuses(), describe', '[1, 2, 3], describe', 'ChoiceField(c,',
               'E7301', '[]Status')
        reject('ro controls FormFields[Address]', 'ro controls FormFields[Task]',
               'RecordField(c,', 'E7301', 'FormFields[Address]')


if __name__ == '__main__':
    main()
