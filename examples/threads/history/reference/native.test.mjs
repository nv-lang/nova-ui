// Executable reference of the stock thread-history load of Canopus at the pinned commit
// (replayHistory, requestHistoryPreview, requestHistory, handlers.onThreadHistory).
// CANOPUS=<checkout containing the commit> node --test examples/threads/history/reference/native.test.mjs
// No CANOPUS → explicit skip. A checkout without the commit → failure. See README.md.
import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHistoryReference, applyMutations, MUTATIONS, FORBIDDEN } from './native.mjs';
import { SHA, show } from '../../create/reference/native.mjs';

const canopus = process.env.CANOPUS;
// Only this file needs the variable; nothing else is skipped.
const options = { skip: canopus ? false : 'CANOPUS is not set: the pinned Canopus checkout is required' };

const T = 'thr_history';
const U = 'thr_other';
const VERSION = { count: 4, last: 'e4', delta: true };
// The fixed API of the host, pinned as a contract for the createView binding.
const PORTS = ['model', 'ui', 'initialModel', 'reduce', 'parseRouteState', 'delivery', 'transport', 'render', 'drain', 'flash', 't', 'ctx', 'makeEvent', 'fetch', 'AbortSignal'];
const HOST = ['request', 'replay', 'receive', 'read', 'replace', 'ready', 'requestedHistory', 'requestedPreview', 'attemptedPreview', 'warmedHistory', 'waitingRoute', 'previewVersion'];
// The sources of src/web that state.js reaches through static imports; nothing of them touches the network.
const WEB = ['attachments.js', 'attention.js', 'canopus-task.js', 'delivery.js', 'lists.js', 'machines.js', 'question.js', 'request.js', 'routes.js', 'state.js', 'strings.js', 'transport.js'];

const dirs = [];
/** A fresh empty directory with spaces in its name, removed after the run. */
function scratch(name = 'history reference ') {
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
  const file = createHistoryReference(canopus, scratch(), { mutations });
  const loaded = { env: await import(pathToFileURL(file).href), text: readFileSync(file, 'utf8'), file };
  if (!mutations.length) pristine = loaded;
  return loaded;
}

/** state.js and everything it imports, read through `git show` into an empty directory. */
let web = null;
async function real() {
  if (web) return web;
  const dir = scratch('history web ');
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
  web = { state: await import(pathToFileURL(path.join(dir, 'state.js')).href), routes: await import(pathToFileURL(path.join(dir, 'routes.js')).href), dir };
  return web;
}

const sleep = () => new Promise(resolve => setImmediate(resolve));
const settle = async (times = 12) => { for (let i = 0; i < times; i += 1) await sleep(); };
const deferred = () => { let release, reject; const promise = new Promise((resolve, fail) => { release = resolve; reject = fail; }); return { promise, release, reject }; };

const event = (id, step, kind, trace, input) => ({ id, trace, step, kind, input, time: step });
/** A transcript of four events: session_created, user_message, agent_chunk, agent_done. */
const transcript = (trace = T, chunk = 'yo') => [
  event('e1', 0, 'session_created', trace, { name: 'Thread ' + trace, agent: 'a1' }),
  event('e2', 1, 'user_message', trace, { text: 'hi', turn: 'u1' }),
  event('e3', 2, 'agent_chunk', trace, { turn: 'u1', text: chunk }),
  event('e4', 3, 'agent_done', trace, { turn: 'u1' }),
];
/** Events of a later turn that the server sends as a delta. */
const delta = (trace = T) => [
  event('e5', 4, 'user_message', trace, { text: 'more', turn: 'u2' }),
  event('e6', 5, 'agent_chunk', trace, { turn: 'u2', text: ' again' }),
  event('e7', 6, 'agent_done', trace, { turn: 'u2' }),
];
/** An event of another trace: without a session it is ignored by the reducer, so a catalog update is used. */
const foreign = () => event('x1', 0, 'agent_catalog', 'thr_someone_else', { agent: 'ghost', model: 'm' });

async function page() {
  const { reduce, initialModel } = (await real()).state;
  // The list index knows the task, not the messages: the session exists without a transcript.
  let model = reduce(initialModel(), event('i1', 0, 'session_created', T, { name: 'Thread', agent: 'a1', list_status: 'indexing', task_number: '7', task_title: 'Task seven', task_state: 'running' }));
  model = reduce(model, event('i2', 1, 'task_details', T, { title: 'Task seven detail' }));
  model = reduce(model, event('j1', 0, 'session_created', U, { name: 'Other', agent: 'a1' }));
  const session = model.sessions[T];
  assert.deepEqual([session.indexTaskNumber, session.indexTaskTitle, session.indexTaskState, session.taskDetails, session.routeStep, session.messages.length],
    ['7', 'Task seven', 'running', { title: 'Task seven detail' }, -1, 0], 'the index fixture must carry task fields and no messages');
  return model;
}

