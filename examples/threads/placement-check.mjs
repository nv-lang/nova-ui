import {loadDecision} from './alula/index.mjs'
import placement from './placement.mjs'

const decide = loadDecision(placement)
const key = value => typeof value === 'string' && value.length > 0
const id = value => value === '' || key(value)
const fields = ['projectId','parentId','beforeId','pinned','sectionId']

// The native order command expresses an insertion before the next sibling.
// Empty strings denote root, no project, last sibling and no local section.
function record(value) {
  if (!value || !key(value.generation) || !key(value.threadId) ||
      !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      !id(value.projectId) || !id(value.parentId) || !id(value.beforeId) ||
      value.threadId === value.parentId || value.threadId === value.beforeId ||
      typeof value.pinned !== 'boolean' || !id(value.sectionId))
    throw TypeError('Incomplete placement')
  const {threadId,generation,revision} = value
  const result = {threadId,generation,revision}
  for (const name of fields) result[name] = value[name]
  return result
}

function intent(requestId, before, goal) {
  if (!key(requestId)) throw TypeError('Expected requestId')
  before = record(before)
  goal = record(goal)
  if (before.threadId !== goal.threadId || before.generation !== goal.generation ||
      before.revision !== goal.revision) throw TypeError('Placement identity mismatch')
  return {requestId,before,goal}
}

// One writer per storage key. No sender on the read path. A matching snapshot
// cannot acknowledge a command, including after a reload or lost response.
export function placementCheck(storage, storageKey) {
  if (!key(storageKey)) throw TypeError('Expected a scoped storage key')
  function pending() {
    const value = storage.getItem(storageKey)
    if (value === null) return null
    const {requestId,before,goal} = JSON.parse(value)
    return intent(requestId,before,goal)
  }
  return {
    pending,
    begin(requestId, before, goal) {
      if (pending()) throw Error('Placement already pending')
      storage.setItem(storageKey, JSON.stringify(intent(requestId,before,goal)))
    },
    inspect(observed) {
      const saved = pending()
      if (!saved) throw Error('No placement to inspect')
      const {before,goal} = saved
      const source = !observed || observed.threadId !== before.threadId || !key(observed.generation)
        ? 'Unknown' : observed.generation !== before.generation ? 'Replaced'
        : !Number.isSafeInteger(observed.revision) || observed.revision < before.revision
          ? 'Unknown' : 'Current'
      const actual = source === 'Current' ? record(observed) : null
      function match(...keys) {
        if (!actual) return 'Other'
        const old = keys.every(k => actual[k] === before[k])
        const next = keys.every(k => actual[k] === goal[k])
        return old ? (next ? 'Both' : 'Before') : (next ? 'After' : 'Other')
      }
      const facts = {source,location:match('projectId','parentId'),position:match('beforeId'),
        pin:match('pinned'),section:match('sectionId')}
      return {requestId:saved.requestId, actual, facts, ...decide.explain(facts)}
    },
    // Only the owner of the host receipt can settle the pending command.
    settle(receipt) {
      const saved = pending()
      if (!saved || receipt?.requestId !== saved.requestId ||
          receipt.generation !== saved.before.generation ||
          receipt.threadId !== saved.before.threadId ||
          !['applied','rejected','partial'].includes(receipt.status)) return false
      storage.removeItem(storageKey)
      return true
    }
  }
}
