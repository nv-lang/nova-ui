import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL, fileURLToPath} from 'node:url'
import {after, test} from 'node:test'

// The SendAttempt machine through the public alula/session of Alula.js and the native tester of
// nova-alula. The scenarios are one file per chain; the same steps with their expectations go to
// both engines. The CLI shows neither status nor row and has its own codec.

const reference = 'alula 0.34.1'
const here = fileURLToPath(new URL('./', import.meta.url))
const source = join(here, 'attempt.alula.md')
const treeFile = join(here, 'attempt.json')
const read = file => JSON.parse(readFileSync(file, 'utf8'))

// A set but wrong path is an error; only the tests that need the variable skip without it.
const ALULA_JS = process.env.ALULA_JS
const ALULA_CLI = process.env.ALULA_CLI
const needJs = ALULA_JS ? false : 'set ALULA_JS to the Alula.js tree with src/session.mjs'
const needCli = ALULA_CLI ? false : 'set ALULA_CLI to the nova-alula 0.34.1 executable'
const {session, resume, sessionProfile} = ALULA_JS
  ? await import(pathToFileURL(join(ALULA_JS, 'src/session.mjs')).href) : {}

const signals = ['submit', 'accept', 'reject', 'doubt', 'revoke']
const ends = ['Accepted', 'Rejected', 'Revoked']
const states = ['Ready', 'Waiting', 'Unknown', ...ends]
// A signal-only machine: no data, and therefore {} in every snapshot and checkpoint.
const datum = {}
// The one answer of each end state; an appeal has none.
const answer = {Accepted: 'Accepted', Rejected: 'Rejected', Revoked: 'Revoked'}
const at = state => ({state, data: {...datum}, answer: answer[state] ?? null})

// The contract as a table: for every state and every signal the selected row and its target,
// or null when the signal is known there but selects no row. The rows are numbered as in
// attempt.alula.md. Everything else is checked against this table.
const table = {
  Ready: {submit: [1, 'Waiting'], revoke: [2, 'Revoked']},
  Waiting: {accept: [1, 'Accepted'], reject: [2, 'Rejected'], doubt: [3, 'Unknown'], revoke: [4, 'Revoked']},
  Unknown: {accept: [1, 'Accepted'], reject: [2, 'Rejected'], revoke: [3, 'Revoked']},
  Accepted: {}, Rejected: {}, Revoked: {}
}
// A signal path from Ready to each state.
const path = {
  Ready: [], Waiting: ['submit'], Unknown: ['submit', 'doubt'], Accepted: ['submit', 'accept'],
  Rejected: ['submit', 'reject'], Revoked: ['revoke']
}
const clone = value => JSON.parse(JSON.stringify(value))
const tree = read(treeFile)

const scratch = []
const scratchDir = prefix => {
  // A space in the path: the CLI is started without a shell and must take it as one argument.
  const dir = mkdtempSync(join(tmpdir(), prefix + ' run '))
  scratch.push(dir)
  return dir
}
after(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, {recursive: true, force: true})
})

function cli(args, dir = tmpdir()) {
  const result = ALULA_CLI ? spawnSync(ALULA_CLI, args, {encoding: 'utf8', timeout: 30000, cwd: dir}) : null
  if (result?.error) throw result.error
  return result
}
const native = (name, body) => test(name, {skip: needCli}, t => body(t, cli))
const javascript = (name, body) => test(name, {skip: needJs}, body)

// Sends one signal through the session after a JSON checkpoint and resume: the restored
// session must give the same answer as the first one, which must not have moved.
function throughRestart(run, name) {
  const before = run.snapshot()
  const point = JSON.parse(JSON.stringify(run.checkpoint()))
  const back = resume(tree, point)
  assert.deepEqual(back.snapshot(), before, name + ' restored snapshot')
  const result = back.transition(name)
  assert.deepEqual(run.snapshot(), before, name + ' keeps the first session')
  return result
}

javascript('the tree is one session of the public profile', () => {
  assert.equal(sessionProfile, 'alula/session/1')
  assert.equal(tree.machine, 'SendAttempt')
  assert.equal(tree.initial, 'Ready')
  assert.deepEqual(tree.data, [], 'no data')
  assert.deepEqual(tree.parties.map(p => [p.id, p.kind]), [['host', 'free_input']])
  assert.deepEqual(tree.parties[0].signals, signals.map(name => ({name})))
  const run = session(tree)
  assert.deepEqual(run.snapshot(), at('Ready'))
  const point = run.checkpoint()
  assert.deepEqual(point, {profile: 'alula/session/1', tree: point.tree, state: 'Ready', data: datum})
  // The tree is bound as canonical JSON text: sorted keys, the same content.
  assert.deepEqual(JSON.parse(point.tree), tree)
  const sorted = value => Array.isArray(value) ? value.map(sorted)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value
  assert.equal(point.tree, JSON.stringify(sorted(tree)))
})

