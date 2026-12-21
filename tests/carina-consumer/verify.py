"""Run one independent lane per fresh output directory. Python 3.10+."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parent
ui = root / 'ui'
field = ui / 'examples/field'
lane, output, *args = sys.argv[1:]
out = Path(output).resolve()
out.mkdir()
env = os.environ.copy()
events = []
win = os.name == 'nt'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(name, command, cwd=out):
    cmd = list(map(str, command))
    p = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, timeout=180)
    (out / (name + '.stdout')).write_bytes(p.stdout)
    (out / (name + '.stderr')).write_bytes(p.stderr)
    events.append(dict(step=name, argv=cmd, cwd=str(cwd), rc=p.returncode,
                       stdout=hashlib.sha256(p.stdout).hexdigest(),
                       stderr=hashlib.sha256(p.stderr).hexdigest()))
    print(name, p.returncode, flush=True)
    return p


def browser(fragment):
    install = out / 'install'
    install.mkdir()
    (install / 'package.json').write_text('{"private":true}')
    npm = shutil.which('npm.cmd' if win else 'npm')
    flags = ['--offline', '--ignore-scripts', '--cache', out / 'cache']
    for pkg in (root / 'alula', ui / 'client'):
        if run('pack-' + pkg.name, [npm, 'pack', *flags, '--pack-destination', out], pkg).returncode:
            return False
    if run('install', [npm, 'install', *flags, '--no-audit', '--no-fund',
                       *sorted(out.glob('*.tgz'))], install).returncode:
        return False
    return not run('browser', [sys.executable, '-B', ui / 'tests/field-consumer/verify.py',
                               '--client', install, '--fragment', fragment]).returncode


def link(name, c, app, repo, cache):
    if win:
        return not run(name + '-link', [sys.executable, '-B', repo / 'scripts/tools/carina-native-build.py',
                                       'link', '--repo', repo, '--cache', cache, '--c', c, '--out', app]).returncode
    rt = repo / 'compiler-codegen/nova_rt'
    count = re.match(rb'/\* nova-effect-count: (\d+) \*/', c.read_bytes())
    if not count:
        return False
    flags = ['clang', '-O0', '-ffunction-sections', '-fdata-sections', '-D_GNU_SOURCE',
             '-DNOVA_USE_LIBUV=1', '-DNOVA_GC_BOEHM', '-DGC_THREADS',
             '-DNOVA_MAX_EFFECT_STORAGES=' + count[1].decode(), '-I', rt.parent,
             '-I', rt / 'libuv/include', '-I', rt / 'gc/include']
    obj = out / (name + '.o')
    if run(name + '-cc', [*flags, '-Wno-error=implicit-function-declaration',
                          '-Wno-error=int-conversion', '-c', c, '-o', obj]).returncode:
        return False
    units = ('alloc_boehm effects fibers fiber_arena fiber_arena_win fiber_stats runtime '
             'driver typeid segv_diag net fs process eventloop').split()
    return not run(name + '-link', [*flags, '-Wl,--gc-sections', obj,
                                   *(rt / (u + '.c') for u in units),
                                   cache / 'uv/libuv.a', cache / 'gc/libgc.a',
                                   '-pthread', '-ldl', '-lrt', '-lm', '-o', app]).returncode


def native():
    dist, repo, cache = map(lambda arg: Path(arg).resolve(), args)
    cc = dist / ('novac.exe' if win else 'novac')
    program = out / 'input'
    for mod in ('ui', 'field', 'mini', 'sanity', 'negative', 'array', 'scalar'):
        (program / mod).mkdir(parents=True, exist_ok=True)
    for src, target in [(ui / 'src/ui.nv', 'ui/ui.nv'), (field / 'src/field.nv', 'field/field.nv'),
                        (field / 'src/field_main.nv', 'field/field_main.nv')]:
        shutil.copyfile(src, program / target)
    for name, body in {
        'mini/main': 'module mini\nimport ui.{modifiers, text, render}\nfn main() { println(render(text(modifiers(), "ok"))) }',
        'sanity': 'fn main() { println("ok") }',
        'negative': 'fn main() { println(missing_value) }',
        'array': 'module probe\nexport type View enum\n    | Row(int, []int)\n    | Text(str)',
        'scalar': 'module probe\nexport type View enum\n    | Row(int, int)\n    | Text(str)',
    }.items():
        dest = name if '/' in name else name + '/' + name
        (program / (dest + '.nv')).write_bytes((body + '\n').encode())
    settings = dict(NOVA_STD_PATH=str(dist / 'std/src'), NOVA_TARGET_OS='windows' if win else 'linux',
                    NOVAC_SELF_PATH=str(program))
    env.update(settings)
    events.append(dict(settings=settings, compiler=sha(cc),
                       inputs={p.relative_to(program).as_posix(): sha(p) for p in sorted(program.rglob('*.nv'))}))
    good = True
    for name, source, expected in [
        ('sanity', 'sanity', b'ok\n'), ('negative', 'negative', None),
        ('scalar', 'scalar', None), ('array', 'array', None), ('ui', 'ui/ui', None),
        ('mini', 'mini/main', b'<span class="ui-text">ok</span>\n'),
        ('field', 'field/field_main', (field / 'fragment.html').read_bytes()),
    ]:
        entry = program / (source + '.nv' if '/' in source else source + '/' + source + '.nv')
        for action in (['check', 'emit'] if expected or name == 'negative' else ['check']):
            p = run(name + '-' + action, [cc, action, entry])
            if name == 'negative':
                d = json.loads(p.stdout)
                good &= (p.returncode == 1 and not p.stderr and d['code'] == 'E_NOVAC_SUBSET'
                         and d['message'] == 'unknown name: nothing with this name is bound at this point'
                         and (d['primary']['start'], d['primary']['end']) == (20, 33))
                continue
            good &= p.returncode == 0 and not p.stderr
            if action == 'check' or p.returncode:
                continue
            c = out / (name + '.c')
            c.write_bytes(p.stdout)
            app = out / (name + ('.exe' if win else '.app'))
            if not link(name, c, app, repo, cache):
                good = False
                continue
            result = run(name + '-run', [app])
            actual = result.stdout.replace(b'\r\n', b'\n') if win else result.stdout
            matched = not result.returncode and not result.stderr and actual == expected
            good &= matched
            if matched and name == 'field':
                good &= browser(out / 'field-run.stdout')
    return good


try:
    if lane == 'native':
        passed = native()
    elif lane == 'js':
        passed = browser(field / 'fragment.html')
    else:
        raise ValueError(lane)
    events.append(dict(passed=passed))
finally:
    (out / 'report.json').write_text(json.dumps(events, indent=2), encoding='utf-8')
sys.exit(0 if passed else 1)
