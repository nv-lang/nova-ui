// Generate nested CLI tests from a two-slot queue independent of Engine state.
import {readFileSync, mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'

const {ALULA_SRC, ALULA_CLI} = process.env
assert.ok(ALULA_SRC && ALULA_CLI, 'Set ALULA_SRC and ALULA_CLI for Alula 0.34.1')
const order = ['a','b','c','d']
const id = party => party + '-1'

function scenario(mask, sequence, restart) {
  const active = order.slice(0, 2)
  const waiting = order.slice(2)
  const answered = [], lost = []
  const snapshot = () => ({
    state: active.length ? 'Lenses' : 'Done',
    open: active.map(id),
    data: {answered: [...answered], lost: [...lost], to_send: [...waiting]},
    outcome: active.length ? 'none' : 'answer:' + JSON.stringify(answered)
  })
  const steps = [{do:'feed', event:{kind:'start', request:'up-1', input:{order}}, expect:snapshot()}]
  for (let turn = 0; turn < order.length; turn++) {
    const index = active.length === 1 ? 0 : (sequence >> turn) & 1
    const pending = active.map(id)
    const [party] = active.splice(index, 1)
    const failed = (mask & (1 << order.indexOf(party))) !== 0
    const event = failed ? {kind:'failure', code:'ConnectionLost'} : {kind:'answer', input:'r'+party}
    steps.push({do:'feed', on:id(party), event:{...event, request:'agent-1'},
      also:{parent:{queue:[failed ? 'in failure' : 'in answer']}}})
    if (restart === 'queued' && turn === 1) {
      // The child finished, but the parent has not processed its reply yet.
      const queue = [...pending.map(r => 'send '+r), failed ? 'in failure' : 'in answer']
      steps.push({do:'restart',expect:{queue,open:pending}},
        {do:'dispatch',expect:{sent:[...order.slice(0,3).map(id),...pending]},
          also:Object.fromEntries(pending.map(r => [r,{sent:['agent-1']}]))})
    }
    if (failed) lost.push(party)
    else answered.push(party)
    if (waiting.length) active.push(waiting.shift())
    const entry = failed ? {code:'lens_lost', params:{party,code:'no_result'}}
      : {code:'lens_answered', params:{party,answer:'r'+party}}
    steps.push({do:'pump', expect:{...snapshot(), journal:[entry]}})
    if (restart === 'processed' && turn === 1) {
      steps.push({do:'restart', expect:{...snapshot(), queue:active.map(p => 'send '+id(p))}})
      steps.push({do:'dispatch', expect:snapshot(),
        also:Object.fromEntries(active.map(p => [id(p), {open:['agent-1'], sent:['agent-1']}]))})
    }
  }
  return {kind:'test', machine:'fan', name:[mask,sequence,restart].join('-'), start_at:1000, steps}
}

function run(dir, count) {
  const result = spawnSync(ALULA_CLI, ['test', dir], {encoding:'utf8', timeout:120000, maxBuffer:8<<20})
  if (result.error) throw result.error
  const output = result.stdout + result.stderr
  assert.equal(result.status, 0, output.slice(0,1000))
  assert.ok(output.includes(count+' of '+count+' tests passed'), output.slice(-500))
  console.log(output.trim())
}

const dir = mkdtempSync(join(tmpdir(), 'fan-matrix-'))
try {
  mkdirSync(join(dir,'libs'))
  for (const file of ['fan.alula.md','callee.alula.md','registry.md','journal.md','libs/pause.alula.md']) {
    copyFileSync(join(ALULA_SRC,'examples',file),join(dir,file))
  }
  let count = 0
  for (let mask = 0; mask < 16; mask++) {
    for (let seq = 0; seq < 8; seq++) {
      for (const restart of ['none','queued','processed']) {
        const test = scenario(mask,seq,restart)
        writeFileSync(join(dir,test.name+'.alula.test.json'), JSON.stringify(test))
        count++
      }
    }
  }
  assert.equal(count, 384)
  if (process.argv.includes('--empty')) {
    // Proposed example policy only. Never edit the upstream checkout.
    const path = join(dir,'fan.alula.md')
    const source = readFileSync(path,'utf8')
    const initial = '- Начальное состояние: ПОДГОТОВКА'
    assert.ok(source.includes(initial))
    writeFileSync(path,source.replace(initial,[
      '- Начальное состояние: ВХОД', '', '### ВХОД — развилка', '',
      '| Условие | Действия | Куда |', '|---|---|---|',
      '| длина(order) == 0 |  | КОНЕЦ |', '| иначе |  | ПОДГОТОВКА |'
    ].join('\n')))
    const test = {kind:'test', machine:'fan', name:'empty group', start_at:1000,
      steps:[{do:'feed',event:{kind:'start',request:'up-1',input:{order:[]}},
        expect:{state:'Done',outcome:'answer:[]',open:[],sent:[]}}]}
    writeFileSync(join(dir,'empty.alula.test.json'),JSON.stringify(test))
    count++
  }
  run(dir,count)
} finally {
  rmSync(dir,{recursive:true,force:true})
}
