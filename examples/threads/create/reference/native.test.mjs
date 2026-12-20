// Executable reference of the first-send-from-draft stage of Canopus at the pinned commit (sendOwnerMessage).
// CANOPUS=<checkout containing the commit> node --test examples/threads/create/reference/native.test.mjs
// No CANOPUS → explicit skip. A checkout without the commit → failure. See README.md.
import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createReference, declaration, MUTATIONS } from './native.mjs';

const canopus = process.env.CANOPUS;
// Only this file needs the variable; nothing else is skipped.
const options = { skip: canopus ? false : 'CANOPUS is not set: the pinned Canopus checkout is required' };

const TRACE = 'thr_fixture';
const SENTINEL = 'sendMessage result';
const MESSAGE = 'ref: host editor must keep the text when the first message is not sent';
// One contract message per mutant: the mutant must fail exactly there, by behaviour.
const EXPECTED = {
  creation_client_turn: 'session_created.creation_client must be the id of the reserved first message',
  workspace_explicit_false: 'session_created.workspace_explicit must be true: the new UI always states the chosen place',
  daemon_id_local: 'an explicitly chosen daemon id must be reported in session_created.daemon_id',
};

const dirs = [];
/** A fresh empty directory with spaces in its name, removed after the run. */
function scratch() {
  const dir = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), 'create reference '));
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
  const file = createReference(canopus, scratch(), { mutations });
  const loaded = { env: await import(pathToFileURL(file).href), text: readFileSync(file, 'utf8'), file };
  if (!mutations.length) pristine = loaded;
  return loaded;
}

test('a declaration closes only with the line of its own kind, never at a bogus offset', options, async () => {
  const notFound = (source, line, label) => assert.throws(() => declaration(source, line, label), error => error.message.split('\n')[0] === `${label}: closing line not found`);
  const fn = 'export function normalizeRoute(value) {\n  return value;\n';
  const list = 'export const ROUTES = Object.freeze([\n  1,\n';
  // No closing line at all.
  notFound(fn, 'export function normalizeRoute(value) {', 'normalizeRoute');
  // A closing line exists, but only before the declaration.
  notFound('}\n' + fn, 'export function normalizeRoute(value) {', 'normalizeRoute');
  // An array without its terminator is not closed by a later function.
  notFound(list, 'export const ROUTES = Object.freeze([', 'ROUTES');
  // Swapped closing lines: refused even though the right kind follows further on.
  notFound(fn + ']);\n' + '}\n', 'export function normalizeRoute(value) {', 'normalizeRoute');
  notFound(list + '}\n' + ']);\n', 'export const ROUTES = Object.freeze([', 'ROUTES');
  notFound(fn + ']);\n', 'export function normalizeRoute(value) {', 'normalizeRoute');
  notFound(list + '}\n', 'export const ROUTES = Object.freeze([', 'ROUTES');
  // Positive: a function stops at its brace, an array at its terminator, whatever follows.
  assert.equal(declaration(fn + '}\n', 'export function normalizeRoute(value) {', 'normalizeRoute'), fn + '}\n');
  assert.equal(declaration(fn + '}\nconst r = Object.freeze([\n]);\n', 'export function normalizeRoute(value) {', 'normalizeRoute'), fn + '}\n');
  assert.equal(declaration(list + ']);\nfunction next() {\n}\n', 'export const ROUTES = Object.freeze([', 'ROUTES'), list + ']);\n');
  assert.equal(declaration(list + ']);\n', 'export const ROUTES = Object.freeze([', 'ROUTES'), list + ']);\n');
  assert.equal(declaration("export const DEFAULT_ROUTE = 'interactive';\nexport const X = 2;\n", "export const DEFAULT_ROUTE = 'interactive';", 'DEFAULT_ROUTE'), "export const DEFAULT_ROUTE = 'interactive';");
});

const sleep = () => new Promise(resolve => setImmediate(resolve));
const settle = async (times = 8) => { for (let i = 0; i < times; i += 1) await sleep(); };
const deferred = () => { let release, reject; const promise = new Promise((resolve, fail) => { release = resolve; reject = fail; }); return { promise, release, reject }; };

const local = over => ({ id: 'local', transport: 'direct', status: 'online', agents: [{ id: 'a1', available: true }], ...over });
const remote = over => ({ id: 'remote', transport: 'ssh', status: 'online', agents: [], ...over });
const project = over => ({ id: 'p', project: 'proj', defaultDaemon: 'remote', daemonSources: { local: '/hub/p', remote: '/node/p' }, folders: [{ path: '/w', repo: true, branch: 'main' }], ...over });
const draft = over => ({ draft: true, agent: 'a1', route: 'interactive', worktree: true, projectId: 'p', project: 'proj', folder: '/w', ...over });
/** The page state `ui`, read by reference exactly as in app.js. */
const page = (over = {}) => ({ projects: [project()], daemonsLoaded: true, availableDaemons: [local(), remote()], historyPending: new Set(), interruptPending: new Set(), restoreQueued: new Map(), handoffStatus: new Map(), ...over });

