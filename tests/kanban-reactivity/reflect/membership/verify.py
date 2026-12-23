"""002: execute the native control and test operator support independently."""
import argparse
import os
from pathlib import Path
import re
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
CONTROL = (HERE / 'control.nv').read_text(encoding='utf8')
OPERATORS = (HERE / 'operators.nv.in').read_text(encoding='utf8')
TRACE = ['L', 'R', 'contains']
EXPECTED = ['empty', 'hit', 'miss', *TRACE, 'yes', *TRACE, 'no', *TRACE, *TRACE, 'short']


def run(root, *cmd):
    return subprocess.run(cmd, cwd=root, timeout=240, capture_output=True,
                          text=True, encoding='utf8')


def execute(root, source, name):
    (root / 'src/probe.nv').write_text(source, encoding='utf8')
    exe = name + ('.exe' if os.name == 'nt' else '')
    build = run(root, 'nova', 'build', '--toolchain', 'clang', 'src/probe.nv', '-o', exe)
    if build.returncode:
        raise RuntimeError(build.stdout + build.stderr)
    result = run(root, str(root / exe))
    if result.returncode or result.stderr:
        raise RuntimeError(result)
    return result.stdout.splitlines()


def refuse(root, source, expr, code):
    if source.count(expr) != 1:
        raise ValueError(expr)
    line = source[:source.index(expr)].count('\n') + 1
    (root / 'src/probe.nv').write_text(source, encoding='utf8')
    check = run(root, 'nova', 'check', 'src/probe.nv')
    log = check.stdout + check.stderr
    errors = [msg for msg in log.splitlines() if re.search(r':\d+:\d+: error:', msg)]
    if (check.returncode != 1 or len(errors) != 1
            or not re.search(rf'probe\.nv:{line}:\d+: error: \[{code}\]', errors[0])):
        raise RuntimeError(f'Unexpected diagnostic for {expr}\n{log}')
    print(expr, code, line)


def verify(root, baseline):
    (root / 'src').mkdir()
    run(root, 'git', 'init', '-q').check_returncode()
    (root / 'nova.toml').write_text(
        '[package]\nname = "probe"\nversion = "0.1.0"\n\n'
        '[[bin]]\nname = "probe"\npath = "src/probe.nv"\n', encoding='utf8')
    actual = execute(root, CONTROL, 'direct')
    if actual != EXPECTED:
        raise ValueError(actual)
    print('direct:', *actual)
    refuse(root, CONTROL.replace('fields.contains(k)', 'fields.contains(42)'),
           'fields.contains(42)', 'E_NO_MATCHING_OVERLOAD')
    pairs = [('    ro k = left(key)\n    ro fields = right()\n    fields.contains(k)',
              'left(key) in right()'), ('    !probe(key)', 'left(key) !in right()')]
    if baseline:
        for old, expr in pairs:
            refuse(root, CONTROL.replace(old, '    ' + expr), expr, 'E_STMT_SEP_MISSING')
        print('Baseline only. Membership operators are unsupported.')
        return
    actual = execute(root, OPERATORS, 'operators')
    if actual != EXPECTED:
        raise ValueError(actual)
    for _, expr in pairs:
        invalid = expr.replace('left(key)', '42')
        refuse(root, OPERATORS.replace(expr, invalid), invalid, 'E_NO_MATCHING_OVERLOAD')
    print('Runtime membership passed. Static projection remains separate.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--baseline-019', action='store_true')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='membership 002 ') as tmp:
        verify(Path(tmp).resolve(), args.baseline_019)
