"""Bind the question controls in an isolated, anchor-checked copy of createView."""
from pathlib import Path
from composer_preview import replace, section

HERE = Path(__file__).with_name('ask')


def adapt(source):
    source = "import {openAnswers,projectAnswer} from '../assets/canopus-preview.mjs';\n"+source
    source = section(source, '  createForm, selectOption,', '  markSent, buildAnswer,', '')
    source = replace(source, '  markSent, buildAnswer,', '  buildAnswer,')
    source = section(source, '  const askForms = new Map();', '  const expiredReplies = new Map();',
                     (HERE/'bindings.inc.js').read_text(encoding='utf-8')+'\n')
    source = replace(source, '  const expiredReplies = new Map();', '  const expiredByTrace = new Map();')
    source = replace(source, '    const key = `${trace}:${item.key}`;', """    if (!expiredByTrace.has(trace)) expiredByTrace.set(trace, new Map());
    const expiredReplies = expiredByTrace.get(trace);
    const key = item.key;""")
    source = replace(source, "    mic.addEventListener('click', () => {\n      if (voice?.active())",
                     "    mic.addEventListener('click', () => {\n      if (!mic.isConnected) return;\n      if (voice?.active())")
    # Keep the native markup. Only the accessibility probe and synthetic demo
    # explicitly delimit the option name and description for assistive tools.
    begin = source.index('  function buildAsk(')
    end = source.index('  function renderAsk(')
    body = source[begin:end]
    body = section(body, '  function buildAsk(', '    const multi = questions.length > 1;', """  function buildAsk(record) {
    const {trace, prompt: pq, address: key, questions} = record;
    const get = () => record.form.snapshot();
    const life = new AbortController();
    const currentForm = () => !life.signal.aborted && askUi?.key === key &&
      current.ui?.selected === trace && askCard.isConnected;
    function listen(el, name, handler) {
      el.addEventListener(name, event => { if (currentForm()) handler(event); }, {signal: life.signal});
    }
    let composing = false;
""")
    body = replace(body, 'isAnswered(f, questions, qi)', 'record.form.answered(qi)')
    body = section(body, '      send.disabled = f.sent', "      badge.dataset.alert = 'false';", """      const action = record.action();
      send.disabled = action !== 'Send' && action !== 'Next';
      skip.disabled = record.action('Skip') !== 'Skip';
      const blocked = action === 'Hide' || (action === 'Disabled' && !f.sent);
      for (const item of [answer, answerMic, ...panels.flatMap(p => p.inputs)])
        item.disabled = blocked;
""")
    body = section(body, '    const put = (form)', '    const stopVoice = bindAnswerMic', """    function change(method, ...args) {
      if (!currentForm()) return;
      record.input(method, ...args);
      sync();
    }
    const syncAnswer = () => change('edit', get().active, answer.value);
    listen(answer, 'compositionstart', () => { composing = true; });
    listen(answer, 'compositionend', () => { composing = false; syncAnswer(); });
    listen(answer, 'input', syncAnswer);
""")
    body = replace(body, '      put(setActive(get(), questions, qi));', "      change('visit', qi);")
    body = replace(body, 'put(selectOption(get(), questions, qi, oi))', "change('choose', qi, oi)")
    body = replace(body, "      const row = h(doc, 'label',", """      if (deps.answerLabels)
        input.setAttribute('aria-label', [name, description].filter(Boolean).join(' '));
      const row = h(doc, 'label',""")
    body = section(body, '    const deliver = (answer) => {', "    skip.addEventListener('click', doSkip);",
                   (HERE/'submit.inc.js').read_text(encoding='utf-8'))
    body = replace(body, '      if (e.isComposing) return;',
                   "      if (e.isComposing || composing || e.keyCode === 229 || !currentForm()) return;")
    body = replace(body, 'put(selectOption(f, questions, qi, digit));', "change('choose', qi, digit);")
    body = section(body, '      const moved = moveCursor(', '      focusRow(qi, oi, !q.multiSelect', """      change('move', qi, from, e.key === 'ArrowDown' ? 1 : -1);
      const oi = get().cursor[qi];
""")
    for node in ('prev','next','input','tab','skip','send'):
        body = replace(body, f"{node}.addEventListener(", f"listen({node}, ")
    body = replace(body, '      key,\n      dispose() { stopVoice(); },', """      key, trace, composing: () => composing,
      sync() {
        // Disabling the currently focused field after the host removes the
        // question would blur it before renderAsk can return focus.
        if (record.action() !== 'Hide') sync();
      },
      dispose() { life.abort(); stopVoice(); },""")
    source = source[:begin]+body+source[end:]
    source = section(source, '  function renderAsk(model, ui) {', '    askUi?.dispose();', """  function renderAsk(model, ui) {
    answers.refresh();
    const session = ui.selected ? model.sessions[ui.selected] : undefined;
    const record = session ? answers.find(session.id, Boolean(session.pending)) : null;
    const key = record?.address ?? null;
    if (key === askShown) { askUi?.sync(); return; }
""")
    source = replace(source, '    askShown = key;\n    if (!pq) {', '    askShown = key;\n    if (!record) {')
    source = section(source, '    // задача 294: форма строится', '    askCard.hidden = false;', """    buildAsk(record);
""")
    return replace(source, '    disposeEditor() {', """    answerReceipt(receipt) { return answers.receive(receipt); },
    interruptAnswer(ticket, signal) { return answers.interrupt(ticket, signal); },
    restoreAnswer(saved) {
      const ticket = saved?.ticket;
      return answers.find(ticket?.trace, ticket?.payload?.permission_turn !== undefined)?.restore(saved) ?? false;
    },
    disposeEditor() {
      stopKeys.abort();
      askUi?.dispose();
      askUi = askShown = null;
      answers.discard();
      expiredByTrace.clear();""")
