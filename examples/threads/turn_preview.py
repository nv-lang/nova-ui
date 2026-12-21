"""Opt in to turn-scoped controls only in the synthetic view."""
from pathlib import Path
from composer_preview import replace


def turn_form(source):
    for name in ('cancelButton', 'steerButton', 'nextTurnButton', 'sendButton'):
        source = replace(source, '  const '+name+' = h(doc,', '  let '+name+' = h(doc,')
    source = replace(source, '  steerButton.addEventListener(\'click\', () => {',
                     "  if (!deps.turn) steerButton.addEventListener('click', () => {")
    source = replace(source, "  nextTurnButton.addEventListener('click', () => {",
                     "  if (!deps.turn) nextTurnButton.addEventListener('click', () => {")
    source = replace(source, 'const canSteer = Boolean(handlers.onSteer &&',
                     'const canSteer = Boolean((handlers.onSteer || deps.turn) &&')
    source = replace(source, """    syncGhost();
    syncCommands();""", """    if (deps.turn && currentTrace) syncTurn();
    syncGhost();
    syncCommands();""")
    source = replace(source, """  const textBinding = bindComposer(input, {
    button:sendButton, send:() => submit(), submitKey:keyAction,""", """  const connectEditor = key => bindComposer(input, {
    button:sendButton, replace:!!deps.turn,
    send:() => { if (!deps.turn || (key && key === deps.turn.key())) submit(); },
    submitKey:keyAction,""")
    helper = "  let textBinding = connectEditor(null);\n" + (Path(__file__).parent/'turn'/'view.inc.js').read_text('utf-8')
    source = replace(source, "  cancelButton.addEventListener('click', () => { if (currentTrace) handlers.onCancel(currentTrace); });",
                     helper+"  else cancelButton.addEventListener('click', () => { if (currentTrace) handlers.onCancel(currentTrace); });")
    source = replace(source, """b.addEventListener('click', () => { if (currentTrace) handlers.onCancel(currentTrace); }); return b;""",
                     """if (deps.turn) bindTurnClick(b,'Cancel');
            else b.addEventListener('click', () => { if (currentTrace) handlers.onCancel(currentTrace); });
            return b;""")
    source = replace(source, 'scope,historyGuard && historyImages(item)]);',
                     "scope,historyGuard && historyImages(item),item.type==='running' && deps.turn?.key()]);")
    source = replace(source, '    const pendingSteer = pendingSteers.get(session.id);',
                     '    const pendingSteer = !deps.turn && pendingSteers.get(session.id);')
    source = replace(source, '    const changedTrace = currentTrace !== session.id;',
                     """    if (deps.turn) switchTurnEditor(session.id);
    const changedTrace = currentTrace !== session.id;""")
    source = replace(source, '    const blocked = !trace || pendingSteers.has(trace) ||',
                     """    const blocked = !trace || (deps.turn && !deps.turn.allowSend()) ||
      pendingSteers.has(trace) ||""")
    source = replace(source, 'queueRef: deps.queueOwner ? {id:q.id,scope:q.scope,revision:q.revision} : null,',
                     'queueRef: deps.queueOwner ? {id:q.id,scope:q.scope,revision:q.revision,owner:deps.turn?.key()} : null,')
    return source
