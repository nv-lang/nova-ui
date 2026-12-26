import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL, fileURLToPath} from 'node:url'
import {after, test} from 'node:test'

// The DeliveryCard machine through the public alula/session of Alula.js (loadSession) and the
// native tester of nova-alula. The scenario files are generated from the contract table into a
// temporary folder: the same steps with their expectations go to both engines. The CLI shows
// neither status nor row: those two are checked in JS only.

const here = fileURLToPath(new URL('./', import.meta.url))
const source = join(here, 'card.alula.md')
const treeFile = join(here, 'card.json')
const read = file => JSON.parse(readFileSync(file, 'utf8'))

// A set but wrong path is an error; only the tests that need the variable skip without it.
const ALULA_JS = process.env.ALULA_JS
const ALULA_CLI = process.env.ALULA_CLI
const needJs = ALULA_JS ? false : 'set ALULA_JS to the Alula.js tree with src/session.mjs'
const needCli = ALULA_CLI ? false : 'set ALULA_CLI to the nova-alula 0.34.1 executable'
const {loadSession, sessionProfile} = ALULA_JS ? await import(pathToFileURL(join(ALULA_JS, 'src/session.mjs')).href)
  .catch(error => { throw new Error(`ALULA_JS=${ALULA_JS} does not provide src/session.mjs`, {cause: error}) }) : {}

const signals = ['upload', 'send', 'missing', 'forget', 'revoke', 'uploaded', 'fail', 'doubt', 'absent',
  'accept', 'reject', 'retry']
const ends = ['Accepted', 'Rejected', 'Forgotten', 'Revoked']
const states = ['Stored', 'Uploading', 'CheckingFile', 'Sending', 'Unknown', 'Paused', 'Missing', ...ends]
// A signal-only machine: no data, and therefore {} in every snapshot and checkpoint.
const datum = {}
// The one answer of each end state; an appeal has none.
const answer = Object.fromEntries(ends.map(name => [name, name]))
const at = state => ({state, data: {...datum}, answer: answer[state] ?? null})

// The contract as a table: for every state and every signal the selected row and its target,
// or null when the signal is known there but selects no row. The rows are numbered as in
// card.alula.md. Everything else is checked against this table.
const rows = {
  Stored: {upload: 'Uploading', send: 'Sending', missing: 'Missing', forget: 'Forgotten', revoke: 'Revoked'},
  Uploading: {uploaded: 'Stored', fail: 'Paused', doubt: 'CheckingFile', forget: 'Forgotten', revoke: 'Revoked'},
  CheckingFile: {uploaded: 'Stored', absent: 'Paused', forget: 'Forgotten', revoke: 'Revoked'},
  Sending: {accept: 'Accepted', reject: 'Rejected', doubt: 'Unknown', forget: 'Forgotten', revoke: 'Revoked'},
  Unknown: {accept: 'Accepted', reject: 'Rejected', absent: 'Paused', forget: 'Forgotten', revoke: 'Revoked'},
  Paused: {retry: 'Stored', forget: 'Forgotten', revoke: 'Revoked'},
  Missing: {forget: 'Forgotten', revoke: 'Revoked'},
  Accepted: {}, Rejected: {}, Forgotten: {}, Revoked: {}
}
// One signal path from Stored to each state; the other ways to the same state are in ways.
const path = {
  Stored: [], Uploading: ['upload'], CheckingFile: ['upload', 'doubt'], Sending: ['send'],
  Unknown: ['send', 'doubt'], Paused: ['upload', 'fail'], Missing: ['missing'],
  Accepted: ['send', 'accept'], Rejected: ['send', 'reject'], Forgotten: ['forget'], Revoked: ['revoke']
}
const ways = {
  Stored: [[], ['upload', 'uploaded'], ['upload', 'doubt', 'uploaded'], ['upload', 'fail', 'retry'], ['upload', 'doubt', 'absent', 'retry']],
  Paused: [['upload', 'fail'], ['upload', 'doubt', 'absent'], ['send', 'doubt', 'absent']],
  Forgotten: states.filter(state => rows[state].forget).map(state => [...path[state], 'forget']),
  Revoked: states.filter(state => rows[state].revoke).map(state => [...path[state], 'revoke'])
}
const clone = value => JSON.parse(JSON.stringify(value))
const tree = read(treeFile)
// The expected result of transition() in a state for a signal.
const outcome = (state, name) => rows[state][name]
  ? {status: 'applied', from: state, row: 1 + Object.keys(rows[state]).indexOf(name), snapshot: at(rows[state][name])}
  : {status: 'ignored', from: state, row: null, snapshot: at(state)}
