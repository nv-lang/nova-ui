// Per-host ownership of draft revisions. No transport, storage or automatic retries.
function identifier(value) {
  if (typeof value !== 'string' || !value.length) throw new TypeError('Expected a draft or attachment ID')
  return value
}

function inspect({text, files = []}, versionOf) {
  if (typeof text !== 'string' || !Array.isArray(files)) throw new TypeError('Expected text and files')
  const versions = new Map()
  for (const file of files) {
    const id = identifier(file?.id)
    if (versions.has(id)) throw new TypeError('Duplicate attachment ID')
    const version = versionOf(file)
    if (version == null) throw new TypeError('Missing attachment version')
    versions.set(id, version)
  }
  return {text, files: files.slice(), versions}
}

// Call edit on every user change, even if the resulting text is equal to a
// previous draft. Switching views alone must not increment the revision.
export function trackDrafts({versionOf = item => item} = {}) {
  if (typeof versionOf !== 'function') throw new TypeError('Expected versionOf')
  const entries = new Map()
  function entry(key) {
    identifier(key)
    if (!entries.has(key)) entries.set(key, {revision: Symbol(), owner: null})
    return entries.get(key)
  }

  function edit(key) {
    entry(key).revision = Symbol()
  }

  function discard(key) {
    const previous = entries.get(identifier(key))
    if (previous) previous.owner?.clear()
    return entries.delete(key)
  }

  function capture(key, draft) {
    let sent = inspect(draft, versionOf)
    const state = entry(key)
    state.owner?.clear()
    const revision = state.revision
    let settled = false
    const owner = {clear() { sent = null }}
    state.owner = owner

    function status() {
      const current = entries.get(key)
      return {current: current === state, replaced: !!current && current !== state,
        latest: state.owner === owner, settled}
    }

    function active() {
      return entries.get(key) === state && state.owner === owner && !settled && sent !== null
    }

    // Ask the supplied policy once per part. A plan never carries draft contents
    // to another scope and can only consume the attempt it observed.
    function plan(draft, remove) {
      if (!active()) return null
      const source = sent
      const now = inspect(draft, versionOf)
      const stamp = state.revision
      const ask = (part, id, same) => {
        const result = remove({part, id, same})
        if (typeof result !== 'boolean') throw new TypeError('Expected a boolean removal decision')
        return result
      }
      const clearText = ask('text', null, stamp === revision && source.text === now.text)
      const selected = new Map()
      for (const [id, version] of source.versions) {
        if (!now.versions.has(id)) continue
        const actual = now.versions.get(id)
        if (ask('file', id, Object.is(actual, version))) selected.set(id, actual)
      }

      // Repeat the ownership and version checks at commit, including edits made
      // after policy evaluation. Changes to one part leave other parts independent.
      return function commit(draft) {
        if (!active()) return null
        const live = inspect(draft, versionOf)
        if (!active()) return null
        settled = true
        owner.clear()
        const clear = clearText && state.revision === stamp && live.text === now.text
        const files = live.files.filter(file => !selected.has(file.id) ||
          !Object.is(selected.get(file.id), live.versions.get(file.id)))
        if (clear) state.revision = Symbol()
        return {text: clear ? '' : live.text, files, cleared: clear, removed: live.files.length - files.length}
      }
    }

    return Object.freeze({status, plan})
  }

  function destroy() {
    for (const key of entries.keys()) discard(key)
  }
  return {edit, discard, capture, destroy}
}