/**
 * Ports with the call shape of the original; every call is recorded. HTTP and the transport are
 * imitations driven by the test: nothing is sent anywhere and no timer is waited for.
 */
async function rig({ model, traces = [T], send = () => true, ui = {} } = {}) {
  const web = await real();
  const calls = [];
  const http = [];
  const timeouts = [];
  const record = name => (...args) => { calls.push({ name, args }); };
  const base = model ?? (await page());
  const ctx = (() => { let seq = 0; return { newId: () => 'id-' + ++seq, now: () => 0 }; })();
  const state = {
    calls, http, timeouts, model: base,
    ui: { selected: null, sidePanel: null, historyPending: new Set(traces), historyPreview: new Set(), restoreQueued: new Map(), ...ui },
    names: () => calls.map(call => call.name),
    of: name => calls.filter(call => call.name === name).map(call => call.args),
    sent: () => state.of('send').map(([event]) => event),
    kinds: () => state.sent().map(event => event.kind),
    session: (trace = T) => state.host.read().sessions[trace],
    host: null,
  };
  const ports = {
    model: base, ui: state.ui,
    initialModel: web.state.initialModel,
    reduce: web.state.reduce,
    parseRouteState: web.routes.parseRouteState,
    delivery: { reconcile: record('delivery.reconcile') },
    transport: { send: event => { calls.push({ name: 'send', args: [event] }); return typeof send === 'function' ? send(event) : send; } },
    render: record('render'), drain: record('drain'), flash: record('flash'), t: key => key, ctx, makeEvent: web.state.makeEvent,
    // The test HTTP: one deferred per call, answered by reply() / expire() in any order.
    fetch: (url, opts) => { calls.push({ name: 'fetch', args: [url, opts] }); const wait = deferred(); http.push({ url, opts, ...wait }); return wait.promise; },
    // The test timeout: a token is returned at once, nothing is scheduled.
    AbortSignal: { timeout: ms => { calls.push({ name: 'AbortSignal.timeout', args: [ms] }); timeouts.push(ms); return { test: 'timeout ' + ms }; } },
  };
  state.ports = ports;
  return state;
}
/** Answer the oldest unanswered HTTP call, or the one of the given trace. */
function reply(state, { status = 200, body, for: trace } = {}) {
  const wait = trace ? state.http.find(item => item.url === '/api/session-history/' + trace) : state.http[0];
  assert.ok(wait, 'an HTTP call is expected');
  state.http.splice(state.http.indexOf(wait), 1);
  wait.release({ ok: status >= 200 && status < 300, status, json: async () => body });
}
/** The HTTP call ends with an error (a network failure or the abort signal). */
function expire(state, error = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })) {
  const wait = state.http.shift();
  assert.ok(wait, 'an HTTP call is expected');
  wait.reject(error);
}
/** request → the transcript preview → the authoritative get; leaves the answer to the test. */
async function opened(state, body = transcript(), trace = T) {
  state.host.request(trace);
  reply(state, { body });
  await settle();
  assert.deepEqual(state.kinds(), ['session_warm', 'session_history_get']);
}

test('generated module is plain browser ESM and pins the host API', options, async () => {
  const { env, text } = await load();
  assert.equal(text.includes('node:'), false, 'generated module must not import node builtins');
  assert.equal(/^\s*import\s/m.test(text), false, 'generated module must not import anything');
  assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(text), false);
  assert.deepEqual(Object.keys(env), ['nativeHistory']);
  assert.deepEqual([...new Set([...text.matchAll(/ports\.(\w+)/g)].map(match => match[1]))], PORTS, 'the host reads exactly the fixed ports');
  // The extracted code is the literal text of the pinned commit, blank lines between functions aside.
  const app = show(canopus, 'app.js').split('\n');
  for (const line of [...app.slice(280, 345), ...app.slice(1646, 1668)]) assert.ok(line === '' || text.includes(line + '\n'), `app.js line must be verbatim: ${line}`);
  const globals = Reflect.ownKeys(globalThis);
  const a = await rig(); const b = await rig();
  a.host = env.nativeHistory(a.ports); b.host = env.nativeHistory(b.ports);
  assert.deepEqual(Object.keys(a.host), HOST);
  assert.equal(a.host.request.name, 'requestHistory'); assert.equal(a.host.replay.name, 'replayHistory');
  for (const name of ['requestedHistory', 'requestedPreview', 'attemptedPreview', 'warmedHistory', 'waitingRoute']) {
    assert.ok(a.host[name] instanceof Set, `${name} must be a Set`);
    assert.notEqual(a.host[name], b.host[name], `${name} must belong to one host`);
  }
  assert.ok(a.host.previewVersion instanceof Map && a.host.previewVersion !== b.host.previewVersion);
  a.host.requestedHistory.add(T); a.host.previewVersion.set(T, VERSION);
  assert.deepEqual([...b.host.requestedHistory], []); assert.equal(b.host.previewVersion.size, 0);
  a.host.replace({ sessions: {} }); b.host.ready(false);
  assert.deepEqual(a.host.read(), { sessions: {} }); assert.notEqual(b.host.read(), a.host.read());
  assert.deepEqual(Reflect.ownKeys(globalThis), globals, 'the module must not touch shared globals');
});

