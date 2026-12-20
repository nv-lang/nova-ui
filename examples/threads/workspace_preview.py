"""Adapt temporary copies only. The unguarded mode retains native behavior."""
from composer_preview import replace


def adapt(source):
    source = replace(source, '  const projectsUi = createProjectsUi(doc, {', """  const work = deps.workspace;
  const projectsUi = createProjectsUi(doc, {
    workspace: work,""")
    source = replace(source, '      current = { model, ui, session };', """      current = { model, ui, session };
      if (work?.sync()) {
        for (const key of diffPatches.keys()) open.delete(key);
        diffPatches.clear();
        diffReviews.clear();
        workspaceFileOpen.clear();
        renderedWorkspaceDiff = undefined;
        workspaceDiffPanel.replaceChildren();
        workspaceDiffPanel.hidden = true;
        remoteGitKey = reuseGitKey = '';
        remoteGit = reuseGit = null;
        daemonBranch.replaceChildren();
        daemonBranch.hidden = true;
        if (menuKind === 'daemon') closeMenu();
        for (const entry of nodes.values()) if (entry.item.type === 'diffs') {
          entry.sig = null;
          entry.node.replaceChildren();
        }
      }""")
    source = replace(source, '    disposeEditor() {', """    disposeEditor() {
      work?.destroy();""")
    source = diffs(source)
    return choices(source)


def diffs(source):
    source = replace(source, "    const key = 'workspace-diff:' + trace;\n    if (open.delete(key)) {",
                     """    const key = 'workspace-diff:' + trace;
    if (work && !work.allowed()) return;
    if (open.delete(key)) {
      if (work) { work.forget(key); diffPatches.delete(key); }""")
    source = replace(source, "    loadDiffPatch(trace, '', key).finally(refresh);",
                     """    if (work) loadDiffPatch(trace, '', key).then(fresh => { if (fresh) refresh(); });
    else loadDiffPatch(trace, '', key).finally(refresh);""")
    source = replace(source, 'workspaceDiffButton.hidden = !currentThread?.workspaceCwd',
                     'workspaceDiffButton.hidden = (work && !work.allowed()) || !currentThread?.workspaceCwd')
    source = replace(source, '  async function actOnDiff(trace, action) {', """  async function actOnDiff(trace, action) {
    if (work && (action || !work.allowed() || trace !== currentTrace)) return;""")
    source = replace(source, "      state.busy = false;\n      redrawDiffViews(trace);",
                     """      state.busy = false;
      if (!work || (work.allowed() && diffReviews.get(trace) === state)) redrawDiffViews(trace);""")
    source = replace(source, "      refresh.addEventListener('click', () => actOnDiff(trace));",
                     """      refresh.addEventListener('click', () => {
        if (!work || diffPatches.get(viewKey) === cached) actOnDiff(trace);
      });""")
    source = replace(source, "    if (cached.truncated && visual) nodes.push", """    if (cached.binary) {
      nodes.push(h(doc, 'p', { class: 'muted diff-patch-status', role: 'status', text: 'Двоичные данные' }));
      return nodes;
    }
    if (cached.truncated && visual) nodes.push""")
    source = replace(source, '    if (cached.patch.length === 0) {', """    if (cached.truncated && !cached.patch.length) {
      if (!visual) nodes.push(h(doc, 'p', { class: 'muted diff-patch-status', text: t('diffs.truncated') }));
      return nodes;
    }
    if (cached.patch.length === 0) {""")
    source = replace(source, "    diffPatches.set(key, loading);\n    let entry;", """    diffPatches.set(key, loading);
    if (work) {
      const value = await work.read(key, 'Patch', path, () => fetchDiff(trace, path));
      if (!value || !work.allowed() || diffPatches.get(key) !== loading || !open.has(key)
          || state !== diffReviews.get(trace) || generation !== state.generation) return false;
      const result = value.ok === false ? { state:'error', error:t('diffs.error') }
        : { state:'ok', ...value, reviewable:false, hunks:[] };
      diffPatches.set(key, { ...result, trace, path });
      return true;
    }
    let entry;""")
    source = replace(source, '  function toggleDiffPanel(entry, item, path, viewKey) {',
                     """  function toggleDiffPanel(entry, item, path, viewKey) {
    if (work && (!work.allowed() || entry.item !== item || !entry.node.isConnected)) return;
    if (work && open.has(viewKey)) { work.forget(viewKey); diffPatches.delete(viewKey); }""")
    source = replace(source, '        loadDiffPatch(trace, path, viewKey).finally(() => redrawDiffViews(trace));',
                     """        if (work) loadDiffPatch(trace, path, viewKey).then(fresh => { if (fresh) redrawDiffViews(trace); });
        else loadDiffPatch(trace, path, viewKey).finally(() => redrawDiffViews(trace));""")
    source = replace(source, "    const hasTree = Boolean(current.session?.workspaceBase) || !rs || rs.useTree !== false;",
                     """    const hasTree = (!work || work.allowed()) && (Boolean(current.session?.workspaceBase) || !rs || rs.useTree !== false);""")
    return source


