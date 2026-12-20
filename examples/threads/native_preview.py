"""Prepare an isolated copy of the pinned Canopus web sources. No browser dependency."""
from pathlib import Path
import os
import subprocess
import zipfile

BASE = 'bcc6b5fb7d19e664dbca670511ee9d4637c4f62b'
HERE = Path(__file__).resolve().parent


def prepare(tmp, builder='build-canopus.mjs'):
    archive = tmp / 'web.zip'
    subprocess.run(['git', '-c', 'core.autocrlf=false', '-C', os.environ['CANOPUS'], 'archive', '--format=zip',
                    '-o', str(archive), BASE, 'src/web'], check=True)
    with zipfile.ZipFile(archive) as z:
        z.extractall(tmp)
    web = tmp / 'src/web'
    out = web / 'novaui'
    subprocess.run(['node', str(HERE/builder), os.environ['ALULA_JS'], str(out)], check=True)
    source = (web/'view.js').read_text('utf-8')
    lists = (web/'lists.js').read_text('utf-8')
    priority = 'glyphPriority[status] > glyphPriority[worst] ? status : worst'
    if lists.count(priority) != 1:
        raise ValueError('Unexpected list priority expression')
    (web/'candidate-lists.js').write_text(
        "import {pickGlyph} from './novaui/canopus-list.mjs';\n"+lists.replace(priority,'pickGlyph(worst,status)'),
        encoding='utf-8')
    source = source.replace("from './lists.js'", "from './candidate-lists.js'")
    changes = [
        ("const groupsBox = h(doc, 'nav', { class: 'groups', 'aria-label': t('sessions.title') });",
         "const managed = canopusLists(doc, groupsBox);"),
        ("const item = h(doc, 'li', {}, row);", "managed.mark(item,data.session.id);"),
        ('sideKit.afterRender(groupsBox);', 'managed.afterRender();')]
    for anchor, extra in changes:
        if source.count(anchor) != 1:
            raise ValueError(anchor)
        source = source.replace(anchor, anchor+'\n'+extra)
    start = source.index('function threadRows(')
    end = source.index('return list;',start)
    source = source[:end]+'return managed.forest(gctx.key,list);'+source[end+len('return list;'):]
    for before, after in [
        ("glyph !== 'done' ? glyph : merge?.kind || (mailCount || unread ? 'unread' : 'idle')",
         'indicatorStatus(glyph, merge, mailCount, unread)'),
        ('sideKit.rebuild(() => {', 'managed.rebuild(() => sideKit.rebuild(() => {'),
        ('});\n    if (stickyObserver) measureStickyRows();', '}));\n    if (stickyObserver) measureStickyRows();')]:
        if source.count(before) != 1:
            raise ValueError(before)
        source = source.replace(before, after)
    (web/'candidate.js').write_text(
        "import {canopusLists,indicatorStatus} from './novaui/canopus-list.mjs';\n"+source, encoding='utf-8')
    html = (web/'index.html').read_text('utf-8')
    for script in ['<script src="boot-guard.js" async></script>', '<script src="theme.js" defer></script>',
                   '<script type="module" src="app.js"></script>']:
        if html.count(script) != 1:
            raise ValueError(script)
        html=html.replace(script,'')
    (web/'index.html').write_text(html,encoding='utf-8')
    return web
