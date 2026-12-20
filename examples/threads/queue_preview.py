"""Connect only the isolated view to versioned queue and delivery actions."""
from pathlib import Path

from composer_preview import replace, section


def adapt(source):
    # The editor retains the literal mode until this draft is cleared. An
    # agent's forwarded /command must never become a hub command on Enter.
    source = replace(source, '  const attach = createAttachUi(doc, {',
                     """  const literalDrafts = new Set();
  let draftRevision = 0;
  const attach = createAttachUi(doc, {""")
    source = replace(source, 'onChange: () => fitInput(),',
                     'onChange: () => { draftRevision++; fitInput(); },')
    source = replace(source, '  function rememberEditor() {', """  function rememberEditor() {
    draftRevision++;
    if (!input.value) literalDrafts.delete(currentTrace);""")
    source = replace(source, '    if (patch.cleared) {', """    if (patch.cleared) {
        literalDrafts.delete(trace);
        if (trace === currentTrace) draftRevision++;""")
    source = replace(source, '    editor.discard(trace);', """    editor.discard(trace);
    literalDrafts.delete(trace);""")
    source = replace(source, '    const originalText = input.value;', """    asText ||= literalDrafts.has(trace);
    const originalText = input.value;""")
    source = replace(source, 'const active = currentTrace && !recordingNow && commandDismissed',
                     'const active = currentTrace && !literalDrafts.has(currentTrace) && !recordingNow && commandDismissed')
    source = replace(source, '      currentTrace = session.id;', """      draftRevision++;
      currentTrace = session.id;""")

    # A row carries its observed address even if a document still holds an
    # old button or the list changes before another render.
    source = replace(source, 'index, paused: queuePaused });', """index, paused: queuePaused,
        queueRef: deps.queueOwner ? {id:q.id,scope:q.scope,revision:q.revision} : null,
        checking:q.checking });""")
    source = replace(source, "item.type === 'queued' ? 'queued'", "item.type === 'queued' && !item.checking ? 'queued'")
    source = replace(source, 'item.choices, item.attachments]);',
                     'item.choices, item.attachments, item.queueRef, item.revision]);')
    source = replace(source, 'item.reason, item.canRetry, item.serverRefused, item.httpStatus]);',
                     'item.reason, item.canRetry, item.serverRefused, item.httpStatus, item.queueRef, item.deliveryRef]);')
    source = replace(source, "const card = { ...saved, checking: checking && saved.restored,",
                     """const card = { ...saved, checking: checking && saved.restored,
        deliveryRef: deps.guardQueue ? deliveryRef(session.id, saved) : null,""")
    source = replace(source, '      if (inFlight(saved)) {', '      if (!deps.guardQueue && inFlight(saved)) {')
    helper = (Path(__file__).parent/'queue'/'view.inc.js').read_text('utf-8')
    source = replace(source, '  function putInField(text, images = []) {',
                     helper+'  function putInField(text, images = []) {')
    source = section(source, "      const back = iconButton(doc, 'i-x', t('msg.unqueue'),",
                     '      return [chip, copy, back, now2, moreSlot()].filter(Boolean);',
                     """      const [back, now2] = queueButtons(item);
""")
    source = replace(source, 'if (!canRetry || retry.disabled) return;',
                     'if (!canRetry || retry.disabled || !liveCard(item, retry)) return;')
    for name in ('restore', 'resume'):
        source = replace(source, name+".addEventListener('click', () => { details.open = false; putInField(",
                         name+".addEventListener('click', () => { if (!liveCard(item, "+name+")) return; details.open = false; putInField(")
    source = replace(source, "forget.addEventListener('click', () => handlers.onForgetDelivery(item.id));",
                     """forget.addEventListener('click', () => {
      if (liveCard(item, forget)) handlers.onForgetDelivery(item.id);
    });""")
    return source
