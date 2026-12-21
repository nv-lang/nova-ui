"""Export the Canopus preview under any directory prefix. Needs Git, Node and Python 3.10+."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import tempfile

from native_preview import BASE, HERE
from composer_preview import composer_preview
from daemon_preview import adapt as daemon_settings
from ask_preview import adapt as question_form
from queue_preview import adapt as queue_form
from history_preview import adapt as history_form
from workspace_preview import adapt as workspace_form, projects as workspace_projects, project_api as workspace_api
import rail_preview
from task_preview import task_form, task_dialog
from turn_preview import turn_form
from panel_preview import adapt as panel_forms, handlers as panel_handlers
from search_preview import dialog as search_dialog, split as split_form, handlers as search_handlers

# This is a recipe for the pinned web source, not a general JS bundler.
IMPORT = re.compile(r"""(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"](\.[^'"]+)['"]""")
NAME = re.compile(r'\./[A-Za-z0-9_-]+\.js')
SHA = re.compile(r'[a-f0-9]{40}')


def write(file, text):
    file.write_text(text, encoding='utf-8', newline='\n')


def install_revocation(name, source):
    # Only the bridge for authoritative full snapshots calls these hooks.
    # Search, partial pages, and an empty current selection do not call them.
    hooks = {
        'candidate-row.js': ('    isRenaming: isRenamingThread,', """
    discardPreview(removed) {
      if (menu && removed.has(menu.id)) menu = null;
      if (renaming && removed.has(renaming.id)) renaming = null;
      if (drag) {
        deferred = false;
        endDrag();
      }
    },"""),
        'candidate.js': ('    showArchived(name, undo) {', """
    discardPreview(removed) {
      sideKit.discardPreview(removed);
      for (const id of removed) {
        discardAnswers(id);
        discardEditor(id);
        drafts.delete(id);
        attachDrafts.delete(id);
        threadSections.delete(id);
        foldedParents.delete(id);
      }
      listSig = '';
      if (!removed.has(currentTrace)) return;
      // Clear the old trace before changedTrace can save its editor as a draft.
      currentTrace = null;
      browseTicket++;
      finishRename(false);
      headCtx = null;
      syncHeadMenu();
      viewer.close();
      attach.clear();
      for (const entry of nodes.values()) releaseOutgoing(entry);
      for (const entry of carried.values()) releaseOutgoing(entry);
      nodes.clear();
      carried.clear();
      outgoingTurns.clear();
      thread.replaceChildren();
      titleInput.value = '';
      titleText.textContent = '';
      crumb.textContent = crumb.title = crumb.dataset.parent = '';
      taskNo.textContent = taskNo.title = '';
      continuationLink.textContent = '';
      input.value = '';
      setHot('');
      historyState = NO_HISTORY;
      closeMenu();
    },"""),
        'viewer-ui.js': ("    img.removeAttribute('src');\n    items = [];", """
    capName.textContent = '';
    img.alt = '';
    box.setAttribute('aria-label', t('viewer.title'));""")
    }
    if name in hooks:
        anchor, hook = hooks[name]
        if source.count(anchor) != 1:
            raise ValueError('Unexpected revocation hook in '+name)
        source = source.replace(anchor, hook+'\n'+anchor if name=='candidate.js' else anchor+hook)
    return source


def native_modules(web, dest):
    dest.mkdir()
    pending = ['candidate.js', 'state.js', 'search-ui.js', 'projects-api.js']
    seen = set()
    while pending:
        name = pending.pop()
        if name in seen:
            continue
        seen.add(name)
        source = install_revocation(name, (web/name).read_text(encoding='utf-8'))
        source = source.replace("'./novaui/", "'../assets/")
        if name == 'candidate.js':
            source = history_form(queue_form(split_form(panel_forms(question_form(source)))))
            source = turn_form(task_form(rail_preview.view(workspace_form(source))))
        if name == 'usage-report.js':
            source = rail_preview.usage(source)
        if name == 'request-ui.js':
            source = rail_preview.request(source)
        if name == 'machines-ui.js':
            source = rail_preview.machines(source)
        if name == 'projects-api.js':
            source = workspace_api(source)
            # Its introductory comment says "fetch (" even though only the injected port is used.
            source = source.replace('Только fetch (его подставляют)', 'Только переданный порт')
        if name == 'projects-ui.js':
            source = task_dialog(workspace_projects(source))
        if name == 'search-ui.js':
            source = search_dialog(source)
        if name == 'daemon-settings.js':
            source = daemon_settings(source)
        if name == 'delivery.js':
            # The only dependency on the live transport is the retry schedule.
            constant = re.findall(r'^export (const RETRY_STEPS = Object\.freeze\(\[[0-9, ]+\]\);)$',
                                  (web/'transport.js').read_text('utf-8'), re.M)
            if len(constant) != 1:
                raise ValueError('Unexpected retry schedule')
            source = source.replace("import { RETRY_STEPS } from './transport.js';",constant[0])
        for spec in IMPORT.findall(source):
            if spec.startswith('../assets/'):
                continue
            if not NAME.fullmatch(spec):
                raise ValueError(f'Unexpected module import in {name}: {spec}')
            pending.append(spec[2:])

        # Isolate the fixture even when it shares an origin with the actual hub.
        # Replace references in the copied modules only. No global monkey patches.
        source = re.sub(r'(?:doc\.defaultView|win|globalThis)\??\.localStorage\b', 'previewStorage', source)
        source = re.sub(r'(?:doc\.defaultView|win)\.fetch\(', 'previewFetch(', source)
        if name == 'candidate.js':
            source = source.replace('speechCtor(win)', 'undefined')
            source = source.replace('win.navigator.mediaDevices', 'previewMedia')
            source = source.replace('win?.navigator?.mediaDevices', 'previewMedia')
            source = source.replace("href: './deployments.html'", "href: '#deployments'")
            source = source.replace("new URL('./rec-worklet.js', import.meta.url).href", "''")
        if re.search(r'\b(?:localStorage|sessionStorage)\s*\.|(?<!\w)fetch\s*\(|\bnew WebSocket\s*\(', source):
            raise ValueError('Unbound browser service in '+name)
        if re.search(r'\bpreview(?:Storage|Fetch|Media)\b', source):
            source = "import {previewStorage, previewFetch, previewMedia} from './preview-env.mjs';\n"+source
        write(dest/('view.js' if name == 'candidate.js' else name), source)
    if not {'candidate.js', 'candidate-row.js', 'candidate-lists.js'} <= seen:
        raise ValueError('Expected all three native adapters')
    if {'app.js', 'mock.js', 'transport.js', 'view.js'} & seen:
        raise ValueError('Unexpected standalone application dependency')
    write(dest/'preview-env.mjs', (HERE/'preview-env.mjs').read_text('utf-8'))


def index(web, dest):
    html = (web/'index.html').read_text('utf-8')
    # The native preload list refers to the full app, including its network client.
    html = re.sub(r'<!--.*?-->\s*', '', html, flags=re.S)
    html = re.sub(r'<link rel="modulepreload" [^>]*>\s*', '', html)
    if '<script' in html or 'modulepreload' in html or html.count('</body>') != 1:
        raise ValueError('Unexpected native bootstrap')
    html = html.replace('<title>Пульт Canopus</title>', '<title>Canopus · NovaUI Preview</title>')
    html = html.replace('</head>', '<link rel="stylesheet" href="./assets/message-blocks.css">\n'
                        '<link rel="stylesheet" href="./assets/diagram.css">\n'
                        '<link rel="stylesheet" href="./assets/turn/turn.css">\n</head>')
    html = html.replace('</body>', '<script type="module" src="./bootstrap.mjs"></script>\n</body>')
    write(dest/'index.html',html)


def files(root, exclude):
    result = {}
    for path in sorted(root.rglob('*'), key=lambda p:p.relative_to(root).as_posix()):
        if path.is_symlink():
            raise ValueError('Links are not export files')
        if path.is_dir() or path == exclude:
            continue
        data = path.read_bytes()
        result[path.relative_to(root).as_posix()] = {'bytes':len(data), 'sha256':sha256(data).hexdigest()}
    return result


def manifest(root, synthetic):
    asset_file = root/'assets/manifest.json'
    assets = json.loads(asset_file.read_text('utf-8'))
    if assets.get('files') != files(root/'assets', asset_file):
        raise ValueError('Asset set does not match its manifest')
    if (assets.get('entry') != 'canopus-preview.mjs' or assets.get('canopus') != BASE or
            any(not SHA.fullmatch(assets.get(k) or '') for k in ['novaUI','alulaJS'])):
        raise ValueError('Use exact source revisions. Archives require NOVA_UI_COMMIT and ALULA_JS_COMMIT')
    return {'version':1, 'entry':'index.html', 'bootstrap':'bootstrap.mjs', 'synthetic':synthetic,
            'adapter':'assets/canopus-preview.mjs', 'canopus':BASE,
            'novaUI':assets['novaUI'], 'alulaJS':assets['alulaJS'], 'files':files(root, root/'manifest.json')}


def verify(root):
    doc = json.loads((root/'manifest.json').read_text('utf-8'))
    if type(doc.get('synthetic')) is not bool or doc != manifest(root, doc['synthetic']):
        raise ValueError('Export content does not match its manifest')
    return doc


def export_preview(dest, bootstrap=None):
    if dest.exists() or dest.is_symlink():
        raise FileExistsError('The output directory must be new')
    with tempfile.TemporaryDirectory() as tmp:
        web = composer_preview(Path(tmp))
        out = Path(tmp)/'export'
        out.mkdir()
        index(web, out)
        native_modules(web, out/'native')
        app = (web/'app.js').read_text('utf-8')
        write(out/'panel-native.mjs',panel_handlers(app))
        write(out/'search-native.mjs',search_handlers(app))
        write(out/'turn-example.mjs',(HERE/'turn'/'example.mjs').read_text('utf-8'))
        write(out/'task-example.mjs',(HERE/'task'/'example.mjs').read_text('utf-8'))
        for module in ('example','samples'):
            write(out/('rail-'+module+'.mjs'),(HERE/'rail'/(module+'.mjs')).read_text('utf-8'))
        for module in ('controller','service','example'):
            write(out/('workspace-'+module+'.mjs'),(HERE/'workspace'/(module+'.mjs')).read_text('utf-8'))
        write(out/'history-demo.mjs',(HERE/'history'/'history-demo.mjs').read_text('utf-8'))
        write(out/'search-demo.mjs',(HERE/'search'/'search-demo.mjs').read_text('utf-8'))
        shutil.copytree(web/'novaui', out/'assets')
        for name in ('app.css','icon.svg'):
            shutil.copyfile(web/name, out/name)
        for name in ('fonts','provider-icons'):
            shutil.copytree(web/name, out/name)
        for module in ('source-native.mjs','source-demo.mjs'):
            write(out/module,(HERE/'source'/module).read_text('utf-8'))
        write(out/'panel-demo.mjs',(HERE/'panels'/'panel-demo.mjs').read_text('utf-8'))
        write(out/'new-chat.mjs',(HERE/'create'/'new-chat.mjs').read_text('utf-8'))
        write(out/'preview-host.mjs',(HERE/'preview-host.mjs').read_text('utf-8'))
        write(out/'bootstrap.mjs',(bootstrap or HERE/'preview-bootstrap.mjs').read_text('utf-8'))
        doc = manifest(out, bootstrap is None)
        write(out/'manifest.json', json.dumps(doc, indent=2, ensure_ascii=False)+'\n')
        shutil.copytree(out, dest)
    return verify(dest)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    options = parser.add_mutually_exclusive_group()
    options.add_argument('--bootstrap',type=Path, help='Trusted host integration module replacing the synthetic fixture')
    options.add_argument('--verify',action='store_true', help='Check both manifests without rebuilding')
    args = parser.parse_args()
    doc = verify(args.directory) if args.verify else export_preview(args.directory,args.bootstrap)
    print('Verified',len(doc['files']),'files in',args.directory)
    print('NovaUI',doc['novaUI'],'Alula.js',doc['alulaJS'],'Canopus',doc['canopus'])
