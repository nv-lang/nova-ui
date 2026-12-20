"""Bind NovaUI and policies to the pinned dialog in an isolated web export."""
from pathlib import Path
from composer_preview import replace, section

HERE=Path(__file__).parent.parent/'daemons'/'native'


def adapt(source):
    # All hub I/O is omitted. This module is called only with synthetic ports.
    source=section(source,'export async function daemonRequest(', 'export function createDaemonSettings(', '')
    source="""import {daemonRows} from '../assets/daemon-rows.mjs';
import {issueToken,snapshotOf} from '../assets/daemon-policy.mjs';
"""+source
    source=replace(source,'{ refresh, mutate }','{ refresh, mutate, authority }')
    source=replace(source,"    key.value = '';", """    issuedToken = null;
    if (authority) {
      expiry.textContent = '';
      commandLabel.textContent = '';
    }
    key.value = '';""")
    source=section(source,'  async function run(action, input)', '  function editPolicy(daemon)',
                   (HERE/'lifecycle.inc.js').read_text('utf-8')+'\n')
    source=replace(source,'  function editPolicy(daemon) {',"""  function editPolicy(daemon, token) {
    const serial = generation;
    if (!allowed(token,'Policy')) return;""")
    source=replace(source,"cancel.addEventListener('click', () => { policyEditor.hidden = true; });",
                   "cancel.addEventListener('click', hideEditor);")
    source=replace(source,"""      if (pending) return;
      save.disabled = true;""","""      if (pending || !active(serial) || editing?.save !== save) return;
      if (!allowed(token,'Policy')) { hideEditor(); return; }
      save.disabled = true;""")
    source=replace(source,"""      });
      save.disabled = false;
      if (result && policyEditor.contains(save)) policyEditor.hidden = true;""","""      }, token, 'Policy');
      if (!active(serial)) return;
      save.disabled = false;
      if (result && policyEditor.contains(save)) hideEditor();""")
    source=replace(source,'    policyEditor.replaceChildren(policyForm);','''    editing = {token,save};
    policyEditor.replaceChildren(policyForm);''')
    source=replace(source,"  function render(daemons, relay) {","""  function render(daemons, relay, data = {}) {
    if (disposed || (authority && !dialog.open)) return;
    const nextSnapshot = snapshotOf({...data,daemon_details:daemons,relay});
    if (authority) {
      if (!Number.isSafeInteger(data.revision) || data.revision < 0 || data.complete !== true ||
          typeof data.generation !== 'string' || !data.generation) throw TypeError('Incomplete daemon snapshot');
      if (epoch !== null && data.generation !== epoch || data.revision < highest) return;
      epoch = data.generation;
      highest = data.revision;
    }
    snapshot = nextSnapshot;
    connected = true;
    daemons = snapshot.daemon_details;""")
    source=replace(source,"    if (next === signature) return;", """    if (!authority && next === signature) return;
    applyAccess();""")
    source=replace(source,"    list.replaceChildren(...daemons.map((daemon) => {","""    rows.update(snapshot);
  }

  function renderRow(daemon,token,wire) {
      const serial = generation;""")
    source=section(source,"      if (status === 'pending'", "        const reissue = h(doc,", """      if (token.visible.Reissue === 'Show') {
""")
    source=replace(source,"""          if (pending) return;
          if (hub) {""", """          if (pending || !active(serial) || !allowed(token,'Reissue')) return;
          if (hub) {""")
    source=replace(source,'            form.requestSubmit();',"""            reissuing = token;
            try { form.requestSubmit(); } finally { reissuing = null; }""")
    source=replace(source,'issueCredential({ id, host, port, cwd });',"issueCredential({ id, host, port, cwd },token);")
    source=section(source,"      if (status === 'online' && updateMode", "        const apply = h(doc,",
                   """      if (token.visible.Update === 'Show') {
""")
    source=section(source,"      if (daemon.transport === 'direct'", "        const policy = h(doc,",
                   """      if (token.visible.Policy === 'Show') {
""")
    source=replace(source,"if (!pending) editPolicy(daemon);","if (!pending && active(serial)) editPolicy(daemon,token);")
    source=replace(source,"if (status !== 'revoked' && updateMode !== 'hub-binary')", "if (token.visible.Revoke === 'Show')")
    for name,action in [('reissue','Reissue'),('apply','Update'),('policy','Policy'),('revoke','Revoke')]:
        source=replace(source,'        row.append('+name+');',
                       f"        wire({name},'{action}');\n        row.append({name});")
    for guard,action in [('daemon.update_confirm','Update'),('daemon.confirm','Revoke')]:
        source=replace(source,f"if (pending || !win.confirm(t('{guard}',",
                       f"if (pending || !active(serial) || !allowed(token,'{action}') || !win.confirm(t('{guard}',")
    source=replace(source,"await run('update', { id, version: target });\n          await update();",
                   """if (!active(serial)) return;
          await run('update', { id, version: target },token,'Update');
          if (active(serial)) await update();""")
    source=replace(source,"const result = await run('revoke', { id });",
                   """if (!active(serial)) return;
          const result = await run('revoke', { id },token,'Revoke');
          if (!active(serial)) return;""")
    source=section(source,'      return row;\n    }));','    if (!result || current !== generation || !dialog.open) return;',"""      return row;
  }

  async function issueCredential(input, origin = reissuing) {
    const current = generation;
    const token = origin || issueToken(snapshot,input.id);
    const action = origin ? 'Reissue' : 'Issue';
    const result = await run('issue',input,token,action);
""")
    source=replace(source,'    issuedId = result.id;',"""    if (authority && (result.id !== input.id || !allowed(token,action))) return;
    issuedToken = {token,action};
    issuedId = result.id;""")
    source=section(source,'  async function update() {',"  dialog.addEventListener('close'", """  async function update() {
    const serial = generation, ticket = ++requested;
    try {
      if (authority) await authority.reconcile();
      if (!active(serial)) return;
      const data = await refresh();
      if (!active(serial) || ticket < refreshed) return;
      refreshed = ticket;
      render(data.daemon_details ?? data.machines ?? [], data.relay, data);
    } catch {
      if (active(serial) && ticket >= refreshed) {
        refreshed = ticket;
        notice.textContent = t('daemon.failed');
        if (authority) {
          connected = false;
          rows.update({...snapshot,complete:false});
          applyAccess();
        }
      }
    }
  }

  function reset() {
    win.clearInterval(timer);
    timer = undefined;
    signature = '';
    generation += 1;
    pending = false;
    clearCredential();
    hideEditor();
    if (authority) {
      epoch = null;
      highest = -1;
      connected = false;
      signature = '';
      snapshot = {daemon_details:[]};
      rows.update(snapshot);
      form.reset();
      address.value = idInput.value = cwdInput.value = '';
      relayLine.textContent = '';
      relayLine.hidden = true;
      notice.textContent = '';
      issue.disabled = true;
    }
  }

""")
    source=section(source,"  dialog.addEventListener('close', () => {","      notice.textContent = '';\n      title.textContent", """  dialog.addEventListener('close', () => {
    if (!disposed && !dialog.open) reset();
  });
  return {
    destroy() {
      if (disposed) return;
      if (dialog.open) dialog.close();
      reset();
      disposed = true;
      rows.destroy();
      dialog.remove();
    },
    refresh:update,
    open({ add = false, onClose } = {}) {
      if (disposed || dialog.open) return;
      // A close event can still be queued if the host reopens immediately.
      if (timer !== undefined) reset();
      generation++;
      if (authority) issue.disabled = true;
""")
    return source
