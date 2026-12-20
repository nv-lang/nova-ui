// Bind a UI action to one host snapshot. The host must still authorize the write.
export function actionOpening(read, decide, action, id) {
  if (typeof id !== 'string' || !id) throw TypeError('Invalid action id')
  function current() {
    const snapshot = read()
    if (!snapshot || typeof snapshot.generation !== 'string' || !snapshot.generation ||
        !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
        typeof snapshot.facts !== 'function') throw TypeError('Invalid action snapshot')
    return snapshot
  }
  const initial = current()
  const {generation, revision} = initial
  let used = false
  function verdict(snapshot, key) {
    const facts = snapshot.facts(action, key)
    if (facts === null) return 'Hide'
    const target = snapshot.generation === generation && snapshot.revision === revision ? 'Current' : 'Stale'
    return decide({action, lifecycle:facts.lifecycle, capability:facts.capability, target})
  }
  const display = verdict(initial, id)
  function allowed(related = []) {
    if (used || display !== 'Show') return false
    const snapshot = current()
    return [id,...related].every(key => verdict(snapshot,key) === 'Show')
  }
  return Object.freeze({
    display, allowed,
    invoke(fn,related = []) {
      if (!allowed(related)) return false
      used = true
      fn({id,action,generation,revision})
      return true
    }
  })
}
