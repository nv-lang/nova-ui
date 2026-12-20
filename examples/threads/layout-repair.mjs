import {loadDecision} from './alula/index.mjs'
import repair from './repair.mjs'

const decide = loadDecision(repair)
const key = value => typeof value === 'string' && value.length > 0
const rev = value => Number.isSafeInteger(value) && value >= 0
function complete(s) {
  return key(s?.generation) && key(s.threadId) && typeof s.pinned === 'boolean' &&
    rev(s.pinRevision) && rev(s.sectionRevision) &&
    ['projectId','parentId','beforeId','sectionId','sectionBeforeId'].every(k => typeof s[k] === 'string')
}

// "after" is captured immediately after the local steps, before observing
// a remote outcome. The host keeps both snapshots bound to the same operation.
export function layoutRepair(intent, host) {
  const {requestId,before,after} = structuredClone(intent)
  if (!key(requestId) || !complete(before) || !complete(after) ||
      before.generation !== after.generation || before.threadId !== after.threadId ||
      before.projectId !== after.projectId || before.parentId !== after.parentId ||
      before.pinRevision > after.pinRevision || before.sectionRevision > after.sectionRevision ||
      after.pinned || after.sectionId !== '' || after.sectionBeforeId !== '' ||
      (!before.pinned && before.sectionId === '') ||
      (before.pinned && before.pinRevision === after.pinRevision) ||
      (before.sectionId && before.sectionRevision === after.sectionRevision))
    throw TypeError('Invalid repair opening')
  const {generation,threadId} = before
  const identity = {generation,threadId,requestId}

  function assess() {
    const view = host.observe({...identity}) ?? {}
    const {current,receipt} = view
    const scoped = current?.generation === generation && current.threadId === threadId
    const known = receipt?.requestId === requestId && receipt.generation === generation &&
      receipt.threadId === threadId
    const facts = {
      receipt: !known ? 'Unknown' : receipt.status === 'rejected' ? 'Rejected'
        : receipt.status === 'applied' ? 'Applied' : 'Unknown',
      scope: !complete(current) || (before.sectionId &&
        (!Array.isArray(view.sections) || !view.sections.includes(before.sectionId))) ? 'Unavailable'
        : scoped ? 'Current' : 'Replaced',
      pin: scoped && current.pinned === after.pinned && current.pinRevision === after.pinRevision
        ? 'Same' : 'Changed',
      section: scoped && ['sectionId','sectionRevision','sectionBeforeId','projectId','parentId','beforeId']
        .every(k => current[k] === after[k]) ? 'Same' : 'Changed',
      permit: view.allowed === true ? 'Allowed' : view.allowed === false ? 'Denied' : 'Unavailable'
    }
    return decide.explain(facts)
  }

  return {
    inspect: assess,
    restore() {
      if (assess().result.name !== 'Restore') return false
      // The host performs a conditional update of this one thread. There is no
      // remote Move, blind retry or replacement of the whole sidebar here.
      return host.compareAndRestore({...identity,expected:{...after},restore:{
        pinned:before.pinned, sectionId:before.sectionId, sectionBeforeId:before.sectionBeforeId
      }}) === true
    }
  }
}
