  const pages = openSearch({
    context: deps.context, access: deps.access, fetchFn, timers, delay: PENDING_REPEAT_MS,
    url(scope, cursor) {
      return searchUrl({ query: state.query, scope, sort: state.sort, dir: state.dir, cursor });
    },
    loading(scope) {
      state.byScope[scope] = { ...state.byScope[scope], loading: true, failed: false };
      draw();
    },
    publish(scope, reply, cursor) {
      const previous = rows()[state.highlight]?.key;
      state = applyPage(state, scope, reply, cursor);
      state.highlight = keepHighlight(rows(), state.highlight, previous);
      state.error = '';
      draw();
    },
    failed(scope) {
      state.byScope[scope] = { ...state.byScope[scope], loading: false, failed: true };
      if (!rows().some((r) => r.kind === 'item')) state.error = 'failed';
      draw();
    },
  });
  function cancelRequests() {
    state.ticket++;
    pages.reset();
  }

  function request(reset = true) {
    if (!state.open) return;
    if (debounce !== null) timers.clear(debounce);
    debounce = null;
    cancelRequests();
    const ticket = state.ticket;
    if (reset) {
      state = { ...state, byScope: { active: emptyPage(), archived: emptyPage() },
        totals: { active: 0, archived: 0 }, pending: 0, error: '', highlight: 0 };
    }
    const run = () => {
      for (const scope of state.scope)
        if (state.open && ticket === state.ticket) pages.start(scope);
    };
    if (state.query !== lastQueried && state.query) {
      for (const scope of state.scope) state.byScope[scope].loading = true;
      debounce = timers.set(run, SEARCH_DEBOUNCE_MS);
    } else run();
    lastQueried = state.query;
    draw();
  }
  let lastQueried = '';
