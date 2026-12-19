/** Host-side proposal addresses and replay for the Alula Move profile. */
export function approvals(makeSession) {
  let entries = []

  function open(revision, card, event, id) {
    if (!Number.isSafeInteger(revision) || revision < 0 ||
        !Number.isSafeInteger(card) || card < 0 ||
        typeof event !== 'string' || !event.length) {
      throw new TypeError('Invalid move proposal')
    }
    const machine = makeSession()
    const token = JSON.stringify([revision, card, event])
    if (machine.feed('drop', token).state !== 'Waiting') {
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
      if (signal !== 'confirm' && signal !== 'cancel') throw new TypeError('Invalid signal')
      if (!Number.isSafeInteger(id) || id < 1) return null
      const entry = entries[id - 1]
      if (!entry || entry.record.status !== 'pending') return null
      return finish(entry, signal)
    },
    snapshot() {
      return {entries: entries.map(({record}) => ({...record}))}
    },
    restore(snapshot) {
      if (!Array.isArray(snapshot?.entries)) throw new TypeError('Invalid approval snapshot')
      const restored = Array.from(snapshot.entries, (record, i) => {
        if (record?.id !== i + 1) throw new TypeError('Invalid proposal ID')
        const entry = open(record.revision, record.card, record.event, record.id)
        switch (record.status) {
          case 'pending': break
          case 'approved': finish(entry, 'confirm'); break
          case 'cancelled': finish(entry, 'cancel'); break
          default: throw new TypeError('Invalid approval status')
        }
        return entry
      })
      entries = restored
    }
  }
}
