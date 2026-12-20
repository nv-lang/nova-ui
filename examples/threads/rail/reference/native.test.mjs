// Executable reference of the stock right-rail requests of Canopus at the pinned commit
// (handlers.onMachineGet, onThreadBudget, onUsageReportGet, onTaskDetailsGet, onRequestGet).
// CANOPUS=<checkout containing the commit> node --test examples/threads/rail/reference/native.test.mjs
// No CANOPUS → explicit skip. A checkout without the commit → failure. See README.md.
import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createRailReference, MUTATIONS, FORBIDDEN, applyMutations } from './native.mjs';
import { show } from '../../create/reference/native.mjs';

const canopus = process.env.CANOPUS;
// Only this file needs the variable; nothing else is skipped.
const options = { skip: canopus ? false : 'CANOPUS is not set: the pinned Canopus checkout is required' };

const T = 'thr_rail';
const U = 'thr_other';
// The fixed API of the host, pinned as a contract for the createView binding.
const PORTS = ['model', 'makeEvent', 'ctx', 'transport', 'send'];
const HOST = ['handlers', 'currentTaskDetails', 'replace', 'connected'];
const HANDLERS = ['onMachineGet', 'onRequestGet', 'onTaskDetailsGet', 'onThreadBudget', 'onUsageReportGet'];
// The sources of src/web that state.js reaches through static imports; nothing of them touches the network.
const WEB = ['attachments.js', 'attention.js', 'canopus-task.js', 'delivery.js', 'lists.js', 'machines.js', 'question.js', 'request.js', 'routes.js', 'state.js', 'strings.js', 'transport.js'];

const dirs = [];
/** A fresh empty directory with spaces in its name, removed after the run. */
function scratch(name = 'rail reference ') {
  const dir = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), name));
  dirs.push(dir);
  return dir;
}
after(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

// The unmutated module is generated and imported once per run of this file; nothing is shared
// through the application globals. Mutations get their own scratch copy and their own instance.
let pristine = null;
/** One generated module instance; `mutations` are applied to a separate extracted copy only. */
async function load({ mutations = [] } = {}) {
  if (!mutations.length && pristine) return pristine;
  const file = createRailReference(canopus, scratch(), { mutations });
  const loaded = { env: await import(pathToFileURL(file).href), text: readFileSync(file, 'utf8'), file };
  if (!mutations.length) pristine = loaded;
  return loaded;
}

/** state.js and everything it imports, read through `git show` into an empty directory. */
let web = null;
async function real() {
  if (web) return web;
  const dir = scratch('rail web ');
  const seen = new Set();
  const visit = file => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = show(canopus, file);
    writeFileSync(path.join(dir, file), text);
    for (const match of text.matchAll(/from\s+['"]\.\/([^'"]+\.js)['"]/g)) visit(match[1]);
  };
  visit('state.js');
  assert.deepEqual([...seen].sort(), WEB, 'state.js dependency set of the pinned commit');
  web = { state: await import(pathToFileURL(path.join(dir, 'state.js')).href), dir };
  return web;
}

const clone = value => structuredClone(value);

/** Keep the two entry points distinct. The fake send port omits the application flash. */
function rig(Env, model, prefix = 'id') {
  const log = [];
  const reply = { value: true };
  let n = 0;
  const ctx = { at: 5000, newId: () => `${prefix}-${++n}`, now: () => (ctx.at += 7) };
  const record = (via, envelope) => {
    log.push({ via, envelope: clone(envelope) });
    if (reply.value instanceof Error) throw reply.value;
    return reply.value;
  };
  const transport = { send: event => record('transport', event) };
  const send = (kind, trace, step, input) => record('send', Env.state.makeEvent(kind, trace, step, input, ctx));
  const host = Env.env.railHost({ model, makeEvent: Env.state.makeEvent, ctx, transport, send });
  return { host, log, reply, ctx, transport, send, ids: () => n };
}

