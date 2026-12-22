import {loadDecision} from 'alula'
import {loadSession} from 'alula/session'
import {assertContract} from 'alula/contract'

const phases = ['Todo', 'InProgress', 'Done']
const events = ['Start', 'Complete', 'Return', 'Reopen']
const variant = (name, cases) => ({name, cases: cases.map(name => ({name}))})

export function machines(taskTree, moveTree) {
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
  return {decide, move}
}
