"""Adapt only the pinned search dialog and reuse the original navigation handlers."""
from pathlib import Path
from composer_preview import replace, section

HERE = Path(__file__).with_name('search')


def part(name):
    return (HERE/(name+'.inc.js')).read_text('utf-8')+'\n'


def dialog(source):
    source = "import {openSearch,bindCombobox,bindDialog} from '../assets/canopus-preview.mjs';\n"+source
    source = replace(source, 'fetchFn = (...args) => fetch(...args)', 'fetchFn')
    source = section(source, 'const FOCUSABLE = ', '// Ключи надписей', '')
    source = section(source, '  let opener = null;', '  const input = h(', '  let debounce = null;\n\n')
    source = replace(source, 'keepHighlight, moveHighlight, searchUrl, applyPage, emptyPage, nextPage,',
                     'keepHighlight, searchUrl, applyPage, emptyPage,')
    source = section(source, '    const active = current ?', '    const nodes = [];', """    const used = new Set();
    const ids = new Map();
    for (const row of all) {
      const base = rowDomId(row.key);
      let id = base;
      for (let i=2; used.has(id); i++) id = base+'-'+i;
      used.add(id);
      ids.set(row, id);
    }
    combo.sync(ids.get(current) ?? '');
""")
    source = replace(source, 'id: rowDomId(row.key)', 'id: ids.get(row)')
    source = replace(source, 'id: rowDomId(item.id)', 'id: ids.get(row)')
    source = replace(source, '() => loadMore(row.scope)', '() => more.isConnected && choose(row)')
    source = replace(source, '() => choose(row)', '() => option.isConnected && choose(row)')
    source = replace(source, 'if (!selected) { state.highlight', 'if (option.isConnected && !selected) { state.highlight')
    source = section(source,'  function cancelRequests()', '  function setScope(', part('reader'))
    source = section(source,'  function choose(row,', "  input.addEventListener('input'", part('actions'))
    source = replace(source, "  input.addEventListener('keydown', onKey);\n", '')
    source = replace(source, "  closeButton.addEventListener('click', () => close());",
                     "  closeButton.addEventListener('click', () => choose(null));")
    marker="  dialog.addEventListener('keydown', (e) => {"
    if source.count(marker)!=1 or not source.rstrip().endswith('state: () => state, request, dialog };\n}'):
        raise ValueError('Unexpected search dialog in native modules')
    return source[:source.index(marker)]+part('dialog')


def handlers(app):
    def fragment(begin,end):
        if app.count(begin)!=1 or app.count(end)!=1 or app.index(begin)>=app.index(end):
            raise ValueError('Unexpected search hooks in pinned app.js')
        return app[app.index(begin):app.index(end)]
    methods=fragment('  onOpenSearch() {','  // «+» у проекта')
    attach=fragment('  const threadSearch = searchDialog = createSearchUi(', '  let metadataRequest = null;')
    attach=replace(attach, 'now: ctx.now, timers,', 'now, timers, fetchFn, context, access,')
    attach=replace(attach,'  }, true);','  }, {capture:true,signal:life.signal});')
    return """export function searchHandlers(createSearchUi,document,{
  ui,read,handlers,render,requestHistory,now,timers,fetchFn,context,access
}) {
  const life=new AbortController()
  const model={get sessions(){return read().sessions}}
  let searchDialog
  Object.assign(handlers,{
""" + methods + """  })
""" + attach + """
  return {
    dialog:threadSearch,
    destroy() {
      life.abort()
      threadSearch.destroy?.()
      threadSearch.close()
    }
  }
}
"""


def split(source):
    source = replace(source, '      sideEditor.destroy();', """      splitEditor.destroy();
      splitBook.destroy();
      splitDrafts.clear();
      sideEditor.destroy();""")
    source = replace(source, '    sideEditor.discard(id);', """    splitEditor.discard(id);
    if (splitTrace === id) scrubSplit();
    sideEditor.discard(id);""")
    source = replace(source, '  const splitOpenListener = () => { if (current.ui?.split) handlers.onSelect(current.ui.split.id); };',
                     '  const splitOpenListener = openSplitInMain;')
    source = section(source, '  let splitSubmitting = false;', '  function renderSplit(model, ui) {', part('split'))
    left = source.index('  function renderSplit(model, ui) {')
    right = source.index("  const workspace = h(doc, 'div', { class: 'chat-workspace' }")
    body=source[left:right]
    body=section(body,'    split.hidden = !panel;', '    splitOpen.hidden = !target;', """    if (!panel) {
      const restore = deps.guardPanels && split.contains(doc.activeElement);
      const previous = splitOpener;
      split.hidden = true;
      splitEditor.hide();
      splitTrace = splitSignature = splitTail = '';
      splitOwner = splitOpener = null;
      if (deps.guardPanels) scrubSplit();
      if (restore) {
        const el = previous?.isConnected && !previous.closest('[hidden]') &&
          previous.getClientRects().length ? previous : currentTrace ? input : globalSearch;
        el?.focus({preventScroll:true});
      }
      return;
    }
    if (split.hidden) splitOpener = doc.activeElement;
    const owner = splitEditor.show(panel.id);
    if (!owner) { scrubSplit(); return; }
    const changed = splitOwner !== owner;
    splitOwner = owner;
    split.hidden = false;
    splitTrace = panel.id;
    const target = model.sessions[panel.id];
""")
    body=section(body,'    const pendingQuestion = target?.pendingQuestion;', '    const signature = JSON.stringify(', """    const queued = handlers.queuedItems?.(panel.id) || [];
    const busy = target && isBusy(target.state);
    const tail = JSON.stringify([!!busy, queued.map(item => [item.id, item.text])]);
""")
    body=replace(body,'    if (signature !== splitSignature) {',"""    const content = deps.guardPanels
      ? JSON.stringify([signature, target?.agent, messages.map(m => [m.turn, m.at])]) : signature;
    const extras = () => {
      const rows = [];
      /* PINNED_SPLIT_EXTRA */
      return rows;
    };
    if (changed || content !== splitSignature) {""")
    body=replace(body,'      splitSignature = signature;',"""      splitSignature = content;
      splitTail = tail;""")
    start=body.index('      if (target && isBusy(target.state)) rows.push(')
    end=body.index('      splitFeed.replaceChildren(...rows);')
    extra=body[start:end].rstrip()
    extra=replace(extra,'if (target && isBusy(target.state))','if (busy)')
    extra=replace(extra,'of handlers.queuedItems?.(panel.id) || []','of queued')
    body=replace(body[:start]+body[end:],'      /* PINNED_SPLIT_EXTRA */',extra)
    body=replace(body,'      splitFeed.replaceChildren(...rows);',"""      if (deps.guardPanels) {
        syncSplitItems(messages, rows, changed, follow);
        splitFeed.append(...extras());
      } else splitFeed.replaceChildren(...rows, ...extras());""")
    body=replace(body,'      else if (follow || !messages.length) splitFeed.scrollTop = splitFeed.scrollHeight;',"""      else if (follow || !messages.length) splitFeed.scrollTop = splitFeed.scrollHeight;
    } else if (deps.guardPanels && tail !== splitTail) {
      splitTail = tail;
      const follow = splitFeed.scrollHeight - splitFeed.scrollTop - splitFeed.clientHeight < 48;
      const top = splitFeed.scrollTop;
      for (const node of splitFeed.querySelectorAll(':scope > .split-pending, :scope > .split-queued')) node.remove();
      splitFeed.append(...extras());
      splitFeed.scrollTop = follow ? splitFeed.scrollHeight : top;""")
    return source[:left]+body+source[right:]