/** A journal writer over the real reducer: the event gets its own id and time. */
function journal(state) {
  let n = 0;
  /** `id` is omitted for a fresh event and given for the replay of an event the reducer already saw. */
  const feed = (model, trace, step, kind, input, id = `j${++n}`) => state.reduce(model, { id, trace, step, kind, input, time: 1000 + n });
  return { feed, id: () => `j${n}` };
}
const active = state => journal(state).feed(state.initialModel(), ...created(T));
const created = (trace, input = {}) => [trace, 0, 'session_created', { name: 'Thread', agent: 'a1', ...input }];
const routed = (trace, step, number, id) => [trace, step, 'route_state', { route: 'auto', steps: [{ title: 's', state: 'pending' }], task: { number, id, title: id } }];
const details = (trace, step, input) => [trace, step, 'task_details', input];

test('the generated module is plain and the host has the pinned shape', options, async () => {
  const { env, text } = await load();
  for (const [name, pattern] of FORBIDDEN) assert.equal(pattern.test(text), false, `rail-reference.mjs: ${name} is not allowed`);
  const host = env.railHost({ model: { sessions: {} }, makeEvent: null, ctx: null, transport: null, send: null });
  assert.deepEqual(Object.keys(host).sort(), [...HOST].sort(), 'host API');
  assert.deepEqual(Object.keys(host.handlers).sort(), [...HANDLERS].sort(), 'handlers: exactly the five methods');
  for (const name of PORTS) assert.ok(text.includes(`ports.${name}`), `the host reads ports.${name}`);
  assert.equal(host.connected(), true, 'the host starts ready and connected');
});

test('outgoing envelopes: kind, trace, step, input, id and time come from the model, makeEvent and ctx', options, async () => {
  const Env = { env: (await load()).env, state: (await real()).state };
  let model = Env.state.initialModel();
  model = Env.state.reduce(model, { id: 'c1', trace: T, step: 4, kind: 'session_created', input: { name: 'Thread', agent: 'a1' }, time: 10 });
  const { host, log, ctx } = rig(Env, model);
  assert.equal(log.length, 0, 'nothing is sent on creation');

  assert.equal(host.handlers.onTaskDetailsGet(T), true, 'task_details_get returns the transport answer');
  assert.equal(host.handlers.onTaskDetailsGet(U), true, 'an unknown trace is not refused');
  assert.equal(host.handlers.onThreadBudget(T, 'get'), true, 'thread_budget_get returns the transport answer');
  assert.equal(host.handlers.onThreadBudget(T, 'get', { turn: 3 }), true, 'the input goes as given');
  assert.equal(host.handlers.onUsageReportGet(T, 'thread'), true, 'usage_report_get returns the transport answer');
  assert.equal(host.handlers.onMachineGet(T), undefined, 'machine_state_get goes through send');
  assert.equal(host.handlers.onRequestGet(T, 2), undefined, 'request_get goes through send');

  const shape = entry => [entry.via, entry.envelope.kind, entry.envelope.trace, entry.envelope.step, entry.envelope.input, entry.envelope.id, entry.envelope.time];
  assert.deepEqual(log.map(shape), [
    ['transport', 'task_details_get', T, 5, {}, 'id-1', 5007],
    ['transport', 'task_details_get', U, 0, {}, 'id-2', 5014],
    ['transport', 'thread_budget_get', T, 0, {}, 'id-3', 5021],
    ['transport', 'thread_budget_get', T, 0, { turn: 3 }, 'id-4', 5028],
    ['transport', 'usage_report_get', T, 0, { scope: 'thread' }, 'id-5', 5035],
    ['send', 'machine_state_get', T, 5, {}, 'id-6', 5042],
    ['send', 'request_get', T, 5, { turn: 2 }, 'id-7', 5049],
  ], 'every outgoing envelope');
  assert.deepEqual(Object.keys(log[0].envelope), ['id', 'trace', 'step', 'kind', 'input', 'time'], 'the makeEvent key order');
});

