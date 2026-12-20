  function choose(row, split = false) {
    const page = state.byScope[row?.scope];
    const selection = pages.select({row, visible: shown && state.open, beside: split, page});
    if (selection.action === 'Load') { pages.start(row.scope, page.cursor); return; }
    if (selection.action === 'Ignore') return;
    close();
    if (selection.action === 'Close' || !selection.afterClose()) return;
    if (selection.action === 'Pane' && deps.openSplit) deps.openSplit(row.item);
    else deps.openThread(row.item);
  }

  const combo = bindCombobox(input, {
    rows, index: () => state.highlight, active: () => shown && state.open,
    dismiss: () => choose(null),
    choose: (row, event) => choose(row, event.ctrlKey || event.metaKey),
    move(index) {
      state.highlight = index;
      scroll = true;
      try { draw(); } finally { scroll = false; }
    },
  });
