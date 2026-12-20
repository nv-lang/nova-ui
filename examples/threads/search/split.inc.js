  // A split conversation has its own draft, even when the primary
  // conversation displays the same trace.
  const splitDrafts = new Map();
  const splitBook = editorPolicy.open({
    read: id => ({text: splitDrafts.get(id) ?? '', files: []}),
    apply(id, patch) { if (patch.cleared) splitDrafts.delete(id); },
    notify: deps.onHandoff,
  });
  const splitEditor = bindPanel({
    form:splitForm, input:splitInput, button:splitSend, store:splitDrafts, editor:()=>splitBook,
    read:id=>panelInfo('split',id), handlers, uncertain:deps.onPanelUncertain,
  });
  let splitOwner = null;
  let splitOpener = null;
  let splitTail = '';
  let splitRows = new Map();
  function scrubSplit() {
    splitEditor.hide(true);
    splitRows.clear();
    splitOwner = splitOpener = null;
    splitTitle.textContent = splitTitle.title = splitNotice.textContent = '';
    splitFeed.replaceChildren();
    splitTrace = splitSignature = splitTail = '';
    split.hidden = true;
  }
  function openSplitInMain() {
    const id = current.ui?.split?.id;
    if (!id || !splitOwner || split.hidden || splitOpen.hidden) return;
    const live = panelInfo('split', id);
    if (live.visible && live.address === splitOwner.address && live.target !== 'Denied' && panelSession(id))
      handlers.onSelect(id);
  }
  function syncSplitItems(messages, rows, changed, follow) {
    const old = splitRows;
    const next = new Map();
    const top = splitFeed.getBoundingClientRect().top;
    const anchor = !changed && !follow && [...old.values()].find(el => el.getBoundingClientRect().bottom > top);
    const before = anchor && anchor.getBoundingClientRect().top;
    const counts = new Map();
    for (const [i, message] of messages.entries()) {
      const base = JSON.stringify([message.key, message.turn, message.role]);
      const nth = counts.get(base) ?? 0;
      counts.set(base, nth + 1);
      const key = base + '#' + nth;
      const previous = old.get(key);
      const node = !changed && previous?.isEqualNode(rows[i]) ? previous : rows[i];
      next.set(key, node);
    }
    for (const [key, node] of old) if (next.get(key) !== node) node.remove();
    let cursor = splitFeed.firstElementChild;
    for (const node of next.values()) {
      if (node !== cursor) {
        if (node.isConnected && splitFeed.moveBefore) splitFeed.moveBefore(node, cursor);
        else splitFeed.insertBefore(node, cursor);
      }
      cursor = node.nextElementSibling;
    }
    while (cursor) {
      const previous = cursor;
      cursor = cursor.nextElementSibling;
      previous.remove();
    }
    splitRows = next;
    if (anchor?.isConnected) splitFeed.scrollTop += anchor.getBoundingClientRect().top - before;
  }