/** Ports with the call shape of the original; every call is recorded, the result comes from `behaviour`. */
function rig({ session = draft(), sessions, ui = page(), ports = {}, behaviour = {} } = {}) {
  const calls = [];
  const record = name => (...args) => { calls.push({ name, args }); const out = behaviour[name]; return typeof out === 'function' ? out(...args) : out ?? true; };
  const model = { sessions: sessions ?? (session ? { [TRACE]: session } : {}) };
  const bound = { model, ui, delivery: { unknown: record('delivery.unknown'), failed: record('delivery.failed') } };
  for (const name of ['send', 'sendMessage', 'addDelivery', 'flash', 'render', 'watchCreated', 'loadProjects', 'refreshDaemons', 'connectDraftDaemon']) bound[name] = record(name);
  // The original calls .catch on the refresh result: the port must return a Promise.
  if (!('refreshDaemons' in behaviour)) bound.refreshDaemons = (...args) => { calls.push({ name: 'refreshDaemons', args }); return Promise.resolve(true); };
  if (!behaviour.sendMessage) bound.sendMessage = (...args) => { calls.push({ name: 'sendMessage', args }); return SENTINEL; };
  Object.assign(bound, ports);
  // The state object is the ports bag itself: model, ui, delivery and the recorded functions.
  return Object.assign(bound, { calls, names: () => calls.map(call => call.name), of: name => calls.filter(call => call.name === name).map(call => call.args), host: null });
}
const created = state => state.of('send')[0];
/** The session_created input of a local draft with the project, plus `extra`. */
const omit = (object, ...keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
const base = (extra = {}) => ({ name: 'hello world', agent: 'a1', route: 'interactive', worktree: true, creation_client: 'id-2', workspace_explicit: true, ...extra });
const noProject = extra => base({ worktree: false, ...extra });
const FIRST_EVENT = (text = 'hello world', images = [], extra = {}) => ({ id: 'id-2', trace: TRACE, step: 0, kind: 'user_message', input: { text, turn: 'id-1', images, ...extra }, time: 0 });
const RESERVED = { id: 'id-2', clientTurn: 'id-1' };
/** The call order of a successful creation. */
const CREATED_ORDER = ['addDelivery', 'send', 'watchCreated', 'sendMessage'];
/** Everything a successful creation passes to the ports, checked in full. */
function assertCreated(state, input, { text = 'hello world', images = [], eventExtra = {}, call = [], origin = '' } = {}) {
  assert.deepEqual(state.names().filter(name => !name.startsWith('delivery.') && name !== 'render' && name !== 'flash' && name !== 'loadProjects' && name !== 'refreshDaemons' && name !== 'connectDraftDaemon'), CREATED_ORDER);
  assert.deepEqual(state.of('addDelivery'), [[FIRST_EVENT(text, images, eventExtra)]]);
  assert.equal(created(state).length, 4, 'send must receive exactly (kind, trace, step, input)');
  assert.deepEqual(created(state).slice(0, 3), ['session_created', TRACE, 0]);
  assert.equal(input.creation_client, state.of('addDelivery')[0][0].id, EXPECTED.creation_client_turn);
  assert.equal(created(state)[3].creation_client, input.creation_client, EXPECTED.creation_client_turn);
  assert.equal(created(state)[3].workspace_explicit, true, EXPECTED.workspace_explicit_false);
  assert.deepEqual(Object.keys(created(state)[3]).sort(), Object.keys(input).sort(), EXPECTED.daemon_id_local);
  assert.deepEqual(created(state)[3], input);
  assert.deepEqual(state.of('watchCreated'), [[TRACE]]);
  // urgent / asText reach sendMessage exactly as they reached sendOwnerMessage (undefined included).
  assert.deepEqual(state.of('sendMessage'), [[TRACE, text, images, RESERVED, call[3], call[4], origin]]);
  assert.equal(state.ui.awaiting, TRACE, 'ui.awaiting names the thread whose session is being created');
  assert.deepEqual(state.of('flash'), []);
  assert.deepEqual(state.names().filter(name => name.startsWith('delivery.')), []);
}

test('generated module is plain browser ESM and touches no shared global', options, async () => {
  const { env, text } = await load();
  assert.equal(text.includes('node:'), false, 'generated module must not import node builtins');
  assert.equal(/^import /m.test(text), false, 'generated module must not import anything');
  assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(text), false);
  assert.deepEqual(Object.keys(env), ['nativeHost']);
  const before = new Set(Reflect.ownKeys(globalThis));
  // Two hosts of one module instance wait in turn: registry of A, checkout of B, released B then A.
  const registry = deferred(); const checkout = deferred();
  const a = rig({ session: draft({ agent: 'a1' }), ui: page({ projects: null }), behaviour: { loadProjects: () => registry.promise } });
  const b = rig({ session: draft({ agent: 'a2', projectId: undefined, project: undefined, folder: undefined }), ui: page({ availableDaemons: [local({ agents: [{ id: 'a2', available: true }] })] }) });
  a.host = env.nativeHost(a); b.host = env.nativeHost(b);
  b.host.checkout(checkout.promise);
  const pendingA = a.host.send(TRACE, 'from a', []);
  const pendingB = b.host.send(TRACE, 'from b', []);
  await settle();
  assert.deepEqual(a.names(), ['loadProjects'], 'A waits for the registry only');
  assert.deepEqual(b.names(), [], 'B waits for its checkout only');
  assert.equal(a.host.model(), a.model); assert.equal(b.host.model(), b.model);
  a.host.replace({ sessions: { [TRACE]: draft({ agent: 'a3' }) } });
  assert.equal(b.host.model(), b.model, 'replace() of one host does not touch the other');
  a.ui.projects = [project()];
  // As the original `finally` does: a finished checkout is cleared before it resolves.
  b.host.checkout(null);
  checkout.release(); await settle();
  assert.equal(await pendingB, SENTINEL, 'a host waiting on a checkout is not held by another host');
  assertCreated(b, noProject({ name: 'from b', agent: 'a2', daemon_id: 'local' }), { text: 'from b' });
  assert.deepEqual(a.names(), ['loadProjects'], 'A is still waiting');
  assert.equal(b.host.model().sessions[TRACE].agent, 'a2');
  // The two hosts hold two models: neither send, replace or creation of one reaches the other.
  assert.notEqual(a.host.model(), b.host.model());
  assert.deepEqual(a.host.model().sessions[TRACE].agent, 'a3');
  assert.equal(a.ui.awaiting, undefined); assert.equal(b.ui.awaiting, TRACE);
  registry.release(); await settle();
  assert.equal(await pendingA, SENTINEL);
  assertCreated(a, base({ name: 'from a', agent: 'a3', daemon_id: 'remote', environment_mode: 'worktree', project: 'proj', project_id: 'p', folder: '/w' }), { text: 'from a' });
  assert.equal(a.host.model().sessions[TRACE].agent, 'a3');
  assert.equal(b.host.model().sessions[TRACE].agent, 'a2');
  assert.equal(a.ui.awaiting, TRACE); assert.equal(b.ui.awaiting, TRACE);
  assert.deepEqual([...Reflect.ownKeys(globalThis)].filter(key => !before.has(key)), []);
});

test('the unmutated module is generated once per run; mutants get their own copies', options, async () => {
  const first = await load(); const second = await load();
  assert.equal(first, second);
  // An independent generation of the same tree is byte-identical to the cached one.
  const again = createReference(canopus, scratch());
  assert.equal(readFileSync(again, 'utf8'), first.text);
  assert.equal((await import(pathToFileURL(again).href)).nativeHost.length, 1);
  const mutant = await load({ mutations: ['workspace_explicit_false'] });
  assert.notEqual(mutant.file, first.file);
  assert.equal(mutant.text.includes('input.workspace_explicit = false;'), true);
  assert.equal(first.text.includes('input.workspace_explicit = true;'), true);
});