def choices(source):
    source = replace(source, '    const choice = await projectsUi.pickWorkspace({ folder:',
                     """    const dialog = () => projectsUi.pickWorkspace({ folder:""")
    source = replace(source, '    if (choice) handlers.onWorkspace(s.id, s.folder, choice);',
                     """    if (work) return work.pick(dialog);
    const choice = await dialog();
    if (choice) handlers.onWorkspace(s.id, s.folder, choice);""")
    source = replace(source, "  daemonBranch.addEventListener('change', () => handlers.onDraftEnvironmentBranch(currentTrace, daemonBranch.value));",
                     """  daemonBranch.addEventListener('change', () => {
    if (work) { if (!daemonBranch.hidden && daemonBranch.selectedIndex >= 0) work.choose(daemonBranch.value); }
    else handlers.onDraftEnvironmentBranch(currentTrace, daemonBranch.value);
  });""")
    source = replace(source, "    if (key) projectsApi.daemonGit(project.id, daemon, reuse).then(result => {",
                     """    const queryGit = () => projectsApi.daemonGit(project.id, daemon, reuse);
    if (key) (work ? work.read('reuse', 'Git', reuse, queryGit) : queryGit()).then(result => {
      if (work && (!result || !work.allowed())) return;""")
    source = replace(source, "      if (key) projectsApi.daemonGit(project.id, daemon).then(result => {",
                     """      const queryGit = () => projectsApi.daemonGit(project.id, daemon);
      if (key) (work ? work.read('remote', 'Git', path, queryGit) : queryGit()).then(result => {
        if (work && (!result || !work.allowed())) return;""")
    source = replace(source, '    if (!daemonBranch.hidden) {', """    if (work) {
      if (reuse || !currentThread?.draft || !work.allowed()) daemonBranch.hidden = true;
      work.offer(daemonBranch.hidden ? null : remoteGit);
      if (daemonBranch.hidden) daemonBranch.replaceChildren();
    }
    if (!daemonBranch.hidden) {""")
    source = replace(source, "      daemonBranch.value = currentThread.sourceBranch || '';",
                     """      daemonBranch.value = currentThread.sourceBranch || '';
      if (work && !work.validRef(remoteGit, currentThread.sourceBranch)) {
        const stale = h(doc, 'option', { disabled:true, text:'Ветка недоступна. Выберите другую', value:currentThread.sourceBranch });
        daemonBranch.prepend(stale);
        daemonBranch.value = currentThread.sourceBranch;
      }""")
    source = replace(source, '    worktreeButton.disabled = hasTree || preparingTree',
                     '    worktreeButton.disabled = (work && !work.allowed()) || hasTree || preparingTree')
    return source


def project_api(source):
    source = replace(source, '    async daemonCheck(daemonId, path) {',
                     '    async daemonCheck(daemonId, path, strict = false) {')
    return replace(source, '      return r.ok ? { ok: true, path: normalizePath(r.body && r.body.path) || path } : r;',
                   """      if (strict && r.ok) {
        const verified = typeof r.body?.path === 'string' ? normalizePath(r.body.path) : '';
        return verified ? { ok:true, path:verified } : { ok:false };
      }
      return r.ok ? { ok: true, path: normalizePath(r.body && r.body.path) || path } : r;""")


