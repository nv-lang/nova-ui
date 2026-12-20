  // The projections share one form and one submission slot per opening.
  let askShown = null;
  let askUi = null;
  let heldEnter = null;
  const stopKeys = new AbortController();
  const releaseEnter = (e) => { if (e.key === 'Enter') heldEnter = null; };
  doc.addEventListener('keyup', releaseEnter, { capture: true, signal: stopKeys.signal });
  win.addEventListener('blur', () => { heldEnter = null; }, { signal: stopKeys.signal });
  function answerProjection(trace, isPermission) {
    const session = deps.answerTarget ? deps.answerTarget(trace) : current.model?.sessions[trace];
    if (!session) return null;
    const permission = session.pending;
    const pq = isPermission ? permission && {
      ...permission, request: `permission:${permission.request}`, permission: true, persistent: true,
      questions: [{ question: [t('perm.title'), permission.action, permission.detail].filter(Boolean).join('\n\n'),
        header: '', multiSelect: false, options: [{ label: t('perm.allow'), description: '' }, { label: t('perm.deny'), description: '' }] }],
    } : session.pendingQuestion;
    if (!pq || isPermission && !permission.request) return null;
    const scope = deps.answerScope?.(session);
    return projectAnswer(session, scope, pq, isPermission, displayQuestions(session, pq));
  }
  const answers = openAnswers({
    read: answerProjection, now, unique: () => win.crypto.randomUUID(),
    changed(address) {
      if (askUi?.key === address) askUi.sync();
      deps.answerChanged?.(address);
    },
    send(trace, payload, row, current) {
      if (!current()) return false;
      if (deps.answerPort) return deps.answerPort(row, current, () => current() && handlers.onAnswer(trace, payload));
      return handlers.onAnswer ? handlers.onAnswer(trace, payload) : false;
    }
  });
  function discardAnswers(trace) {
    answers.discard(trace);
    expiredByTrace.delete(trace);
    if (askUi?.trace === trace) {
      askUi.dispose();
      askUi = askShown = null;
      askCard.replaceChildren();
      askWrap.replaceChildren(askCard);
      askWrap.hidden = askCard.hidden = true;
      askCard.removeAttribute('aria-labelledby');
    }
  }
  askCard.addEventListener('keydown', (e) => {
    if (!askUi || !askCard.contains(e.target)) return;
    if (e.key === 'Enter') {
      if (e.repeat || (heldEnter && heldEnter !== askUi) || e.keyCode === 229 || e.isComposing || askUi.composing()) {
        if (!e.isComposing && !askUi.composing()) e.preventDefault();
        return;
      }
      heldEnter = askUi;
    }
    askUi.onKey(e);
  }, {signal: stopKeys.signal});
  function nudgeAsk() { if (askUi) askUi.nudge(); }