// Walks the path from Ready to the state, checking every step against the table.
function reach(state) {
  const run = session(tree)
  for (const name of path[state]) {
    const prior = run.snapshot().state
    const [row, to] = table[prior][name]
    assert.deepEqual(run.transition(name), {status: 'applied', from: prior, row, snapshot: at(to)}, `${state} path ${name}`)
  }
  assert.equal(run.snapshot().state, state)
  return run
}

javascript('every state answers every signal as the table says, also after checkpoint and resume', () => {
  for (const state of states) {
    assert.deepEqual(reach(state).checkpoint(), {profile: 'alula/session/1', tree: reach('Ready').checkpoint().tree,
      state, data: datum}, 'checkpoint of ' + state)
    for (const name of signals) {
      const run = reach(state)
      const selected = table[state][name]
      const expected = selected
        ? {status: 'applied', from: state, row: selected[0], snapshot: at(selected[1])}
        : {status: 'ignored', from: state, row: null, snapshot: at(state)}
      const label = `${state} <- ${name}`
      assert.deepEqual(throughRestart(run, name), expected, label)
      // The same call on the first session, which the restart left in place.
      assert.deepEqual(run.transition(name), expected, label + ' again')
      assert.deepEqual(run.feed(name), expected.snapshot, label + ' feed')
    }
  }
  // A resumed end keeps its answer and ignores every known signal.
  const ended = reach('Accepted')
  const back = resume(tree, JSON.parse(JSON.stringify(ended.checkpoint())))
  for (const name of signals) assert.deepEqual(back.transition(name), {status: 'ignored', from: 'Accepted', row: null, snapshot: at('Accepted')})
})

javascript('TypeError before any change: an unknown name or a field on a fieldless signal', () => {
  const calls = [['bogus'], [], [null], [''], ['submit', ''], ['accept', null], ['revoke', 'x'], [7]]
  for (const state of states) {
    const run = reach(state)
    const before = run.snapshot()
    for (const args of calls) {
      assert.throws(() => run.transition(...args), TypeError, `${state} <- ${JSON.stringify(args)}`)
      assert.throws(() => run.feed(...args), TypeError, `${state} feed ${JSON.stringify(args)}`)
      assert.deepEqual(run.snapshot(), before, state + ' unchanged')
    }
    assert.equal(run.checkpoint().state, state)
  }
})

javascript('resume refuses a checkpoint of another profile, tree, state or data key', () => {
  const point = session(tree).checkpoint()
  const wrong = [
    {...point, profile: 'alula/session/2'},
    {...point, answer: null},
    {...point, state: 'Done'},
    {...point, data: undefined},
    {...point, data: {placeholder: 'technical'}},
    {...point, data: []},
    {...point, tree: point.tree.replace('"revision":1', '"revision":2')}
  ]
  for (const changed of wrong) assert.throws(() => resume(tree, changed), TypeError)
  // A record without the data key at all is refused the same way.
  const {data, ...withoutData} = point
  assert.throws(() => resume(tree, withoutData), TypeError, 'no data key')
  // The key order of the tree passed to resume is free; its arrays are not.
  const reorder = value => Array.isArray(value) ? [...value].reverse().map(reorder)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, item])) : value
  assert.deepEqual(resume(reorder(clone(tree)), point).snapshot(), at('Ready'))
  const swapped = clone(tree)
  ;[swapped.states[0].rows[0], swapped.states[0].rows[1]] = [swapped.states[0].rows[1], swapped.states[0].rows[0]]
  assert.throws(() => resume(swapped, point), TypeError, 'swapped rows are another tree')
})

// One scenario file: the steps are read as data, their expectations are the contract.
const scenarios = readdirSync(here).filter(file => /^attempt-.*\.alula\.test\.json$/.test(file))
  .map(file => [file, read(join(here, file))])
const isSignal = step => step.event?.kind === 'signal'
const snapshot = (expect, before) => ({state: expect.state,
  data: expect.data ?? before.data, answer: expect.outcome === undefined ? before.answer
      : expect.outcome === 'none' ? null : expect.outcome.slice('answer:'.length)})
const fresh = () => at('Ready')

