/** In-memory thread tree for the test host: one writer, revisions and request replay. */

const fields = ['threadId', 'parentId', 'beforeId', 'expectedRevision', 'requestId']
const threadFields = ['id', 'parentId', 'title', 'status']
const root = null

const text = value => typeof value === 'string' && value.length > 0
const optionalText = value => value === null || text(value)
const revisionOf = value => Number.isSafeInteger(value) && value >= 0

// A closed shape: exactly the known keys and nothing else.
function hasShape(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

function preload(initial) {
  if (!hasShape(initial, ['generation', 'revision', 'threads']) ||
      !text(initial.generation) || !revisionOf(initial.revision) || !Array.isArray(initial.threads)) {
    throw new TypeError('Initial state needs a generation, a revision and a thread list')
  }
  const nodes = new Map()
  for (const thread of initial.threads) {
    if (!hasShape(thread, threadFields) || !text(thread.id) || !optionalText(thread.parentId) ||
        typeof thread.title !== 'string' || !text(thread.status) ||
        (thread.parentId !== null && !nodes.has(thread.parentId)) || nodes.has(thread.id)) {
      throw new TypeError('Invalid initial thread')
    }
    nodes.set(thread.id, {id: thread.id, parentId: thread.parentId, title: thread.title, status: thread.status})
  }
  return nodes
}

export function createStore(initial) {
  const nodes = preload(initial)
  // Sibling order per parent; null is the list of roots.
  const siblings = new Map()
  const ordered = parent => {
    if (!siblings.has(parent)) siblings.set(parent, [])
    return siblings.get(parent)
  }
  for (const node of nodes.values()) ordered(node.parentId).push(node.id)

  const {generation} = initial
  let {revision} = initial
  const replies = new Map()

  function snapshot() {
    const threads = []
    const walk = parent => {
      for (const id of ordered(parent)) {
        const {parentId, title, status} = nodes.get(id)
        threads.push({id, parentId, title, status})
        walk(id)
      }
    }
    walk(root)
    return {generation, revision, threads}
  }

  function descendants(id) {
    const found = new Set()
    const walk = parent => {
      for (const child of ordered(parent)) {
        found.add(child)
        walk(child)
      }
    }
    walk(id)
    return found
  }

  // Answers are kept whole; the caller only ever gets a clone.
  const reject = (code, message) => {
    const body = {snapshot: snapshot()}
    if (message) body.error = {code, message}
    return structuredClone({code, body})
  }
  const sameMove = (a, b) => a.threadId === b.threadId && a.parentId === b.parentId &&
    a.beforeId === b.beforeId && a.expectedRevision === b.expectedRevision

  function move(request) {
    if (!hasShape(request, fields) || !text(request.threadId) || !text(request.requestId) ||
        !optionalText(request.parentId) || !optionalText(request.beforeId) ||
        !revisionOf(request.expectedRevision)) {
      return reject(400, 'Invalid move request')
    }
    const {threadId, parentId, beforeId, expectedRevision, requestId} = request

    const replay = replies.get(requestId)
    if (replay) {
      // The same letter returns the original answer before any version check;
      // another letter under the same key is a conflict.
      return sameMove(replay.request, request)
        ? structuredClone(replay.result)
        : reject(409, 'Request id reused with another body')
    }
    const answer = (code, message) => {
      const result = reject(code, message)
      replies.set(requestId, {request: {threadId, parentId, beforeId, expectedRevision}, result})
      return structuredClone(result)
    }

    if (expectedRevision !== revision) return answer(409, 'Revision conflict')
    if (revision === Number.MAX_SAFE_INTEGER) return answer(409, 'Revision exhausted')
    if (!nodes.has(threadId)) return answer(400, 'Unknown thread')
    if (parentId !== root && !nodes.has(parentId)) return answer(400, 'Unknown parent')
    if (threadId === parentId || descendants(threadId).has(parentId)) {
      return answer(400, 'Move would make a cycle')
    }
    if (beforeId === threadId || (beforeId !== null &&
        (beforeId === parentId || nodes.get(beforeId)?.parentId !== parentId))) {
      return answer(400, 'beforeId is not another sibling under the new parent')
    }

    // The whole subtree leaves its old place and follows the thread.
    const subtree = descendants(threadId)
    const source = ordered(nodes.get(threadId).parentId)
    source.splice(source.indexOf(threadId), 1)
    const target = ordered(parentId).filter(id => !subtree.has(id))
    target.splice(beforeId === null ? target.length : target.indexOf(beforeId), 0, threadId)
    siblings.set(parentId, target)
    nodes.get(threadId).parentId = parentId
    revision += 1
    return answer(200)
  }

  function lookup(requestId) {
    const replay = replies.get(requestId)
    return replay ? reply(replay.result) : null
  }

  function lookup(requestId) {
    const replay = replies.get(requestId)
    return replay ? structuredClone(replay.result) : null
  }

  return {snapshot, move, lookup}
}