test('one session_warm while HTTP hangs; a repeated request while pending sends nothing', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  const before = state.host.read();
  state.host.request(T);
  assert.equal(state.of('fetch').length, 1, 'exactly one HTTP call');
  assert.equal(state.http[0].url, '/api/session-history/' + T);
  assert.deepEqual([state.http[0].opts.cache, state.http[0].opts.signal], ['no-store', { test: 'timeout 3500' }], 'the preview request is not cached and is limited by the test timeout');
  assert.deepEqual(state.timeouts, [3500]);
  assert.deepEqual(state.sent(), [event('id-1', 0, 'session_warm', T, {})], 'authoritative recovery starts while HTTP still hangs');
  assert.deepEqual([state.host.requestedHistory.has(T), state.host.requestedPreview.has(T), state.host.attemptedPreview.has(T), state.host.warmedHistory.has(T)], [false, true, true, true]);
  assert.equal(state.host.read(), before, 'nothing is applied before the preview');
  state.host.request(T); state.host.request(T);
  assert.equal(state.of('fetch').length, 1, 'a repeated request starts no second HTTP call');
  assert.equal(state.sent().length, 1, 'a repeated request sends no second session_warm');
  assert.deepEqual(state.names(), ['AbortSignal.timeout', 'fetch', 'send']);
});

test('get with count / last / delta after the preview; unchanged answer clears every mark', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  const index = state.session();
  state.host.request(T);
  reply(state, { body: transcript() });
  await settle();
  // then: the preview is applied and rendered; finally: the authoritative get is sent and rendered.
  assert.deepEqual(state.names().slice(3), ['render', 'send', 'render']);
  assert.deepEqual(state.sent()[1], event('id-2', 0, 'session_history_get', T, VERSION), 'get names the preview version');
  assert.deepEqual([state.host.requestedHistory.has(T), state.host.requestedPreview.has(T), state.host.attemptedPreview.has(T), state.host.previewVersion.get(T), state.ui.historyPreview.has(T), state.ui.historyPending.has(T)],
    [true, false, true, VERSION, true, true]);
  // Before / after the preview replay: task fields of the index survive, the transcript is new.
  const preview = state.session();
  assert.notEqual(preview, index);
  assert.deepEqual([preview.indexTaskNumber, preview.indexTaskTitle, preview.indexTaskState, preview.taskDetails, preview.routeStep, preview.route, preview.state],
    ['7', 'Task seven', 'running', { title: 'Task seven detail' }, -1, 'interactive', 'idle']);
  assert.deepEqual(preview.messages.map(message => [message.role, message.text]), [['user', 'hi'], ['agent', 'yo']]);
  assert.deepEqual(Object.keys(state.host.read().seen).filter(id => !id.startsWith('j')).sort(), ['e1', 'e2', 'e3', 'e4', 'i1'], 'a task_details event is not history: its id is not kept');
  const applied = state.host.read();
  state.host.receive(T, [], true, 4);
  assert.deepEqual(state.names().slice(6), ['delivery.reconcile', 'drain', 'render'], 'reconcile → drain → render');
  assert.equal(state.of('delivery.reconcile')[0][0], applied, 'reconcile receives the model after the answer');
  assert.equal(state.host.read(), applied, 'an unchanged answer applies nothing');
  assert.deepEqual(state.of('flash'), []);
  assert.deepEqual([state.ui.historyPending.has(T), state.ui.historyPreview.has(T), ...['requestedHistory', 'requestedPreview', 'attemptedPreview', 'warmedHistory', 'waitingRoute'].map(name => state.host[name].has(T)), state.host.previewVersion.has(T)],
    [false, false, false, false, false, false, false, false]);
  state.host.receive(T, [], true, 4);
  state.host.request(T);
  assert.equal(state.names().length, 9, 'an unrequested answer and a request of a loaded thread do nothing');
});

