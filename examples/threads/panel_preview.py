"""Install NovaUI on the pinned auxiliary forms, retaining native CSS and layout."""
from pathlib import Path
from composer_preview import replace, section

HERE = Path(__file__).with_name('panels')


def adapt(source):
    source = "import {bindPanel} from '../assets/canopus-preview.mjs';\n"+source
    source = section(source,'  let sideSubmitting = false;','  // Вторая лента',
                     (HERE/'bindings.inc.js').read_text('utf-8')+'\n')
    source = replace(source,'      deps.answerChanged?.(address);',
                     '      const quick = refreshQuick;\n      if (quick) queueMicrotask(() => { if (quick === refreshQuick) quick(); });\n      deps.answerChanged?.(address);')
    source = replace(source,'        discardAnswers(id);','        discardPanel(id);\n        discardAnswers(id);')
    source = replace(source,'      stopKeys.abort();','      sideEditor.destroy();\n      stopKeys.abort();')
    source = replace(source,"    return sending !== null || editor.owner(currentTrace)?.inspect() === 'Unknown';",
                     "    return sending !== null || !!editor.owner(currentTrace);")
    # The original signature omits the identity of the owner, so a recycled
    # external ID with different recipients would retain old buttons.
    left = source.index('  function renderSideChat(')
    right = source.index("  backButton.addEventListener('click'")
    body = source[left:right]
    body = replace(body,'    side.hidden = !open;',"""    const restoreFocus = deps.guardPanels && !open && side.contains(doc.activeElement);
    side.hidden = !open;
    if (restoreFocus && !sideToggle.hidden) sideToggle.focus({preventScroll:true});""")
    body = replace(body,'    if (!open) return;',"""    if (!open) {
      if (sideOwner) {
        refreshQuick = null;
        sideEditor.hide();
        sideOwner = null;
        sideSignature = '';
        if (deps.guardPanels) scrubSide();
      }
      return;
    }
    const owner = sideEditor.show(panel.id);
    if (!owner) { scrubSide(); return; }
    const replaced = owner !== sideOwner;
    sideOwner = owner;""")
    body = replace(body,"      sideInput.value = drafts.get(panel.id) || '';\n",'')
    body = section(body,'    sideSend.disabled = !target || loading || blocked || Boolean(target.archived);', '    const signature = JSON.stringify(', '')
    body = replace(body,'    if (signature === sideSignature) return;',"""    if (!replaced && signature === sideSignature) {
      refreshQuick?.();
      return;
    }""")
    body = replace(body,"    const rows = messages.map(message => {","""    const rows = messages.map(message => {
      const {turn:replyTurn, text:replyText} = message;""")
    body = replace(body,"() => handlers.onForwardSideReply(panel.id, message.turn)",
                   """() => {
        const fresh = panelSession(panel.id);
        if (forward.isConnected && sideEditor.owns(owner) && !fresh.sideForwarded?.includes(replyTurn) &&
            fresh.messages.some(m => !m.inherited && m.role === 'agent' && m.status === 'done' &&
              m.turn === replyTurn && m.text === replyText))
          handlers.onForwardSideReply(panel.id, replyTurn);
      }""")
    body = section(body, '    const pendingQuestion = target?.pendingQuestion;',
                   '    if (target?.pending || pendingQuestion || blocked)',
                   (HERE/'quick.inc.js').read_text('utf-8'))
    body = replace(body, '() => handlers.onSelect(panel.id)',
                   '() => { if (openChat.isConnected && sideEditor.owns(owner)) handlers.onSelect(panel.id); }')
    body = replace(body, "restore: text => { sideInput.value = text; drafts.set(panel.id, text); sideInput.focus(); },",
                   "restore: text => sideEditor.restore(owner, text),")
    body = replace(body, "retry: id => handlers.onRetry(panel.id, id)",
                   "retry: id => sideEditor.owns(owner) && handlers.onRetry(panel.id, id)")
    body = replace(body, "copy: text => handlers.onCopy(text), forget: id => handlers.onForgetDelivery(id)",
                   """copy: text => sideEditor.owns(owner) && handlers.onCopy(text),
        forget: id => sideEditor.owns(owner) && handlers.onForgetDelivery(id, panel.id)""")
    return source[:left]+body+source[right:]


def handlers(app):
    """Keep the pinned app handlers and only substitute their outside ports."""
    begin='function threadSideChats(source) {'
    start='  onOpenSideChat(source, sequence, quote ='
    end='  onForkThread(trace, sequence)'
    if any(app.count(marker)!=1 for marker in (begin, start, end)):
        raise ValueError('Unexpected side chat handlers')
    left=app.index(begin)
    helper=app[left:app.index('\n}',left)+2]
    body=app[app.index(start):app.index(end)]
    return """import {t} from './native/strings.js'
export function panelHandlers({ui,read,timers,newId,render,send,requestHistory}) {
  const model={get sessions(){return read().sessions}}
""" + helper + """
  const handlers={
""" + body + """
  }
  return handlers
}
"""
