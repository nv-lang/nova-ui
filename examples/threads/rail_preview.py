"""Opt-in seams in temporary copies only. No change to the reference checkout."""
from composer_preview import replace


def view(source):
    source = replace(source, '  const machinesPanel = createMachinesPanel(doc, {', """  const railGuard = deps.rail;
  let railBinding;
  const machinesPanel = createMachinesPanel(doc, {
    rail: railGuard,""")
    source = replace(source, '  const requestPanel = createRequestPanel(doc, {', """  const requestPanel = createRequestPanel(doc, {
    rail: railGuard,""")
    source = replace(source, '  function renderRail(raw) {', """  function renderRail(raw) {
    if (railGuard) {
      const binding = railGuard.capture();
      if (railBinding !== binding) {
        railBinding = binding;
        requestedTask = budgetRequest = railSig = '';
        budgetNext = usageNext = 0;
        usageContext = usageResponse = usageTarget = undefined;
        budgets.clear();
        requestPanel.reset();
        machinesPanel.reset();
        usage.reset();
      }
      if (!binding || raw?.id !== railGuard.sync()?.trace) raw = undefined;
    }""")
    source = replace(source, '    requestBudget(session);', """    requestBudget(session);
    if (railGuard) {
      const snapshot = railGuard.state('budget');
      if (snapshot.state === 'Ready') budgets.set(session.id, snapshot.value);
      else budgets.delete(session.id);
    }""")
    source = replace(source, '    return available ? usage.compact : false;', """    if (railGuard && available) {
      const report = railGuard.state(scope);
      if (report.state === 'Ready') {
        if (usageResponse?.published !== report.published) {
          usageResponse = { ...report.value, published: report.published, time: now() };
          usage.update(usageContext, usageResponse);
        }
      } else {
        if (usageResponse) {
          usage.reset();
          usageResponse = undefined;
        }
        usage.update(usageContext, undefined);
        const hint = usage.compact.querySelector('.usage-muted');
        if (hint) hint.textContent = report.state === 'Check' ? 'Принадлежность или порядок отчёта не подтверждены.'
          : ['Unknown','Draining'].includes(report.state) ? 'Ответ не получен. Ждём сверки.' : 'Загрузка расхода…';
      }
    }
    return available ? usage.compact : false;""")
    source = replace(source, "    if (closeButton) closeButton.addEventListener('click', () => handlers.onTaskClose(session.id));",
                     """    if (closeButton && railGuard) closeButton.disabled = true;
    else if (closeButton) closeButton.addEventListener('click', () => handlers.onTaskClose(session.id));""")
    source = replace(source, '    const details = currentTaskDetails(session);\n    const step = session.routeState?.steps?.find', """    const details = currentTaskDetails(session);
    const pending = railGuard?.state('details').state;
    if (railGuard && !details && ['Unknown', 'Check', 'Draining'].includes(pending)) {
      const message = pending === 'Check' ? 'Сведения о задаче требуют сверки.' : 'Ответ не получен. Ждём сверки.';
      return card(taskHeading(task), h(doc, 'p', { role: 'status', text: message }));
    }
    const step = session.routeState?.steps?.find""")
    source = replace(source, '    const count = data.limit ?', """    if (railGuard) {
      mode.disabled = limit.disabled = save.disabled = true;
      if (blocker) blocker.disabled = true;
    }
    const count = data.limit ?""")
    source = replace(source, "    const sig = JSON.stringify([railTab, railTab === 'task'", """    const sig = JSON.stringify([railTab, railGuard?.revision(), railTab === 'task' && railGuard?.state('details').state, railTab === 'task'""")
    source = replace(source, '    threadBudgetReceived(trace, data) {', """    threadBudgetReceived(trace, data) {
      if (railGuard) return;""")
    source = replace(source, '    usageReceived(trace, data, time) {', """    usageReceived(trace, data, time) {
      if (railGuard) return;""")
    source = replace(source, '  const usage = createUsageReport(doc, {', """  const usage = createUsageReport(doc, {
    rail: railGuard,""")
    return source


def listeners(source, component, names):
    """The pinned factories create these buttons while rendering an opening."""
    start = f'export function create{component}Panel(doc, deps) {{'
    source = replace(source, start, start + """
  function listen(node, action) {
    if (deps.rail) deps.rail.listen(node, 'click', action);
    else node.addEventListener('click', action);
  }""")
    for name, count in names.items():
        source = replace(source, f"{name}.addEventListener('click', () =>", f"listen({name}, () =>", count)
    return source