test('delta with a matching from: only the new events of this trace are reduced', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  await opened(state);
  const seenBefore = state.host.read().seen;
  const firstTurn = state.session().messages;
  state.host.receive(T, [...delta(), event('e3', 2, 'agent_chunk', T, { turn: 'u1', text: ' twice' }), foreign()], false, 4);
  const session = state.session();
  assert.deepEqual(session.messages.map(message => message.text), ['hi', 'yo', 'more', ' again'], 'the delta must extend the previewed thread');
  assert.equal(session.messages[0], firstTurn[0], 'the delta must keep the messages of the preview');
  assert.deepEqual([session.indexTaskNumber, session.taskDetails, session.routeStep], ['7', { title: 'Task seven detail' }, -1]);
  assert.equal(session.messages[1].text, 'yo', 'a repeated event id must not be applied twice');
  assert.equal(state.host.read().catalog.ghost, undefined, 'an event of another trace must not reach the model');
  assert.equal(state.host.read().seen.x1, undefined, 'the id of an event of another trace must not be marked as seen');
  assert.deepEqual(Object.keys(state.host.read().seen).filter(id => !(id in seenBefore)).sort(), ['e5', 'e6', 'e7']);
  assert.deepEqual(state.names().slice(6), ['delivery.reconcile', 'drain', 'render']);
});

test('rebuild when from does not match: the answer replaces the thread, task fields of the model survive', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  await opened(state);
  // The server answers from another point with the whole thread.
  state.host.receive(T, [...transcript(T, 'REBUILT'), foreign()], false, 1);
  const session = state.session();
  assert.deepEqual(session.messages.map(message => message.text), ['hi', 'REBUILT'], 'a mismatching from must rebuild the thread from the answer');
  assert.deepEqual([session.indexTaskNumber, session.indexTaskTitle, session.taskDetails, session.routeStep], ['7', 'Task seven', { title: 'Task seven detail' }, -1]);
  assert.deepEqual(Object.keys(state.host.read().seen).filter(id => !id.startsWith('j')).sort(), ['e1', 'e2', 'e3', 'e4', 'i1'], 'the rebuild owns its seen map: the ids of the model stay');
  assert.equal(state.host.read().catalog.ghost, undefined);
  assert.equal(state.host.read().seen.x1, undefined, 'the id of an event of another trace must not be marked as seen');
  assert.deepEqual(state.of('flash'), []);
});

test('observation: unchanged with a mismatching from keeps the preview as is', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  await opened(state);
  const previewed = state.host.read();
  state.host.receive(T, delta(), true, 9);
  assert.equal(state.host.read(), previewed, 'neither the delta nor a rebuild is applied');
  assert.deepEqual(state.of('flash'), []);
  assert.deepEqual(state.names().slice(6), ['delivery.reconcile', 'drain', 'render'], 'the answer still completes the load');
  assert.equal(state.ui.historyPending.has(T), false);
  // Without a preview the same answer is a rebuild, whatever `unchanged` says.
  const cold = await rig({ ui: { selected: T } });
  cold.host = env.nativeHistory(cold.ports);
  cold.host.request(T);
  expire(cold); await settle();
  cold.host.receive(T, [], true, 9);
  assert.deepEqual(cold.names().slice(5), ['flash'], 'without a preview an empty answer is a failed rebuild');
  assert.equal(cold.ui.historyPending.has(T), true);
});

test('a refused, absent, expired or malformed HTTP leaves the authoritative get without a version', options, async () => {
  const { env } = await load();
  const answers = [
    ['HTTP 404', (state) => reply(state, { status: 404 })],
    ['HTTP 500', (state) => reply(state, { status: 500 })],
    ['network error', (state) => expire(state, new Error('network'))],
    ['abort signal', (state) => expire(state)],
    ['not a list', (state) => reply(state, { body: { entries: 'no' } })],
    ['not an object', (state) => reply(state, { body: null })],
  ];
  for (const [label, answer] of answers) {
    const state = await rig({ ui: { selected: T } });
    state.host = env.nativeHistory(state.ports);
    const before = state.host.read();
    state.host.request(T);
    answer(state);
    await settle();
    assert.deepEqual(state.kinds(), ['session_warm', 'session_history_get'], label);
    assert.deepEqual(state.sent()[1].input, {}, `${label}: the get carries no version`);
    assert.equal(state.host.read(), before, `${label}: nothing is applied`);
    assert.deepEqual(state.of('flash'), [], `${label}: a failed preview is not an error`);
    assert.deepEqual([state.host.requestedHistory.has(T), state.host.requestedPreview.has(T), state.host.attemptedPreview.has(T), state.host.warmedHistory.has(T), state.ui.historyPreview.has(T), state.host.previewVersion.size, state.ui.historyPending.has(T)],
      [true, false, true, true, false, 0, true], label);
    state.host.request(T);
    assert.equal(state.of('fetch').length, 1, `${label}: the preview is attempted once`);
    assert.equal(state.sent().length, 2, `${label}: the get is not repeated while requested`);
  }
});

