"""Standalone Nova integration check for task 009. Fails on dropped fields."""
from pathlib import Path
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'examples/kanban/reactive'))
from build import compile_board

EVIDENCE = ROOT / 'docs/tasks/009-forms/evidence'


def check(name, source, expected):
    with tempfile.TemporaryDirectory() as work:
        file = Path(work) / 'probe.nv'
        file.write_text(source, encoding='utf8')
        lines = compile_board(file).decode().splitlines()
        print(name, lines, flush=True)
        if lines != expected:
            raise ValueError(f'{name}: expected {expected!r}, got {lines!r}')


if __name__ == '__main__':
    mixed = (EVIDENCE / 'mixed.nv').read_text('utf8')
    plain = '{"fixed":"fixed","title":"title","done":"done"}'
    cases = [
        ('label', (EVIDENCE / 'projected.nv').read_text('utf8'), ['Title', '{"title":"Title"}']),
        ('control', mixed.replace('#impl(Serialize)', '', 1).replace('println(json_encode(a)!!)', ''),
         ['title', 'done', plain]),
        ('closed', mixed.replace('Mixed[T]', 'Mixed').replace('Mixed[Task]', 'Mixed')
         .replace('in T {', 'in Task {'), ['title', 'done', plain, plain]),
        ('generic', mixed, ['title', 'done', plain, plain]),
    ]
    failed = []
    for case in cases:
        try:
            check(*case)
        except Exception as error:
            print(error, file=sys.stderr)
            failed.append(case[0])
    if failed:
        sys.exit('Failed: ' + ', '.join(failed))