test('local draft without project: no daemon_id, worktree false, no registry wait', options, async () => {
  const { env } = await load();
  const state = rig({ session: draft({ projectId: undefined, project: undefined, folder: undefined }), ui: page({ projects: null, availableDaemons: [] }) });
  state.host = env.nativeHost(state);
  assert.equal(state.host.send(TRACE, 'hello world', []), SENTINEL);
  assertCreated(state, noProject());
  assert.deepEqual(state.of('loadProjects'), []);
  assert.equal(TRACE in state.host.model().sessions, true, 'dropDrafts keeps the draft of the sending thread');
});

test('local draft with project: full input, computed local daemon_id, no environment_mode', options, async () => {
  const { env } = await load();
  const session = draft({ agentProfile: 'prof', lifecycleOwner: 'owner', parent: 'thr_parent', approvals: { edits: 'auto' }, branch: 'dev', sourceBranch: 'feat/x', source: { family: 'fam', model: 'm-1', effort: 'high' } });
  const state = rig({ session, ui: page({ availableDaemons: [local()] }) });
  state.host = env.nativeHost(state);
  const images = [];
  assert.equal(state.host.send(TRACE, 'hello world', images, true, true, false, 'queue-1'), SENTINEL);
  assertCreated(state, base({ agent_profile: 'prof', lifecycle_owner: 'owner', source: session.source, parent: 'thr_parent', source_branch: 'feat/x', daemon_id: 'local', project: 'proj', project_id: 'p', folder: '/w', branch: 'dev', approvals: { edits: 'auto' } }),
    { images, eventExtra: { as_text: true }, call: [undefined, undefined, undefined, true, true, false], origin: 'queue-1' });
});

test('session_created input: agent profile, parent, approvals, branch, source and model placement', options, async () => {
  const { env } = await load();
  const session = draft({ agentProfile: 'prof', lifecycleOwner: 'owner', parent: 'thr_parent', approvals: { edits: 'auto' }, branch: 'dev', sourceBranch: 'feat/x', source: { family: 'fam', model: 'm-1', effort: 'high' } });
  const state = rig({ session, ui: page({ availableDaemons: [local()] }) });
  state.host = env.nativeHost(state);
  state.host.send(TRACE, 'hello world', []);
  assert.deepEqual(created(state)[3], {
    name: 'hello world', agent: 'a1', route: 'interactive', worktree: true, creation_client: 'id-2',
    agent_profile: 'prof', lifecycle_owner: 'owner', source: { family: 'fam', model: 'm-1', effort: 'high' }, parent: 'thr_parent',
    workspace_explicit: true, source_branch: 'feat/x', daemon_id: 'local', project: 'proj', project_id: 'p', folder: '/w', branch: 'dev', approvals: { edits: 'auto' },
  });
  assert.deepEqual(created(state)[3].source, session.source, 'the model is carried only inside input.source, by reference');
  // Without draft.source the key is absent: this stage sends no model of its own.
  const plain = rig({ session: draft(), ui: page({ availableDaemons: [local()] }) });
  plain.host = env.nativeHost(plain);
  plain.host.send(TRACE, 'hello world', []);
  assert.deepEqual(created(plain)[3], base({ daemon_id: 'local', project: 'proj', project_id: 'p', folder: '/w' }));
  assert.equal('parent' in created(plain)[3], false);
  // Without a profile / owner the optional keys are absent.
  assert.deepEqual(Object.keys(created(plain)[3]).sort(), Object.keys(created(state)[3]).filter(key => !['agent_profile', 'lifecycle_owner', 'source', 'source_branch', 'branch', 'approvals', 'parent'].includes(key)).sort());
});

test('session_created input: fork and handoff origin', options, async () => {
  const { env } = await load();
  const run = over => { const state = rig({ session: draft(over), ui: page({ availableDaemons: [local()] }) }); state.host = env.nativeHost(state); state.host.send(TRACE, 'hello world', []); return created(state)[3]; };
  const fork = run({ sourceThread: 'thr_src', originKind: 'fork', forkSequence: 7 });
  assert.equal(fork.fork_from, 'thr_src'); assert.equal(fork.source_seq_end, 7); assert.equal('continuation_from' in fork, false);
  const handoff = run({ sourceThread: 'thr_src', originKind: 'handoff' });
  assert.equal(handoff.continuation_from, 'thr_src'); assert.equal('fork_from' in handoff, false); assert.equal('source_seq_end' in handoff, false);
  const other = run({ sourceThread: 'thr_src', originKind: 'side', forkSequence: 7 });
  assert.equal('fork_from' in other, false); assert.equal('continuation_from' in other, false); assert.equal('source_seq_end' in other, false);
  const noSeq = run({ sourceThread: 'thr_src', originKind: 'fork' });
  assert.equal(noSeq.fork_from, 'thr_src'); assert.equal('source_seq_end' in noSeq, false);
});

test('explicit remote daemon_id: worktree, checkout, planning, reuse', options, async () => {
  const { env } = await load();
  const input = over => { const state = rig({ session: draft({ daemonId: 'remote', ...over }) }); state.host = env.nativeHost(state); state.host.send(TRACE, 'hello world', []); return created(state)[3]; };
  const remoteBase = { daemon_id: 'remote', project: 'proj', project_id: 'p', folder: '/w' };
  assert.deepEqual(input({}), base({ ...remoteBase, environment_mode: 'worktree' }), 'a remote worktree is reported as environment_mode=worktree');
  assert.deepEqual(input({ worktree: false }), base({ ...remoteBase, worktree: false, environment_mode: 'checkout' }));
  assert.deepEqual(input({ worktree: undefined }), base({ ...remoteBase, worktree: false, environment_mode: 'checkout' }), 'only worktree === true gives a worktree');
  assert.deepEqual(input({ route: 'planning' }), base({ ...remoteBase, route: 'planning', worktree: false, environment_mode: 'checkout' }), 'planning never gets a worktree');
  assert.deepEqual(input({ route: 'planning', worktree: false }), base({ ...remoteBase, route: 'planning', worktree: false, environment_mode: 'checkout' }));
  assert.deepEqual(input({ environmentPath: '/env/x' }), base({ ...remoteBase, environment_mode: 'reuse', environment_path: '/env/x' }), 'reuse wins over worktree/checkout and keeps worktree');
  assert.deepEqual(input({ environmentPath: '/env/x', worktree: false }), base({ ...remoteBase, worktree: false, environment_mode: 'reuse', environment_path: '/env/x' }));
  assert.deepEqual(input({ environmentPath: '' }), base({ ...remoteBase, environment_mode: 'worktree' }), 'an empty path is not a reuse');
});

