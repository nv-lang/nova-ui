/** Host-side proposal addresses and replay for the Alula Move profile. */
export function approvals(makeSession) {
  let entries = []

  function open(revision, card, event, id, saved) {
    if (!Number.isSafeInteger(revision) || revision < 0 ||
        !Number.isSafeInteger(card) || card < 0 ||
        typeof event !== 'string' || !event.length) {
      throw new TypeError('Invalid move proposal')
    }
    const machine = makeSession(...(saved === undefined ? [] : [saved]))
    const token = JSON.stringify([revision, card, event])
    if (saved === undefined && machine.feed('drop', token).state !== 'Waiting') {
      throw new Error('Move machine did not open an approval')
    }
    return {machine, token, record: {id, revision, card, event, status: 'pending'}}
  }

  function finish(entry, signal) {
    const result = entry.machine.feed(signal)
    const status = signal === 'confirm' && result.answer === entry.token
      ? 'approved'
      : signal === 'cancel' && result.state === 'Ready' && result.answer === null
        ? 'cancelled'
        : signal === 'expiry' && result.state === 'Expired' && result.answer === 'expired'
          ? 'expired'
          : null
    if (!status) throw new Error('Unexpected Move result')
    entry.record.status = status
    return {...entry.record}
  }

  return {
    propose(revision, card, event) {
      const entry = open(revision, card, event, entries.length + 1)
      entries.push(entry)
      return {...entry.record}
    },
    resolve(id, signal) {
      if (signal !== 'confirm' && signal !== 'cancel' && signal !== 'expiry') throw new TypeError('Invalid signal')
      if (!Number.isSafeInteger(id) || id < 1) return null
      const entry = entries[id - 1]
      if (!entry || entry.record.status !== 'pending') return null
      return finish(entry, signal)
    },
    snapshot() {
      const records = entries.map(({record}) => ({...record}))
      const native = {}
      for (const {record, machine} of entries) {
        const state = machine.snapshot?.()
        if (state?.nativeSnapshot) native[record.id] = state
      }
      return Object.keys(native).length ? {entries: records, native} : {entries: records}
    },
    restore(snapshot) {
      if (!Array.isArray(snapshot?.entries)) throw new TypeError('Invalid approval snapshot')
      const restored = Array.from(snapshot.entries, (record, i) => {
        if (record?.id !== i + 1) throw new TypeError('Invalid proposal ID')
        const saved = snapshot.native?.[record.id]
        const entry = open(record.revision, record.card, record.event, record.id, saved)
        if (saved !== undefined) {
          const expected = {
            pending: ['Waiting', entry.token, null],
            approved: ['Applied', entry.token, entry.token],
            cancelled: ['Ready', '', null],
            expired: ['Expired', '', 'expired']
          }[record.status]
          const actual = entry.machine.snapshot()
          if (!expected || actual.state !== expected[0] || actual.data.pending !== expected[1] ||
              actual.answer !== expected[2]) throw new TypeError('Invalid saved approval outcome')
          entry.record.status = record.status
          return entry
        }
        switch (record.status) {
          case 'pending': break
          case 'approved': finish(entry, 'confirm'); break
          case 'cancelled': finish(entry, 'cancel'); break
          case 'expired': finish(entry, 'expiry'); break
          default: throw new TypeError('Invalid approval status')
        }
        return entry
      })
      entries = restored
    }
  }
}