test('a refusal of warm or get is retried on the next request; nothing is marked', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T }, send: event => event.kind !== 'session_warm' || state.sent().length > 1 });
  state.host = env.nativeHistory(state.ports);
  state.host.request(T);
  assert.equal(state.host.warmedHistory.has(T), false, 'a refused warm is not marked');
  state.host.request(T);
  assert.deepEqual(state.kinds(), ['session_warm', 'session_warm'], 'the warm is retried while HTTP hangs');
  assert.equal(state.host.warmedHistory.has(T), true);
  reply(state, { body: transcript() }); await settle();
  assert.deepEqual(state.kinds(), ['session_warm', 'session_warm', 'session_history_get']);
  assert.equal(state.host.requestedHistory.has(T), true);
});

test('a refused get is not marked; its answer is ignored and the get is repeated with the same version', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T }, send: event => event.kind !== 'session_history_get' || state.sent().length > 2 });
  state.host = env.nativeHistory(state.ports);
  state.host.request(T);
  reply(state, { body: transcript() }); await settle();
  assert.deepEqual(state.kinds(), ['session_warm', 'session_history_get']);
  assert.equal(state.host.requestedHistory.has(T), false, 'a refused get is not marked');
  const count = state.names().length;
  state.host.receive(T, [], true, 4);
  assert.equal(state.names().length, count, 'an answer to a request that was not sent changes nothing');
  assert.equal(state.ui.historyPending.has(T), true);
  state.host.request(T);
  assert.equal(state.of('fetch').length, 1, 'the preview is not repeated');
  assert.deepEqual(state.sent().slice(2), [event('id-3', 0, 'session_history_get', T, VERSION)], 'the get is repeated with the preview version');
  assert.equal(state.host.requestedHistory.has(T), true);
});

test('transport readiness gates warm and get, not the HTTP preview', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  state.host.ready(false);
  state.host.request(T);
  assert.equal(state.of('fetch').length, 1, 'the HTTP preview does not wait for the transport');
  assert.deepEqual(state.sent(), [], 'no warm while the transport is not ready');
  reply(state, { body: transcript() }); await settle();
  assert.deepEqual(state.sent(), [], 'no get while the transport is not ready');
  assert.equal(state.ui.historyPreview.has(T), true);
  state.host.ready(true);
  state.host.request(T);
  assert.deepEqual(state.sent(), [event('id-1', 0, 'session_history_get', T, VERSION)], 'once ready, the get goes without a new preview');
  assert.equal(state.of('fetch').length, 1);
});

test('route of the thread: the live route wins, otherwise the route of the preview object', options, async () => {
  const { env } = await load();
  const { routes, state: realState } = await real();
  // A live route_state event arrived before the history: it must survive the replay.
  const live = await rig({ ui: { selected: T } });
  live.host = env.nativeHistory({ ...live.ports, model: realState.reduce(live.model, event('r1', 9, 'route_state', T, { route: 'planning', manual_draft: 'd1' })) });
  live.host.request(T);
  reply(live, { body: transcript() }); await settle();
  assert.deepEqual([live.session().route, live.session().routeStep, live.session().routeState.manualDraft], ['planning', 9, 'd1'], 'the route of the model wins over the transcript');
  assert.deepEqual(live.session().routeState, routes.parseRouteState({ route: 'planning', manual_draft: 'd1' }));
  // No live route: the preview object carries the route state written by the hub (an object).
  const object = await rig({ ui: { selected: T } });
  object.host = env.nativeHistory(object.ports);
  object.host.request(T);
  reply(object, { body: { route: { route: 'planning', manual_draft: 'd2' }, entries: transcript() } }); await settle();
  assert.equal(object.session().route, 'planning', 'the route of the preview object is parsed');
  assert.deepEqual(object.session().routeState, routes.parseRouteState({ route: 'planning', manual_draft: 'd2' }));
  assert.equal(object.session().routeStep, -1, 'the route step is not invented');
  assert.deepEqual(object.sent()[1].input, VERSION);
});