test('daemon_id: computed from the project default, absent without choice, parent alone', options, async () => {
  const { env } = await load();
  const input = (over, daemons = [remote()]) => { const state = rig({ session: draft(over), ui: page({ availableDaemons: daemons }) }); state.host = env.nativeHost(state); state.host.send(TRACE, 'hello world', []); return created(state)[3]; };
  const withProject = { project: 'proj', project_id: 'p', folder: '/w' };
  assert.deepEqual(input({}), base({ ...withProject, daemon_id: 'remote', environment_mode: 'worktree' }), 'no choice: the project default daemon is computed and, being remote, reported');
  // Local non-direct daemon, no choice: the id is computed but not reported.
  const sshLocal = [local({ transport: 'ssh' })];
  assert.deepEqual(input({}, sshLocal), base({ ...withProject }), 'a computed local daemon is not reported without a choice');
  assert.deepEqual(input({ parent: 'thr_parent' }, sshLocal), base({ ...withProject, parent: 'thr_parent', daemon_id: 'local' }), 'a parent with a computed daemon id reports it');
  assert.deepEqual(input({ parent: 'thr_parent', daemonId: 'local' }, sshLocal), base({ ...withProject, parent: 'thr_parent', daemon_id: 'local' }), 'a parent with a daemon id reports it');
  assert.deepEqual(input({}, []), base({ ...withProject }), 'no daemons at all: empty daemon id is not reported');
  assert.deepEqual(input({ daemonId: 'remote' }, [remote({ transport: 'daemon' })]), base({ ...withProject, daemon_id: 'remote', environment_mode: 'worktree' }), EXPECTED.daemon_id_local);
  // A chosen id that is absent from the daemon list is always refused, whatever else is true (see `absent`).
  // The chosen daemon is absent from the list while the project has its folder: refused like a missing folder.
  const absent = rig({ session: draft({ daemonId: 'remote' }), ui: page({ availableDaemons: [local()] }) });
  absent.host = env.nativeHost(absent);
  assert.equal(absent.host.send(TRACE, 'hello world', []), false);
  assert.deepEqual(absent.names(), ['flash']);
  assert.deepEqual(absent.of('flash'), [['У проекта нет рабочей папки на этом демоне.']]);
  assert.deepEqual(input({ daemonId: 'remote' }), base({ ...withProject, daemon_id: 'remote', environment_mode: 'worktree' }), EXPECTED.daemon_id_local);
});

test('workspace: no folder, non-git folder, explicit off, source branch without project', options, async () => {
  const { env } = await load();
  const run = (over, projects = [project()], daemons = [local()]) => { const state = rig({ session: draft(over), ui: page({ projects, availableDaemons: daemons }) }); state.host = env.nativeHost(state); state.host.send(TRACE, 'hello world', []); return created(state)[3]; };
  const localProject = { daemon_id: 'local', project: 'proj', project_id: 'p' };
  assert.deepEqual(run({ folder: undefined }), base({ ...omit(localProject, 'folder'), worktree: false }), 'no folder: worktree false, no folder key');
  assert.equal('folder' in run({ folder: undefined }), false);
  assert.deepEqual(run({}, [project({ folders: [{ path: '/w', repo: false }] })]), base({ ...localProject, worktree: false, folder: '/w' }), 'local non-git folder: session is created without a tree');
  assert.deepEqual(run({ worktree: false }), base({ ...localProject, worktree: false, folder: '/w' }));
  assert.deepEqual(run({ worktree: undefined }), base({ ...localProject, worktree: true, folder: '/w' }), 'an unset worktree switch means on');
  assert.deepEqual(run({ projectId: undefined, project: undefined, folder: undefined, sourceBranch: 'feat/x' }, [project()], []), noProject(), 'source branch needs a project');
  assert.deepEqual(run({ sourceBranch: 'feat/x', branch: '' }), base({ ...localProject, folder: '/w', source_branch: 'feat/x' }), 'an empty branch is not sent');
});

test('refusals before any port is called: turn problem, offline / revoked daemon, agent, missing source', options, async () => {
  const { env } = await load();
  const refused = (state, flashes) => { state.host = env.nativeHost(state); assert.equal(state.host.send(TRACE, 'hello world', []), false); assert.deepEqual(state.of('flash').map(args => args[0]), flashes); assert.deepEqual(state.names(), ['flash']); assert.equal(TRACE in state.host.model().sessions, true); assert.equal(state.ui.awaiting, undefined); };
  refused(rig({ session: draft({ daemonId: 'remote' }), ui: page({ availableDaemons: [local(), remote({ turn_compatibility: { interactive: { message: 'no turns here' } } })] }) }), ['no turns here']);
  refused(rig({ session: { agent: 'a1', route: 'interactive', daemonId: 'remote' }, ui: page({ availableDaemons: [local(), remote({ turn_compatibility: { interactive: { message: 'no turns here' } } })] }) }), ['no turns here']);
  for (const status of ['offline', 'revoked']) {
    const state = rig({ session: draft({ daemonId: 'remote' }), ui: page({ availableDaemons: [local(), remote({ status })] }) });
    state.host = env.nativeHost(state);
    assert.equal(state.host.send(TRACE, 'hello world', []), false, `a ${status} daemon must refuse the first send`);
    assert.deepEqual(state.of('flash'), [['daemon.unavailable:remote']]);
    assert.deepEqual(state.names(), ['flash']);
  }
  refused(rig({ session: draft({ daemonId: 'local' }), ui: page({ availableDaemons: [local({ agents: [{ id: 'a1', available: false }], reason: 'pick another' })] }) }), ['pick another']);
  refused(rig({ session: draft({ daemonId: 'local' }), ui: page({ availableDaemons: [local({ agents: [] })] }) }), ['Выберите агента, доступного на этом демоне.']);
  refused(rig({ session: draft(), ui: page({ projects: [project({ daemonSources: {} })], availableDaemons: [local()] }) }), ['У проекта нет рабочей папки на этом демоне.']);
});