// The canonical tree text of a model binds its checkpoints.
const point = (state, model = loaded) => ({profile: sessionProfile,
  tree: model.create().checkpoint().tree, state, data: {...datum}})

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
  if (!ALULA_CLI) throw new Error('ALULA_CLI is not set')
  const result = spawnSync(ALULA_CLI, args, {encoding: 'utf8', timeout: 30000, cwd: dir})
  if (result.error) throw new Error(`ALULA_CLI=${ALULA_CLI}: ${result.error.message}`, {cause: result.error})
  return result
}
// The report of alula test -v, read without assumptions about the newline or the path separator.
const suffix = '.alula.test.json'
// One passed line "ok <path>": the scenario name when the path really ends with the suffix, else null.
const okName = line => {
  const file = line.startsWith('ok ') ? line.slice(3).split(/[\\/]/).at(-1) : ''
  return file.endsWith(suffix) ? file.slice(0, -suffix.length) : null
}
// The summary "N of M tests passed": [passed, total], else null.
const tally = line => /^(\d+) of (\d+) tests passed$/.exec(line)?.slice(1).map(Number) ?? null
const lines = text => text.split(/\r?\n/).filter(line => line.trim() !== '')
const report = text => {
  const rows = lines(text)
  return {names: rows.map(okName).filter(name => name !== null), total: tally(rows.at(-1))}
}

const native = (name, body) => test(name, {skip: needCli}, t => body(t, cli))
const javascript = (name, body) => test(name, {skip: needJs}, body)

// Sends one signal through the session after a JSON checkpoint and resume: the restored
// session must give the same answer as the first one, which must not have moved.
function throughRestart(model, run, name) {
  const before = run.snapshot()
  const back = model.resume(JSON.parse(JSON.stringify(run.checkpoint())))
  assert.deepEqual(back.snapshot(), before, name + ' restored snapshot')
  const result = back.transition(name)
  assert.deepEqual(run.snapshot(), before, name + ' keeps the first session')
  return result
}
const loaded = ALULA_JS ? loadSession(tree) : null

// Walks the path from Stored to the state on a fresh instance, checking every step against the table.
function reach(model, state, names = path[state]) {
  const run = model.create()
  assert.deepEqual(run.snapshot(), at('Stored'))
  let prior = 'Stored'
  for (const name of names) {
    assert.deepEqual(run.transition(name), outcome(prior, name), `${state} path ${name}`)
    prior = rows[prior][name]
  }
  assert.equal(run.snapshot().state, state)
  return run
}

javascript('the tree is one session of the public profile', () => {
  assert.equal(sessionProfile, 'alula/session/1')
  assert.equal(tree.machine, 'DeliveryCard')
  assert.equal(tree.initial, 'Stored')
  assert.deepEqual(tree.data, [], 'no data')
  assert.deepEqual(tree.parties.map(p => [p.id, p.kind]), [['host', 'free_input']])
  assert.deepEqual(tree.parties[0].signals, signals.map(name => ({name})))
  // Every appeal ends with forget and revoke; the ends have no rows.
  for (const item of tree.states) {
    const selected = Object.keys(rows[item.name])
    assert.deepEqual((item.rows ?? []).map(row => [row.event.name, row.n, row.to]),
      selected.map((name, i) => [name, i + 1, rows[item.name][name]]), item.name + ' rows')
    if (!ends.includes(item.name)) assert.deepEqual(selected.slice(-2), ['forget', 'revoke'], item.name)
  }
  assert.deepEqual(tree.ends.rows.map(row => [row.state, row.answer.value.value]), ends.map(name => [name, name]))
  const treeText = loaded.create().checkpoint().tree
  assert.deepEqual(JSON.parse(treeText), tree)
  // The tree is bound as canonical JSON text: sorted keys, the same content.
  const sorted = value => Array.isArray(value) ? value.map(sorted)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value
  assert.equal(treeText, JSON.stringify(sorted(tree)))
})

// The matrix against the table for any tree: also the detector of a changed tree.
function audit(model) {
  for (const state of states) {
    for (const name of signals) {
      const run = reach(model, state)
      assert.deepEqual(throughRestart(model, run, name), outcome(state, name), `${state} <- ${name}`)
    }
  }
}

