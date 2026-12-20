/** One pending command kept in storage until its answer is confirmed. */

const key = 'nova.threads.pending'
const codes = [200, 400, 409]
const text = value => typeof value === 'string' && value.length > 0

export const failure = reason => Object.assign(new Error(reason), {reason})

/**
 * storage: like sessionStorage; send(command, generation) and
 * lookup(requestId, generation) answer {code, body} or null for a missing
 * receipt. Only a 200, 400 or 409 whose snapshot carries the same generation
 * clears the pending command.
 */
export function recovery(storage, send, lookup) {
  let pending = null
  let busy = false

  function load() {
    const raw = storage.getItem(key)
    if (raw === null) return null
    try {
      const saved = JSON.parse(raw)
      if (saved === null || typeof saved !== 'object' || Array.isArray(saved) ||
          Object.keys(saved).length !== 2 ||
          typeof saved.command !== 'object' || saved.command === null || Array.isArray(saved.command) ||
          !text(saved.command.requestId) || !text(saved.generation)) {
        throw new TypeError('Bad record')
      }
      return saved
    } catch {
      throw failure('corrupt')
    }
  }

  function current() {
    if (pending === null) pending = load()
    return pending
  }

  function save(record) {
    const raw = JSON.stringify(record)
    JSON.parse(raw)
    storage.setItem(key, raw)
    pending = record
  }

  const clear = () => {
    storage.removeItem(key)
    pending = null
  }

  // The answer counts only when the server of this generation signed it.
  function confirm(answer, record) {
    if (answer === null || typeof answer !== 'object' || !codes.includes(answer.code) ||
        answer.body?.snapshot?.generation !== record.generation) {
      throw failure('unconfirmed')
    }
    clear()
    return answer
  }

  function guard() {
    if (busy) throw failure('busy')
    busy = true
    return done => {
      busy = false
      done()
    }
  }

  return {
    pending() {
      return current() === null ? null : structuredClone(pending)
    },

    async start(command, generation) {
      const release = guard()
      try {
        if (!text(command?.requestId) || !text(generation)) throw new TypeError('A command needs a requestId and a generation')
        // Written first: a reload before the answer finds it through retry().
        save({command, generation})
        return confirm(await send(structuredClone(command), generation), pending)
      } finally {
        release(() => {})
      }
    },

    async retry() {
      const release = guard()
      try {
        const record = current()
        if (record === null) throw failure('empty')
        const found = await lookup(record.command.requestId, record.generation)
        const answer = found === null
          ? await send(structuredClone(record.command), record.generation)
          : found
        return confirm(answer, record)
      } finally {
        release(() => {})
      }
    }
  }
}
