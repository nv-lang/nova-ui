import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {copyFileSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'

const read = path => readFileSync(path, 'utf8')

// Each step boots a new Engine process with only its checkpoint and journal.
export function engine(config, dir, instance) {
  const checkpoint = join(dir, 'checkpoint.json')
  return function step(action, now, request = '', answer = '') {
    const prior = action === 'start' ? {step:0, snapshot:'', history:''} : JSON.parse(read(checkpoint))
    const cwd = mkdtempSync(join(dir, 'engine-'))
    for (const name of ['tree.json','registry.md','journal.md']) {
      copyFileSync(join(config, name), join(cwd, name))
    }
    const pins = Object.fromEntries(Array.from(read(join(config, 'pins'))
      .matchAll(/manifest (contract|artifact) (sha256:[a-f0-9]{64})/g), m => [m[1], m[2]]))
    assert.ok(pins.contract && pins.artifact)
    const inputs = {...pins, ...prior, instance, action, now, request, answer}
    for (const [name, value] of Object.entries(inputs)) writeFileSync(join(cwd, name), String(value))
    const output = execFileSync(resolve(config, 'worker'), {cwd, encoding:'utf8', timeout:10000})
    const [number, snapshot, ...rows] = output.trimEnd().split('\n')
    const result = JSON.parse(snapshot)
    assert.equal(result.step, Number(number))
    assert.ok(result.step > prior.step)
    const history = rows.filter(r => r.startsWith('J')).map(r => r.slice(1)).join('\n')
    assert.ok(history && (!prior.history || history.startsWith(prior.history + '\n')))
    const events = history.split('\n').slice(prior.history ? prior.history.split('\n').length : 0)
      .map(line => JSON.parse(line))
    if (prior.step) {
      assert.equal(events[0].event.code, 'engine_resumed')
      assert.equal(Number(events[0].event.params.snapshot_step), prior.step)
    }
    writeFileSync(checkpoint, JSON.stringify({step:result.step, snapshot, history}))
    const sent = rows.filter(r => r.startsWith('R')).map(row => {
      const space = row.indexOf(' ')
      return {id:row.slice(1, space), payload:JSON.parse(row.slice(space+1))}
    })
    return {result, sent, events}
  }
}