javascript('every state answers every signal as the table says, also after checkpoint and resume', () => {
  audit(loaded)
  // The same calls on the first session; the control is the repeat: the second identical
  // signal is answered from the state the first one has selected.
  for (const state of states) {
    assert.deepEqual(reach(loaded, state).checkpoint(), point(state), 'checkpoint of ' + state)
    for (const name of signals) {
      const run = reach(loaded, state)
      assert.deepEqual(run.feed(name), outcome(state, name).snapshot, `${state} <- ${name} feed`)
      const back = reach(loaded, state)
      assert.deepEqual(back.transition(name), outcome(state, name), `${state} <- ${name} first`)
      assert.deepEqual(back.transition(name), outcome(rows[state][name] ?? state, name), `${state} <- ${name} repeat`)
    }
  }
  // A resumed end keeps its answer and ignores every known signal.
  for (const name of ends) {
    const back = loaded.resume(clone(reach(loaded, name).checkpoint()))
    for (const signal of signals) assert.deepEqual(back.transition(signal), outcome(name, signal))
  }
  // Unknown never sends by itself; Paused does not send on retry; Missing only forgets or revokes.
  for (const name of ['send', 'retry']) assert.equal(outcome('Unknown', name).status, 'ignored')
  assert.equal(outcome('Paused', 'retry').snapshot.answer, null)
  for (const name of signals.filter(name => !['forget', 'revoke'].includes(name))) {
    assert.equal(outcome('Missing', name).status, 'ignored', 'Missing <- ' + name)
  }
})

javascript('TypeError before any change: an unknown name or a field on a fieldless signal', () => {
  const calls = [['bogus'], [], [null], [''], ['send', ''], ['accept', null], ['revoke', 'x'], [7]]
  for (const state of states) {
    const run = reach(loaded, state)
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
  const first = point('Stored')
  const wrong = [
    {...first, profile: 'alula/session/2'},
    {...first, answer: null},
    {...first, state: 'Done'},
    {...first, data: undefined},
    {...first, data: {placeholder: 'technical'}},
    {...first, data: []},
    {...first, tree: first.tree.replace('"revision":1', '"revision":2')}
  ]
  for (const changed of wrong) assert.throws(() => loaded.resume(changed), TypeError)
  // A record without the data key at all is refused the same way.
  const {data, ...withoutData} = first
  assert.throws(() => loaded.resume(withoutData), TypeError, 'no data key')
  // The key order of the tree passed to loadSession is free; its arrays are not.
  const reorder = value => Array.isArray(value) ? [...value].reverse().map(reorder)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, item])) : value
  assert.deepEqual(loadSession(reorder(clone(tree))).resume(first).snapshot(), at('Stored'))
  const swapped = clone(tree)
  ;[swapped.states[3].rows[0], swapped.states[3].rows[1]] = [swapped.states[3].rows[1], swapped.states[3].rows[0]]
  assert.throws(() => loadSession(swapped).resume(first), TypeError, 'swapped rows are another tree')
})

javascript('create and two resumes of one JSON-roundtripped checkpoint agree and leave each other apart', () => {
  for (const state of states) {
    const saved = JSON.parse(JSON.stringify(reach(loaded, state).checkpoint()))
    for (const name of signals) {
      // The original and two independent resumes of one record answer the same.
      const one = loaded.resume(saved)
      const model = reach(loaded, state)
      const two = loaded.resume(JSON.parse(JSON.stringify(saved)))
      assert.deepEqual([model.snapshot(), one.snapshot(), two.snapshot()], [at(state), at(state), at(state)])
      assert.deepEqual([one.transition(name), two.transition(name), model.transition(name)],
        [outcome(state, name), outcome(state, name), outcome(state, name)], `${state} <- ${name}`)
      // Each moved by itself: the moved ones are at the target, the others are still at the state.
      assert.deepEqual([one.checkpoint(), two.checkpoint()], [point(rows[state][name] ?? state), point(rows[state][name] ?? state)])
    }
    // The saved record is not changed by the sessions that were opened from it.
    assert.deepEqual(saved, point(state))
  }
})

