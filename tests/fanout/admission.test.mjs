import {test} from 'node:test'
import assert from 'node:assert/strict'
import {reviewGate} from './admission.mjs'

const required = ['design','code','docs']
const card = 'NV-101'

test('invalid input cannot open a group', () => {
  let calls = 0
  const submit = reviewGate(required, () => calls++)
  for (const checks of [null, [], ['design'], [...required,'extra'], ['design','code',''],
    ['design','code',' '], ['design','design','docs'], ['design','code','other'],
    ['design','code',false], ['design','code',,], ['design','code','docs ']]) {
    assert.throws(() => submit({card,checks}), TypeError)
  }
  assert.throws(() => submit({card:'',checks:required}), /missing card/)
  assert.throws(() => reviewGate(['a','b','a'],submit), /duplicate/)
  assert.throws(() => reviewGate(['design','code','docs '],submit), /invalid/)
  assert.equal(calls,0)
})

test('the caller cannot substitute checks or override the decision', () => {
  const policy = [...required]
  const starts = []
  const submit = reviewGate(policy, input => starts.push(input))
  policy[0] = 'other'
  assert.throws(() => submit({card,checks:policy}), /unexpected/)
  const checks = [...required].reverse()
  submit({card,checks,verdict:'approved'})
  checks.pop()
  assert.deepEqual(starts,[{card,checks:[...required].reverse()}])
})