test('daemon without a source folder: connectDraftDaemon decides, the draft is re-read after it', options, async () => {
  const { env } = await load();
  const gate = deferred();
  const state = rig({ session: draft({ daemonId: 'remote' }), ui: page({ projects: [project({ daemonSources: { local: '/hub/p' } })] }), ports: { connectDraftDaemon: (...args) => { state.calls.push({ name: 'connectDraftDaemon', args }); return gate.promise; } } });
  state.host = env.nativeHost(state);
  const pending = state.host.send(TRACE, 'hello world', []);
  assert.equal(typeof pending?.then, 'function');
  assert.deepEqual(state.names(), ['connectDraftDaemon']);
  assert.deepEqual(state.of('connectDraftDaemon'), [[TRACE, state.ui.projects[0], 'remote', true]]);
  state.ui.projects = [project({ daemonSources: { local: '/hub/p', remote: '/node/p' } })];
  gate.release(true); await settle();
  assert.equal(await pending, SENTINEL);
  assertCreated(state, base({ daemon_id: 'remote', environment_mode: 'worktree', project: 'proj', project_id: 'p', folder: '/w' }));
  assert.equal(state.of('connectDraftDaemon').length, 1);

  // The port must return a Promise: a plain value is a TypeError in the original code as well.
  const no = rig({ session: draft({ daemonId: 'remote' }), ui: page({ projects: [project({ daemonSources: { local: '/hub/p' } })] }), behaviour: { connectDraftDaemon: () => Promise.resolve(false) } });
  no.host = env.nativeHost(no);
  assert.equal(await no.host.send(TRACE, 'hello world', []), false, MESSAGE);
  assert.deepEqual(no.names(), ['connectDraftDaemon']);

  const broken = rig({ session: draft({ daemonId: 'remote' }), ui: page({ projects: [project({ daemonSources: { local: '/hub/p' } })] }), behaviour: { connectDraftDaemon: () => Promise.reject(new Error('tunnel down')) } });
  broken.host = env.nativeHost(broken);
  // The recursive entry after the connection has registryWaited = false: a registry that is not ready is awaited again.
  const again = rig({ session: draft({ daemonId: 'remote' }), ui: page({ projects: [project({ daemonSources: { local: '/hub/p' } })] }), behaviour: { connectDraftDaemon: () => Promise.resolve(true) } });
  again.host = env.nativeHost(again);
  const retried = again.host.send(TRACE, 'hello world', []);
  again.ui.projects = null;
  await settle();
  assert.deepEqual(again.names(), ['connectDraftDaemon', 'loadProjects', ...CREATED_ORDER], 'after the connection the registry wait runs again when the list is gone');
  assert.equal(await retried, SENTINEL);
  await assert.rejects(broken.host.send(TRACE, 'hello world', []), /tunnel down$/, 'a failed connection rejects the send: the caller sees no boolean');
  assert.deepEqual(broken.names(), ['connectDraftDaemon']);
});

test('registry wait: one load, the project may be gone, the daemons refresh may fail, both waits chain', options, async () => {
  const { env } = await load();
  // The reloaded list lost the project: the session is created without it and with the first daemon.
  const lost = rig({ ui: page({ projects: null }), behaviour: { loadProjects: async () => { lost.ui.projects = [project({ id: 'other' })]; } } });
  lost.host = env.nativeHost(lost);
  assert.equal(typeof lost.host.send(TRACE, 'hello world', [])?.then, 'function');
  assert.deepEqual(lost.names(), ['loadProjects']);
  await settle();
  assert.deepEqual(lost.names(), ['loadProjects', ...CREATED_ORDER]);
  assert.deepEqual(created(lost)[3], base({ daemon_id: 'local', project: 'proj', project_id: 'p', folder: '/w' }), 'the project is not found after the wait: its keys come from the draft, daemon is the first of the list, worktree stays on');
  // The list is still missing: no second wait (registryWaited), same result.
  const still = rig({ ui: page({ projects: null }) });
  still.host = env.nativeHost(still);
  await settle();
  assert.equal(await still.host.send(TRACE, 'hello world', []), SENTINEL);
  assert.equal(still.of('loadProjects').length, 1, 'the registry is awaited at most once');
  assert.deepEqual(created(still)[3], base({ daemon_id: 'local', project: 'proj', project_id: 'p', folder: '/w' }));
  // Only the daemons are missing: refreshDaemons is called, its failure is swallowed.
  const daemons = rig({ ui: page({ daemonsLoaded: false }), behaviour: { refreshDaemons: () => Promise.reject(new Error('daemon list unavailable')) } });
  daemons.host = env.nativeHost(daemons);
  assert.equal(await daemons.host.send(TRACE, 'hello world', []), SENTINEL);
  assert.deepEqual(daemons.names(), ['refreshDaemons', ...CREATED_ORDER]);
  assert.deepEqual(created(daemons)[3], base({ daemon_id: 'remote', environment_mode: 'worktree', project: 'proj', project_id: 'p', folder: '/w' }));
  // Both are missing: one load and one refresh run together, then one creation.
  const both = rig({ ui: page({ projects: null, daemonsLoaded: false }) });
  both.host = env.nativeHost(both);
  await settle();
  assert.equal(await both.host.send(TRACE, 'hello world', []), SENTINEL);
  assert.deepEqual(both.names(), ['loadProjects', 'refreshDaemons', ...CREATED_ORDER]);
});

test('registry wait: a draft without project or daemon never waits', options, async () => {
  const { env } = await load();
  const state = rig({ session: draft({ projectId: undefined, project: undefined, folder: undefined }), ui: page({ projects: null, daemonsLoaded: false, availableDaemons: [] }) });
  state.host = env.nativeHost(state);
  assert.equal(state.host.send(TRACE, 'hello world', []), SENTINEL, 'the result is synchronous');
  assertCreated(state, noProject());
  assert.deepEqual(state.of('loadProjects'), []);
  assert.deepEqual(state.of('refreshDaemons'), []);
});

test('registry wait: the page selection read after the wait is the current one', options, async () => {
  const { env } = await load();
  const gate = deferred();
  const state = rig({ session: draft(), ui: page({ projects: null, availableDaemons: [remote()] }), behaviour: { loadProjects: () => gate.promise } });
  state.host = env.nativeHost(state);
  const pending = state.host.send(TRACE, 'hello world', []);
  state.ui.projects = [project({ id: 'q', project: 'other', defaultDaemon: undefined, daemonSources: { local: '/hub/q' }, folders: [{ path: '/q', repo: true }] })];
  state.ui.availableDaemons = [local({ agents: [{ id: 'a1', available: true }, { id: 'a9', available: true }] }), remote({ status: 'offline' })];
  state.host.replace({ sessions: { [TRACE]: draft({ agent: 'a9', projectId: 'q', project: 'other', folder: '/q', route: 'planning', worktree: false }) } });
  gate.release(); await settle();
  assert.equal(await pending, SENTINEL);
  assertCreated(state, base({ agent: 'a9', route: 'planning', worktree: false, daemon_id: 'local', project: 'other', project_id: 'q', folder: '/q' }));
  assert.equal(state.host.model().sessions[TRACE].agent, 'a9', 'replace() is the model the stage works with');
});

