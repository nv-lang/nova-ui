  // Opening the secondary projection does not move ownership of the main
  // editor. The live scope is queried again before submit and settlement.
  function panelSession(id) {
    return deps.panelTarget ? deps.panelTarget(id) : current.model?.sessions[id];
  }
  function panelInfo(kind, id) {
    const sideChat = kind === 'side';
    const panel = sideChat ? current.ui?.sidePanel : current.ui?.split;
    const session = panelSession(id);
    const source = sideChat && session ? panelSession(session.sourceThread) : null;
    const scope = deps.panelScope?.(id, session, kind);
    const generation = JSON.stringify([scope?.generation, id, session?.incarnation, session?.projectId]);
    const foreign = sideChat && session && (!source || source.archived || !session.sideChat ||
      panel?.id === id && panel.source !== session.sourceThread);
    const target = !session ? 'Missing' : foreign || scope?.gate === 'Denied' ? 'Denied' :
      session.archived ? 'Archived' : scope?.gate === 'Open' ? 'Live' : 'Unknown';
    const address = JSON.stringify([kind, generation, scope?.revision, scope?.recipient,
      session?.agent,session?.agentProfile,session?.daemonId,session?.source,
      session?.sourceThread,source?.incarnation,source?.projectId]);
    const visible = panel?.id === id && (!sideChat || panel.source === current.ui.selected);
    const loading = current.ui?.historyPending?.has(id) ||
      sideChat && (visible && panel.pending || session?.setup?.status === 'pending');
    return {id, address, generation, target, loading, visible,
      blocked:sideChat && session?.setup?.status === 'blocked',
      busy:!!session && isBusy(session.state), question:!!session?.pendingQuestion};
  }
  const sideEditor = bindPanel({
    form:sideForm, input:sideInput, button:sideSend, store:drafts, editor:()=>editor,
    read:id=>panelInfo('side',id), handlers, uncertain:deps.onPanelUncertain,
    onCommit(id) { if (id === currentTrace) fitInput(); },
  });
  let refreshQuick = null;
  let sideOwner = null;
  function scrubSide() {
    sideEditor.hide(true);
    sideFeed.replaceChildren();
    sideRecipient.textContent = sideQuote.textContent = sideNotice.textContent = '';
    sideRecipient.removeAttribute('href');
    sidePicker.replaceChildren();
    delete sidePicker.dataset.choices;
    sideTrace = sideSignature = '';
    sideOwner = refreshQuick = null;
    side.hidden = true;
  }
  function discardPanel(id) {
    sideEditor.discard(id);
    if (id === sideTrace || id === current.ui?.sidePanel?.source) scrubSide();
  }