test('ready and state: budget and usage wait for them, the other three do not', options, async () => {
  const Env = { env: (await load()).env, state: (await real()).state };
  const { host, log } = rig(Env, active(Env.state));
  const h = host.handlers;
  for (const [ready, state] of [[false, 'connected'], [true, 'connecting'], [false, undefined], [undefined, 'offline']]) {
    assert.equal(host.connected(ready, state), false, `connected(${ready}, ${state})`);
    assert.equal(h.onThreadBudget(T, 'get'), false, 'thread_budget_get is closed');
    assert.equal(h.onUsageReportGet(T, 'thread'), false, 'usage_report_get is closed');
    assert.equal(log.length, 0, 'a closed request reaches neither transport nor send');
    assert.equal(h.onTaskDetailsGet(T), true, 'task_details_get does not read readiness');
    assert.equal(h.onMachineGet(T), undefined, 'machine_state_get does not read readiness');
    assert.equal(h.onRequestGet(T, 0), undefined, 'request_get does not read readiness');
    assert.equal(log.length, 3, 'the ungated three reach the transport');
    log.length = 0;
  }
  assert.equal(host.connected(true, 'connected'), true, 'the host is open again');
  assert.equal(h.onUsageReportGet(T, 'thread'), true, 'usage_report_get is open');
});

test('draft session: machine and request views stay silent, task details and budget still ask', options, async () => {
  const Env = { env: (await load()).env, state: (await real()).state };
  let model = Env.state.addDraft(Env.state.initialModel(), { id: T, agent: 'a1', now: 10 });
  const { host, log } = rig(Env, model);
  assert.equal(host.handlers.onMachineGet(T), undefined, 'machine_state_get skips a draft');
  assert.equal(host.handlers.onRequestGet(T, 0), undefined, 'request_get skips a draft');
  assert.equal(log.length, 0, 'nothing was sent for the draft');
  assert.equal(host.handlers.onTaskDetailsGet(T), true, 'task_details_get asks for a draft too');
  assert.equal(host.handlers.onThreadBudget(T, 'get'), true, 'thread_budget_get asks for a draft too');
  assert.deepEqual(log.map(e => [e.envelope.kind, e.envelope.trace, e.envelope.step]), [['task_details_get', T, 1], ['thread_budget_get', T, 0]], 'draft requests');
  const answer = { id: 'd1', trace: T, step: 0, kind: 'task_details', input: { number: '1' }, time: 20 };
  const next = Env.state.reduce(model, answer);
  assert.equal(next.sessions[T].taskDetails, answer.input, 'the reducer stores the answer for a draft session as well');
});

test('transport answers: false is returned as is, the send port result is not, a throw propagates', options, async () => {
  const Env = { env: (await load()).env, state: (await real()).state };
  const { host, reply } = rig(Env, active(Env.state));
  const h = host.handlers;
  reply.value = false;
  assert.equal(h.onTaskDetailsGet(T), false, 'false of transport.send');
  assert.equal(h.onThreadBudget(T, 'get'), false, 'false of transport.send');
  assert.equal(h.onUsageReportGet(T, 'thread'), false, 'false of transport.send');
  const sent = rig(Env, active(Env.state));
  sent.reply.value = false;
  assert.equal(sent.host.handlers.onMachineGet(T), undefined, 'send(): the answer is not returned');
  assert.equal(sent.host.handlers.onRequestGet(T, 0), undefined, 'send(): the answer is not returned');
  assert.deepEqual(sent.log.map(row => row.via), ['send', 'send']);
  const boom = new Error('transport is gone');
  reply.value = boom;
  for (const call of [() => h.onTaskDetailsGet(T), () => h.onThreadBudget(T, 'get'), () => h.onUsageReportGet(T, 'thread'), () => h.onMachineGet(T), () => h.onRequestGet(T, 0)]) {
    assert.throws(call, error => error === boom, 'the throw of the transport reaches the caller');
  }
  const closed = rig(Env, Env.state.initialModel());
  closed.host.connected(false);
  closed.reply.value = boom;
  assert.equal(closed.host.handlers.onThreadBudget(T, 'get'), false, 'a closed request does not reach a throwing transport');
  assert.equal(closed.host.handlers.onUsageReportGet(T, 'thread'), false, 'a closed request does not reach a throwing transport');
});

