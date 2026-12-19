// Run with the directory produced by build.sh. Never write to a live stage.
import assert from 'node:assert/strict'
import {readFileSync, mkdtempSync, writeFileSync, rmSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'

const stage = resolve(process.argv[2])
const {load, start} = await import(pathToFileURL(join(stage, 'index.mjs')))
const file = join(stage, 'interaction.json')
const tree = JSON.parse(readFileSync(file, 'utf8'))
const decide = load(tree)
const expected = {
  Ready: {Drag:'Begin', Submit:'Send', Open:'Allow', Poll:'Allow', Filter:'Allow'},
  Dragging: {Cancel:'Clear', Drop:'Send', Filter:'Allow'},
  Pending: {Saved:'Commit', Conflict:'Refresh', Rejected:'Rollback', Lost:'Uncertain'}
}
const events = Object.values(expected).flatMap(row => Object.keys(row))
const unique = [...new Set(events)]
assert.equal(unique.length, 11)
const dir = mkdtempSync(join(process.env.TMPDIR, 'ui-matrix-'))
try {
  let count = 0
  for (const [phase, row] of Object.entries(expected)) {
    for (const event of unique) {
      const input = start(phase, event)
      const answer = {$variant:'Decision',name:row[event] ?? 'Ignore'}
      assert.deepEqual(decide(input), answer, phase + '/' + event)
      const test = join(dir, 'interaction.alula.test.json')
      writeFileSync(test, JSON.stringify({
        kind:'test',machine:'BoardInteraction',name:phase + event,start_at:1000,
        steps:[{do:'feed',event:{kind:'start',input},expect:{outcome:'answer:' + JSON.stringify(answer)}}]
      }))
      execFileSync(process.env.ALULA, ['run',file,test], {timeout:10000})
      count++
    }
  }
  console.log(count + ' UI decisions match Alula and JS')
} finally {
  rmSync(dir, {recursive:true,force:true})
}
