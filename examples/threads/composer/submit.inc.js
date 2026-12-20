  // The host reads the live field or the saved editor for that trace. Never
  // write another thread's textarea because an older promise just resolved.
  let sending = null;
  const editor = editorPolicy.open({
    read(trace) {
      return trace === currentTrace
        ? {text:input.value, files:attach.items()}
        : {text:drafts.get(trace) ?? '', files:attachDrafts.get(trace) ?? []};
    },
    apply(trace, patch) {
      if (patch.cleared) {
        drafts.delete(trace);
        if (trace === currentTrace) input.value = '';
      }
      if (patch.removed) {
        if (patch.files.length) attachDrafts.set(trace,patch.files);
        else attachDrafts.delete(trace);
        if (trace === currentTrace) attach.restore(patch.files);
      }
    },
    notify:deps.onHandoff,
  });
  function busyEditor() {
    return sending !== null || editor.owner(currentTrace)?.inspect() === 'Unknown';
  }
  function discardEditor(trace) {
    if (sending?.key === trace) sending = null;
    editor.discard(trace);
  }
  function rememberEditor() {
    if (currentTrace) {
      editor.edit(currentTrace);
      drafts.set(currentTrace,input.value);
    }
  }
  function submit(asText = false) {
    const trace = currentTrace;
    const originalText = input.value;
    const suggestion = nextSuggestionFor(current.session);
    const text = suggestion?.prompt === originalText || originalText.trim().startsWith('/') ? originalText : originalText.trim();
    const images = attach.items();
    const urgent = !urgentLabel.hidden && urgentInput.checked;
    const blocked = !trace || pendingSteers.has(trace) || current.session?.routeState?.manualDraft != null ||
      current.session?.workspaceState || busyEditor() || recordingNow;
    const command = !asText && isHubCommand(text);
    const known = command && (current.ui?.commands || []).some(c => c.name === commandName(text));
    const choice = editorPolicy.choose({
      availability:blocked ? 'Blocked' : 'Open',
      payload:text.length || images.length ? 'Present' : 'Empty',
      command:command ? (known ? 'Known' : 'Unknown') : 'Plain',
      turn:selectedTurnProblem() ? 'Problem' : 'Clear',
      question:current.session?.pendingQuestion ? 'Pending' : 'None',
      priority:urgent ? 'Urgent' : 'Normal',
      lane:isBusy(current.session?.state) || current.ui?.interruptPending?.has(trace) ? 'Busy' : 'Free',
      history:current.ui?.historyPending?.has(trace) ? 'Restoring' : 'Ready'
    }).name;
    if (choice === 'Stop') return;
    if (choice === 'UnknownCommand') {
      commandDismissed = '';
      unknownCommand = text;
      syncCommands();
      return;
    }
    if (choice === 'Ask') { nudgeAsk(); return; }
    if (choice !== 'Command') {
      for (const details of log.querySelectorAll('.failure-more')) details.open = false;
      historyState = NO_HISTORY;
    }
    const files = choice === 'Command' ? [] : images;
    const owner = editor.begin(trace, {text:originalText,files});
    sending = owner;
    function finish(receipt) {
      const live = editor.owner(trace) === owner;
      if (sending === owner) sending = null;
      const report = owner.settle(receipt);
      if (!live || report.action === 'Ignore') return;
      if (choice === 'Send' && currentTrace === trace && report.action === 'Remove')
        urgentInput.checked = false;
      fitInput();
      if (report.action === 'Wait' && editor.owner(trace) === owner) {
        deps.onUncertain?.({trace,attempt:owner.id,resolve(value) {
          if (value !== true && value !== false) throw TypeError('Expected a confirmed receipt');
          finish(value ? 'Accepted' : 'Rejected');
        }});
      }
    }
    function complete(value) {
      finish(value === true ? 'Accepted' : value === false ? 'Rejected' : 'Unknown');
    }
    let response;
    try {
      if (choice === 'Command') response = handlers.onSend(trace, text);
      else if (choice === 'Queue') response = asText
        ? handlers.onQueue(trace, text, images, true) : handlers.onQueue(trace, text, images);
      else if (choice === 'Send') response = asText ? handlers.onSend(trace, text, images, urgent, true)
        : urgent ? handlers.onSend(trace, text, images, true)
        : images.length ? handlers.onSend(trace, text, images) : handlers.onSend(trace, text);
      else throw TypeError('Unexpected editor action');
    } catch {
      finish('Unknown');
      return;
    }
    if (typeof response?.then !== 'function') { complete(response); return; }
    fitInput();
    Promise.resolve(response).then(complete, () => finish('Unknown'));
  }