test('checkout wait: send stays pending, then uses the current page selection', options, async () => {
  const { env } = await load();
  for (const kind of ['setter', 'function']) {
    const gate = deferred();
    let current = null;
    const state = rig({ session: draft({ daemonId: 'remote' }), ports: kind === 'function' ? { checkout: () => current } : {} });
    state.host = env.nativeHost(state);
    const arm = value => { if (kind === 'function') current = value; else state.host.checkout(value); };
    arm(gate.promise);
    const pending = state.host.send(TRACE, 'hello world', [], false, false, false, 'queue-7');
    assert.notEqual(pending, SENTINEL);
    assert.equal(typeof pending?.then, 'function');
    await settle();
    assert.deepEqual(state.names(), [], 'nothing is created while the checkout connection is running');
    state.ui.projects = [project({ id: 'q', project: 'other', daemonSources: { local: '/hub/q' }, folders: [{ path: '/q', repo: false }] })];
    state.ui.availableDaemons = [local()];
    state.host.replace({ sessions: { [TRACE]: draft({ projectId: 'q', project: 'other', folder: '/q' }) } });
    // As the original `finally` does: the finished checkout is cleared before it resolves, or the
    // recursive entry would wait on it again without end.
    arm(null);
    gate.release(); await settle();
    assert.equal(await pending, SENTINEL);
    assertCreated(state, base({ daemon_id: 'local', worktree: false, project: 'other', project_id: 'q', folder: '/q' }), { call: [undefined, undefined, undefined, false, false, false], origin: 'queue-7' });
    assert.deepEqual(state.of('loadProjects'), []);
  }
});

test('checkout wait: started during the registry wait, awaited too; a rejected checkout rejects the send', options, async () => {
  const { env } = await load();
  const registry = deferred(); const checkout = deferred();
  const state = rig({ ui: page({ projects: null }) });
  state.host = env.nativeHost(state);
  const pending = state.host.send(TRACE, 'hello world', []);
  state.ui.projects = [project()];
  state.host.checkout(checkout.promise);
  registry.release(); await settle();
  assert.deepEqual(state.names(), ['loadProjects']);
  state.host.checkout(null);
  checkout.release(); await settle();
  assert.equal(await pending, SENTINEL);
  assert.deepEqual(state.names(), ['loadProjects', ...CREATED_ORDER]);

  const failing = deferred();
  const broken = rig({ session: draft({ daemonId: 'remote' }) });
  broken.host = env.nativeHost(broken);
  broken.host.checkout(failing.promise);
  const rejected = assert.rejects(broken.host.send(TRACE, 'hello world', []), /^Error: checkout failed$/, 'a failed checkout is not swallowed by this stage');
  failing.reject(new Error('checkout failed'));
  await rejected; await settle();
  assert.deepEqual(broken.names(), []);
});

test('draft removed during a wait: no session is created, the message goes to sendMessage', options, async () => {
  const { env } = await load();
  for (const wait of ['registry', 'checkout']) {
    const gate = deferred();
    const state = rig({ ui: wait === 'registry' ? page({ projects: null }) : page(), behaviour: wait === 'registry' ? { loadProjects: () => gate.promise } : {} });
    state.host = env.nativeHost(state);
    if (wait === 'checkout') state.host.checkout(gate.promise);
    const pending = state.host.send(TRACE, 'hello world', []);
    state.host.replace({ sessions: { thr_other: { id: 'thr_other', agent: 'a1', lastStep: 0, messages: [], state: 'idle' } } });
    gate.release(); await settle();
    assert.equal(await pending, SENTINEL);
    assert.deepEqual(state.names(), [...(wait === 'registry' ? ['loadProjects'] : []), 'sendMessage'], `${wait} wait: the thread is gone from the model`);
    assert.deepEqual(state.of('sendMessage'), [[TRACE, 'hello world', [], null, undefined, undefined, '']], MESSAGE);
    assert.deepEqual(state.of('addDelivery'), []);
    assert.equal(state.ui.awaiting, undefined);
    assert.deepEqual(Object.keys(state.host.model().sessions), ['thr_other']);
  }
});

test('storage refusal: nothing is sent, the draft and the text stay', options, async () => {
  const { env } = await load();
  const state = rig({ behaviour: { addDelivery: false } });
  state.host = env.nativeHost(state);
  assert.equal(state.host.send(TRACE, 'keep me', []), false, MESSAGE);
  assert.deepEqual(state.names(), ['addDelivery', 'flash']);
  assert.deepEqual(state.of('addDelivery'), [[FIRST_EVENT('keep me')]]);
  assert.deepEqual(state.of('flash'), [['delivery.storage']]);
  assert.equal(state.host.model(), state.model, 'the model is not replaced');
});

test('send returns false or throws: the draft is handled differently in each case', options, async () => {
  const { env } = await load();
  const session = draft();
  const offline = rig({ session, behaviour: { send: false } });
  offline.host = env.nativeHost(offline);
  assert.equal(offline.host.send(TRACE, 'hello world', []), false, MESSAGE);
  assert.deepEqual(offline.names(), ['addDelivery', 'send', 'delivery.failed', 'render']);
  assert.deepEqual(offline.of('delivery.failed'), [['id-2', 'offline']]);
  assert.deepEqual(offline.of('render'), [[]]);
  assert.notEqual(offline.host.model(), offline.model, 'the draft is put back as a new model');
  assert.equal(offline.host.model().sessions[TRACE], session);
  assert.equal(offline.ui.awaiting, undefined);
  // Another draft is dropped by the same failed send and stays dropped.
  const withOther = rig({ sessions: { [TRACE]: draft(), thr_other: draft() }, behaviour: { send: false } });
  withOther.host = env.nativeHost(withOther);
  assert.equal(withOther.host.send(TRACE, 'hello world', []), false);
  assert.deepEqual(Object.keys(withOther.host.model().sessions), [TRACE]);
  assert.equal(withOther.host.model().sessions[TRACE].draft, true);

  const thrown = rig({ session, behaviour: { send: () => { throw new Error('socket closed'); } } });
  thrown.host = env.nativeHost(thrown);
  assert.equal(thrown.host.send(TRACE, 'hello world', []), false, MESSAGE);
  assert.deepEqual(thrown.names(), ['addDelivery', 'send', 'delivery.unknown']);
  assert.deepEqual(thrown.of('delivery.unknown'), [['id-2']]);
  assert.deepEqual(thrown.of('render'), []);
  // dropDrafts keeps the draft of the sending thread, so after an exception the draft is still there (the
  // same model object when no other draft was dropped); it is not put back explicitly and nothing is re-rendered.
  assert.deepEqual(thrown.host.model().sessions, { [TRACE]: session });
  assert.equal(thrown.host.model(), thrown.model);
  const thrownOther = rig({ sessions: { [TRACE]: draft(), thr_other: draft() }, behaviour: { send: () => { throw new Error('socket closed'); } } });
  thrownOther.host = env.nativeHost(thrownOther);
  assert.equal(thrownOther.host.send(TRACE, 'hello world', []), false);
  assert.deepEqual(Object.keys(thrownOther.host.model().sessions), [TRACE]);
});

