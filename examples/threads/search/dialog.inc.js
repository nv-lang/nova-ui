  root = h(doc, 'div', { class: 'overlay layer search-layer' }, dialog);
  const overlay = bindDialog(root, {host:overlayHost, panel:dialog, initial:input, dismiss:()=>choose(null)});
  let shown = false;
  let destroyed = false;
  function open() {
    if (shown || destroyed) return;
    shown = true;
    state = { ...state, open: true };
    lastQueried = '';
    syncDir();
    overlay.open();
    request(false);
  }
  function close() {
    if (!shown) return;
    shown = false;
    state.open = false;
    cancelRequests();
    if (debounce !== null) timers.clear(debounce);
    debounce = null;
    state = { ...initialSearch(savedSearch(state)), ticket: state.ticket };
    input.value = '';
    combo.sync('');
    list.replaceChildren();
    overlay.close();
  }
  function invalidate() {
    close();
    status.textContent = note.textContent = '';
    status.hidden = note.hidden = true;
  }
  function destroy() {
    destroyed = true;
    invalidate();
    combo.destroy();
    overlay.destroy();
  }
  return { open, close, invalidate, destroy, isOpen: () => shown, toggle() { if (shown) close(); else open(); },
    state: () => state, request, dialog };
}