// Replays a scenario through transition() against the table: the state after every step, and
// for a signal its status, row, from and returned snapshot. Throws assert.AssertionError on the first
// difference. Returns the snapshot after every step.
function replay(scenario) {
  const run = session(tree)
  assert.deepEqual(run.snapshot(), fresh(), 'start')
  let before = fresh()
  return scenario.steps.map((step, i) => {
    const label = `step ${i + 1} (${step.do})`
    if (isSignal(step)) {
      const prior = run.snapshot().state
      const result = throughRestart(run, step.event.name)
      const selected = table[prior][step.event.name]
      assert.deepEqual(result, selected
        ? {status: 'applied', from: prior, row: selected[0], snapshot: at(selected[1])}
        : {status: 'ignored', from: prior, row: null, snapshot: at(prior)}, label + ' transition')
      assert.deepEqual(run.transition(step.event.name), result, label + ' first session')
    } else {
      // Start, time and pump have no counterpart in the profile: nothing is sent.
    }
    assert.deepEqual(run.snapshot(), snapshot(step.expect, before), label + ' expected snapshot')
    before = snapshot(step.expect, before)
    return before
  })
}

javascript('every scenario file replays in JS against the table', () => {
  assert.equal(scenarios.length, 6, 'six chains')
  for (const [file, scenario] of scenarios) {
    assert.equal(scenario.machine, 'SendAttempt', file)
    assert.ok(replay(scenario).length > 0, file)
  }
})

javascript('an anti-probe that swaps one transition for another allowed one breaks the expectations', () => {
  const change = (file, step, patch) => {
    const scenario = clone(scenarios.find(([name]) => name === file)[1])
    Object.assign(scenario.steps[step - 1].expect, patch)
    return scenario
  }
  const probes = [
    ['attempt-doubt-reject.alula.test.json', 3, {state: 'Rejected', outcome: 'answer:Rejected'}],
    ['attempt-submit.alula.test.json', 2, {state: 'Unknown'}],
    ['attempt-submit.alula.test.json', 3, {state: 'Unknown'}],
    ['attempt-submit.alula.test.json', 6, {outcome: 'answer:Rejected'}],
    ['attempt-revoke-waiting.alula.test.json', 3, {state: 'Waiting', outcome: 'none'}],
    ['attempt-doubt-accept.alula.test.json', 4, {state: 'Unknown', outcome: 'none'}]
  ]
  for (const [file, step, patch] of probes) {
    const scenario = change(file, step, patch)
    // The probe is seen at its own step, not as a broken load or an earlier difference.
    assert.throws(() => replay(scenario), error => error instanceof assert.AssertionError &&
      error.message.startsWith(`step ${step} (`), `${file} step ${step} place`)
  }
  // The control repeats the written expectation and is not a difference.
  const control = change('attempt-doubt-reject.alula.test.json', 3, {state: 'Unknown'})
  assert.doesNotThrow(() => replay(control))
})

// The CLI restarts a running instance with {"do":"restart"}: the state, the data and the answer
// stay. The expectation of the inserted step is the full snapshot after the step before it.
function withRestart(scenario, after) {
  const steps = []
  let prior = fresh()
  for (const [i, step] of scenario.steps.entries()) {
    steps.push(step)
    prior = snapshot(step.expect, prior)
    if (i === after) steps.push({do: 'restart', expect: {state: prior.state, data: prior.data,
      outcome: prior.answer === null ? 'none' : 'answer:' + prior.answer}})
  }
  return {...scenario, name: 'restart', steps}
}
function nativeRun(dir, machine, scenario) {
  const file = join(dir, 'probe.alula.test.json')
  writeFileSync(file, JSON.stringify(scenario) + '\n')
  return cli(['run', machine, file], dir)
}

native('the source compiles to the committed tree byte for byte, and renders back', () => {
  const dir = scratchDir('compile')
  assert.match(cli(['version'], dir).stdout, /^alula 0\.34\.1 /)
  const compiled = join(dir, 'tree.json')
  assert.equal(cli(['compile', source, '-o', compiled], dir).status, 0)
  assert.deepEqual(readFileSync(compiled), readFileSync(treeFile))
  const rendered = join(dir, 'rendered.md')
  assert.equal(cli(['render', treeFile, '--language', 'en', '-o', rendered], dir).status, 0)
  assert.deepEqual(readFileSync(rendered), readFileSync(source))
  const again = join(dir, 'again.json')
  assert.equal(cli(['compile', rendered, '-o', again], dir).status, 0)
  assert.deepEqual(readFileSync(again), readFileSync(treeFile))
  // The existing file is not overwritten without --force.
  assert.equal(cli(['compile', source, '-o', compiled], dir).status, 2)
  for (const file of [source, treeFile]) {
    const result = cli(['check', file], dir)
    assert.equal(result.status, 0, file + ': ' + result.stderr)
    assert.match(result.stdout, /^ok\r?\n$/, file)
  }
})