test('no calls on an inconsistent history; a failed rebuild flashes and leaves the thread pending', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  const before = state.host.read();
  state.host.receive(T, transcript(), false, 0);
  assert.equal(state.host.replay(T, transcript()), true);
  state.host.request(T);
  state.host.receive(U, transcript(U), false, 0);
  state.host.request('thr_absent');
  assert.deepEqual(state.names(), ['AbortSignal.timeout', 'fetch', 'send'], 'an unrequested answer and a thread that is not pending cause no calls');
  const replayed = state.host.read();
  assert.equal(state.host.replay(T, []), false, 'a transcript without session_created is not a thread');
  assert.equal(state.host.replay(T, [foreign()]), false);
  assert.equal(state.host.replay('thr_absent', transcript('thr_absent')), true, 'replay() itself builds the session from the transcript');
  state.host.replace(replayed);
  expire(state); await settle();
  assert.deepEqual(state.kinds(), ['session_warm', 'session_history_get'], 'without a preview the get carries no version');
  assert.equal(state.host.requestedHistory.has(T), true);
  const count = state.names().length;
  state.host.receive(T, [foreign()], false, 0);
  assert.deepEqual(state.names().slice(count), ['flash'], 'a failed rebuild flashes and does not reconcile');
  assert.deepEqual(state.of('flash'), [['loading.history_error']]);
  assert.equal(state.host.read(), replayed, 'a failed rebuild does not touch the model');
  assert.deepEqual([state.host.requestedHistory.has(T), state.ui.historyPending.has(T)], [false, true], 'the thread stays pending after a failed rebuild');
  state.host.request(T);
  assert.deepEqual(state.kinds().slice(2), ['session_history_get'], 'the next request repeats the get without a new preview');
  assert.equal(state.of('fetch').length, 1);
});

test('restoreQueued: the answer puts the thread into waitingRoute', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T } });
  state.ui.restoreQueued.set(T, { id: 'q1', target: 'target' });
  state.host = env.nativeHistory(state.ports);
  await opened(state);
  state.host.receive(T, [], true, 4);
  assert.deepEqual(state.names().slice(6), ['delivery.reconcile', 'drain', 'render']);
  assert.deepEqual([...state.host.waitingRoute], [T], 'a queued restore waits for the route');
  assert.equal(state.ui.restoreQueued.has(T), true, 'the queue itself is not touched by the answer');
});

