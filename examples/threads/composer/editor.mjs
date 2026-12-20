// A compiled policy set is shared across views. All mutable data (including
// the draft tracker and the signal cursors) belongs to an opened editor.
const sameKeys = (values, wanted) => values.length === wanted.length &&
  wanted.every(item => values.includes(item))

function contract(tree, name, types, result) {
  const inputs = tree.input.fields.map(field => field.name + ':' + field.type)
  const variants = new Map(tree.types.variants.map(t => [t.name, t.cases.map(c => c.name)]))
  if (tree.machine !== name || tree.ends.result !== result ||
      !sameKeys(inputs, Object.keys(types).filter(t => t !== result)
        .map(t => t.toLowerCase() + ':' + t)) ||
      !Object.entries(types).every(([type, values]) =>
        variants.has(type) && sameKeys(variants.get(type), values.split(' '))))
    throw TypeError('Incompatible editor table ' + name)
}

export function compileEditor({loadDecision, loadSession, trackDrafts}, {route, receipt, attempt}) {
  const choose = loadDecision(route)
  const action = loadDecision(receipt)
  const attempts = loadSession(attempt)
  contract(route, 'SendRoute', {
    Availability:'Open Blocked', Payload:'Present Empty', Command:'Plain Known Unknown',
    Turn:'Clear Problem', Question:'None Pending', Priority:'Normal Urgent', Lane:'Free Busy',
    History:'Ready Restoring', Route:'Stop UnknownCommand Command Ask Queue Send'
  }, 'Route')
  contract(receipt, 'DraftReceipt', {
    Receipt:'Accepted Rejected Unknown', Scope:'Current Replaced Revoked',
    Attempt:'Latest Superseded Settled', Content:'Same Changed', DraftAction:'Ignore Wait Retain Remove'
  }, 'DraftAction')
  if (attempt.machine !== 'SendAttempt' || attempt.initial !== 'Ready' ||
      !sameKeys(attempt.states.map(s => s.name), ['Ready','Waiting','Unknown','Accepted','Rejected','Revoked']) ||
      !sameKeys(attempt.parties.flatMap(p => p.signals.map(s => s.name)), ['submit','accept','reject','doubt','revoke']))
    throw TypeError('Incompatible submission machine')

  function open({read, apply, notify = () => {}}) {
    const drafts = trackDrafts()
    const active = new Map()
    let next = 0
    let disposed = false

    // These are receipts from the immediate owner of the command. An accepted
    // local delivery card can still be offline, need repair or await its ACK.
    function begin(key, draft) {
      if (disposed) throw Error('Editor is disposed')
      const run = attempts.create()
      const id = ++next
      const ticket = drafts.capture(key, draft)
      const started = run.transition('submit')
      if (started.status !== 'applied' || started.snapshot.state !== 'Waiting')
        throw TypeError('Submission machine refused the initial event')

      function inspect() { return run.snapshot().state }
      function settle(receipt) {
        const signal = {Accepted:'accept', Rejected:'reject', Unknown:'doubt'}
        if (typeof receipt !== 'string' || !Object.hasOwn(signal, receipt)) throw TypeError('Expected a handoff receipt')
        const step = run.transition(signal[receipt])
        const status = ticket.status()
        const scope = status.current ? 'Current' : status.replaced ? 'Replaced' : 'Revoked'
        const attempt = status.settled ? 'Settled' : !status.latest ? 'Superseded' : 'Latest'
        const decide = same => action({receipt,scope,attempt,content:same ? 'Same' : 'Changed'}).name
        const report = {key, id, receipt, state:step.snapshot.state, applied:false}
        // A late acknowledgement may be useful for delivery reconciliation.
        // Never read a revoked or replacement draft to classify that receipt.
        if (step.status === 'ignored' || !status.current || !status.latest || status.settled) {
          report.action = decide(false)
        } else if (step.snapshot.answer === null) {
          report.action = decide(false)
        } else {
          if (step.snapshot.answer !== receipt) throw TypeError('Inconsistent submission result')
          const commit = ticket.plan(read(key), ({part,same}) => {
            const choice = decide(same)
            if (part === 'text') report.action = choice
            return choice === 'Remove'
          })
          if (commit && active.get(key)?.handle === handle) {
            const patch = commit(read(key))
            if (patch) {
              active.delete(key)
              report.removed = patch.removed
              report.applied = patch.cleared || patch.removed > 0
              apply(key, patch, receipt)
            }
          }
        }
        notify(Object.freeze(report))
        return report
      }
      function revoke() { run.transition('revoke') }
      const handle = Object.freeze({id, key, inspect, settle})
      active.set(key, {handle,revoke})
      return handle
    }

    function discard(key) {
      active.get(key)?.revoke()
      active.delete(key)
      drafts.discard(key)
    }

    function destroy() {
      disposed = true
      for (const key of active.keys()) discard(key)
      drafts.destroy()
    }

    return Object.freeze({
      begin, discard, destroy,
      edit(key) { if (!disposed && key) drafts.edit(key) },
      owner(key) { return active.get(key)?.handle }
    })
  }
  return Object.freeze({choose, open})
}
