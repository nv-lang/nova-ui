// Executable reference of the active-turn controls of Canopus at the pinned commit (onCancel, onSteer).
// CANOPUS=<repository containing the commit, bare is accepted> node --test examples/threads/turn/reference/native.test.mjs
// No CANOPUS → the extraction checks are skipped, the loader checks still run.
// A repository without the commit → failure, never a skip. See README.md.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createTurnReference, MUTATIONS } from './native.mjs';

const SHA = 'bcc6b5fb7d19e664dbca670511ee9d4637c4f62b';
const repo = process.env.CANOPUS;
const only = { skip: !repo && 'Set CANOPUS to a repository containing bcc6b5fb' };

const dirs = [];
/** A fresh empty directory with spaces in its name, removed after the run. */
function scratch() {
  const dir = mkdtempSync(path.join(tmpdir(), 'turn reference '));
  dirs.push(dir);
  return dir;
}
/** One git call: a timeout, a missing git or a non-zero status is a failure of the test, not of the code under test. */
function git(args, what) {
  const run = spawnSync('git', args, { encoding: 'utf8', timeout: 60000 });
  assert.equal(run.error, undefined, `${what}: ${run.error?.message}`);
  assert.equal(run.status, 0, `${what}: ${run.stderr.trim()}`);
  return run.stdout;
}
/** A throwaway empty bare repository: valid for git, without the pinned commit. */
function emptyRepository() {
  const dir = scratch();
  git(['init', '--quiet', '--bare', dir], 'git init');
  return dir;
}

test('loader: a non-empty directory is refused before anything is read and keeps its content', () => {
  const dir = scratch();
  writeFileSync(path.join(dir, 'kept.txt'), 'kept\n');
  assert.throws(() => createTurnReference('/not a repository', dir), /must be empty/);
  assert.deepEqual(readdirSync(dir), ['kept.txt']);
  assert.equal(readFileSync(path.join(dir, 'kept.txt'), 'utf8'), 'kept\n');
  for (const missing of ['missing', 'nested/deeper']) {
    assert.throws(() => createTurnReference('/not a repository', path.join(dir, missing)), /must be a directory/);
  }
  assert.deepEqual(readdirSync(dir), ['kept.txt']);
});

test('loader: a wrong CANOPUS fails and leaves the directory empty, it is never a skip', () => {
  const dir = scratch();
  for (const wrong of [emptyRepository(), '/not a repository']) {
    assert.throws(() => createTurnReference(wrong, dir), (error) => error.message.includes('does not contain commit'));
    assert.deepEqual(readdirSync(dir), []);
  }
  assert.throws(() => createTurnReference(undefined, dir), /does not contain commit|git show .* failed/);
  assert.deepEqual(readdirSync(dir), []);
});

test('loader: an unknown mutation is a refusal, nothing is written', only, () => {
  const dir = scratch();
  assert.throws(() => createTurnReference(repo, dir, { mutation: 'nope' }), /unknown mutation/);
  assert.deepEqual(readdirSync(dir), []);
});

