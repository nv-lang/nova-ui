import {loadDecision} from 'alula'
import {loadSession} from 'alula/session'
import {assertContract} from 'alula/contract'

const phases = ['Todo', 'InProgress', 'Done']
const events = ['Start', 'Complete', 'Return', 'Reopen']
const variant = (name, cases) => ({name, cases: cases.map(name => ({name}))})

export function cardController(taskTree, moveTree) {
  const decide = loadDecision(taskTree)
  const move = loadSession(moveTree)
  assertContract(decide, {
    profile: 'alula/decision/1', machine: 'Task', alula_version: '0.34', revision: 1,
    input: {fields: [{name: 'phase', type: 'Phase'}, {name: 'input_event', type: 'InputEvent'}]},
    ends: {result: 'Decision'},
    types: {variants: [variant('Phase', phases), variant('InputEvent', events),
      variant('Decision', [...phases, 'Deny'])]}
  })
  assertContract(move, {
    profile: 'alula/session/1', machine: 'Move', alula_version: '0.34', revision: 1,
    data: [{name: 'pending', type: 'str'}], ends: {result: 'str'}, initial: 'Ready',
    parties: [
      {name: 'ui', id: 'ui', kind: 'free_input',
        signals: [{name: 'drop', fields: [{name: 'card', type: 'str'}]}]},
      {name: 'reviewer', id: 'reviewer', kind: 'human',
        signals: [{name: 'confirm', fields: []}, {name: 'cancel', fields: []}]}
    ],
    states: [{name: 'Ready', kind: 'appeal'}, {name: 'Waiting', kind: 'appeal'},
      {name: 'Applied', kind: 'end'}]
  })
  return ({key, data, root}) => {
    if (!Number.isSafeInteger(data.id) || String(data.id) !== key) throw new TypeError('Wrong card')
    const board = root.parentElement.parentElement
    let source = root.parentElement
    let phase = source.dataset.lane
    if (!phases.includes(phase)) throw new TypeError('Unknown initial lane')
    let review = move.create()
    let pending = null
    const target = input_event => decide({phase, input_event}).name
    function current() {
      const lane = root.parentElement
      if (lane.parentElement !== board || !phases.includes(lane.dataset.lane))
        throw new Error('Unknown card location')
      if (lane === source && lane.dataset.lane === phase) return true
      source = lane
      phase = lane.dataset.lane
      review = move.create()
      pending = null
      return false
    }
    function request(event) {
      if (!current() || review.snapshot().state !== 'Ready') return
      const next = target(event)
      if (next === 'Deny') return
      const token = JSON.stringify([data.id, phase, event, next])
      const {snapshot} = review.transition('drop', token)
      if (snapshot.state === 'Waiting' && snapshot.data.pending === token)
        pending = {event, next, token}
    }
    function answer(event) {
      if (!current() || !pending || review.snapshot().data.pending !== pending.token) return
      const lane = board.querySelector(`:scope > [data-lane="${pending.next}"]`)
      if (event === 'confirm' && (!lane || target(pending.event) !== pending.next)) return
      const {status, snapshot} = review.transition(event)
      if (status !== 'applied') return
      if (event === 'cancel' && snapshot.state === 'Ready') pending = null
      if (event === 'confirm' && snapshot.state === 'Applied' && snapshot.answer === pending.token) {
        lane.append(root)
        source = lane
        phase = pending.next
        pending = null
        review = move.create()
      }
    }
    return {
      actions: {
        ...Object.fromEntries(events.map(event => [event, () => request(event)])),
        confirm: () => answer('confirm'), cancel: () => answer('cancel')
      },
      snapshot() {
        const {state} = review.snapshot()
        return {
          phase, ready: state === 'Ready', waiting: state === 'Waiting', target: pending?.next ?? '',
          start: target('Start') !== 'Deny', complete: target('Complete') !== 'Deny',
          back: target('Return') !== 'Deny', reopen: target('Reopen') !== 'Deny'
        }
      }
    }
  }
}