test('two models on one slice: reads permute, ids, steps and logs stay apart', options, async () => {
  const Env = { env: (await load()).env, state: (await real()).state };
  let full = Env.state.reduce(Env.state.initialModel(), { id: 'c1', trace: T, step: 4, kind: 'session_created', input: { name: 'Thread', agent: 'a1' }, time: 10 });
  const empty = Env.state.initialModel();
  const one = rig(Env, full, 'one');
  const two = rig(Env, empty, 'two');
  const a = one.host.handlers;
  const b = two.host.handlers;
  const returns = [a.onTaskDetailsGet(T), b.onTaskDetailsGet(T), a.onUsageReportGet(T, 'thread'), b.onMachineGet(T), a.onRequestGet(T, 1), b.onThreadBudget(T, 'get')];
  assert.deepEqual(returns, [true, true, true, undefined, undefined, true], 'the reads are independent');
  const sent = r => r.log.map(e => [e.envelope.kind, e.envelope.trace, e.envelope.step, e.envelope.id]);
  assert.deepEqual(sent(one), [['task_details_get', T, 5, 'one-1'], ['usage_report_get', T, 0, 'one-2'], ['request_get', T, 5, 'one-3']], 'the first model');
  assert.deepEqual(sent(two), [['task_details_get', T, 0, 'two-1'], ['thread_budget_get', T, 0, 'two-2']], 'the second model');
  one.host.replace(empty);
  full = { ...full, sessions: { ...full.sessions, [T]: { ...full.sessions[T], lastStep: 41 } } };
  two.host.replace(full);
  one.log.length = 0; two.log.length = 0;
  a.onTaskDetailsGet(T); b.onTaskDetailsGet(T);
  assert.deepEqual([one.log[0].envelope.step, two.log[0].envelope.step], [0, 42], 'replace() touches only its own host');
  assert.deepEqual([one.ids(), two.ids()], [4, 3], 'each ctx counted its own calls');
});