def usage(source):
    source = replace(source, 'createUsageReport(doc, { openTurn })', 'createUsageReport(doc, { openTurn, rail })')
    # The dialog is outside refs.rail. Its controls belong to one specific
    # displayed report even if the associated trace and scope are unchanged.
    source = replace(source, '  function select(label, options, value, onChange) {', """  function detail(node, type, action) {
    if (!rail) return node.addEventListener(type, action);
    const instance = detailReport;
    rail.listen(node, type, action, () =>
      instance && instance === detailReport && instance === report && dialog.open && dialog.contains(node));
  }

  function select(label, options, value, onChange) {""")
    for name in ('node', 'input', 'bar', 'button', 'showMore', 'link', 'reset'):
        event = 'change' if name in ('node', 'input') else 'click'
        source = replace(source, f"{name}.addEventListener('{event}', () =>", f"detail({name}, '{event}', () =>")
    source = replace(source, "  const more = h(doc,", "  let more = h(doc,")
    source = replace(source, "  const close = h(doc,", "  let close = h(doc,")
    source = replace(source, "  close.addEventListener('click', () => dialog.close());",
                     "  if (!rail) close.addEventListener('click', () => dialog.close());")
    source = replace(source, "  more.addEventListener('click', () => {", "  function openDetails() {")
    source = replace(source, """    dialog.showModal();
  });""", """    dialog.showModal();
  }
  if (!rail) more.addEventListener('click', openDetails);

  function bindReport(response) {
    if (dialog.open) dialog.close();
    detailReport = undefined;
    controls.replaceChildren();
    content.replaceChildren();
    const nextMore = more.cloneNode(true);
    const nextClose = close.cloneNode(true);
    more.replaceWith(nextMore);
    close.replaceWith(nextClose);
    more = nextMore;
    close = nextClose;
    if (!response) return;
    rail.listen(more, 'click', openDetails);
    rail.listen(close, 'click', () => dialog.close(), () =>
      detailReport === response && dialog.open && dialog.contains(nextClose));
  }""")
    source = replace(source, '        report = response;', """        if (rail) bindReport(response);
        report = response;""")
    return replace(source, '    update(next, response) {', """    reset() {
      bindReport(undefined);
      current = report = undefined;
      dialogTitle.textContent = 'Расход';
      summary.replaceChildren();
      more.disabled = true;
    },
    update(next, response) {
      if (rail && current?.key !== next?.key) this.reset();""")


def machines(source):
    source = listeners(source, 'Machines', {'b': 1, 'head': 2, 'ask': 1, 'copy': 1, 'toggle': 1})
    return replace(source, '    signature(session, queued) {', """    reset() {
      stamps.clear();
      treeState.clear();
      fullShown.clear();
      hintOpen.clear();
    },
    signature(session, queued) {""")


def request(source):
    source = replace(source, '  function copyButton(text) {', '  function copyButton(text, publish) {')
    source = replace(source, "    b.addEventListener('click', () => onCopy(text));", """    b.addEventListener('click', () => {
      if (publish) publish(onCopy);
      else onCopy(text);
    });""")
    source = replace(source, '    const got = traces.get(key);', """    const guard = deps.rail;
    const got = guard ? guard.turns.page(req.turn) : traces.get(key);""")
    source = replace(source, "      const b = h(doc, 'button', { type: 'button', class: 'link-btn req-raw-btn', text: label });",
                     """      const b = h(doc, 'button', { type: 'button', class: 'link-btn req-raw-btn', text: label });
      if (guard && !guard.turns.available(req.turn)) {
        b.disabled = true;
        b.textContent = 'Не удалось подтвердить файл трассы';
      }""")
    source = replace(source, "        if (got && got.state === 'ok') { traces.delete(key); changed(); return; }", """        if (guard) {
          if (got?.state === 'ok') guard.turns.hide(req.turn);
          else void guard.turns.load(req.turn);
          return;
        }
        if (got && got.state === 'ok') { traces.delete(key); changed(); return; }""")
    source = replace(source, '        body.push(copyButton(text));',
                     '        body.push(copyButton(text, guard?.turns.copy(req.turn)));')
    source = replace(source, "t('req.raw_error', { why: got.why })",
                     "t('req.raw_error', { why: guard ? 'Границы строк не подтверждены' : got.why })")
    source = listeners(source, 'Request', {'b': 3, 'head': 1, 'ask': 1})
    return replace(source, '    signature(session) {', """    reset() {
      picked.clear();
      opened.clear();
      traces.clear();
      rev++;
    },
    signature(session) {""")
