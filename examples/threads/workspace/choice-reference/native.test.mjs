// Executable reference of the workspace choice stage of Canopus at the pinned commit:
// the onWorkspace handler of app.js and the worktree button click handler of view.js.
// CANOPUS=<checkout containing the commit> node --test examples/threads/workspace/choice-reference/native.test.mjs
// No CANOPUS → explicit skip of the tests that need it. A checkout without the commit → failure. See README.md.
import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createReference, declaration, extractWorkspace, FORBIDDEN, MUTATIONS, PLACES, SHA, show } from './native.mjs';

const canopus = process.env.CANOPUS;
// Only this file needs the variable; nothing else is skipped.
const options = { skip: canopus ? false : 'CANOPUS is not set: the pinned Canopus checkout is required' };

const A = 'thr_alpha';
const B = 'thr_beta';
const DOC = Symbol('doc');
const FULL_HEAD = 'refs/heads/feature/release-candidate';
// A ref Git cannot have: kept only as an untrusted string that must travel unchanged.
const UNTRUSTED = 'refs/heads/feature/with slash';
const FULL_REMOTE = 'refs/remotes/origin/feature/x';
// One contract message per mutant: the mutant must fail exactly there, by behaviour.
const EXPECTED = {
  guard_folder_removed: 'an answer for another folder must be dropped: onWorkspace guards the session folder',
  worktree_inverted: 'session_workspace.worktree must be the place chosen in the dialog',
  ref_shortened: 'session_workspace.source_branch must be the full ref chosen in the dialog',
  pref_not_saved: 'the draft choice must be saved as the console preference',
  foreign_session_allowed: 'the button must refuse a session whose id is not the selected trace',
  dialog_mode_inverted: 'the dialog must open in the mode of the draft',
};

