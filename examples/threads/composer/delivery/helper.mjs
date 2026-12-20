// Builds the composer → delivery card boundary of the pinned Canopus web client as plain ESM modules.
// Sources are read only through `git show <SHA>:<path>` and are extracted into a fresh mkdtemp directory.
// No eval / new Function: the extracted functions are spliced into a module file and imported by URL.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const SHA = 'bcc6b5fb7d19e664dbca670511ee9d4637c4f62b';
const WEB = 'src/web/';

/** One `git show`, with the same pinned object for every file. */
export function show(canopus, file) {
  const run = spawnSync('git', ['-C', canopus, 'show', `${SHA}:${WEB}${file}`], { encoding: 'utf8', timeout: 60000, maxBuffer: 32 * 1024 * 1024 });
  if (run.error || run.status !== 0) throw new Error(`git show ${file} failed in ${canopus}: ${run.error?.message || run.stderr?.trim()}`);
  return run.stdout;
}

/** The checkout must contain the pinned object; a different checkout is an error, not a skip. */
export function checkCheckout(canopus) {
  const run = spawnSync('git', ['-C', canopus, 'cat-file', '-t', SHA], { encoding: 'utf8', timeout: 60000 });
  if (run.error || run.status !== 0) throw new Error(`CANOPUS=${canopus} does not contain commit ${SHA}`);
}

function once(source, needle, label) {
  const count = source.split(needle).length - 1;
  assert.equal(count, 1, `${label}: expected exactly one match`);
  return source.indexOf(needle);
}

function template(source, re, label) {
  const found = re.exec(source);
  assert.ok(found, `${label}: declaration not found`);
  assert.equal((re.global ? source.match(re).length : 1), 1, `${label}: declaration is not unique`);
  return found[0];
}

/** Byte-exact line range [from, to] of a source, guarded by anchors. */
function between(source, startAnchor, endAnchor, label) {
  const from = once(source, startAnchor, `${label} start`);
  const to = once(source, endAnchor, `${label} end`);
  assert.ok(to > from, `${label}: anchors are out of order`);
  return source.slice(from, to).replace(/\s+$/, '\n');
}

// Mutations are applied to the extracted copy only, each anchored and each required to match once.
export const MUTATIONS = Object.freeze({
  // The storage refusal starts to report success.
  storage_refusal_true: [['    flash(t(\'delivery.storage\'));\n    return false;', '    flash(t(\'delivery.storage\'));\n    return true;']],
  // The removed-card guards after upload and before transmit are lifted.
  no_removal_guard: [
    ['    if (!delivery.uploadComplete(id)) return true;', '    delivery.uploadComplete(id);'],
    ["    if (!delivery.items(trace).some(r => r.id === id && r.state === 'sending')) return true;\n", ''],
  ],
});

export function applyMutations(text, names) {
  let out = text;
  for (const name of names) {
    for (const [needle, replacement] of MUTATIONS[name]) {
      assert.equal(out.split(needle).length - 1, 1, `mutation ${name}: anchor is not unique`);
      out = out.replace(needle, replacement);
    }
  }
  return out;
}