def projects(source):
    source = "import {bindField} from '../assets/canopus-preview.mjs';\n" + source
    source = replace(source, "    searchInput.addEventListener('input', () => { state = { ...state, search: searchInput.value }; paint(); });",
                     """    const pathBinding = bindField(pathInput, {commit: value => go(value)});
    const filterBinding = bindField(searchInput, {
      change(search) { state = { ...state, search }; paint(); }
    });
    layer.disposeInputs = () => { pathBinding.destroy(); filterBinding.destroy(); };""")
    source = replace(source, '  const { api, onChanged, onNotice, overlayHost = doc.body } = deps;',
                     """  const { api, onChanged, onNotice, overlayHost = doc.body, workspace:work } = deps;""")
    source = replace(source, "    layers.splice(at, 1);", """    layer.disposeInputs?.();
    work?.leave(layer);
    layers.splice(at, 1);""")
    source = replace(source, "    layers.push(layer);", """    work?.connect(layer);
    layers.push(layer);""")
    source = replace(source, "if (e.target === root) layer.close();",
                     "if (e.target === root) { if (work) e.preventDefault(); layer.close(); }")
    source = replace(source, '      let r = await listFolders(normalizePath(path), { roots });',
                     """      const load = () => listFolders(normalizePath(path), { roots });
      let r = await (work ? work.directory(layer, path, load) : load());
      if (!r || (work && !work.active(layer))) return false;""")
    source = replace(source, '        const initial = await listFolders(r.last);',
                     """        const initial = await (work ? work.directory(layer, r.last, () => listFolders(r.last)) : listFolders(r.last));
        if (!initial || (work && !work.active(layer))) return false;""")
    source = replace(source, '      if (chosen !== \'\') layer.close(chosen);',
                     "      if (chosen !== '' && (!work || work.active(layer))) layer.close(chosen);")
    source = replace(source, '}).then(() => pathInput.focus());',
                     '}).then(() => { if (!work || work.active(layer)) pathInput.focus(); });')
    source = replace(source, "      const r = await api.fsGit(folder);",
                     """      const r = await (work ? work.localGit(layer, folder, () => api.fsGit(folder)) : api.fsGit(folder));
      if (!r || (work && !work.active(layer))) return layer.promise;""")
    source = replace(source, "          if (source.value !== sourceBranch) source.value = '';",
                     """          if (source.value !== sourceBranch) {
            if (!work) source.value = '';
            else {
              source.prepend(h(doc, 'option', { value:sourceBranch, disabled:true, text:'Ветка недоступна. Выберите другую' }));
              source.value = sourceBranch;
            }
          }""")
    source = replace(source, """          paint();
          save.disabled = false;""", """          paint();
          save.disabled = Boolean(work && !work.validRef(r, source.value));
          if (work) source.addEventListener('change', () => {
            save.disabled = !work.active(layer) || !work.validRef(r, source.value);
          });""")
    source = replace(source, '      const r = await listFolders(target);',
                     """      const r = await listFolders(target);
      if (work && !r) return false;""")
    source = replace(source, '        const browser = folderBrowser({ listFolders: local ? api.fsList : (folder) => api.daemonFolders(id, folder),',
                     """        const load = local ? api.fsList : (folder) => api.daemonFolders(id, folder);
        const browser = folderBrowser({ listFolders: work ? (folder) => work.directory(layer, folder, () => load(folder)) : load,""")
    source = replace(source, '      browserHost.replaceChildren(browsers.get(id).node);',
                     """      browserHost.replaceChildren(browsers.get(id).node);
      if (work) work.restore(layer, id, previous => {
        const input = browsers.get(id).input;
        if (selectedDaemonId() !== id || layer.busy || input.value || name.value || nameTouched) return;
        input.value = previous.path;
        name.value = previous.name;
        nameTouched = true;
      });""")
    source = replace(source, '      const checked = local ? await api.fsList(path) : await api.daemonCheck(id, path);',
                     """      if (work) {
        return work.submit({layer, form, id, path, name:name.value.trim() || uniqueProjectName(folderName(path) || path, names),
          progress, save, cancel, fail, release, onChanged, checking:() => local ? api.fsList(path) : api.daemonCheck(id, path, true)});
      }
      const checked = local ? await api.fsList(path) : await api.daemonCheck(id, path);""")
    return source