const dirs = [];
/** A fresh empty directory with spaces in its name, removed after the run. */
function scratch() {
  const dir = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), 'workspace choice '));
  dirs.push(dir);
  return dir;
}
after(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

// The unmutated module is generated and imported once per run of this file. Mutations get their
// own scratch copy and their own instance.
let pristine = null;
async function load({ mutations = [] } = {}) {
  if (!mutations.length && pristine) return pristine;
  const file = createReference(canopus, scratch(), { mutations });
  const loaded = { env: await import(pathToFileURL(file).href), text: readFileSync(file, 'utf8'), file };
  if (!mutations.length) pristine = loaded;
  return loaded;
}

const deferred = () => { let release; const promise = new Promise(resolve => { release = resolve; }); return { promise, release }; };

const draft = over => ({ id: A, draft: true, agent: 'a1', route: 'interactive', worktree: true, projectId: 'p', project: 'proj', folder: '/w/project', daemonId: 'local', sourceBranch: '', environmentPath: '/env/alpha',
  input: 'unsent text of the draft', files: [{ name: 'a.txt' }], history: [{ kind: 'user_message', text: 'keep me' }], lastStep: 3, ...over });
const live = over => ({ id: A, draft: false, agent: 'a1', route: 'interactive', projectId: 'p', project: 'proj', folder: '/w/project', daemonId: 'remote', sourceBranch: 'stale', environmentPath: '/env/alpha',
  routeState: { useTree: true, sourceBranch: FULL_HEAD }, input: 'unsent text of the session', files: [{ name: 'b.txt' }], history: [{ kind: 'agent_message', text: 'keep me too' }], lastStep: 7, ...over });
const noProject = session => ({ ...session, projectId: undefined, project: undefined, folder: undefined });

/** Ports with the call shape of the original. Every dialog is a controlled promise; send / render only record. */
function rig({ session, sessions, send = () => true } = {}) {
  const calls = [];
  const dialogs = [];
  const model = { sessions: sessions ?? (session ? { [A]: session } : {}) };
  return {
    calls, dialogs, model, host: null,
    names: () => calls.map(call => call.name),
    of: name => calls.filter(call => call.name === name).map(call => call.args),
    clear() { calls.length = 0; },
    /** The arguments of the dialog opened last. */
    dialog() { return this.of('pickWorkspace').at(-1)[0]; },
    // Only the generated host writes to the journal; the ports themselves are silent.
    ports: { doc: DOC, log: entry => calls.push(entry), model, send: (...args) => send(...args), render: () => 'render result',
      pickWorkspace: () => { const d = deferred(); dialogs.push(d); return d.promise; } },
  };
}
/** Binds `env` (or the pristine module) and selects `trace` with `session`. */
async function page(env, setup, trace = A) {
  if (!env || typeof env.workspaceHost !== 'function') [env, setup, trace] = [(await load()).env, env, setup ?? A];
  const state = rig(setup);
  state.host = env.workspaceHost(state.ports);
  state.host.show(trace, trace ? state.model.sessions[trace] : undefined);
  state.clear();
  return state;
}
/** One complete choice: click, reply with `choice`, wait for the handler. */
async function choose(state, choice) {
  const done = state.host.click();
  const opened = state.dialogs.length - 1;
  assert.equal(state.dialogs.length, opened + 1, 'one click opens exactly one new dialog');
  state.dialogs[opened].release(choice);
  await done;
}
const CHOICE = { worktree: true, sourceBranch: FULL_HEAD };

test('a declaration closes only with its own line: a missing, duplicated, foreign or broken closing is an exact error', () => {
  const first = 'export function nextStep(model, trace) {';
  const fn = first + '\n  return 1;\n';
  const run = source => declaration(source, first, 'nextStep');
  const refuses = (source, message) => assert.throws(() => run(source), error => error.code === 'ERR_ASSERTION' && error.message.split('\n')[0] === message);
  assert.equal(run(fn + '}\nexport function other(model, trace) {\n}\n'), fn + '}\n');
  // No closing line at all, or only before the declaration.
  refuses(fn, 'nextStep: closing line not found');
  refuses('}\n' + fn, 'nextStep: closing line not found');
  // Gone or duplicated.
  refuses('export function nextStep(model, patch) {\n}\n', 'nextStep: expected exactly one match');
  refuses(fn + '}\n' + fn + '}\n', 'nextStep: expected exactly one match');
  // Not at the start of a line.
  refuses('const x = 1; ' + fn + '}\n', 'nextStep: first line must start a line');
  // An unindented line inside the declaration: refused even though the right closing line follows.
  for (const broken of [fn + '});\n}\n', fn + ']);\n}\n', fn + '\nfunction inner(model, trace) {\n}\n}\n']) refuses(broken, 'nextStep: an unindented line closes the declaration early');
  // An indented nested function is part of the body: the declaration ends at its own closing line.
  assert.equal(run(fn + '  function inner(model, trace) {\n    return 2;\n  }\n}\n'), fn + '  function inner(model, trace) {\n    return 2;\n  }\n}\n');
});

test('the hygiene patterns catch artificial fragments and pass a plain module', () => {
  // The patterns read text, not syntax: a string that contains a forbidden form is refused as well.
  const fragments = {
    'an import declaration': ["import x from 'y';", '  import{x}from"y"', "\nimport 'side-effect'"],
    'the import expression': ["const m = import('y');", "const m = import ('y');", 'await import("y")'],
    'eval': ['eval(x)', 'return eval (x)'],
    'the Function constructor': ['new Function(x)', 'new Function (x)', 'new\nFunction(x)'],
    'a node builtin': ['node:fs', 'x.node:path'],
    'a shared global': ['globalThis.fetch = 1;', 'own.globalThis.x'],
  };
  assert.deepEqual(Object.keys(fragments), FORBIDDEN.map(([name]) => name));
  const plain = [
    '// no import word at all: the word dynamic is fine',
    'const imports = 1; // important: importable',
    'const importer = 1; // importy',
    'const evaluate = (x) => x; evaluation(evaluate);',
    "const fresh = new Functor(x); const node = 'nodes:'; anode:x",
    'const globals = own.globals.x; // myglobalThis',
    FORBIDDEN.map(([, pattern]) => pattern.source).join('\n'),
  ];
  for (const [name, pattern] of FORBIDDEN) {
    for (const fragment of fragments[name]) assert.equal(pattern.test(fragment), true, `${name} must be caught: ${fragment}`);
    for (const text of plain) assert.equal(pattern.test(text), false, `${name} must not be reported: ${text}`);
  }
});

test('extraction refuses a moved, missing, renamed or resized anchor by an exact message', options, () => {
  const sources = Object.fromEntries(['app.js', 'view.js', 'state.js'].map(file => [file, show(canopus, file)]));
  const text = extractWorkspace(sources);
  for (const [label, part] of Object.entries(text)) assert.ok(sources[PLACES[label].file].includes(part), `${label} must be a byte slice of its source`);
  const line = label => `${label} is expected at ${PLACES[label].file}:${PLACES[label].line}`;
  const anchor = label => `${label}: expected exactly one match`;
  const refuses = (label, edit, message) => {
    const changed = { ...sources, [PLACES[label].file]: edit(sources[PLACES[label].file]) };
    assert.throws(() => extractWorkspace(changed), error => error.code === 'ERR_ASSERTION' && error.message.split('\n')[0] === message);
  };
  // The anchor is gone.
  refuses('onWorkspace', s => s.replace('  onWorkspace(trace, folder, choice) {\n', '  onWorkspacePlace(trace, folder, choice) {\n'), anchor('onWorkspace'));
  refuses('onWorkspace', s => s.replace('  onWorktree(trace, on) {', '  onWorktreeOld(trace, on) {'), 'onWorkspace end: expected exactly one match');
  refuses('worktreeButton', s => s.replace("  const worktreeButton = h(doc, 'button',", "  const worktreeChip = h(doc, 'button',"), anchor('worktreeButton'));
  refuses('worktreeButton', s => s.replace('    if (choice) handlers.onWorkspace(s.id, s.folder, choice);\n  });\n', ''), 'worktreeButton end: expected exactly one match');
  refuses('patchDraft', s => s.replace('export function patchDraft(model, id, patch) {', 'export function patchDraft(model, patch) {'), anchor('patchDraft'));
  // The anchor is duplicated.
  refuses('nextStep', s => s + 'export function nextStep(model, trace) {\n}\n', anchor('nextStep'));
  // The anchor moved to another line.
  refuses('onWorkspace', s => '// shifted\n' + s, line('onWorkspace'));
  refuses('worktreeButton', s => '// shifted\n' + s, line('worktreeButton'));
  // The handler grew or lost a line.
  refuses('onWorkspace', s => s.replace("    } else send('session_workspace', trace, nextStep(model, trace), { worktree: choice.worktree, source_branch: choice.sourceBranch });\n", "    } else send('session_workspace', trace, nextStep(model, trace), { worktree: choice.worktree, source_branch: choice.sourceBranch });\n    // one more line\n"), 'onWorkspace is expected to span 9 lines');
  refuses('worktreeButton', s => s.replace("    if (!s || s.id !== currentTrace) return;\n    const rs", "    if (!s || s.id !== currentTrace) return;\n    // one more line\n    const rs"), 'worktreeButton is expected to span 12 lines');
  refuses('worktreeButton', s => s.replace("    if (worktreeButton.disabled || !currentTrace) return;\n", ''), 'worktreeButton is expected to span 12 lines');
  // The anchor moved behind its end: the position check refuses it before the order check.
  refuses('onWorkspace', s => s.replace('  onWorkspace(trace, folder, choice) {\n', '').replace('  onWorktree(trace, on) {', '  onWorkspace(trace, folder, choice) {\n  },\n  onWorktree(trace, on) {'), line('onWorkspace'));
});

test('generated module is plain browser ESM, exports one function and touches no shared global', options, async () => {
  const { env, text } = await load();
  assert.equal(text.includes('node:'), false, 'generated module must not import node builtins');
  assert.equal(/^import /m.test(text), false, 'generated module must not import anything');
  assert.equal(/\beval\s*\(|new\s+Function\s*\(|globalThis|\bimport\s*\(/.test(text), false, 'generated module must not evaluate code or use a shared global');
  assert.deepEqual(Object.keys(env), ['workspaceHost']);
  const globals = () => Reflect.ownKeys(globalThis).filter(key => typeof key === 'string').sort().join('|');
  const before = globals();
  const state = await page({ session: draft() });
  await choose(state, CHOICE);
  assert.equal(globals(), before, 'the host must not add or remove a global');
  assert.equal(state.host.button.tag, 'button');
  assert.deepEqual(state.host.button.props, { type: 'button', class: 'status-btn worktree-chip', hidden: true, 'aria-pressed': 'true', title: 'route.worktree_on' }, 'the button is created with the exact properties of view.js');
  assert.deepEqual(state.host.button.children.map(child => child.tag), ['svg', 'span']);
  assert.deepEqual(state.host.button.children[1].props, { text: 'route.worktree' });
  assert.deepEqual([...state.host.button.listeners.keys()], ['click']);
});

test('a draft: the dialog opens from the draft, the answer patches the draft and saves the preference', options, async () => {
  const session = draft({ worktree: false, sourceBranch: FULL_REMOTE });
  const other = live({ id: B });
  const state = await page({ sessions: { [A]: session, [B]: other } });
  const click1 = state.host.click();
  assert.deepEqual([state.dialog()], [{ folder: '/w/project', worktree: false, sourceBranch: FULL_REMOTE }], EXPECTED.dialog_mode_inverted);
  state.dialogs[0].release(CHOICE);
  await click1;
  assert.deepEqual(state.names(), ['pickWorkspace', 'saveWorktreePref', 'render'], 'a draft answer is saved, patched and rendered; nothing is sent');
  assert.deepEqual(state.of('saveWorktreePref'), [[true]], EXPECTED.pref_not_saved);
  assert.deepEqual(state.of('render'), [[]]);
  assert.deepEqual(state.of('send'), [], 'a draft has no session to tell');
  const next = state.host.model();
  assert.notEqual(next, state.model, 'patchDraft returns a new model');
  assert.notEqual(next.sessions[A], session, 'the draft is a new object');
  assert.equal(state.model.sessions[A], session, 'the model given to the host is not mutated');
  assert.equal(next.sessions[B], other, 'other sessions are the same objects');
  assert.equal(Object.keys(next.sessions).join(), 'thr_alpha,thr_beta');
  assert.deepEqual(next.sessions[A], { ...session, worktree: true, sourceBranch: FULL_HEAD }, 'the draft keeps its text, files, history, folder, environment and step');
  assert.equal(next.sessions[A].input, 'unsent text of the draft');
  assert.deepEqual(next.sessions[A].files, [{ name: 'a.txt' }]);
  assert.equal(next.sessions[A].environmentPath, '/env/alpha', 'a choice alone does not reset the environment');
  // The same answer again: applied again, as a new object, and saved again.
  state.host.replace(next);
  state.clear();
  await choose(state, CHOICE);
  assert.deepEqual(state.names(), ['pickWorkspace', 'saveWorktreePref', 'render']);
  assert.notEqual(state.host.model().sessions[A], next.sessions[A]);
  assert.deepEqual(state.host.model().sessions[A], next.sessions[A]);
});

test('the choice is patched into the draft whole: any extra key lands there, a folder in it resets the environment', options, async () => {
  const session = draft({ environmentPath: '/env/alpha' });
  const state = await page((await load()).env, { session });
  state.host.handlers.onWorkspace(A, '/w/project', { worktree: false, sourceBranch: FULL_HEAD, folder: '/moved', extra: 'test only' });
  assert.deepEqual(state.names(), ['saveWorktreePref', 'render']);
  assert.deepEqual(state.of('saveWorktreePref'), [[false]], 'the preference is whatever choice.worktree holds');
  assert.deepEqual(state.host.model().sessions[A], { ...session, worktree: false, sourceBranch: FULL_HEAD, folder: '/moved', environmentPath: '', extra: 'test only' }, 'the real dialog returns exactly worktree and sourceBranch; anything else is applied as is, and a folder in it resets the environment');
  // The same through the button: the view passes the dialog answer unchanged.
  const through = await page((await load()).env, { session });
  await choose(through, { worktree: true, sourceBranch: FULL_REMOTE, folder: '/moved' });
  assert.equal(through.host.model().sessions[A].folder, '/moved');
  assert.equal(through.host.model().sessions[A].environmentPath, '', 'a folder inside the answer resets the environment of the draft');
  assert.equal(through.host.model().sessions[A].sourceBranch, FULL_REMOTE);
  // A live session sends two fields only: extra keys of the choice do not reach the hub.
  const liveState = await page((await load()).env, { session: live() });
  await choose(liveState, { worktree: true, sourceBranch: FULL_REMOTE, folder: '/moved' });
  assert.deepEqual(liveState.of('send'), [['session_workspace', A, 8, { worktree: true, source_branch: FULL_REMOTE }]]);
});

test('a live session: the dialog opens from the route state and the answer is sent in full', options, async () => {
  const session = live();
  const state = await page({ session });
  const click2 = state.host.click();
  assert.deepEqual(state.dialog(), { folder: '/w/project', worktree: true, sourceBranch: FULL_HEAD }, 'the dialog must open from the route state of a live session');
  assert.equal(Object.keys(state.dialog()).join(), 'folder,worktree,sourceBranch', 'the dialog is opened with exactly these three arguments');
  state.dialogs[0].release(CHOICE);
  await click2;
  assert.deepEqual(state.names(), ['pickWorkspace', 'send'], 'a live answer is only sent: no preference, no render');
  assert.deepEqual(state.of('send'), [['session_workspace', A, 8, { worktree: true, source_branch: FULL_HEAD }]]);
  assert.equal(state.of('send')[0].length, 4, 'send must receive exactly (kind, trace, step, input)');
  assert.deepEqual(Object.keys(state.of('send')[0][3]), ['worktree', 'source_branch'], 'the input has exactly two fields');
  assert.equal(state.of('send')[0][2], 8, 'the step is lastStep + 1');
  assert.equal(state.of('send')[0][3].source_branch, FULL_HEAD, EXPECTED.ref_shortened);
  assert.equal(state.of('send')[0][3].worktree, true, EXPECTED.worktree_inverted);
  assert.equal(state.host.model(), state.model, 'a live answer does not replace the model');
  assert.equal(state.model.sessions[A], session);
  assert.equal(state.host.handlers.onWorkspace(A, '/w/project', CHOICE), undefined, 'onWorkspace does not return the result of send');
  assert.deepEqual(state.of('send')[1], state.of('send')[0], 'a direct call behaves like the button');
});

test('local and remote daemons, folder and worktree modes, full refs: the same shape, byte-exact', options, async () => {
  for (const daemonId of ['local', 'remote']) for (const isDraft of [true, false]) for (const worktree of [true, false]) for (const ref of ['', FULL_HEAD, FULL_REMOTE, 'refs/heads/main', UNTRUSTED]) {
    const session = (isDraft ? draft : live)({ daemonId, worktree: !worktree });
    if (!isDraft) session.routeState = { useTree: !worktree, sourceBranch: 'refs/heads/old' };
    const state = await page({ session });
    await choose(state, { worktree, sourceBranch: ref });
    if (isDraft) {
      assert.deepEqual(state.dialog(), { folder: '/w/project', worktree: !worktree, sourceBranch: isDraft ? '' : ref }, 'a draft opens on its own worktree flag and sourceBranch');
      assert.deepEqual(state.names(), ['pickWorkspace', 'saveWorktreePref', 'render'], `draft ${daemonId}`);
      assert.deepEqual(state.of('saveWorktreePref'), [[worktree]], `draft ${daemonId}: the preference is the chosen place`);
      assert.deepEqual(state.host.model().sessions[A], { ...session, worktree, sourceBranch: ref }, `draft ${daemonId}: the ref is stored byte-exact`);
      assert.equal(state.model.sessions[A], session);
    } else {
      assert.deepEqual(state.dialog(), { folder: '/w/project', worktree: !worktree, sourceBranch: 'refs/heads/old' }, `live ${daemonId}: the dialog opens on the route state, not on the stale session.sourceBranch`);
      assert.deepEqual(state.names(), ['pickWorkspace', 'send'], `live ${daemonId}: the daemon id is not read`);
      assert.deepEqual(state.of('send'), [['session_workspace', A, 8, { worktree, source_branch: ref }]], `live ${daemonId} ${worktree} ${ref}`);
      assert.equal(state.host.model().sessions[A], session);
    }
    state.host.replace(state.host.model());
  }
});

test('preparation, empty folder and no project: the dialog gets an empty folder and the answer still applies', options, async () => {
  for (const isDraft of [true, false]) {
    // Without a project the view passes an empty folder to the dialog and the raw folder to onWorkspace.
    const session = noProject(isDraft ? draft() : live());
    const state = await page({ session });
    const click3 = state.host.click();
    assert.equal(state.dialog().folder, '', 'a session without a project opens the dialog without a folder');
    assert.deepEqual(state.dialog(), { folder: '', worktree: true, sourceBranch: isDraft ? '' : FULL_HEAD });
    state.dialogs[0].release({ worktree: false, sourceBranch: '' });
    await click3;
    if (isDraft) { assert.deepEqual(state.names(), ['pickWorkspace', 'saveWorktreePref', 'render']); assert.deepEqual(state.host.model().sessions[A], { ...session, worktree: false, sourceBranch: '' }); }
    else { assert.deepEqual(state.of('send'), [['session_workspace', A, 8, { worktree: false, source_branch: '' }]]); }
    // An empty folder of a project is a value like any other: the guard compares it as is.
    const empty = await page({ session: (isDraft ? draft : live)({ folder: '' }) });
    await choose(empty, CHOICE);
    assert.equal(isDraft ? empty.of('saveWorktreePref').length : empty.of('send').length, 1, 'an empty folder is not treated as "no project"');
    // A project whose folder is missing (undefined) is guarded exactly like any other value.
    const undefinedFolder = await page({ session: (isDraft ? draft : live)({ folder: undefined }) });
    await choose(undefinedFolder, CHOICE);
    assert.equal(isDraft ? undefinedFolder.of('saveWorktreePref').length : undefinedFolder.of('send').length, 1);
  }
});

test('a live session without route state: the dialog receives worktree undefined, the default of the real dialog decides', options, async () => {
  const state = await page({ session: live({ routeState: undefined }) });
  const click4 = state.host.click();
  assert.deepEqual(state.dialog(), { folder: '/w/project', worktree: undefined, sourceBranch: '' }, 'without route state both values come out empty, not false');
  state.dialogs[0].release({ worktree: false, sourceBranch: '' });
  await click4;
  assert.deepEqual(state.of('send'), [['session_workspace', A, 8, { worktree: false, source_branch: '' }]]);
});

test('cancel, an empty answer, a disabled button, no trace, a foreign session, no session: nothing is called', options, async () => {
  for (const cancel of [null, undefined, '']) for (const isDraft of [true, false]) {
    const state = await page({ session: isDraft ? draft() : live() });
    await choose(state, cancel);
    assert.deepEqual(state.names(), ['pickWorkspace'], `cancel (${String(cancel)}) must not reach onWorkspace`);
    assert.equal(state.host.model(), state.model);
  }
  const state = await page({ session: draft() });
  state.host.button.disabled = true;
  await state.host.click();
  assert.deepEqual(state.names(), [], 'a disabled button does not open the dialog');
  state.host.button.disabled = false;
  state.host.show(null, state.model.sessions[A]);
  await state.host.click();
  assert.deepEqual(state.names(), [], 'without a selected trace the button does nothing');
  state.host.show(B, state.model.sessions[A]);
  await state.host.click();
  assert.deepEqual(state.names(), [], 'a session whose id is not the selected trace is refused');
  state.host.show(A, undefined);
  await state.host.click();
  assert.deepEqual(state.names(), [], 'without a session the button does nothing');
  // onWorkspace does not read the selection: the session of the model is enough.
  state.host.handlers.onWorkspace(A, '/w/project', CHOICE);
  assert.deepEqual(state.names(), ['saveWorktreePref', 'render'], 'onWorkspace applies to the session of the model even without a selected trace');
  state.clear();
  // An unknown trace is refused.
  state.host.handlers.onWorkspace(B, undefined, CHOICE);
  assert.deepEqual(state.names(), []);
});

test('send refuses: the answer is dropped once, without a retry, a notice or a render', options, async () => {
  const sends = [];
  for (const isDraft of [true, false]) {
    const session = isDraft ? draft() : live();
    const state = await page({ session, send: (...args) => { sends.push(args); return false; } });
    await choose(state, CHOICE);
    if (isDraft) assert.deepEqual(state.names(), ['pickWorkspace', 'saveWorktreePref', 'render'], 'a draft does not send at all');
    else {
      assert.deepEqual(state.names(), ['pickWorkspace', 'send'], 'a refused send is not retried and not reported');
      assert.equal(state.of('send').length, 1);
      assert.equal(state.host.model(), state.model);
    }
  }
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0], ['session_workspace', A, 8, { worktree: true, source_branch: FULL_HEAD }]);
});

test('while the dialog is open: the thread is deleted or its folder changes, the old answer is dropped', options, async () => {
  const deleted = await page({ session: draft() });
  const gone = deleted.host.click();
  deleted.host.replace({ ...deleted.model, sessions: {} });
  deleted.host.show(null, undefined);
  deleted.dialogs[0].release(CHOICE);
  await gone;
  assert.deepEqual(deleted.names(), ['pickWorkspace'], EXPECTED.guard_folder_removed);
  // The same for a live session.
  const deletedLive = await page({ session: live() });
  const goneLive = deletedLive.host.click();
  deletedLive.host.replace({ ...deletedLive.model, sessions: {} });
  deletedLive.dialogs[0].release(CHOICE);
  await goneLive;
  assert.deepEqual(deletedLive.names(), ['pickWorkspace'], 'an answer for a deleted live session must be dropped');
  for (const isDraft of [true, false]) {
    const session = isDraft ? draft() : live();
    const state = await page({ session });
    const done = state.host.click();
    state.host.replace({ ...state.model, sessions: { [A]: { ...session, folder: '/other/project' } } });
    state.dialogs[0].release(CHOICE);
    await done;
    assert.deepEqual(state.names(), ['pickWorkspace'], EXPECTED.guard_folder_removed);
    assert.equal(state.host.model().sessions[A].worktree, session.worktree, 'the session of another folder is not changed');
  }
});

test('while the dialog is open: the project changes but the folder stays, the old answer is applied (stale pass-through, not declared safe)', options, async () => {
  for (const folder of ['/w/project', '']) for (const isDraft of [true, false]) {
    const session = (isDraft ? draft : live)({ folder });
    const state = await page({ session });
    const done = state.host.click();
    state.host.replace({ ...state.model, sessions: { [A]: { ...session, projectId: 'p2', project: 'other' } } });
    state.dialogs[0].release(CHOICE);
    await done;
    if (isDraft) {
      assert.deepEqual(state.names(), ['pickWorkspace', 'saveWorktreePref', 'render']);
      assert.deepEqual(state.host.model().sessions[A], { ...session, projectId: 'p2', project: 'other', worktree: true, sourceBranch: FULL_HEAD }, 'the answer opened for the old project lands on the new one');
    } else assert.deepEqual(state.of('send'), [['session_workspace', A, 8, { worktree: true, source_branch: FULL_HEAD }]], 'the answer opened for the old project is sent for the new one');
  }
});

test('while the dialog is open: the daemon changes, the answer is applied unchanged (the daemon is not read)', options, async () => {
  for (const isDraft of [true, false]) {
    const session = isDraft ? draft() : live();
    const state = await page({ session });
    const done = state.host.click();
    state.host.replace({ ...state.model, sessions: { [A]: { ...session, daemonId: 'remote' } } });
    state.dialogs[0].release(CHOICE);
    await done;
    assert.equal(isDraft ? state.of('render').length : state.of('send').length, 1);
    if (isDraft) assert.equal(state.host.model().sessions[A].daemonId, 'remote');
  }
});

test('while the dialog is open: the same id is registered again, the old answer lands on the new thread (stale pass-through, not declared safe)', options, async () => {
  for (const isDraft of [true, false]) {
    const fresh = isDraft ? draft({ input: 'new thread text' }) : live({ input: 'new thread text', lastStep: 40 });
    const state = await page({ session: isDraft ? draft() : live() });
    const done = state.host.click();
    state.host.replace({ sessions: {} });
    state.host.replace({ sessions: { [A]: fresh } });
    state.dialogs[0].release(CHOICE);
    await done;
    if (isDraft) {
      assert.deepEqual(state.host.model().sessions[A], { ...fresh, worktree: true, sourceBranch: FULL_HEAD }, 'the old answer patches the new thread with the same id and folder');
      assert.equal(state.host.model().sessions[A].input, 'new thread text');
    } else assert.deepEqual(state.of('send'), [['session_workspace', A, 41, { worktree: true, source_branch: FULL_HEAD }]], 'the old answer is sent to the new thread with its own step');
  }
  // A different folder of the new thread still stops it.
  const state = await page({ session: live() });
  const done = state.host.click();
  state.host.replace({ sessions: { [A]: live({ folder: '/elsewhere' }) } });
  state.dialogs[0].release(CHOICE);
  await done;
  assert.deepEqual(state.names(), ['pickWorkspace']);
});

test('A → B → A with the same session object: the answer is applied; the trace of the answer is the session id', options, async () => {
  const session = draft();
  const state = await page({ sessions: { [A]: session, [B]: live({ id: B }) } });
  const done = state.host.click();
  state.host.show(B, state.model.sessions[B]);
  state.host.show(A, session);
  state.dialogs[0].release(CHOICE);
  await done;
  assert.deepEqual(state.names(), ['pickWorkspace', 'saveWorktreePref', 'render']);
  assert.equal(state.host.model().sessions[A].sourceBranch, FULL_HEAD);
  assert.equal(state.host.model().sessions[B], state.model.sessions[B], 'the other thread is untouched');
  // The answer arrives while B is still selected: it is still applied to A, nothing to B.
  const other = await page({ sessions: { [A]: live(), [B]: live({ id: B }) } });
  const doneOther = other.host.click();
  other.host.show(B, other.model.sessions[B]);
  other.dialogs[0].release(CHOICE);
  await doneOther;
  assert.deepEqual(other.of('send'), [['session_workspace', A, 8, { worktree: true, source_branch: FULL_HEAD }]], 'the answer goes to the session the dialog was opened for');
});

test('replacement and in-place mutation are different: the handler holds the object it read at click time', options, async () => {
  // The arguments of the dialog are a snapshot: a change after the click does not reach the open dialog.
  const snapshot = await page({ session: live({ routeState: { useTree: false, sourceBranch: 'refs/heads/before' } }) });
  const click5 = snapshot.host.click();
  snapshot.host.replace({ ...snapshot.model, sessions: { [A]: live({ routeState: { useTree: true, sourceBranch: 'refs/heads/after' } }) } });
  assert.deepEqual(snapshot.dialog(), { folder: '/w/project', worktree: false, sourceBranch: 'refs/heads/before' });
  snapshot.dialogs[0].release(null);
  await click5;
  // The session object is replaced in place of the old one with another folder: the captured object is stale,
  // onWorkspace receives the old folder and the guard drops the answer.
  const session = live();
  const replaced = await page({ session });
  const done = replaced.host.click();
  replaced.host.replace({ ...replaced.model, sessions: { [A]: { ...session, folder: '/moved' } } });
  replaced.dialogs[0].release(CHOICE);
  await done;
  assert.deepEqual(replaced.names(), ['pickWorkspace'], EXPECTED.guard_folder_removed);
  assert.equal(replaced.host.current().session, session, 'the captured session object is the one read at click time');
  // The same object is mutated in the model: the captured object sees the new folder and the answer is applied.
  const mutable = live();
  const mutated = await page({ session: mutable });
  const doneMutated = mutated.host.click();
  mutable.folder = '/moved';
  mutated.dialogs[0].release(CHOICE);
  await doneMutated;
  assert.deepEqual(mutated.of('send'), [['session_workspace', A, 8, { worktree: true, source_branch: FULL_HEAD }]], 'an in-place mutation is not detected');
  // The same for a draft: patchDraft reads the model, so it reads the mutated object.
  const draftObject = draft();
  const mutatedDraft = await page({ session: draftObject });
  const doneDraft = mutatedDraft.host.click();
  draftObject.folder = '/moved';
  mutatedDraft.dialogs[0].release(CHOICE);
  await doneDraft;
  assert.equal(mutatedDraft.host.model().sessions[A].folder, '/moved');
  assert.equal(mutatedDraft.host.model().sessions[A].sourceBranch, FULL_HEAD);
});

test('a draft becomes a live session with the same id while the dialog is open: the answer is sent (stale transition, not declared safe)', options, async () => {
  const state = await page({ session: draft({ worktree: false, sourceBranch: 'refs/heads/chosen' }) });
  const done = state.host.click();
  assert.deepEqual(state.dialog(), { folder: '/w/project', worktree: false, sourceBranch: 'refs/heads/chosen' }, 'the dialog was opened for the draft');
  state.host.replace({ ...state.model, sessions: { [A]: live({ worktree: false }) } });
  state.dialogs[0].release(CHOICE);
  await done;
  assert.deepEqual(state.names(), ['pickWorkspace', 'send'], 'the answer of the draft dialog is sent as a session setting, no preference is saved');
  assert.deepEqual(state.of('send'), [['session_workspace', A, 8, { worktree: true, source_branch: FULL_HEAD }]]);
  assert.equal(state.of('saveWorktreePref').length, 0);
  // The other way round: a live session becomes a draft, the answer is patched into the draft.
  const back = await page({ session: live() });
  const doneBack = back.host.click();
  back.host.replace({ ...back.model, sessions: { [A]: draft({ worktree: false }) } });
  back.dialogs[0].release(CHOICE);
  await doneBack;
  assert.deepEqual(back.names(), ['pickWorkspace', 'saveWorktreePref', 'render']);
  assert.deepEqual(back.host.model().sessions[A], { ...draft({ worktree: false }), worktree: true, sourceBranch: FULL_HEAD });
});

test('two dialogs at once: both answers are applied in the order they arrive', options, async () => {
  for (const order of [[0, 1], [1, 0]]) for (const isDraft of [true, false]) {
    const session = isDraft ? draft() : live();
    const state = await page({ session });
    const first = state.host.click();
    const second = state.host.click();
    assert.equal(state.dialogs.length, 2, 'the button is not disabled while a dialog is open');
    const answers = [{ worktree: false, sourceBranch: FULL_REMOTE }, { worktree: true, sourceBranch: FULL_HEAD }];
    state.dialogs[order[0]].release(answers[order[0]]);
    await (order[0] === 0 ? first : second);
    state.dialogs[order[1]].release(answers[order[1]]);
    await Promise.all([first, second]);
    if (isDraft) {
      assert.deepEqual(state.of('saveWorktreePref'), order.map(i => [answers[i].worktree]), 'the preferences are saved in the order of the answers');
      const last = answers[order[1]];
      assert.deepEqual(state.host.model().sessions[A], { ...session, ...last }, 'the last answer wins');
    } else {
      assert.deepEqual(state.of('send').map(args => [args[2], args[3]]), order.map(i => [8, { worktree: answers[i].worktree, source_branch: answers[i].sourceBranch }]), 'two sends in the order of the answers');
      assert.equal(new Set(state.of('send').map(args => args[2])).size, 1, 'both sends carry the same step: the step is not advanced in the model');
    }
    // One of the two is cancelled.
    const mixed = await page({ session: isDraft ? draft() : live() });
    const a = mixed.host.click();
    const b = mixed.host.click();
    mixed.dialogs[1].release(null);
    mixed.dialogs[0].release(CHOICE);
    await Promise.all([a, b]);
    assert.equal(isDraft ? mixed.of('render').length : mixed.of('send').length, 1, 'a cancelled dialog contributes nothing');
  }
});

test('the source modules of the checkout are not written', options, async () => {
  const files = ['app.js', 'view.js', 'state.js', 'projects-ui.js'].map(file => path.join(canopus, 'src/web', file));
  // A checkout may have no working tree at all (a bare repository): such files are not read.
  const stamp = () => files.map(file => existsSync(file) ? `${statSync(file).size}:${statSync(file).mtimeMs}:${createHash('sha256').update(readFileSync(file)).digest('hex')}` : 'absent');
  const before = stamp();
  await load();
  assert.deepEqual(readdirSync(path.dirname(pristine.file)).filter(name => name.startsWith('.')), [], 'no hidden file is left in the scratch directory');
  assert.deepEqual(stamp(), before, 'generation reads through git show and must not touch the checkout');
  const archive = scratch();
  const file = createReference(canopus, archive);
  assert.equal(path.dirname(file), archive, 'the module is written only into the given scratch directory');
  assert.equal(readFileSync(file, 'utf8'), pristine.text, 'generation is deterministic');
  assert.deepEqual(stamp(), before);
  writeFileSync(path.join(archive, 'kept'), 'x');
  assert.throws(() => createReference(canopus, archive), error => error.code === 'ERR_ASSERTION' && error.message.startsWith(`${archive} must be empty`), 'the directory holding the generated module is refused');
  assert.equal(readdirSync(archive).join(), 'kept,workspace-reference.mjs', 'the refused directory is left as it was');
});

// The contracts every mutant must break. Each one passes on the pristine module.
const CONTRACTS = {
  guard_folder_removed: async env => {
    const state = await page(env, { session: live() });
    const done = state.host.click();
    state.host.replace({ ...state.model, sessions: { [A]: { ...state.model.sessions[A], folder: '/other' } } });
    state.dialogs[0].release(CHOICE);
    await done;
    assert.deepEqual(state.names(), ['pickWorkspace'], EXPECTED.guard_folder_removed);
  },
  worktree_inverted: async env => {
    const state = await page(env, { session: live() });
    await choose(state, { worktree: false, sourceBranch: FULL_HEAD });
    assert.equal(state.of('send')[0][3].worktree, false, EXPECTED.worktree_inverted);
  },
  ref_shortened: async env => {
    const state = await page(env, { session: live() });
    await choose(state, { worktree: true, sourceBranch: FULL_REMOTE });
    assert.equal(state.of('send')[0][3].source_branch, FULL_REMOTE, EXPECTED.ref_shortened);
  },
  pref_not_saved: async env => {
    const state = await page(env, { session: draft() });
    await choose(state, { worktree: true, sourceBranch: FULL_HEAD });
    assert.deepEqual(state.of('saveWorktreePref'), [[true]], EXPECTED.pref_not_saved);
  },
  foreign_session_allowed: async env => {
    const state = await page(env, { session: draft() });
    // Another trace is selected while the page still shows the session.
    state.host.show(B, state.model.sessions[A]);
    state.clear();
    // The listener runs up to its dialog synchronously: the journal is read before any answer.
    const clicked = state.host.click();
    const names = state.names();
    for (const dialog of state.dialogs) dialog.release(null);
    await clicked;
    assert.deepEqual(names, [], EXPECTED.foreign_session_allowed);
  },
  dialog_mode_inverted: async env => {
    const state = await page(env, { session: draft({ worktree: false }) });
    const clicked = state.host.click();
    const arg = state.dialog();
    state.dialogs[0].release(null);
    await clicked;
    assert.deepEqual(arg, { folder: '/w/project', worktree: false, sourceBranch: '' }, EXPECTED.dialog_mode_inverted);
  },
};

test('every mutant imports, and fails exactly on its named contract, not on a foreign error', options, async () => {
  assert.deepEqual(Object.keys(CONTRACTS).sort(), Object.keys(MUTATIONS).sort(), 'every mutation has one contract');
  const clean = (await load()).text;
  for (const [name, contract] of Object.entries(CONTRACTS)) {
    // The pristine module passes the same scenario.
    await contract((await load()).env);
    const mutant = await load({ mutations: [name] });
    assert.notEqual(mutant.text, clean, `${name}: the mutant must differ from the pristine module`);
    assert.equal(typeof mutant.env.workspaceHost, 'function', `${name}: the mutant must import`);
    let failure = null;
    try { await contract(mutant.env); } catch (error) { failure = error; }
    assert.ok(failure, `${name}: the mutant must fail on its contract`);
    assert.equal(failure.code, 'ERR_ASSERTION', `${name}: the mutant must fail on an assertion, got ${failure.name}`);
    assert.equal(String(failure.message).split('\n')[0], EXPECTED[name], `${name}: the mutant must fail on its named contract, got ${failure.name}`);
  }
});

test('a missing, moved or wrong checkout fails instead of skipping', options, () => {
  const empty = scratch();
  assert.throws(() => createReference(empty, scratch()), error => /does not contain commit/.test(error.message), 'a checkout without the commit is refused');
  const filled = scratch();
  writeFileSync(path.join(filled, 'kept'), 'x');
  assert.throws(() => createReference(canopus, filled), error => error.code === 'ERR_ASSERTION' && error.message.startsWith(`${filled} must be empty`));
  assert.deepEqual(readdirSync(filled), ['kept'], 'a refused generation writes nothing');
});