test('selection A → B → A: the get follows the selection at the moment the HTTP ends', options, async () => {
  const { env } = await load();
  const state = await rig({ traces: [T, U], ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  state.host.request(T);
  state.ui.selected = U;
  state.host.request(U);
  assert.deepEqual(state.kinds(), ['session_warm', 'session_warm']);
  reply(state, { body: transcript(U), for: U }); await settle();
  assert.deepEqual(state.sent().slice(2).map(item => [item.kind, item.trace]), [['session_history_get', U]], 'the selected thread gets its get');
  state.ui.selected = T;
  state.host.request(T);
  assert.equal(state.of('fetch').length, 2, 'returning to A does not repeat the preview of A');
  reply(state, { body: transcript(), for: T }); await settle();
  assert.deepEqual(state.sent().slice(3).map(item => [item.kind, item.trace]), [['session_history_get', T]], 'A gets its get when its HTTP ends while selected');
  state.host.receive(U, [], true, 4);
  assert.deepEqual([...state.host.requestedHistory], [T], 'the answer for B does not touch A');
  assert.equal(state.host.read().sessions[U].messages.length, 2);
  assert.equal(state.ui.historyPending.has(U), false);
  assert.equal(state.host.previewVersion.has(T), true);
});

test('observation: A previewed while B is selected gets no get until the host asks again', options, async () => {
  const { env } = await load();
  const state = await rig({ traces: [T, U], ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  state.host.request(T);
  state.ui.selected = U;
  reply(state, { body: transcript() }); await settle();
  assert.deepEqual(state.kinds(), ['session_warm'], 'no get: the thread is neither selected, nor in the side panel, nor queued');
  assert.equal(state.ui.historyPreview.has(T), true, 'the preview is applied anyway');
  assert.deepEqual([...state.host.requestedHistory], []);
  state.ui.sidePanel = { id: T };
  state.host.request(T);
  assert.deepEqual(state.sent().slice(1), [event('id-2', 0, 'session_history_get', T, VERSION)], 'the host asks again when the thread is shown');
});

test('cancellation with a late answer: nothing is applied, the get is not sent, the marks stay', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  state.host.request(T);
  state.ui.historyPending.delete(T);
  const before = state.host.read();
  reply(state, { body: transcript() }); await settle();
  assert.deepEqual(state.kinds(), ['session_warm'], 'a thread that is no longer pending gets no get');
  assert.equal(state.host.read(), before, 'the late preview is not applied');
  assert.deepEqual(state.names().slice(3), ['render']);
  assert.deepEqual([state.host.attemptedPreview.has(T), state.host.warmedHistory.has(T), state.host.requestedPreview.has(T), state.ui.historyPreview.has(T), state.host.previewVersion.size],
    [true, true, false, false, 0], 'attemptedPreview and warmedHistory keep the thread until onThreadHistory');
  // The thread is pending again later: no new preview, the warm is not repeated, the get goes at once.
  state.ui.historyPending.add(T);
  state.host.request(T);
  assert.deepEqual(state.kinds().slice(1), ['session_history_get']);
  assert.deepEqual(state.sent()[1].input, {});
});

test('observation: a thread gone from the model but still pending gets the get without a session', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  state.host.request(T);
  state.host.replace({ sessions: {}, seen: {}, catalog: {} });
  reply(state, { body: transcript() }); await settle();
  assert.deepEqual(state.kinds(), ['session_warm', 'session_history_get'], 'the finally branch sends the get although the session is gone');
  assert.deepEqual(state.host.read(), { sessions: {}, seen: {}, catalog: {} }, 'the preview is not applied without a session');
  assert.deepEqual(state.host.previewVersion.get(T), undefined, 'no version without a session');
  state.host.receive(T, transcript(), false, 0);
  assert.equal(state.session().messages.length, 2, 'the authoritative answer builds the session back');
});

test('two openings on one module instance stay independent with interleaved answers', options, async () => {
  const { env } = await load();
  const a = await rig({ ui: { selected: T } });
  const b = await rig({ ui: { selected: T } });
  a.host = env.nativeHistory(a.ports); b.host = env.nativeHistory(b.ports);
  a.host.request(T); b.host.request(T);
  assert.deepEqual([a.sent().length, b.sent().length], [1, 1]);
  // B answers first with a preview, A with an expired HTTP; then A is answered before B.
  reply(b, { body: transcript() }); expire(a);
  await settle();
  assert.deepEqual(a.kinds(), ['session_warm', 'session_history_get']); assert.deepEqual(a.sent()[1].input, {});
  assert.deepEqual(b.kinds(), ['session_warm', 'session_history_get']); assert.deepEqual(b.sent()[1].input, VERSION);

  a.host.receive(T, transcript(), false, 0);
  assert.deepEqual(a.names().slice(5), ['delivery.reconcile', 'drain', 'render'], 'without a preview the answer rebuilds the thread');
  assert.deepEqual([...a.host.requestedHistory], []);
  assert.deepEqual([...b.host.requestedHistory], [T], 'the answer of A does not touch B');
  assert.equal(b.ui.historyPending.has(T), true); assert.equal(b.ui.historyPreview.has(T), true);
  assert.deepEqual(b.host.previewVersion.get(T), VERSION);
  assert.deepEqual(a.session().messages.map(message => message.text), ['hi', 'yo'], 'the answer of A rebuilds the thread of A');
  const modelA = a.host.read();
  assert.equal(a.names().length, 8, 'A is not called again');
  assert.equal(b.host.read().sessions[T].messages.length, 2, 'B keeps its preview');
  b.host.receive(T, delta(), false, 4);
  assert.deepEqual(b.session().messages.map(message => message.text), ['hi', 'yo', 'more', ' again']);
  assert.equal(a.host.read(), modelA, 'the answer of B does not touch A');
});

test('an answer before the preview of the same request is ignored', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  state.host.request(T);
  state.host.receive(T, transcript(), false, 0);
  assert.deepEqual(state.names(), ['AbortSignal.timeout', 'fetch', 'send'], 'no get was sent: the answer is ignored');
  assert.equal(state.ui.historyPending.has(T), true);
});

test('the host never uses the global fetch or a real timer', options, async () => {
  const { env } = await load();
  const state = await rig({ ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  const own = { fetch: globalThis.fetch, timeout: globalThis.AbortSignal.timeout };
  const touched = [];
  globalThis.fetch = () => { touched.push('fetch'); return Promise.resolve({ ok: false }); };
  globalThis.AbortSignal.timeout = () => { touched.push('timeout'); return {}; };
  try {
    await opened(state);
  } finally {
    globalThis.fetch = own.fetch; globalThis.AbortSignal.timeout = own.timeout;
  }
  assert.deepEqual(touched, []);
  assert.deepEqual(state.timeouts, [3500], 'the timeout is asked from the test port');
});

test('the hygiene patterns catch artificial fragments and pass a plain module', options, async () => {
  // Every pattern is tried on its own fragments. The patterns read text, not syntax: a string that
  // contains a forbidden form is refused as well, so no such string belongs to a plain module.
  const fragments = {
    'an import declaration': ['import x from \'y\';', '  import{x}from\"y\"', '\nimport \'side-effect\''],
    'the import expression': ['const m = import(\'y\');', 'const m = import (\'y\');', 'await import(\"y\")'],
    'eval': ['eval(x)', 'return eval (x)'],
    'the Function constructor': ['new Function(x)', 'new Function (x)', 'new\nFunction(x)'],
    'a node builtin': ['node:fs', 'x.node:path'],
  };
  assert.deepEqual(fragments && Object.keys(fragments), FORBIDDEN.map(([name]) => name));
  const plain = [
    '// no import word at all: the word dynamic is fine',
    'const imports = 1; // important: importable',
    'const importer = 1; // importy',
    'const evaluate = (x) => x; evaluation(evaluate);',
    'const fresh = new Functor(x); const node = \'nodes:\'; anode:x',
    FORBIDDEN.map(([, pattern]) => pattern.source).join('\n'),
  ];
  for (const [name, pattern] of FORBIDDEN) {
    for (const fragment of fragments[name]) assert.equal(pattern.test(fragment), true, `${name} must be caught: ${fragment}`);
  }
  for (const text of plain) for (const [name, pattern] of FORBIDDEN) assert.equal(pattern.test(text), false, `${name} must not be reported: ${text}`);
});

// One contract message per mutant: the mutant must fail exactly there, by behaviour.
const EXPECTED = {
  trace_check_skipped: 'the id of an event of another trace must not be marked as seen',
  replay_instead_of_delta: 'the delta must extend the previewed thread',
  from_mismatch_accepted: 'a mismatching from must rebuild the thread from the answer',
  delta_trace_check_skipped: 'an event of another trace must not reach the model',
};

async function deltaScenario(env) {
  const state = await rig({ ui: { selected: T } });
  state.host = env.nativeHistory(state.ports);
  await opened(state);
  state.host.receive(T, [...delta(), foreign()], false, 4);
  assert.deepEqual(state.session().messages.map(message => message.text), ['hi', 'yo', 'more', ' again'], EXPECTED.replay_instead_of_delta);
  assert.equal(state.host.read().catalog.ghost, undefined, EXPECTED.delta_trace_check_skipped);
  return state;
}

test('mutants of the extracted copy are caught by the contract assertions', options, async () => {
  assert.deepEqual(Object.keys(MUTATIONS).sort(), Object.keys(EXPECTED).sort());
  // Any other failure (TypeError, anchor, generator) is not a caught mutant: only the contract message counts.
  const caught = (run, message) => assert.rejects(run, error => error.code === 'ERR_ASSERTION' && error.message.split('\n')[0] === message);
  // The unmutated module passes every scenario; a message is a real assertion of the test.
  const pristineEnv = (await load()).env;
  await deltaScenario(pristineEnv);
  const rebuild = async env => {
    const state = await rig({ ui: { selected: T } });
    state.host = env.nativeHistory(state.ports);
    await opened(state);
    state.host.receive(T, [...transcript(T, 'REBUILT'), foreign()], false, 1);
    assert.deepEqual(state.session().messages.map(message => message.text), ['hi', 'REBUILT'], EXPECTED.from_mismatch_accepted);
    assert.equal(state.host.read().seen.x1, undefined, EXPECTED.trace_check_skipped);
  };
  await rebuild(pristineEnv);
  for (const name of Object.keys(EXPECTED)) {
    const mutant = (await load({ mutations: [name] })).env;
    const run = name === 'from_mismatch_accepted' || name === 'trace_check_skipped' ? rebuild : deltaScenario;
    await caught(() => run(mutant), EXPECTED[name]);
    // The mutant differs from the pristine copy by its anchored replacement only.
    assert.equal((await load({ mutations: [name] })).text.includes(MUTATIONS[name][0][1]), true, `${name}: the replacement must be in the copy`);
  }
  // An anchor that is not in the copy is a generator error, not a mutation.
  assert.throws(() => applyMutations('nothing here', ['trace_check_skipped']), /mutation trace_check_skipped: anchor is not unique/);
});

test('CANOPUS without the pinned commit is an error, never a skip', options, async () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const empty = scratch('history wrong ');
  assert.throws(() => createHistoryReference(here, empty), error => error.message === `CANOPUS=${here} does not contain commit ${SHA}`);
  assert.deepEqual(readdirSync(empty), [], 'a refused generation writes nothing');
  const plain = scratch('history plain ');
  const repo = path.join(plain, 'not a repo');
  mkdirSync(repo);
  assert.throws(() => createHistoryReference(repo, empty), /does not contain commit/);
  assert.throws(() => createHistoryReference(canopus, plain), /must be empty/);
});
