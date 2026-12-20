  let snapshot = {daemon_details:[]};
  let editing = null, reissuing = null, issuedToken = null;
  let connected = !authority, disposed = false;
  let epoch = null, highest = -1;
  let refreshed = 0, requested = 0;
  const active = serial => !disposed && dialog.open && serial === generation;
  const allowed = (token, action) => !authority ||
    (connected && !disposed && dialog.open && authority.allowed(token,action));
  const rows = daemonRows({doc,dialog,list,close,authority,renderRow,
    empty:()=>doc.createTextNode(t('daemon.empty'))});

  function hideEditor() {
    editing = null;
    const focused = policyEditor.contains(doc.activeElement);
    policyEditor.hidden = true;
    if (authority) {
      policyEditor.replaceChildren();
      if (focused && dialog.open) close.focus({preventScroll:true});
    }
  }
  function applyAccess() {
    if (!authority) return;
    const enabled = connected &&
      authority.judge(issueToken(snapshot,idInput.value),'Issue',snapshot).name === 'Ready';
    issue.disabled = pending || !enabled;
    if (issuedToken && !allowed(issuedToken.token,issuedToken.action)) clearCredential();
    // A reachability failure is temporary. Keep the unsaved draft but
    // disable saving it. A replacement or revocation removes it completely.
    if (editing) {
      const reason = authority.judge(editing.token,'Policy',snapshot).name;
      if (connected && reason !== 'Ready' && reason !== 'Busy') hideEditor();
      else editing.save.disabled = pending || !connected;
    }
  }

  if (authority) idInput.addEventListener('input',applyAccess);

  async function run(action, input, token, kind) {
    const serial = generation;
    if (pending || !active(serial) || !allowed(token,kind)) return null;
    pending = true;
    issue.disabled = true;
    notice.textContent = '';
    try {
      if (!authority) return await mutate(action,input);
      const result = await authority.invoke(token,kind,input,mutate,()=>active(serial) && connected);
      if (!active(serial)) return null;
      if (!result) notice.textContent = t('daemon.failed');
      return result;
    } catch (error) {
      if (active(serial)) notice.textContent = authority ? t('daemon.failed') : error.message || t('daemon.failed');
      return null;
    } finally {
      if (active(serial)) {
        pending = false;
        issue.disabled = false;
        if (authority) {
          rows.update(snapshot);
          applyAccess();
        }
      }
    }
  }