/** Plain ESM text only: the splice is imported, never evaluated from a string. */
function assertPlainModule(text, label) {
  assert.ok(!/\beval\s*\(|new\s+Function\s*\(|\bimport\s*\(/.test(text), `${label}: dynamic code or import() is not allowed`);
}

const ENV = `
import { createDelivery, retryOffline, safeError } from './delivery.js';
import { uploadImages, messageInput, addImages } from './attachments.js';
export { createDelivery, retryOffline, safeError, uploadImages, messageInput, addImages };
// ---- Synthetic dependencies of app.js: same call shape, no DOM, no network, no real storage. ----
export const TRACE = 'thr_fixture';
export const steps = [];
export const sent = [];
export const flashes = [];
export let renders = 0;
export const clock = { now: 1750000000000, queue: [], seq: 0 };
export const timers = {
  set(fn, ms) { const id = ++clock.seq; clock.queue.push({ id, at: clock.now + ms, fn }); steps.push(\`timer:\${ms}\`); return id; },
  clear(id) { clock.queue = clock.queue.filter(item => item.id !== id); },
};
export function advance(ms) {
  const target = clock.now + ms;
  for (;;) {
    clock.queue.sort((a, b) => a.at - b.at || a.id - b.id);
    const next = clock.queue[0];
    if (!next || next.at > target) break;
    clock.queue.shift(); clock.now = next.at; steps.push('timer:fire'); next.fn();
  }
  clock.now = target;
}
let seq = 0;
export function newId() { return \`id-\${++seq}\`; }
export const model = { sessions: { [TRACE]: { id: TRACE, agent: 'fixture', projectId: 'p', lastStep: 0, messages: [], state: 'idle' } } };
export const ctx = { newId, now: () => clock.now };
export const ui = { historyPending: new Set(), interruptPending: new Set(), handoffStatus: new Map() };
const transport = { send(event) { throw new Error('transport is not armed'); }, isConnected() { return true; } };
export function armTransport(behaviour) {
  if (behaviour === 'offline') transport.send = () => { steps.push('send:refused'); return false; };
  else if (behaviour === 'throws') transport.send = () => { steps.push('send:throws'); throw new Error('socket closed'); };
  else if (behaviour === 'connected' || behaviour === undefined) transport.send = event => { steps.push(\`send:\${event.input.images?.length ?? 0}\`); sent.push(structuredClone(event)); return true; };
  else throw new Error('unknown transport behaviour');
  transport.isConnected = () => behaviour !== 'disconnected';
  return transport;
}
export function armPost(handler) { postImage = async (trace, item) => { steps.push(\`post:\${item.name}\`); return handler(trace, item); }; }
let postImage = async () => { throw new Error('post is not armed'); };
export function flash(text) { flashes.push(text); }
export function render() { renders += 1; }
// The page storage is bound per instance after the import: no shared channel between loads.
export let delivery = null;
export function init(storage) { delivery = createDelivery(storage); return delivery; }
`;
// UI strings are keys here, as in delivery.js.
const T_KEY = (key, vars) => (vars ? key + ':' + Object.values(vars).join('|') : key);


export function createScratch() {
  return mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), 'composer-delivery-'));
}

