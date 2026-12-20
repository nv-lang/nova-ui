"""Opt-in task controls in the generated copy of the view."""
from composer_preview import replace


def task_form(source):
    source = replace(source, 'JSON.stringify([session.id, task, criterion, stale, overlap, session.state])',
                     'JSON.stringify([session.id, task, criterion, stale, overlap, session.state, deps.finish?.signature()])')
    source = replace(source, "      button.addEventListener('click', () => handlers.onOwnerAction?.(session.id, action, n));",
                     """      if (deps.finish && action === 'finish_task') deps.finish.attach(button, session);
      else button.addEventListener('click', () => handlers.onOwnerAction?.(session.id, action, n));""")
    source = replace(source, '    taskReport.replaceChildren(...[', """    taskReport.replaceChildren(...[
      ...(deps.finish?.notice(doc) ?? []),""")
    source = replace(source, "  const taskNo = h(doc, 'button', { type: 'button', class: 'task-no link-btn', hidden: true });",
                     "  let taskNo = h(doc, 'button', { type: 'button', class: 'task-no link-btn', hidden: true });")
    source = replace(source, "  taskNo.addEventListener('click', () => openTaskDetails(current.session));",
                     "  if (!deps.task) taskNo.addEventListener('click', () => openTaskDetails(current.session));")
    source = replace(source, '    taskNo.hidden = !taskInfo;', """    if (deps.task) taskNo = deps.task.number(taskNo, session, openTaskDetails);
    taskNo.hidden = !taskInfo;""")
    source = replace(source, "    button.addEventListener('click', () => openTaskDetails(session));",
                     """    if (deps.task) deps.task.link(button, session, openTaskDetails);
    else button.addEventListener('click', () => openTaskDetails(session));""")
    source = replace(source, '    if (closeButton && railGuard) closeButton.disabled = true;', """    if (closeButton && deps.task) deps.task.closeButton(closeButton, session, task, status);
    else if (closeButton && railGuard) closeButton.disabled = true;""")
    source = replace(source, "    const sig = JSON.stringify([railTab, railGuard?.revision(),",
                     "    const sig = JSON.stringify([railTab, railGuard?.revision(), deps.task?.signature(),")
    source = replace(source, '  function renderTaskDraft(session, busy) {', """
  if (deps.task) deps.task.attach({ doc, t, box, projectsUi, card: taskDraftCard,
    text: taskDraftText, hint: taskDraftHint, save: taskDraftSave, start: taskDraftStart });
  function renderTaskDraft(session, busy) {
    if (deps.task) return deps.task.render(session, busy);""")
    source = replace(source, "  taskDraftText.addEventListener('input', () => {",
                     "  if (!deps.task) {\n  taskDraftText.addEventListener('input', () => {")
    source = replace(source, "  const notices = h(doc, 'div', { class: 'composer-notices' },",
                     "  }\n  const notices = h(doc, 'div', { class: 'composer-notices' },")
    return source


def task_dialog(source):
    source = replace(source, 'function confirm({ title, text, ok, cancel, destructive = true }) {',
                     'function confirm({ title, text, ok, cancel, destructive = true, signal }) {')
    return replace(source, "    okButton.addEventListener('click', () => layer.close(true));", """
    if (signal) {
      const abort = () => layer.close(false);
      if (signal.aborted) abort();
      else {
        signal.addEventListener('abort', abort, { once: true });
        layer.promise.then(() => signal.removeEventListener('abort', abort));
      }
    }
    okButton.addEventListener('click', () => layer.close(true));""")
