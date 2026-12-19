import assert from 'node:assert/strict'
import {approvals} from './approvals.mjs'
import {nativeSession} from './native-approval.mjs'

const [directory, original = directory] = process.argv.slice(2)
if (!directory) throw new Error('Usage: node verify_native_approval.mjs CONFIG [ORIGINAL_CONFIG]')

const token = JSON.stringify([12, 7, 'Doing'])
const pending = nativeSession(original, 1).feed('drop', token)
assert.equal(pending.state, 'Waiting')
assert.equal(pending.data.pending, token)
assert.equal(pending.answer, null)
const resumed = nativeSession(directory, 1, JSON.parse(JSON.stringify(pending)))
const applied = resumed.feed('confirm')
assert.equal(applied.state, 'Applied')
assert.equal(applied.answer, token)
assert.deepEqual(applied.journal.slice(0, pending.journal.length), pending.journal)
assert.deepEqual(
  applied.journal.slice(pending.journal.length).map(line => JSON.parse(line).event.code),
  ['engine_resumed', 'event_accepted', 'machine_finished', 'snapshot_ordered']
)

function queue() {
  let id = 0
  return approvals(() => nativeSession(directory, ++id))
}

const first = queue()
const proposed = first.propose(12, 7, 'Doing')
const other = first.propose(12, 8, 'Done')
assert.equal(proposed.status, 'pending')
const second = queue()
second.restore(JSON.parse(JSON.stringify(first.snapshot())))
assert.equal(second.resolve(other.id, 'cancel').status, 'cancelled')
assert.equal(second.resolve(proposed.id, 'confirm').status, 'approved')
assert.equal(second.resolve(proposed.id, 'confirm'), null)
assert.equal(second.resolve(other.id, 'confirm'), null)
console.log('Native Move confirmation, cancellation, snapshot resume and journal verified')
