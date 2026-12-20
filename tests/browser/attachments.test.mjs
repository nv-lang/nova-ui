import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bindAttachments} from '../../client/index.js'

function setup() {
  let pick, clicks = 0
  const doc = {createElement() { return new Control() }}
  class Control extends EventTarget {
    ownerDocument = doc
    dataset = {}
    setAttribute(key, value) { this[key] = value }
    after(child) { pick = child }
    remove() { this.removed = true }
    click() { clicks++ }
    emit(type, data) {
      const event = Object.assign(new Event(type, {cancelable:true}), {clipboardData:data, dataTransfer:data})
      this.dispatchEvent(event)
      return event.defaultPrevented
    }
  }
  const input = new Control(), button = new Control(), drop = new Control()
  const seen = []
  const options = {button, drop, accept:'image/png', add(files) { seen.push(files) }}
  const api = bindAttachments(input, options)
  return {input, button, drop, picker:()=>pick, clicks:()=>clicks, options, seen, api}
}

test('attach once, handle file, mixed and plain text paste, release and reattach', () => {
  const {input, button, drop, picker, options, seen, clicks, api} = setup()
  const first = picker()
  assert.equal(first.accept, 'image/png')
  assert.equal(first.multiple, true)
  assert.equal(first.tabIndex, -1)
  assert.equal(bindAttachments(input, options), api)
  assert.throws(() => bindAttachments(button, {...options, button:input}), TypeError)
  assert.throws(() => bindAttachments(input, {...options, button:drop}), TypeError)
  button.emit('click')
  assert.equal(clicks(), 1)
  first.files = [1, 2]
  first.emit('change')
  assert.equal(first.value, '')
  assert.equal(input.emit('paste', {types:['Files'], files:[3]}), true)
  assert.equal(input.emit('paste', {types:['Files','text/plain'], files:[4]}), false)
  assert.equal(input.emit('paste', {types:['text/plain']}), false)
  assert.deepEqual(seen, [[1,2], [3], [4]])
  api.destroy()
  assert.equal(first.removed, true)
  const replacement = bindAttachments(input, options)
  api.destroy()
  assert.notEqual(picker(), first)
  first.emit('change')
  input.emit('paste', {files:[5]})
  assert.equal(seen.length, 4)
  replacement.destroy()
  button.emit('click')
  assert.equal(clicks(), 1)
})

test('nested file drag has one target and never consumes an ordinary text drag', () => {
  const {drop, seen, api} = setup()
  const data = {types:['Files'], files:[1, 2]}
  assert.equal(drop.emit('dragenter', {types:['text/plain']}), false)
  assert.equal(drop.emit('drop', {types:['text/plain']}), false)
  assert.equal(drop.emit('dragenter', data), true)
  drop.emit('dragenter', data)
  drop.emit('dragleave', data)
  assert.equal(drop.dataset.drop, 'on')
  assert.equal(drop.emit('dragover', data), true)
  assert.equal(data.dropEffect, 'copy')
  assert.equal(drop.emit('drop', data), true)
  assert.equal(drop.dataset.drop, undefined)
  drop.emit('dragenter', data)
  api.destroy()
  assert.equal(drop.dataset.drop, undefined)
  assert.equal(drop.emit('drop', data), false)
  assert.deepEqual(seen, [[1, 2]])
})