test('task_details: what the reducer stores and what currentTaskDetails lets the rail read', options, async () => {
  const Env = { env: (await load()).env, state: (await real()).state };
  const { host, log } = rig(Env, Env.state.initialModel());
  const j = journal(Env.state);
  const show = (model, trace = T) => host.currentTaskDetails(model.sessions[trace]);
  const ask = trace => { log.length = 0; host.handlers.onTaskDetailsGet(trace); return log[0].envelope; };

  // The right number: the answer is stored as given and read back as the same object.
  let model = j.feed(Env.state.initialModel(), ...created(T, { task_number: '77', task_state: 'done' }));
  host.replace(model);
  assert.deepEqual([ask(T).trace, ask(T).step, ask(T).input], [T, 1, {}], 'the request: own trace, nextStep, empty input');
  const right = { number: '77', status: 'running', stage: 'plan' };
  model = j.feed(model, ...details(T, 1, right));
  assert.equal(model.sessions[T].taskDetails, right, 'the reducer stores the input of the answer');
  assert.equal(model.sessions[T].lastStep, 0, 'the answer does not move the step of the chain');
  assert.equal(ask(T).step, 1, 'the next request has the same step');
  assert.equal(show(model), right, 'the same number is read');

  // Another number: stored anyway, hidden by the view.
  const other = { number: '78', status: 'running' };
  model = j.feed(model, ...details(T, 1, other));
  assert.equal(model.sessions[T].taskDetails, other, 'the reducer does not compare numbers');
  assert.equal(show(model), undefined, 'another number is not read');

  // No task on the thread: a numbered answer is stored and hidden; an answer without a number is read.
  let lost = j.feed(Env.state.initialModel(), ...created(T));
  lost = j.feed(lost, ...details(T, 1, { number: '5', status: 'done' }));
  assert.equal(lost.sessions[T].taskDetails.number, '5', 'stored without a task');
  assert.equal(show(lost), undefined, 'hidden without a task');
  const bare = { status: 'done' };
  lost = j.feed(lost, ...details(T, 1, bare, 'bare'));
  assert.equal(show(lost), bare, 'an answer without a number is read whatever the thread shows');
  // The sidebar falls back to the running index only until the first route arrives.
  let pending = j.feed(Env.state.initialModel(), ...created(T, { task_number: '77', task_state: 'running' }));
  pending = j.feed(pending, ...details(T, 1, right, 'running-index'));
  assert.equal(pending.sessions[T].taskDetails, right, 'stored while the index task is not done');
  assert.equal(show(pending), right, 'the index is visible before the first route');
  pending = j.feed(pending, ...routed(T, 2, '', 'empty'));
  assert.equal(pending.sessions[T].routeStep, 2);
  assert.equal(show(pending), undefined, 'hidden while the index task is not done and no route names it');

  // Another project with the same number: nothing in the slice compares projects.
  let projects = j.feed(Env.state.initialModel(), ...created(T, { task_number: '77', task_state: 'done', project_id: 'p1' }));
  projects = j.feed(projects, ...created(U, { task_number: '77', task_state: 'done', project_id: 'p2' }));
  const foreign = { number: '77', status: 'done', project: 'p2' };
  projects = j.feed(projects, ...details(T, 1, foreign, 'foreign'));
  assert.equal(show(projects), foreign, 'the same number of another project is read');
  projects = j.feed(projects, ...details(U, 1, right, 'for-other-thread'));
  assert.equal(projects.sessions[U].taskDetails, right, 'an answer lands on its own trace');
  assert.equal(show(projects), foreign, 'the other trace is untouched');

  // A late answer of task A after A → B → A.
  let swap = j.feed(Env.state.initialModel(), ...created(T));
  swap = j.feed(swap, ...routed(T, 1, '7', 'a'));
  host.replace(swap);
  assert.deepEqual([ask(T).step, show(swap)], [2, undefined], 'route A: the request is sent with step 2');
  swap = j.feed(swap, ...routed(T, 2, '8', 'b'));
  swap = j.feed(swap, ...routed(T, 3, '7', 'a'));
  const late = { number: '7', status: 'running' };
  swap = j.feed(swap, ...details(T, 2, late, 'late-a'));
  assert.equal(swap.sessions[T].taskDetails, late, 'the reducer stores the answer with a step behind the chain');
  assert.equal(show(swap), late, 'back on A the late answer of A is read');
  const ofB = { number: '8', status: 'running' };
  swap = j.feed(swap, ...details(T, 9, ofB, 'of-b'));
  assert.equal(swap.sessions[T].taskDetails, ofB, 'a step ahead of the chain is stored too');
  assert.equal(show(swap), undefined, 'the answer of B is hidden while the route is A');
  assert.equal(swap.sessions[T].lastStep, 3, 'neither answer moved the step of the chain');

  // A new instance of the daemon: the migration keeps the answer of the same task.
  let moved = j.feed(model, T, 1, 'session_migrated', { from_daemon: 'd1', to_daemon: 'd2', workspace_cwd: '/w' });
  assert.equal(moved.sessions[T].daemonId, 'd2', 'the session moved to another daemon');
  assert.equal(moved.sessions[T].taskDetails, other);
  assert.equal(show(moved), undefined, 'the stored answer survives the migration (and stays hidden for another number)');
  moved = j.feed(lost, T, 1, 'session_migrated', { from_daemon: 'd1', to_daemon: 'd2' });
  assert.equal(show(moved), bare, 'a read answer stays read after the migration');
  // Re-registration of the index: the reducer ignores a second session_created of a live thread.
  const again = j.feed(moved, T, 2, 'session_created', { name: 'Thread', agent: 'a2', task_number: '78', task_state: 'done' });
  assert.equal(again.sessions[T], moved.sessions[T], 'session_created of a live thread changes no session');
  assert.equal(again.sessions[T].indexTaskNumber, '', 'the index number is not updated by the reducer');
  assert.equal(show(again), bare, 'still read');
  // What applyThreadIndex of app.js writes (the index fields of a live thread) as a model input.
  const indexed = { ...again, sessions: { ...again.sessions, [T]: { ...again.sessions[T], indexTaskNumber: '78', indexTaskState: 'done' } } };
  host.replace(indexed);
  assert.equal(show(indexed), bare, 'an unnumbered payload is still returned with a new index number');
  const previous = j.feed(indexed, ...details(T, 3, right));
  assert.equal(show(previous), undefined, 'once the index names another task the stored numbered answer is hidden');
  assert.equal(previous.sessions[T].taskDetails, right, 'while the model still holds it');

  // A late answer of the same trace around a deleted and re-created thread.
  let round = j.feed(Env.state.initialModel(), ...created(T, { task_number: '77', task_state: 'done' }));
  round = j.feed(round, T, 1, 'session_deleted', {});
  const lateEvent = [T, 1, 'task_details', right, 'after-delete'];
  const untouched = j.feed(round, ...lateEvent);
  assert.equal(untouched, round, 'an answer without a session leaves the model as is');
  const revived = j.feed(untouched, T, 0, 'session_created', { name: 'Thread', agent: 'a1', task_number: '77', task_state: 'done' }, 'new-life');
  assert.equal(revived.sessions[T].taskDetails, undefined, 'the new thread starts without the answer');
  const applied = j.feed(revived, ...lateEvent);
  assert.equal(applied.sessions[T].taskDetails, right, 'the same answer is applied to the re-created thread: its id was not remembered');
  assert.equal(show(applied), right, 'and read');
  const replayed = j.feed(applied, ...lateEvent);
  assert.notEqual(replayed, applied, 'task_details does not remember ids even after applying an answer');
  assert.deepEqual(replayed, applied, 'replaying the identical payload preserves the values');
});