/** Extracts the pinned sources into `dir` and returns a loader of fresh module instances (one per "page load"). */
export async function build(dir, canopus, { mutations = [] } = {}) {
  checkCheckout(canopus);
  const sources = Object.fromEntries(['app.js', 'delivery.js', 'attachments.js', 'transport.js', 'state.js', 'queue.js'].map(file => [file, show(canopus, file)]));
  const retry = template(sources['transport.js'], /^export const RETRY_STEPS = Object\.freeze\(\[[0-9, ]+\]\);$/m, 'RETRY_STEPS');
  let delivery = sources['delivery.js'];
  const importLine = "import { RETRY_STEPS } from './transport.js';";
  once(delivery, importLine, 'RETRY_STEPS import');
  // transport.js opens sockets; only the frozen step list is taken, as in examples/threads/export_preview.py.
  delivery = delivery.replace(importLine, retry);
  const stringsImport = "import { t } from './strings.js';";
  once(delivery, stringsImport, 'strings import');
  // Reasons are compared by key; UI strings are not part of this boundary.
  delivery = delivery.replace(stringsImport, `const t = ${T_KEY};`);
  assert.ok(!/^import /m.test(delivery), 'delivery.js keeps unexpected imports');
  assert.equal(sources['attachments.js'].match(/^import /m), null, 'attachments.js keeps unexpected imports');

  // app.js 459–525: addDelivery, sendMessage, attemptMessage, canRetryMessage, retryMessage.
  const app = between(sources['app.js'],
    'function addDelivery(event, state = \'sending\', origin = \'\') {',
    '// The confirmed selection stays local until the owner sends a message.', 'app.js boundary');
  const makeEvent = template(sources['state.js'], /^export function makeEvent\(kind, trace, step, input, \{ newId, now \}\) \{\n  return \{ id: newId\(\), trace, step, kind, input, time: now\(\) \};\n\}$/m, 'makeEvent') + '\n';
  const nextStep = template(sources['state.js'], /^export function nextStep\(model, trace\) \{\n  const s = model\.sessions\[trace\];\n  return s \? s\.lastStep \+ 1 : 0;\n\}$/m, 'nextStep') + '\n';
  const isBusy = template(sources['queue.js'], /^export function isBusy\(state\) \{\n  return state === 'answering' \|\| state === 'permission';\n\}$/m, 'isBusy');
  for (const name of ['savedThread(', 'latestUserTurn(']) assert.ok(app.includes(name), `app.js boundary is expected to call ${name}`);
  const boundary = applyMutations(app, mutations);
  for (const [label, text] of [['delivery.js', delivery], ['app.js boundary', boundary], ['makeEvent', makeEvent], ['nextStep', nextStep], ['isBusy', isBusy]]) assertPlainModule(text, label);
  for (const name of ['makeEvent(', 'nextStep(', 'isBusy(', 'retryOffline(', 'safeError(', 'uploadImages(', 'messageInput(', 'canRetryMessage(', 'transport.send(', 'transport.isConnected(', 'delivery.uploadComplete(', 'delivery.uploading(', 'delivery.failed(']) {
    assert.ok(boundary.includes(name), `app.js boundary is expected to call ${name}`);
  }
  // Dependencies of the boundary that read the page model stay synthetic: savedThread / latestUserTurn / model / ctx / ui.
  const synthetic = `
function savedThread(trace) { const s = model.sessions[trace]; return s ? { id: trace, agent: s.agent, projectId: s.projectId, messages: s.messages } : null; }
function latestUserTurn(trace) { return model.sessions[trace]?.messages.findLast(message => message.role === 'user')?.turn ?? ''; }
`;
  const code = ENV + '\n' + [`const t = ${T_KEY};`, synthetic, makeEvent, nextStep, isBusy, boundary, 'export { sendMessage, attemptMessage, addDelivery, retryMessage, canRetryMessage, latestUserTurn };'].join('\n');
  writeFileSync(path.join(dir, 'delivery.js'), delivery);
  writeFileSync(path.join(dir, 'attachments.js'), sources['attachments.js']);
  writeFileSync(path.join(dir, 'pinned.txt'), `${SHA}\n${mutations.join(',') || 'none'}\n`);
  let loads = 0;
  /** A fresh module instance over the same storage is a page reload. */
  async function load(storage) {
    const file = `boundary.${++loads}.mjs`;
    writeFileSync(path.join(dir, file), code);
    // Each load imports its own unique module URL; the storage is bound inside that instance only.
    const env = await import(pathToFileURL(path.join(dir, file)).href);
    env.init(storage);
    return env;
  }
  return { load, dir, mutations: [...mutations], boundaryLines: boundary.split('\n').length, storageBytes: storage => storage.raw() };
}

export function removeScratch(dir) {
  assert.ok(path.basename(dir).startsWith('composer-delivery-'), 'refusing to remove a foreign directory');
  rmSync(dir, { recursive: true, force: true });
}

/** In-memory storage with the Web Storage call shape; writes can be refused at any moment. */
export function fakeStorage() {
  const map = new Map();
  const calls = [];
  let refuse = () => false;
  return {
    calls,
    refuseWrites(predicate = () => true) { refuse = predicate; },
    raw() { return map.get('canopus-console-delivery-v1'); },
    getItem(key) { calls.push(`get:${key}`); return map.has(key) ? map.get(key) : null; },
    setItem(key, value) {
      const refused = refuse(value) === true;
      calls.push(`set:${refused ? 'refused' : 'ok'}`);
      if (refused) { const error = new Error('QuotaExceededError'); error.name = 'QuotaExceededError'; throw error; }
      map.set(key, String(value));
    },
    removeItem(key) { calls.push(`remove:${key}`); map.delete(key); },
  };
}

export const sleep = () => new Promise(resolve => setImmediate(resolve));
export const STORAGE_KEY = 'canopus-console-delivery-v1';
