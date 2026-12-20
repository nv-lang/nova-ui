"""History-only changes to the temporary browser copy of createView."""
from composer_preview import replace


def adapt(source):
    source = "import {bindReadingPosition} from '../assets/canopus-preview.mjs';\n" + source
    source = replace(source, '  let lastScrollTop = 0;', """  let lastScrollTop = 0;
  const historyGuard = deps.guardHistory === true;
  const historyKeys = new WeakMap(), historyFiles = new WeakMap();
  let historyFileId = 0;
  function historyImages(item) {
    return item.images?.map(image => {
      const blob = image.blob;
      if (blob && typeof blob === 'object' && !historyFiles.has(blob))
        historyFiles.set(blob, ++historyFileId);
      return [image.id,image.n,image.name,image.src,historyFiles.get(blob)];
    });
  }""")
    # Read followTail after the native scroll handler has updated its policy.
    source = replace(source, "  jumpButton.addEventListener('click', () => {", """
  const reading = historyGuard ? bindReadingPosition(log, thread, {
    key: node => historyKeys.get(node), follow: () => followTail
  }) : null;
  jumpButton.addEventListener('click', () => {""")
    source = replace(source, '    disposeEditor() {', """    disposeEditor() {
      reading?.destroy();""")
    source = replace(source, '      thread.replaceChildren();\n      titleInput.value',
                     '      thread.replaceChildren();\n      reading?.reset();\n      titleInput.value')

    # The host filters cards by accepted, trace-scoped delivery evidence.
    # No text-based reuse, no client turn heuristic, no carry across traces.
    source = replace(source, 'if (!deps.guardQueue && inFlight(saved))',
                     'if (!historyGuard && !deps.guardQueue && inFlight(saved))')
    source = replace(source, "if (saved.state !== 'error' && (session.messages.some(",
                     "if (!historyGuard && saved.state !== 'error' && (session.messages.some(")
    source = replace(source, 'if (userKey && !live.has(card))',
                     'if (!historyGuard && userKey && !live.has(card))')
    source = replace(source, 'if (inFlight(saved) && (saved.turn || saved.clientTurn))',
                     'if (!historyGuard && inFlight(saved) && (saved.turn || saved.clientTurn))')
    source = replace(source, "if (entry.outgoing && key.startsWith('delivery:'))",
                     "if (!historyGuard && entry.outgoing && key.startsWith('delivery:'))")
    source = replace(source, 'if (!entry && carried.size &&',
                     'if (!historyGuard && !entry && carried.size &&')
    source = replace(source, 'if (prior && nodes.get(prior)?.outgoing)',
                     'if (prior && (!historyGuard || !live.has(prior)) && nodes.get(prior)?.outgoing)')

    source = replace(source, 'checking: checking && saved.restored,',
                     'checking: (historyGuard && saved.checking) || (checking && saved.restored),')

    # A changed file can have the same label and count. Change the thumbnails
    # while keeping the message text node when only the files were replaced.
    source = replace(source, 'const sig = JSON.stringify([item,entry.nova?.revision,scope]);',
                     """if (historyGuard) {
        historyKeys.set(entry.node, item.key);
        if (entry.outgoing) entry.node.dataset.key = item.key;
      }
      const sig = JSON.stringify([item,entry.nova?.revision,scope,historyGuard && historyImages(item)]);""")
    source = replace(source, '    if (entry.content !== content) {', """    if (historyGuard) {
      const files = JSON.stringify(historyImages(item));
      if (entry.historyFiles !== files && entry.content === content) {
        releaseOutgoing(entry);
        const bubble = node.querySelector('.bubble');
        const next = outgoingBubble(item, entry).querySelector('.thumbs');
        bubble.querySelector('.thumbs')?.remove();
        if (next) bubble.prepend(next);
      } else if (entry.content !== content && entry.blobs?.length) releaseOutgoing(entry);
      entry.historyFiles = files;
    }
    if (entry.content !== content) {""")
    source = replace(source, 'item.queueRef, item.deliveryRef]);',
                     'item.queueRef, item.deliveryRef, historyGuard && content]);')

    start = '    const alive = new Set();\n    items.forEach((item, i) => {'
    end = '    if (!followTail && changed) unseen = true;'
    source = replace(source, 'if (thread.children[i] !== entry.node) thread.insertBefore(entry.node, thread.children[i] ?? null);',
                     """if (!historyGuard && thread.children[i] !== entry.node)
        thread.insertBefore(entry.node, thread.children[i] ?? null);""")
    source = replace(source, '    for (const [turn, key] of outgoingTurns)',
                     """    if (reading && items.length) reading.order(items.map(item => nodes.get(item.key).node));
    for (const [turn, key] of outgoingTurns)""")
    if source.count(start) != 1 or source.count(end) != 1:
        raise ValueError('Expected the pinned thread row update')
    update = source[source.index(start):source.index(end)]
    indented = '\n'.join('  '+line if line else '' for line in update.splitlines())
    return replace(source, update, """    const updateHistoryRows = () => {
""" + indented + """
    };
    if (reading) {
      if (changedTrace || usageTarget) reading.reset();
      else if (distanceFromBottom() <= 1) followTail = true;
      else if (log.scrollTop < lastScrollTop) followTail = false;
      reading.update(updateHistoryRows);
      lastScrollTop = log.scrollTop;
    } else {
      updateHistoryRows();
    }
""")
