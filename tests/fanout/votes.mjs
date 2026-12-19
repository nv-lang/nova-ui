// Run every currently reachable completion order against the real Review and Check.
import {reviewGate} from './admission.mjs'
import {mkdtempSync, copyFileSync, writeFileSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'

const dir = mkdtempSync(join(tmpdir(),'review-votes-'))
try {
  const checks = ['design','code','docs']
  const card = 'NV-101'
  const choices = ['yes','no','unknown','offline']
  for (const file of ['review.alula.md','check.alula.md','registry.md','journal.md']) {
    copyFileSync(new URL('./review/'+file, import.meta.url),join(dir,file))
  }
  const counts = {approved:0,partial:0,rejected:0}
  for (let mask=0; mask<64; mask++) {
    for (let order=0; order<4; order++) {
      const start = reviewGate(checks, input => {
        const steps = [{do:'feed',event:{kind:'start',request:'up-1',input},
          expect:{open:['design-1','code-1']}}]
        const active = checks.slice(0,2)
        const approved = [], rejected = []
        for (let i=0; i<3; i++) {
          const [party] = active.splice(i === 2 ? 0 : (order >> i) & 1,1)
          const vote = choices[(mask >> (2*checks.indexOf(party))) & 3]
          const event = vote === 'offline' ? {kind:'failure',code:'ConnectionLost'} : {kind:'answer',input:vote}
          steps.push({do:'feed',on:party+'-1',event:{...event,request:'inspector-1'}})
          if (vote === 'yes') approved.push(party)
          else rejected.push(party)
          if (!i) active.push(checks[2])
          const expect = {open:active.map(p => p+'-1'),data:{approved:[...approved],rejected:[...rejected]},outcome:'none'}
          if (!active.length) {
            const verdict = !approved.length ? 'rejected' : rejected.length ? 'partial' : 'approved'
            counts[verdict]++
            expect.state = verdict[0].toUpperCase()+verdict.slice(1)
            expect.data.verdict = verdict
            expect.data.card = card
            expect.outcome = 'answer:' + JSON.stringify({$record:'ReviewOutcome',fields:{approved,card,rejected,verdict}})
          }
          steps.push({do:'pump',expect})
        }
        const name = 'votes-'+mask+'-'+order
        writeFileSync(join(dir,name+'.alula.test.json'),JSON.stringify({kind:'test',machine:'Review',name,start_at:1000,steps}))
      })
      start({card,checks})
    }
  }
  assert.deepEqual(counts,{approved:4,partial:144,rejected:108})
  const run = spawnSync(process.env.ALULA_CLI,['test',dir],{encoding:'utf8',timeout:120000,maxBuffer:8<<20})
  if (run.error) throw run.error
  const report = run.stdout+run.stderr
  assert.equal(run.status,0,report.slice(0,1000))
  assert.match(report,/256 of 256 tests passed/)
  console.log(report.trim(),counts)
} finally {
  rmSync(dir,{recursive:true,force:true})
}