javascript('two instances of different attempts alternate without influence', () => {
  const one = loaded.create()
  const two = loaded.create()
  const steps = [
    [one, 'upload', 'Uploading', 'Stored'], [two, 'send', 'Sending', 'Uploading'],
    [one, 'fail', 'Paused', 'Sending'], [two, 'doubt', 'Unknown', 'Paused'],
    [one, 'forget', 'Forgotten', 'Unknown'], [two, 'absent', 'Paused', 'Forgotten'],
    [two, 'retry', 'Stored', 'Forgotten'], [two, 'missing', 'Missing', 'Forgotten'],
    [two, 'revoke', 'Revoked', 'Forgotten']
  ]
  const seen = [one, two]
  let expected = ['Stored', 'Stored']
  for (const [run, name, moves, stays] of steps) {
    const prior = seen.indexOf(run)
    assert.deepEqual(run.transition(name), outcome(expected[prior], name))
    expected[prior] = moves
    assert.equal(seen[1 - prior].snapshot().state, stays, 'the other attempt stays')
  }
  // Each checkpoint equals the one of a single uninterrupted path to the same state.
  assert.deepEqual([one, two].map(run => run.checkpoint()), [point('Forgotten'), point('Revoked')])
  // Two instances on the same path are separate as well: one moves, the other does not.
  const same = [loaded.create(), loaded.create()]
  assert.deepEqual(same[0].transition('send'), outcome('Stored', 'send'))
  assert.deepEqual(same[1].checkpoint(), point('Stored'))
  assert.deepEqual(same[1].transition('send'), outcome('Stored', 'send'))
  assert.deepEqual(same[1].checkpoint(), same[0].checkpoint())
})

javascript('a lost acknowledgement is repeated from the checkpoint with the same result', () => {
  for (const state of states) {
    for (const name of signals) {
      // The host committed the checkpoint before the signal and lost the result of the call.
      const saved = clone(reach(loaded, state).checkpoint())
      reach(loaded, state).transition(name)
      const again = loaded.resume(saved)
      assert.deepEqual(again.snapshot(), at(state), `${state} <- ${name} restored before`)
      assert.deepEqual(again.transition(name), outcome(state, name), `${state} <- ${name} again`)
      // The second delivery of a signal that was in fact applied is the table's own repeat.
      assert.deepEqual(again.transition(name), outcome(rows[state][name] ?? state, name), 'twice')
    }
  }
})

javascript('the same state reached by different ways is the same checkpoint and behaves the same', () => {
  for (const [state, ways_] of Object.entries(ways)) {
    assert.ok(ways_.length > 1, state)
    for (const names of ways_) {
      for (const name of signals) {
        const run = reach(loadSession(tree), state, names)
        assert.equal(run.snapshot().state, state, `${state}: ${ways_.length} ways`)
        assert.deepEqual(run.checkpoint(), point(state), state + ' checkpoint')
        assert.deepEqual(run.transition(name), outcome(state, name), `${state} <- ${name}`)
      }
    }
  }
})

javascript('the tree with a row that lets Unknown send without a check differs from the table', () => {
  const mutant = clone(tree)
  const unknown = mutant.states.find(item => item.name === 'Unknown')
  unknown.rows.splice(3, 0, {n: 4, event: {kind: 'signal', name: 'send'}, to: 'Sending'})
  unknown.rows.forEach((row, i) => { row.n = i + 1 })
  assert.throws(() => audit(loadSession(mutant)),
    error => error instanceof assert.AssertionError && error.message.startsWith('Unknown <- send'), 'detector')
})

// One scenario file: the steps are read as data, their expectations are the contract.
const isSignal = step => step.event?.kind === 'signal'
// The CLI shows state and outcome none | answer:X; JS shows state, data and answer.
const shown = snapshot => snapshot.answer === null ? {state: snapshot.state, outcome: 'none'}
  : {state: snapshot.state, outcome: 'answer:' + snapshot.answer}
const feed = (name, snapshot) => ({do: 'feed', event: {kind: 'signal', name}, expect: shown(snapshot)})
// The scenario of a state and a signal: the way to the state, a restart right before the signal,
// then the signal. The restart expects the whole snapshot after the step before it.
function scenario(state, name) {
  const steps = [{do: 'feed', event: {kind: 'start'}, expect: shown(at('Stored'))}]
  let prior = 'Stored'
  for (const step of path[state]) {
    steps.push(feed(step, at(rows[prior][step])))
    prior = rows[prior][step]
  }
  steps.push({do: 'restart', expect: shown(at(state))}, feed(name, at(rows[state][name] ?? state)))
  return {kind: 'test', machine: 'DeliveryCard', name: `${state}-${name}`, start_at: 1000, steps}
}

