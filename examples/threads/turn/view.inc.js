  // Capture the destination before the event bubbles. A replacement takes
  // a fresh node even when two turns have identical visible labels.
  let turnAddress;
  const turnEditors = new Map();
  function switchTurnEditor(trace) {
    const key = deps.turn.editorKey();
    if (turnAddress !== deps.turn.key()) urgentInput.checked = false;
    if (turnEditors.has(trace) && key !== turnEditors.get(trace)) {
      discardEditor(trace);
      drafts.delete(trace);
      attachDrafts.delete(trace);
      if (currentTrace === trace) {
        input.value = '';
        draftRevision++;
        attach.clear();
      }
    }
    turnEditors.set(trace, key);
    input.readOnly = !key;
  }
  function bindTurnClick(node, intent) {
    const key = deps.turn.key();
    let before;
    const capture = () => { before = draftRevision; };
    node.addEventListener('pointerdown', capture);
    node.addEventListener('pointercancel', () => { before = undefined; });
    node.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') capture(); });
    node.addEventListener('click', e => {
      const unchanged = before === undefined || before === draftRevision;
      before = undefined;
      const live = !e.defaultPrevented && !node.hidden && !node.disabled && key &&
        deps.turn.key() === key && node.isConnected;
      if (intent === 'Send') {
        // bindComposer runs next. Invalidate a gesture started on older text.
        if (!live || !unchanged) e.preventDefault();
        return;
      }
      if (!live) return;
      if (intent !== 'Cancel' && (!unchanged || textBinding.composing)) return;
      if (intent === 'Queue') {
        urgentInput.checked = false;
        submit();
      } else deps.turn.act(key, intent);
    });
  }
  function turnButton(old, intent) {
    const node = old.cloneNode(true);
    old.replaceWith(node);
    bindTurnClick(node,intent);
    return node;
  }
  function syncTurn() {
    const key = deps.turn.key();
    if (turnAddress !== key) {
      turnAddress = key;
      cancelButton = turnButton(cancelButton, 'Cancel');
      steerButton = turnButton(steerButton, 'Steer');
      nextTurnButton = turnButton(nextTurnButton, 'Queue');
      sendButton = turnButton(sendButton, 'Send');
      textBinding = connectEditor(key);
      // The input outlives its binding. Run syncSend after the current
      // composition listener, including on a replacement during IME.
      for (const name of ['compositionstart','compositionend','blur']) {
        input.removeEventListener(name,syncSend);
        input.addEventListener(name,syncSend);
      }
    }
    const state = deps.turn.state();
    cancelButton.disabled = !state?.canStop;
    steerButton.disabled ||= !state?.canSteer;
    nextTurnButton.disabled ||= !state?.canQueue || textBinding.composing;
    sendButton.disabled ||= !deps.turn.allowSend();
    deps.turn.notice(notices);
  }
  if (deps.turn) {
    deps.turn.attach({
      read: () => ({text:input.value, revision:draftRevision, composing:textBinding.composing,
        files:attach.items().length, busy:busyEditor() || recordingNow, handing:sending !== null,
        command:isHubCommand(input.value), trace:currentTrace}),
      clear: () => {
        input.value = '';
        rememberEditor();
        drafts.delete(currentTrace);
        fitInput();
        return true;
      },
      draft: queueDraft,
      put: (text,images,asText) => {
        if (asText) literalDrafts.add(currentTrace);
        putInField(text,images);
        return true;
      }
    });
  }
