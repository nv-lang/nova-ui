  function deliveryRef(trace, saved) {
    return JSON.stringify([trace, deps.queueScope?.(trace)?.key, saved.id, saved.clientTurn,
      saved.state, saved.attempt, saved.revision, saved.turn, saved.canRetry, saved.serverRefused]);
  }
  function liveCard(item, button) {
    if (!deps.guardQueue) return true;
    if (!button.isConnected || !deps.queueScope?.(currentTrace)?.allowed) return false;
    const live = handlers.deliveryItems(currentTrace).find(row => row.id === item.id);
    return !!live && deliveryRef(currentTrace, live) === item.deliveryRef;
  }
  function queueDraft() {
    const owner = deps.queueScope?.(currentTrace);
    return {allowed: owner?.allowed === true, address: owner?.key, revision: draftRevision, text: input.value,
      files: attach.items().length, uploading: busyEditor(), composing: textBinding.composing};
  }
  function queueButtons(item) {
    const trace = currentTrace;
    const owner = deps.queueOwner;
    let before;
    const back = iconButton(doc, 'i-x', t('msg.unqueue'), () => {
      if (!owner) {
        const old = handlers.onUnqueueAt(currentTrace, item.index);
        if (old) putInField(old.text, old.images ?? []);
        return;
      }
      const seen = before ?? queueDraft();
      before = null;
      if (!back.isConnected || currentTrace !== trace) return;
      owner.restore(trace, item.queueRef, seen, queueDraft, (text, images, asText) => {
        if (deps.guardQueue && asText) literalDrafts.add(trace);
        putInField(text, images);
        return true;
      });
    });
    if (deps.guardQueue) {
      back.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        before = queueDraft();
        event.preventDefault();
      });
      back.addEventListener('pointercancel', () => { before = null; });
      back.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') before = queueDraft();
      });
    }
    const now2 = h(doc, 'button', { type: 'button', class: 'msg-now', text: t('msg.send_now') });
    now2.addEventListener('click', () => {
      if (!owner) handlers.onSendNow(currentTrace, item.index);
      else if (now2.isConnected && currentTrace === trace) owner.now(trace, item.queueRef);
    });
    return [back, now2];
  }