// Replays a scenario through transition() against the table: the state and the answer after every
// step, and for a signal its status, row, from and returned snapshot. A restart is a JSON
// checkpoint and resume. Throws assert.AssertionError on the first difference.
function replay(model, test_) {
  let run = model.create()
  let before = at('Stored')
  assert.deepEqual(run.snapshot(), before, 'step 1')
  for (const [i, step] of test_.steps.entries()) {
    const label = `step ${i + 1} (${step.do})`
    if (step.do === 'restart') run = model.resume(JSON.parse(JSON.stringify(run.checkpoint())))
    else if (isSignal(step)) {
      const state = run.snapshot().state
      assert.deepEqual(throughRestart(model, run, step.event.name), outcome(state, step.event.name), label)
      assert.deepEqual(run.transition(step.event.name), outcome(state, step.event.name), label)
    }
    // Start has no counterpart in the profile: nothing is sent.
    const {state, outcome: result} = step.expect
    before = {...at(state), answer: result === 'none' ? null : result.slice('answer:'.length)}
    assert.deepEqual(shown(run.snapshot()), step.expect, label)
    assert.deepEqual(run.snapshot(), before, label + ' answer')
  }
  return run.snapshot()
}

const set = states.flatMap(state => signals.map(name => scenario(state, name)))

javascript('every generated scenario replays in JS against the table', () => {
  assert.equal(set.length, states.length * signals.length)
  for (const test_ of set) {
    const [state, name] = [test_.steps.at(-2).expect.state, test_.steps.at(-1).event.name]
    assert.deepEqual(replay(loaded, test_), at(rows[state][name] ?? state), test_.name)
    // Without the restart the same steps give the same end.
    assert.deepEqual(replay(loaded, {...test_, steps: test_.steps.filter(step => step.do !== 'restart')})
      .state, rows[state][name] ?? state, test_.name + ' no restart')
  }
})

javascript('a swapped expected answer in a copy is seen at its own step in JS', () => {
  const probes = [
    ['Unknown-accept', 'answer:Rejected'], ['Sending-reject', 'answer:Accepted'], ['Missing-forget', 'answer:Revoked'],
    ['Stored-forget', 'none'], ['Paused-retry', 'answer:Forgotten'], ['Uploading-fail', 'answer:Paused']
  ]
  for (const [name, result] of probes) {
    const test_ = clone(set.find(item => item.name === name))
    test_.steps.at(-1).expect.outcome = result
    // The probe is seen at the last step, not as a broken load or an earlier difference.
    assert.throws(() => replay(loaded, test_),
      error => error instanceof assert.AssertionError && error.message.startsWith(`step ${test_.steps.length} (`), name)
  }
  // The control repeats the written expectation and is not a difference.
  for (const name of ['Unknown-accept', 'Stored-forget']) {
    const test_ = clone(set.find(item => item.name === name))
    const {outcome} = test_.steps.at(-1).expect
    test_.steps.at(-1).expect.outcome = outcome
    assert.doesNotThrow(() => replay(loaded, test_))
  }
})

function nativeFolder(prefix) {
  const dir = scratchDir(prefix)
  writeFileSync(join(dir, 'card.alula.json'), readFileSync(treeFile))
  set.forEach(test_ => writeFileSync(join(dir, `${test_.name}.alula.test.json`), JSON.stringify(test_) + '\n'))
  return dir
}
const nativeRun = (dir, test_) => {
  const file = join(dir, 'probe.alula.test.json')
  writeFileSync(join(dir, 'card.alula.json'), readFileSync(treeFile))
  writeFileSync(file, JSON.stringify(test_) + '\n')
  return cli(['run', join(dir, 'card.alula.json'), file], dir)
}

test('the report parser takes POSIX and Windows paths, CRLF, and refuses a false suffix', () => {
  assert.deepEqual(report('ok a/Stored-send.alula.test.json\r\nok b\\Missing-forget.alula.test.json\r\n132 of 132 tests passed\r\n'),
    {names: ['Stored-send', 'Missing-forget'], total: [132, 132]})
  assert.deepEqual(report('ok ./Sending-reject.alula.test.json\n131 of 132 tests passed'),
    {names: ['Sending-reject'], total: [131, 132]})
  assert.deepEqual(report('ok a/Revoked-retry.alula.test.json.bak\nnot ok x.alula.test.json\n ok a/Paused-retry.alula.test.json\n'),
    {names: [], total: null})
  assert.equal(okName('ok C:\\dir\\x\\Uploading-fail.alula.test.jsonx'), null)
})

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
  for (const file of [source, treeFile]) {
    const result = cli(['check', file], dir)
    assert.equal(result.status, 0, file + ': ' + result.stderr)
    assert.match(result.stdout, /^ok\r?\n$/, file)
  }
  // UTF-8 text, LF only, one newline at the end.
  for (const file of [source, treeFile, fileURLToPath(import.meta.url)]) {
    const bytes = readFileSync(file)
    assert.equal(new TextDecoder('utf-8', {fatal: true}).decode(bytes), bytes.toString('utf8'), file)
    assert.ok(!bytes.includes(13) && bytes.at(-1) === 10 && bytes.at(-2) !== 10, file)
  }
})