test('mutations: each loadable change is caught by its first controlled message', options, async () => {
  const Env = { env: (await load()).env, state: (await real()).state };
  const session = step => Env.state.reduce(Env.state.initialModel(), { id: 'c1', trace: T, step, kind: 'session_created', input: { name: 'Thread', agent: 'a1' }, time: 10 });
  const kinds = r => r.log.map(e => e.envelope.kind);
  const check = {
    usage_guard_lost: ['usage_report_get must not reach the transport', r => {
      const sent = r.host.handlers.onUsageReportGet(T, 'thread');
      assert.equal(r.log.length, 0, 'usage_report_get must not reach the transport');
      assert.equal(sent, false, 'usage_report_get is closed while not ready');
    }],
    budget_guard_lost: ['thread_budget_get must not reach the transport', r => {
      const sent = r.host.handlers.onThreadBudget(T, 'get');
      assert.equal(r.log.length, 0, 'thread_budget_get must not reach the transport');
      assert.equal(sent, false, 'thread_budget_get is closed while not ready');
    }],
    task_details_other_trace: ['task_details_get goes to its own trace', r => {
      r.host.handlers.onTaskDetailsGet(T);
      assert.equal(r.log[0].envelope.trace, T, 'task_details_get goes to its own trace');
    }],
    task_details_zero_step: ['task_details_get carries nextStep of the trace', r => {
      r.host.handlers.onTaskDetailsGet(T);
      assert.equal(r.log[0].envelope.step, 5, 'task_details_get carries nextStep of the trace');
    }],
    task_details_wrong_input: ['task_details_get carries an empty input', r => {
      r.host.handlers.onTaskDetailsGet(T);
      assert.deepEqual(r.log[0].envelope.input, {}, 'task_details_get carries an empty input');
    }],
    request_other_turn: ['request_get carries the turn it was asked for', r => {
      r.host.handlers.onRequestGet(T, 3);
      assert.deepEqual(r.log[0].envelope.input, { turn: 3 }, 'request_get carries the turn it was asked for');
    }],
    machine_draft_guard_lost: ['machine_state_get skips a draft', r => {
      r.host.handlers.onMachineGet(T);
      assert.deepEqual(kinds(r), [], 'machine_state_get skips a draft');
    }],
  };
  assert.deepEqual(Object.keys(check).sort(), Object.keys(MUTATIONS).sort(), 'every mutation has its check');
  const setup = {
    usage_guard_lost: r => r.host.connected(false),
    budget_guard_lost: r => r.host.connected(false),
    machine_draft_guard_lost: r => r.host.replace(Env.state.addDraft(Env.state.initialModel(), { id: T, agent: 'a1', now: 10 })),
  };
  for (const [name, [message, run]] of Object.entries(check)) {
    const make = () => { const r = rig(Env, session(4)); (setup[name] || (() => {}))(r); return r; };
    run(make());
    const mutated = await load({ mutations: [name] });
    assert.notEqual(mutated.text, pristine.text, `${name}: the mutation changed the module`);
    const r = rig({ ...Env, env: mutated.env }, session(4));
    (setup[name] || (() => {}))(r);
    assert.throws(() => run(r), error => error.code === 'ERR_ASSERTION' && error.message.split(/\r?\n/)[0] === message, `${name}: ${message}`);
  }
});

