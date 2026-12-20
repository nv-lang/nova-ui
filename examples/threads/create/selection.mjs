// Pure boundary between Canopus snapshot fields and the two decision tables.
// The host provides a complete, typed projection, including versions for
// catalog items. Text edits deliberately do not bump the selection version.
const present = value => typeof value === 'string' && value.length > 0
const modes = Object.freeze({
  Local:[false], LocalTree:[true], Reuse:[false,'reuse'], ReuseTree:[true,'reuse'],
  Checkout:[false,'checkout'], RemoteTree:[true,'worktree']
})

export function selection(native, trace, live) {
  const draft = live?.draft
  const valid = draft?.draft === true && draft.id === trace && present(trace) &&
    !draft.archived && present(draft.agent) && present(live.generation) && present(live.incarnation) &&
    Number.isSafeInteger(live.version) && live.version >= 0 && present(live.catalogKey) &&
    (draft.worktree === undefined || typeof draft.worktree === 'boolean')
  if (!valid || live.allowed !== true) return null
  const key = JSON.stringify([live.generation,trace,live.incarnation,live.version,live.catalogKey,
    draft.agent,draft.agentProfile,draft.daemonId,draft.route,draft.source,draft.projectId,
    draft.folder,draft.worktree,draft.environmentPath,draft.branch,draft.sourceBranch,
    draft.parent,draft.lifecycleOwner,draft.sourceThread,draft.originKind,draft.forkSequence,draft.approvals])
  const {projects,daemons,registry,checkout} = live
  const base = {key,draft,generation:live.generation,incarnation:live.incarnation}
  if (registry !== 'Known' || !Array.isArray(projects) || !Array.isArray(daemons))
    return {...base,registry:registry === 'Loading' ? 'Loading' : 'Unavailable',checkout}
  const project = projects.find(p => p.id === draft.projectId)
  const daemonId = native.environmentDaemon(project,daemons,draft.daemonId)
  const daemon = daemons.find(d => d.id === daemonId)
  const folder = project?.folders.find(f => f.path === draft.folder)
  const remote = Boolean(project && daemonId && daemonId !== 'local')
  const route = native.normalizeRoute(draft.route)
  const incompatible = native.daemonTurnProblem(daemon,draft.route)
  const available = daemon?.status === 'online' && present(daemon.registration)
  const hasSource = !project || native.hasDaemonSource(project,daemonId)
  const missing = (draft.projectId && !project) || (draft.folder && !folder) ||
    (draft.environmentPath && (!project || live.reuseAvailable !== true))
  const compatible = live.selectionAvailable === true && native.daemonAgentAllowed(daemon,draft.agent)
  // A pending registry has no identity to pin yet. Once present the resolved
  // daemon (including the implicit default) cannot change behind the user.
  const binding = JSON.stringify([project?.id,project?.incarnation,daemonId,daemon?.registration,
    folder?.path,folder?.repo,folder?.branch])
  return {...base,registry,checkout,binding,route,remote,daemonId,daemon,folder,
    daemonState:incompatible ? 'Incompatible' : available ? 'Available' : 'Unavailable',
    source:missing ? 'Missing' : hasSource ? 'Present' : remote ? 'Connect' : 'Missing',
    selection:compatible ? 'Ready' : 'Blocked'}
}

export function admission(current, initial) {
  const stale = current && (current.key !== initial.key ||
    (initial.binding !== undefined && current.binding !== initial.binding))
  return {
    eligibility:!current ? 'Denied' : stale ? 'Stale' : 'Current',
    registry:current?.registry ?? 'Unavailable',
    checkout:current?.checkout === 'Ready' ? 'Ready' : 'Working',
    daemon:current?.daemonState ?? 'Unavailable', source:current?.source ?? 'Missing',
    selection:current?.selection ?? 'Blocked'
  }
}

export function creationInput(native, choose, current, text, client) {
  const {draft:d,daemonId,daemon,folder,remote,route} = current
  const workspace = choose({
    scope:!d.projectId ? 'None' : remote ? 'Remote' : 'Local',
    folder:!d.folder ? 'Absent' : folder?.repo === false ? 'Plain' : 'Git',
    reuse:d.environmentPath ? 'Requested' : 'Missing',
    tree:d.worktree === undefined ? 'Default' : d.worktree ? 'On' : 'Off',
    route:route === 'planning' ? 'Planning' : 'Other'
  })
  if (workspace.$variant !== 'Workspace' || !Object.hasOwn(modes,workspace.name))
    throw TypeError('Invalid workspace result')
  const [worktree,environment] = modes[workspace.name]
  const input = {name:native.nameFromText(text) || native.placeholder,agent:d.agent,
    route,worktree,creation_client:client,workspace_explicit:true}
  if (d.parent) input.parent = d.parent
  if (d.agentProfile) input.agent_profile = d.agentProfile
  if (d.lifecycleOwner) input.lifecycle_owner = d.lifecycleOwner
  if (d.sourceThread && d.originKind === 'handoff') input.continuation_from = d.sourceThread
  if (d.sourceThread && d.originKind === 'fork') {
    input.fork_from = d.sourceThread
    if (d.forkSequence) input.source_seq_end = d.forkSequence
  }
  if (d.source) input.source = structuredClone(d.source)
  if (d.daemonId || daemon?.transport === 'direct' || remote || (d.parent && daemonId))
    input.daemon_id = daemonId
  if (environment) input.environment_mode = environment
  if (environment === 'reuse') input.environment_path = d.environmentPath
  if (d.approvals) input.approvals = d.approvals
  if (d.projectId) {
    input.project = d.project
    input.project_id = d.projectId
    if (d.folder) input.folder = d.folder
    if (d.branch) input.branch = d.branch
    if (d.sourceBranch) input.source_branch = d.sourceBranch
  }
  return input
}