native('one alula test runs every scenario: each state and signal with a restart right before it', () => {
  const dir = nativeFolder('matrix')
  assert.equal(readdirSync(dir).filter(file => file.endsWith('.alula.test.json')).length, set.length)
  const result = cli(['test', '.', '-v'], dir)
  assert.equal(result.status, 0, result.stdout + result.stderr)
  const {names: passed, total} = report(result.stdout)
  assert.deepEqual(passed.sort(), set.map(test_ => test_.name).sort(), 'every scenario passed by name')
  assert.deepEqual(total, [set.length, set.length])
})

native('the same anti-probes break the native expectations at the same steps', () => {
  const dir = nativeFolder('probe')
  const probes = [
    ['Unknown-accept', 'answer:Rejected'], ['Sending-reject', 'answer:Accepted'], ['Missing-forget', 'answer:Revoked'],
    ['Stored-forget', 'none'], ['Paused-retry', 'answer:Forgotten'], ['Uploading-fail', 'answer:Paused']
  ]
  for (const [name, result] of probes) {
    const test_ = clone(set.find(item => item.name === name))
    const steps = test_.steps.length
    test_.steps.at(-1).expect.outcome = result
    const run = nativeRun(dir, test_)
    assert.equal(run.status, 1, `${name}: ${run.stdout}${run.stderr}`)
    // A difference of the expectation, not a file that failed to load.
    assert.match(run.stdout, new RegExp(`- step ${steps} \\(`), name)
    assert.equal(run.stderr, '', name)
  }
  // The control passes with the same written expectation.
  for (const name of ['Unknown-accept', 'Stored-forget']) {
    const run = nativeRun(dir, clone(set.find(item => item.name === name)))
    assert.equal(run.status, 0, name + ': ' + run.stdout + run.stderr)
  }
})

native('the tree with Unknown sending without a check is found by the native scenarios', () => {
  const mutant = clone(tree)
  const unknown = mutant.states.find(item => item.name === 'Unknown')
  unknown.rows.splice(3, 0, {n: 4, event: {kind: 'signal', name: 'send'}, to: 'Sending'})
  unknown.rows.forEach((row, i) => { row.n = i + 1 })
  const dir = nativeFolder('mutant')
  writeFileSync(join(dir, 'card.alula.json'), JSON.stringify(mutant) + '\n')
  const result = cli(['test', '.', '-v'], dir)
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.deepEqual(tally(result.stdout.split(/\r?\n/).filter(line => line.trim() !== '').at(-1)), [set.length - 1, set.length])
  assert.match(result.stdout, /- step \d+ \(/)
  assert.ok(result.stdout.includes('Unknown-send'), 'the differing scenario is named')
})

native('the codec of the CLI is another boundary: these inputs never reach the machine', () => {
  const dir = scratchDir('codec')
  const refused = [
    {why: 'signal without a name', event: {kind: 'signal'}},
    {why: 'extra key in the event', event: {kind: 'signal', name: 'send', extra: 1}},
    {why: 'unknown event kind', event: {kind: 'bogus'}},
    {why: 'number input', event: {kind: 'signal', name: 'send', input: 7}}
  ]
  for (const {why, event} of refused) {
    const scenario = {kind: 'test', machine: 'DeliveryCard', name: 'codec', start_at: 1000, steps: [
      {do: 'feed', event, expect: {state: 'Stored'}}]}
    const result = nativeRun(dir, scenario)
    assert.equal(result.status, 1, why)
    assert.match(result.stderr, /1:1: test: \$.steps\[0\]\.event/, why)
  }
  // Accepted by the codec and differing from the JS API, which throws on the same call.
  const alien = {kind: 'test', machine: 'DeliveryCard', name: 'codec', start_at: 1000, steps: [
    {do: 'feed', event: {kind: 'signal', name: 'bogus'}, expect: {state: 'Stored', outcome: 'none'}}]}
  assert.equal(nativeRun(dir, alien).status, 0)
})