test('other drafts are dropped, the draft of the sending thread stays', options, async () => {
  const { env } = await load();
  const live = { id: 'thr_live', agent: 'a1', lastStep: 3, messages: [], state: 'idle' };
  const state = rig({ session: draft(), sessions: { [TRACE]: draft(), thr_other: draft(), thr_live: live } });
  state.host = env.nativeHost(state);
  state.host.send(TRACE, 'hello world', []);
  assert.deepEqual(state.host.model().sessions, { [TRACE]: state.model.sessions[TRACE], thr_live: live });
  const single = rig({ sessions: { [TRACE]: draft({ projectId: undefined, project: undefined, folder: undefined }), thr_other: draft() }, ui: page({ projects: [], availableDaemons: [] }) });
  single.host = env.nativeHost(single);
  single.host.send(TRACE, 'hello world', []);
  assert.deepEqual(Object.keys(single.host.model().sessions), [TRACE]);
});

test('guards before the draft block: handoff phases, restore queue, hub command', options, async () => {
  const { env } = await load();
  const silent = (state, result = false) => { state.host = env.nativeHost(state); assert.equal(state.host.send(TRACE, 'hello world', []), result); assert.deepEqual(state.names(), []); };
  const phase = (over, value) => { const ui = page(); ui.handoffStatus.set(TRACE, value); return rig({ session: draft(over), ui }); };
  silent(phase({}, { phase: 'preparing' }));
  silent(phase({}, { phase: 'selected', previous: 'other-agent' }));
  silent(phase({ pendingQuestion: {} }, { phase: 'selected', previous: 'a1' }));
  silent(phase({ state: 'answering' }, { phase: 'selected', previous: 'a1' }));
  silent(rig({ sessions: {}, ui: (() => { const ui = page(); ui.handoffStatus.set(TRACE, { phase: 'selected', previous: 'a1' }); return ui; })() }));
  silent(phase({}, { phase: 'error', retryable: false }));
  const queued = rig(); queued.ui.restoreQueued.set(TRACE, {}); silent(queued);
  const uncovered = async (state, name) => { state.host = env.nativeHost(state); assert.throws(() => state.host.send(TRACE, 'hello world', []), error => error.message === `reference: uncovered path ${name}`); assert.deepEqual(state.names(), []); };
  await uncovered(phase({}, { phase: 'selected', previous: 'a1' }), 'prepareHandoff');
  // A retryable failure on a draft needs no context switch: the status is cleared and the draft is created.
  const cleared = phase({}, { phase: 'error', retryable: true, source: { family: 'other' } });
  cleared.host = env.nativeHost(cleared);
  assert.equal(cleared.host.send(TRACE, 'hello world', []), SENTINEL);
  assert.equal(cleared.ui.handoffStatus.has(TRACE), false);
  assert.deepEqual(cleared.names(), CREATED_ORDER);
  // On a live thread with another family it is a handoff: uncovered.
  const retried = rig({ session: { agent: 'a1', route: 'interactive', source: { family: 'fam', model: 'm-0' }, messages: [{ role: 'user' }], state: 'idle' }, ui: page() });
  retried.ui.handoffStatus.set(TRACE, { phase: 'error', retryable: true, source: { family: 'other' } });
  await uncovered(retried, 'prepareHandoff');
  const pending = rig(); pending.ui.historyPending.add(TRACE); await uncovered(pending, 'sendAfterRestore');
  const switched = rig({ session: { agent: 'a1', route: 'interactive', source: { family: 'fam', model: 'm-0' }, messages: [{ role: 'user' }], state: 'idle' } });
  await uncovered(switched, 'prepareHandoff');

  // A hub command on a live thread is a plain sendMessage(trace, text).
  const command = rig({ session: { agent: 'a1', route: 'interactive' } });
  command.host = env.nativeHost(command);
  assert.equal(command.host.send(TRACE, '/help', [], true, false), SENTINEL);
  assert.deepEqual(command.of('sendMessage'), [[TRACE, '/help']], 'a hub command does not create a session and carries no options');
  // The same text as text, or from a draft, is a normal first message.
  const asText = rig({ session: { agent: 'a1', route: 'interactive' } });
  asText.host = env.nativeHost(asText);
  asText.host.send(TRACE, '/help', [], false, true, false, 'o');
  assert.deepEqual(asText.names(), ['sendMessage']);
  assert.deepEqual(asText.of('sendMessage'), [[TRACE, '/help', [], null, false, true, 'o']]);
  const fromDraft = rig({ session: draft() });
  fromDraft.host = env.nativeHost(fromDraft);
  fromDraft.host.send(TRACE, '/help', []);
  assert.deepEqual(created(fromDraft)[3].name, '/help');
});

test('a failed handoff that needs no context switch is cleared and the message is sent as a plain one', options, async () => {
  const { env } = await load();
  const ui = page(); ui.handoffStatus.set(TRACE, { phase: 'error', retryable: true, source: { family: 'fam', model: 'm-1' } });
  const state = rig({ session: { agent: 'a1', route: 'interactive', source: { family: 'fam', model: 'm-1' }, messages: [], state: 'idle' }, ui });
  state.host = env.nativeHost(state);
  assert.equal(state.host.send(TRACE, 'hello world', []), SENTINEL);
  assert.equal(ui.handoffStatus.has(TRACE), false);
  assert.deepEqual(state.of('sendMessage'), [[TRACE, 'hello world', [], null, undefined, undefined, '']]);
});