native('every scenario passes the native tester from the tree and from the source', (t, run) => {
  for (const [file] of scenarios) {
    for (const machine of [treeFile, source]) {
      const result = run(['run', machine, join(here, file)])
      assert.equal(result.status, 0, `${file} on ${machine}: ${result.stdout}${result.stderr}`)
      assert.match(result.stdout, /^ok\r?\n$/, file)
    }
  }
})

native('native restart after every step, before the first and twice in a row', (t, run) => {
  const dir = scratchDir('restart')
  for (const [file, scenario] of scenarios) {
    for (let after = 1; after <= scenario.steps.length; after++) {
      const result = nativeRun(dir, treeFile, withRestart(scenario, after - 1))
      assert.equal(result.status, 0, `${file} restart after step ${after}: ${result.stdout}${result.stderr}`)
    }
    const first = {do: 'restart', expect: {state: 'Ready', data: datum, outcome: 'none'}}
    const head = {...scenario, name: 'restart', steps: [first, first, ...scenario.steps]}
    const result = nativeRun(dir, treeFile, head)
    assert.equal(result.status, 0, `${file} restart first: ${result.stdout}${result.stderr}`)
  }
})

native('native restart at the end keeps the answer, and every signal after it is ignored', (t, run) => {
  const dir = scratchDir('end')
  for (const [file, scenario] of scenarios) {
    const last = scenario.steps.at(-1).expect
    assert.ok(last.outcome.startsWith('answer:'), file + ' ends')
    const steps = [...scenario.steps, {do: 'restart', expect: last}, ...signals.map(name => ({do: 'feed',
      event: {kind: 'signal', name}, expect: last}))]
    const result = nativeRun(dir, treeFile, {...scenario, name: 'restart', steps})
    assert.equal(result.status, 0, `${file} after the end: ${result.stdout}${result.stderr}`)
  }
})

native('the same anti-probes break the native expectations at the same steps', (t, run) => {
  const dir = scratchDir('probe')
  const probes = [
    ['attempt-doubt-reject.alula.test.json', 3, {state: 'Rejected', outcome: 'answer:Rejected'}, 3],
    ['attempt-submit.alula.test.json', 2, {state: 'Unknown'}, 2],
    ['attempt-submit.alula.test.json', 3, {state: 'Unknown'}, 3],
    ['attempt-submit.alula.test.json', 6, {outcome: 'answer:Rejected'}, 6],
    ['attempt-revoke-waiting.alula.test.json', 3, {state: 'Waiting', outcome: 'none'}, 3],
    ['attempt-doubt-accept.alula.test.json', 4, {state: 'Unknown', outcome: 'none'}, 4]
  ]
  for (const [file, step, patch, seen] of probes) {
    const scenario = clone(scenarios.find(([name]) => name === file)[1])
    Object.assign(scenario.steps[step - 1].expect, patch)
    const result = nativeRun(dir, treeFile, scenario)
    assert.equal(result.status, 1, `${file} step ${step}: ${result.stdout}${result.stderr}`)
    assert.match(result.stdout, new RegExp(`- step ${seen} \\(`), file + ' step ' + step)
  }
})

native('the codec of the CLI is another boundary: these inputs never reach the machine', (t, run) => {
  const dir = scratchDir('codec')
  // Refused by the schema of the test file before any step runs.
  const refused = [
    {why: 'signal without a name', event: {kind: 'signal'}},
    {why: 'extra key in the event', event: {kind: 'signal', name: 'submit', extra: 1}},
    {why: 'unknown event kind', event: {kind: 'bogus'}},
    {why: 'number input', event: {kind: 'signal', name: 'submit', input: 7}}
  ]
  // Accepted by the codec and differing from the JS API, which throws on the same calls.
  const accepted = [
    {why: 'unknown name', event: {kind: 'signal', name: 'bogus'}, state: 'Ready'},
    {why: 'fieldless signal with an empty input', event: {kind: 'signal', name: 'submit', input: ''}, state: 'Waiting'},
    {why: 'fieldless signal with a null input', event: {kind: 'signal', name: 'submit', input: null}, state: 'Waiting'}
  ]
  for (const {why, event} of refused) {
    const scenario = {kind: 'test', machine: 'SendAttempt', name: 'codec', start_at: 1000, steps: [
      {do: 'feed', event, expect: {state: 'Ready'}}]}
    const result = nativeRun(dir, treeFile, scenario)
    assert.equal(result.status, 1, why)
    assert.match(result.stderr, /1:1: test: \$.steps\[0\]\.event/, why)
  }
  for (const {why, event, state} of accepted) {
    const scenario = {kind: 'test', machine: 'SendAttempt', name: 'codec', start_at: 1000, steps: [
      {do: 'feed', event, expect: {state}}]}
    const result = nativeRun(dir, treeFile, scenario)
    assert.equal(result.status, 0, `${why}: ${result.stdout}${result.stderr}`)
  }
})