test('a checkout without the pinned commit is refused, an empty dir is required', options, async () => {
  await load();
  const here = path.join(scratch(), 'no repo');
  assert.throws(() => createRailReference(here, scratch()), /does not contain commit/, 'CANOPUS without the object');
  assert.throws(() => createRailReference(canopus, path.dirname(pristine.file)), /must be empty/, 'a non-empty dir');
});
test('the text guard and exact mutation anchors work without Canopus', () => {
  for (const source of ["import x from './x.js'", "import('x')", "import ('x')", 'eval(0)', 'new Function ()', 'node:fs']) {
    assert.ok(FORBIDDEN.some(([,re]) => re.test(source)), source);
  }
  assert.equal(FORBIDDEN.some(([,re]) => re.test('export function railHost() {}')), false);
  assert.throws(() => applyMutations('x', ['constructor']), /unknown mutation/);
  for (const [name, [[from, to]]] of Object.entries(MUTATIONS)) {
    assert.equal(applyMutations(from, [name]), to);
    assert.throws(() => applyMutations('', [name]), /anchor is not unique/);
    assert.throws(() => applyMutations(from + from, [name]), /anchor is not unique/);
  }
});

test('task_details can overwrite a newer answer or cross a project boundary', options, async () => {
  const Env = { env: (await load()).env, state: (await real()).state };
  const j = journal(Env.state);
  const {host} = rig(Env, Env.state.initialModel());
  const read = model => host.currentTaskDetails(model.sessions[T]);
  const a = j.feed(Env.state.initialModel(), ...created(T, {project_id:'alpha', task_number:'038', task_state:'done'}));
  const item = {number:'038', status:'done', body:'Alpha'};
  const first = j.feed(a, ...details(T, 20, item));
  assert.equal(read(first), item);
  const other = j.feed(first, T, 1, 'session_placed', {project_id:'beta', project:'Beta'});
  assert.equal(other.sessions[T].projectId, 'beta');
  assert.equal(read(other), item);
  const again = j.feed(other, T, 2, 'session_placed', {project_id:'alpha', project:'Alpha'});
  const newer = Env.state.reduce(again, {id:'fresh', trace:T, kind:'task_details', step:30, time:300, input:item});
  const stale = {number:'038', status:'active', body:'Earlier'};
  const older = Env.state.reduce(newer, {id:'late', trace:T, kind:'task_details', step:20, time:200, input:stale});
  assert.equal(read(newer), item);
  assert.equal(read(older), stale);
  const blank = j.feed(older, ...details(T, 11, {}));
  assert.deepEqual(read(blank), {});
  assert.equal(blank.sessions[T].lastStep, 2);
});

test('absent sessions, usage scopes and budget actions use independent ports', options, async () => {
  const Env = { env: (await load()).env, state: (await real()).state };
  const {host, log, ids} = rig(Env, active(Env.state));
  const h = host.handlers;
  h.onMachineGet(U);
  h.onRequestGet(U, 4);
  assert.equal(ids(), 0);
  const entry = {mode:'soft', limit:17};
  assert.equal(h.onThreadBudget(U, 'set', entry), true);
  assert.equal(h.onThreadBudget(T, 'ask'), true);
  assert.equal(h.onUsageReportGet(T, 'task'), true);
  assert.deepEqual(log.map(({envelope:e}) => [e.kind,e.trace,e.step,e.input]), [
    ['thread_budget_set', U, 0, entry], ['thread_budget_ask', T, 0, {}], ['usage_report_get', T, 0, {scope:'task'}]
  ]);
  assert.deepEqual(entry, {mode:'soft', limit:17});
});