test('the reference is the pinned text as a plain module with no page dependencies', only, async () => {
  const dir = realpathSync(scratch());
  const file = createTurnReference(repo, dir);
  assert.equal(file, path.join(dir, 'turn-reference.mjs'));
  assert.deepEqual(readdirSync(dir), ['turn-reference.mjs']);
  const code = readFileSync(file, 'utf8');
  const lines = (name) => git(['-C', repo, 'show', `${SHA}:src/web/${name}`], 'git show ' + name).split('\n');
  const [app, state] = [lines('app.js'), lines('state.js')];
  // Independent expectations: the lines are given by number, not by the generator's table.
  for (const [rows, first, last] of [[state, 93, 95], [state, 98, 101], [app, 421, 425], [app, 1125, 1131], [app, 1264, 1266]]) {
    assert.equal(code.split(rows.slice(first - 1, last).join('\n')).length, 2, `part ${first}-${last} is present exactly once`);
  }
  assert.doesNotMatch(code, /^\s*import\b|\bimport\s*\(|\beval\s*\(|new\s+Function\s*\(|\bnode:|\bwindow\b|\bdocument\b|\bglobalThis\b/m);
  const module = await import(pathToFileURL(file));
  assert.deepEqual(Object.keys(module).sort(), ['makeEvent', 'nextStep', 'turnHost'], 'exports');
  assert.equal(module.turnHost.length, 1, 'turnHost takes one ports object');
});

test.after(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

let clean;
/** The unmutated factory is generated once; every mutant gets its own copy and its own instance. */
async function open(mutation) {
  if (mutation === undefined && clean) return clean;
  const file = createTurnReference(repo, scratch(), { mutation });
  const code = readFileSync(file, 'utf8');
  assert.throws(() => createTurnReference(repo, path.dirname(file)), /must be empty/);
  assert.equal(readFileSync(file, 'utf8'), code);
  const { turnHost } = await import(pathToFileURL(file));
  assert.equal(typeof turnHost, 'function', 'the generated module exports a function');
  if (mutation === undefined) clean = turnHost;
  return turnHost;
}

const session = (lastStep, messages = []) => ({ lastStep, messages });
const streaming = (role, turn) => ({ role, status: 'streaming', turn });
const done = (role, turn) => ({ role, status: 'done', turn });
const modelOf = (sessions) => ({ sessions });
const envelope = (trace, step, kind, input, id = 'cmd-1') => ({ id, trace, step, kind, input, time: 42 });

/** Synthetic ports: every call is logged in order, the transport records the envelope and answers `ok`. */
function host(factory, model, ok = true) {
  const view = { calls: [], events: [], onRender: null };
  const turn = factory({
    model,
    ctx: { newId: () => 'cmd-' + (view.events.length + 1), now: () => 42 },
    queue: { pause: (trace) => view.calls.push(['pause', trace]) },
    render: () => { view.calls.push(['render']); if (view.onRender) view.onRender(); },
    transport: { send: (event) => { view.calls.push(['send', event.kind]); view.events.push(event); return ok; } },
    t: (key) => key,
  });
  return Object.assign(view, { flashes: turn.flashes, replace: turn.replace, handlers: turn.handlers });
}

const busy = () => modelOf({ s: session(3, [done('user', 'early'), streaming('agent', 'agent turn'), streaming('agent', 'late')]) });
const cancelEnvelope = envelope('s', 4, 'cancel', { turn: 'late' });
const steerEnvelope = envelope('s', 0, 'steer_current', { dispatch: 'interrupt', request: 'req-7', text: 'text' });

// One control check and one named assertion per mutant: the pair is exact, another refusal does not count.
const controls = {
  no_pause: [async (factory) => {
    const h = host(factory, busy());
    h.handlers.onCancel('s');
    assert.deepEqual(h.calls, [['pause', 's'], ['render'], ['send', 'cancel']], 'cancel.order');
  }, 'cancel.order'],
  old_model: [async (factory) => {
    const h = host(factory, busy());
    h.onRender = () => h.replace(modelOf({ s: session(40, [streaming('agent', 'after redraw')]) }));
    h.handlers.onCancel('s');
    assert.deepEqual(h.events, [envelope('s', 41, 'cancel', { turn: 'after redraw' })], 'cancel.after render');
  }, 'cancel.after render'],
  first_streaming: [async (factory) => {
    const h = host(factory, busy());
    h.handlers.onCancel('s');
    assert.deepEqual(h.events, [cancelEnvelope], 'cancel.last streaming');
  }, 'cancel.last streaming'],
  wrong_role: [async (factory) => {
    const h = host(factory, modelOf({ s: session(3, [streaming('user', 'user turn'), streaming('agent', 'agent turn')]) }));
    h.handlers.onCancel('s');
    assert.deepEqual(h.events, [envelope('s', 4, 'cancel', { turn: 'agent turn' })], 'cancel.agent role');
  }, 'cancel.agent role'],
  wrong_dispatch: [async (factory) => {
    const h = host(factory, busy());
    assert.equal(h.handlers.onSteer('s', 'interrupt', 'req-7', 'text'), true, 'steer.sent');
    assert.deepEqual(h.events[0].input.dispatch, 'interrupt', 'steer.dispatch');
    assert.deepEqual(h.events, [steerEnvelope], 'steer.envelope');
  }, 'steer.dispatch'],
  wrong_step: [async (factory) => {
    const h = host(factory, busy());
    h.handlers.onCancel('s');
    assert.equal(h.events[0].step, 4, 'cancel.step');
    assert.deepEqual(h.events, [cancelEnvelope], 'cancel.envelope');
  }, 'cancel.step'],
  wrong_request: [async (factory) => {
    const h = host(factory, busy());
    assert.equal(h.handlers.onSteer('s', 'interrupt', 'req-7', 'text'), true, 'steer.sent');
    assert.deepEqual(h.events[0].input.request, 'req-7', 'steer.request');
    assert.deepEqual(h.events, [steerEnvelope], 'steer.envelope');
  }, 'steer.request'],
};
// Every declared mutation is exercised, and nothing else.
assert.deepEqual(Object.keys(controls).sort(), Object.keys(MUTATIONS).sort());

/** The refusal of a mutant: ERR_ASSERTION of exactly its own named check. */
const refused = (label) => (error) => {
  if (error.code !== 'ERR_ASSERTION') return `expected ERR_ASSERTION at "${label}", got ${error.code ?? error.name}: ${error.message.split('\n')[0]}`;
  const at = error.message.split('\n')[0];
  return at === label ? true : `expected the refusal at "${label}", got it at "${at}"`;
};

for (const [name, [check, label]] of Object.entries(controls)) test('anchored control ' + name, only, async () => {
  // Green on the reference first. The mutant is loaded and imported before any refusal is expected.
  await check(await open());
  const mutant = await open(name);
  await assert.rejects(async () => check(mutant), refused(label));
});

test('cancel names the turn of the last streaming agent message, nothing else', only, async () => {
  const factory = await open();
  const cases = [
    ['several turns in different roles', modelOf({ s: session(18, [done('agent', 't1'), done('user', 't2'), streaming('agent', 't3'), done('tool', 't4')]) }), 's', 19, { turn: 't3' }],
    ['a later streaming message of another role does not count', modelOf({ s: session(18, [streaming('agent', 't3'), streaming('user', 't4')]) }), 's', 19, { turn: 't3' }],
    ['the last streaming agent message wins, whatever its position among other roles', modelOf({ s: session(0, [streaming('agent', 't5'), streaming('user', 't6'), streaming('agent', 't9'), streaming('tool', 't10')]) }), 's', 1, { turn: 't9' }],
    ['no streaming message', modelOf({ s: session(18, [done('agent', 't1'), done('user', 't2')]) }), 's', 19, {}],
    // The message, not its turn field, decides: a missing turn is sent as undefined, an empty one as an empty string.
    ['an agent message without a turn', modelOf({ s: session(18, [{ role: 'agent', status: 'streaming' }]) }), 's', 19, { turn: undefined }],
    ['the agent turn is an empty string', modelOf({ s: session(18, [streaming('agent', '')]) }), 's', 19, { turn: '' }],
    ['a finished turn is not open', modelOf({ s: session(18, [{ ...done('agent', 't1'), status: 'error' }]) }), 's', 19, {}],
    ['no trace', modelOf({}), '', 0, {}],
    ['a foreign session with an open turn', modelOf({ other: session(7, [streaming('agent', 'theirs')]) }), 's', 0, {}],
    ['an empty session', modelOf({ s: session(-1) }), 's', 0, {}],
  ];
  for (const [label, model, trace, step, input] of cases) {
    const h = host(factory, model);
    assert.equal(h.handlers.onCancel(trace), undefined, label);
    assert.deepEqual(h.calls, [['pause', trace], ['render'], ['send', 'cancel']], label + ': order');
    assert.deepEqual(h.events, [envelope(trace, step, 'cancel', input)], label);
    assert.deepEqual(h.flashes, [], label + ': no flash');
  }
});

test('a repeat is a new event with a new id, the step is the same while the model is', only, async () => {
  const h = host(await open(), busy());
  h.handlers.onCancel('s');
  h.handlers.onCancel('s');
  h.handlers.onSteer('s', 'steer', 'req-1', 'again');
  assert.deepEqual(h.events.map((e) => [e.id, e.kind, e.step]), [['cmd-1', 'cancel', 4], ['cmd-2', 'cancel', 4], ['cmd-3', 'steer_current', 0]], 'repeat.ids');
  // The step follows the model: a stream that moved lastStep moves the next cancel too.
  h.replace(modelOf({ s: session(9, [streaming('agent', 't9')]) }));
  h.handlers.onCancel('s');
  assert.deepEqual(h.events.at(-1), envelope('s', 10, 'cancel', { turn: 't9' }, 'cmd-4'), 'repeat.after replace');
});

test('order pause, render, send holds on a refused send and the refusal is flashed', only, async () => {
  const factory = await open();
  for (const ok of [true, false]) {
    const cancel = host(factory, busy(), ok);
    assert.equal(cancel.handlers.onCancel('s'), undefined, 'cancel returns nothing');
    assert.deepEqual(cancel.calls, [['pause', 's'], ['render'], ['send', 'cancel']], 'cancel.order ' + ok);
    assert.equal(cancel.events.length, 1, 'cancel sends one envelope whatever the transport says');
    assert.deepEqual(cancel.flashes, ok ? [] : ['conn.send_failed'], 'cancel.flash ' + ok);

    const steer = host(factory, busy(), ok);
    assert.equal(steer.handlers.onSteer('s', 'steer', 'req-1', 'text'), ok, 'steer returns the transport result');
    assert.deepEqual(steer.calls, [['send', 'steer_current']], 'steer pauses and draws nothing');
    assert.equal(steer.events.length, 1, 'steer sends one envelope whatever the transport says');
    assert.deepEqual(steer.flashes, ok ? [] : ['conn.send_failed'], 'steer.flash ' + ok);
  }
});

test('steer sends the exact dispatch, request and text with step 0', only, async () => {
  const factory = await open();
  const texts = ['  вести дальше  ', '\tВести\u00a0дальше — 🚀\n', '', '   ', 'line\nline'];
  for (const text of texts) {
    for (const [dispatch, request] of [['interrupt', 'req-7'], ['follow_up', ''], ['queue', 'req-ünïcode']]) {
      const h = host(factory, modelOf({ s: session(5, [streaming('agent', 'open')]) }));
      assert.equal(h.handlers.onSteer('s', dispatch, request, text), true, 'steer.sent');
      assert.deepEqual(h.calls, [['send', 'steer_current']], 'steer.one call');
      assert.deepEqual(h.events, [envelope('s', 0, 'steer_current', { dispatch, request, text })], JSON.stringify(text));
      assert.deepEqual(Object.keys(h.events[0].input), ['dispatch', 'request', 'text'], 'steer.input keys');
    }
  }
  const h = host(factory, modelOf({}));
  assert.equal(h.handlers.onSteer('unknown', 'interrupt', 'req-1', 'text'), true, 'steer.unknown trace');
  assert.deepEqual(h.events, [envelope('unknown', 0, 'steer_current', { dispatch: 'interrupt', request: 'req-1', text: 'text' })], 'steer.no session');
});

test('the handlers read the model at call time, not at creation', only, async () => {
  const h = host(await open(), modelOf({}));
  h.handlers.onCancel('s');
  assert.deepEqual(h.events, [envelope('s', 0, 'cancel', {})], 'before replace');
  h.replace(busy());
  h.handlers.onCancel('s');
  assert.deepEqual(h.events.at(-1), envelope('s', 4, 'cancel', { turn: 'late' }, 'cmd-2'), 'after replace');
  assert.equal(h.flashes.length, 0);
});