test('deferred source (applyDeferredSource): applied before the message, or blocks it', options, async () => {
  const { env } = await load();
  const deferredSource = { family: 'fam', model: 'm-2' };
  const live = { agent: 'a1', route: 'interactive', source: { family: 'fam', model: 'm-1' }, messages: [], state: 'idle', lastStep: 4 };
  const applied = rig({ session: live, ui: page() });
  applied.ui.handoffStatus.set(TRACE, { phase: 'deferred', source: deferredSource });
  applied.host = env.nativeHost(applied);
  assert.equal(applied.host.send(TRACE, 'hello world', []), SENTINEL);
  assert.deepEqual(applied.names(), ['send', 'sendMessage']);
  assert.deepEqual(applied.of('send'), [['session_source', TRACE, 5, deferredSource]]);
  assert.deepEqual(applied.ui.handoffStatus.get(TRACE), { phase: 'applying', source: deferredSource });

  const busy = rig({ session: { ...live, state: 'answering' }, ui: page() });
  busy.ui.handoffStatus.set(TRACE, { phase: 'deferred', source: deferredSource });
  busy.host = env.nativeHost(busy);
  assert.equal(busy.host.send(TRACE, 'hello world', []), false);
  assert.deepEqual(busy.names(), []);

  const refused = rig({ session: live, behaviour: { send: false } });
  refused.ui.handoffStatus.set(TRACE, { phase: 'deferred', source: deferredSource });
  refused.host = env.nativeHost(refused);
  assert.equal(refused.host.send(TRACE, 'hello world', []), false);
  assert.deepEqual(refused.names(), ['send']);

  const gone = rig({ sessions: {}, ui: page() });
  gone.ui.handoffStatus.set(TRACE, { phase: 'deferred', source: deferredSource });
  gone.host = env.nativeHost(gone);
  assert.equal(gone.host.send(TRACE, 'hello world', []), false);
  assert.equal(gone.ui.handoffStatus.has(TRACE), false);

  const draftState = rig({ session: draft(), ui: page() });
  draftState.ui.handoffStatus.set(TRACE, { phase: 'deferred', source: deferredSource });
  draftState.host = env.nativeHost(draftState);
  assert.equal(draftState.host.send(TRACE, 'hello world', []), SENTINEL);
  // The source is applied first (session_source), then the draft is created as usual.
  assert.deepEqual(draftState.names(), ['send', ...CREATED_ORDER]);
  // The step of session_source is nextStep(model, trace). This incomplete synthetic draft carries no
  // lastStep, so the step is NaN: a property of the fixture, not of the native addDraft (not extracted).
  assert.deepEqual(draftState.of('send'), [['session_source', TRACE, NaN, deferredSource], ['session_created', TRACE, 0, base({ daemon_id: 'remote', environment_mode: 'worktree', project: 'proj', project_id: 'p', folder: '/w' })]]);
  assert.deepEqual(draftState.ui.handoffStatus.get(TRACE), { phase: 'applying', source: deferredSource });
  assert.equal(draftState.host.model().sessions[TRACE], draftState.model.sessions[TRACE]);

  // The same with a complete draft: each object is checked after its own send.
  const stepped = rig({ session: draft({ lastStep: 2 }), ui: page() });
  stepped.ui.handoffStatus.set(TRACE, { phase: 'deferred', source: deferredSource });
  stepped.host = env.nativeHost(stepped);
  assert.equal(stepped.host.send(TRACE, 'second', []), SENTINEL);
  assert.deepEqual(stepped.names(), ['send', ...CREATED_ORDER]);
  assert.deepEqual(stepped.of('send'), [['session_source', TRACE, 3, deferredSource], ['session_created', TRACE, 0, base({ name: 'second', daemon_id: 'remote', environment_mode: 'worktree', project: 'proj', project_id: 'p', folder: '/w' })]]);
  assert.deepEqual(stepped.ui.handoffStatus.get(TRACE), { phase: 'applying', source: deferredSource });
  assert.equal(stepped.host.model().sessions[TRACE].lastStep, 2);
  assert.deepEqual(stepped.of('sendMessage'), [[TRACE, 'second', [], RESERVED, undefined, undefined, '']]);
  // The earlier object is not affected by the later send.
  assert.deepEqual(draftState.names(), ['send', ...CREATED_ORDER]);
  assert.deepEqual(draftState.of('sendMessage')[0][1], 'hello world');
});

test('newId port and images pass through unchanged', options, async () => {
  const { env } = await load();
  let seq = 0;
  const images = [{ name: 'a.png' }];
  const state = rig({ ports: { newId: () => `n-${++seq}` } });
  state.host = env.nativeHost(state);
  state.host.send(TRACE, 'hello world', images);
  assert.deepEqual(state.of('addDelivery'), [[{ id: 'n-2', trace: TRACE, step: 0, kind: 'user_message', input: { text: 'hello world', turn: 'n-1', images }, time: 0 }]]);
  assert.equal(state.of('addDelivery')[0][0].input.images, images);
  assert.equal(created(state)[3].creation_client, 'n-2');
  assert.deepEqual(state.of('sendMessage')[0].slice(1, 4), ['hello world', images, { id: 'n-2', clientTurn: 'n-1' }]);
});

test('mutants of the extracted copy are caught by the contract assertions', options, async () => {
  for (const [name, message] of Object.entries(EXPECTED)) {
    assert.ok(name in MUTATIONS);
    const { env, text } = await load({ mutations: [name] });
    assert.equal(text.includes('node:'), false);
    // The chosen daemon (local, not direct) differs from the project default (remote): only the explicit
    // choice can put its id into the input.
    const state = rig({ session: draft({ daemonId: 'local' }), ui: page({ availableDaemons: [local({ transport: 'ssh' }), remote()] }) });
    state.host = env.nativeHost(state);
    state.host.send(TRACE, 'hello world', []);
    assert.throws(() => assertCreated(state, base({ daemon_id: 'local', project: 'proj', project_id: 'p', folder: '/w' })), error => error.message.split('\n')[0] === message, `mutant ${name} must fail exactly its contract message`);
  }
  const { env } = await load();
  const state = rig({ session: draft({ daemonId: 'local' }), ui: page({ availableDaemons: [local({ transport: 'ssh' }), remote()] }) });
  state.host = env.nativeHost(state);
  state.host.send(TRACE, 'hello world', []);
  assert.doesNotThrow(() => assertCreated(state, base({ daemon_id: 'local', project: 'proj', project_id: 'p', folder: '/w' })));
});
