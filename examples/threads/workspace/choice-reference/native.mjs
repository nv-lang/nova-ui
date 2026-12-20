// Generates a browser-compatible ESM reference of the pinned Canopus workspace choice stage:
// the exact `onWorkspace` handler of app.js and the exact worktree button click handler of view.js,
// with the exact `patchDraft` and `nextStep` of state.js. Sources are read only through
// `git show <SHA>:<path>` and spliced as text into one module file: no eval / new Function,
// no node:* import in the generated module. The body of the `pickWorkspace` dialog is NOT part
// of the reference: it is real UI and is checked independently.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const SHA = 'bcc6b5fb7d19e664dbca670511ee9d4637c4f62b';
const WEB = 'src/web/';

/** One `git show` of the pinned object. */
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

/** Byte-exact top-level declaration: from its unique first line to its own closing line; the body must stay indented. */
export function declaration(source, firstLine, label) {
  const start = once(source, firstLine, label);
  assert.ok(start === 0 || source[start - 1] === '\n', `${label}: first line must start a line`);
  const close = source.indexOf('\n}\n', start);
  assert.ok(close > start, `${label}: closing line not found`);
  // The body of a top-level declaration is indented: an unindented line before the closing one (`});`, `]);`) means it is broken.
  const stray = source.slice(start + firstLine.length, close).search(/\n\S/);
  assert.equal(stray, -1, `${label}: an unindented line closes the declaration early`);
  return source.slice(start, close + '\n}\n'.length);
}

// Mutations are applied to the extracted copy only, each anchored and each required to match once.
export const MUTATIONS = Object.freeze({
  // The answer meant for another project is no longer dropped.
  guard_folder_removed: [['    if (!s || s.folder !== folder) return;', '    if (!s) return;']],
  // The hub is told the place opposite to the chosen one.
  worktree_inverted: [['{ worktree: choice.worktree, source_branch: choice.sourceBranch }', '{ worktree: !choice.worktree, source_branch: choice.sourceBranch }']],
  // The hub receives a short branch name instead of the full ref.
  ref_shortened: [['source_branch: choice.sourceBranch }', "source_branch: (choice.sourceBranch || '').replace(/^refs\\/(heads|remotes)\\//, '') }"]],
  // The draft choice is no longer remembered as the console preference.
  pref_not_saved: [['      saveWorktreePref(choice.worktree);\n', '']],
  // The button answers for a session that is not the selected one.
  foreign_session_allowed: [["    if (!s || s.id !== currentTrace) return;\n    const rs = s.routeState;", "    if (!s) return;\n    const rs = s.routeState;"]],
  // The dialog opens in the mode opposite to the draft.
  dialog_mode_inverted: [['worktree: s.draft ? s.worktree !== false :', 'worktree: s.draft ? s.worktree === false :']],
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

/** What the generated module must not contain: an import declaration, the import expression, eval, the Function constructor, a node builtin, a shared global. */
export const FORBIDDEN = Object.freeze([
  ['an import declaration', /^\s*import\b(?!\s*\()/m],
  ['the import expression', /\bimport\s*\(/],
  ['eval', /\beval\s*\(/],
  ['the Function constructor', /\bnew\s+Function\s*\(/],
  ['a node builtin', /\bnode:/],
  ['a shared global', /\bglobalThis\b/],
]);

function assertPlainModule(text, label) {
  for (const [name, pattern] of FORBIDDEN) assert.equal(pattern.test(text), false, `${label}: ${name} is not allowed`);
}

// UI strings are keys, as in examples/threads/create/reference/native.mjs.
const T_KEY = "const t = (key, vars) => (vars ? key + ':' + Object.values(vars).join('|') : key);\n";

const HEAD = `
// Generated by examples/threads/workspace/choice-reference/native.mjs from Canopus ${SHA}: do not edit.
// workspaceHost(ports) binds the exact onWorkspace of app.js and the worktree button handler of view.js
// to page-shaped ports; see README.md.
`;
// The page binding. `model`, `currentTrace` and `current` are the same mutable bindings as in app.js / view.js.
// saveWorktreePref (a localStorage write in app.js), send and render are recorded ports.
const HOST_TOP = `
export function workspaceHost(ports) {
  const doc = ports.doc;
  const log = ports.log;
  let model = ports.model;
  let currentTrace = null;
  let current = { session: undefined, ui: undefined };
  const handlers = {
`;
const HOST_MIDDLE = `
  };
  const projectsUi = { pickWorkspace(arg) { log({ name: 'pickWorkspace', args: [arg] }); return ports.pickWorkspace(arg); } };
  function saveWorktreePref(on) { log({ name: 'saveWorktreePref', args: [on] }); }
  function send(...args) { log({ name: 'send', args }); return ports.send(...args); }
  function render(...args) { log({ name: 'render', args }); return ports.render(...args); }
  // Plain receivers instead of DOM nodes: an element keeps its properties, its listeners and the disabled flag.
  function h(d, tag, props, ...children) { log({ name: 'h', args: [tag, props, ...children] }); return { tag, props, children, disabled: false, listeners: new Map(), addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) || []), fn]); } }; }
  function icon(d, name) { log({ name: 'icon', args: [name] }); return { tag: 'svg', name }; }
`;
const TAIL = `
  return {
    /** Runs the registered click listeners; resolves when every one of them has finished. */
    click() { return Promise.all((worktreeButton.listeners.get('click') || []).map(fn => fn())); },
    button: worktreeButton,
    handlers,
    show(trace, session) { currentTrace = trace; current = { model, ui: undefined, session }; },
    replace(next) { model = next; },
    model() { return model; },
    current() { return { trace: currentTrace, session: current.session }; },
  };
}
`;

/** The pinned places of the extracted code, checked by line and by length. */
export const PLACES = Object.freeze({
  onWorkspace: { file: 'app.js', line: 1208, lines: 9, span: 'before', open: '  onWorkspace(trace, folder, choice) {\n', next: '  onWorktree(trace, on) {' },
  worktreeButton: { file: 'view.js', line: 1404, lines: 12, open: "  const worktreeButton = h(doc, 'button', { type: 'button', class: 'status-btn worktree-chip', hidden: true, 'aria-pressed': 'true', title: t('route.worktree_on') },\n", next: "    if (choice) handlers.onWorkspace(s.id, s.folder, choice);\n  });\n" },
  patchDraft: { file: 'state.js', line: 974, first: 'export function patchDraft(model, id, patch) {' },
  nextStep: { file: 'state.js', line: 98, first: 'export function nextStep(model, trace) {' },
});

/** Pure extraction from already read sources; every anchor must match exactly once and sit at its pinned line. */
export function extractWorkspace(sources) {
  const parts = {};
  for (const [label, place] of Object.entries(PLACES)) {
    const source = sources[place.file];
    const from = once(source, place.first || place.open, label);
    assert.equal(source.slice(0, from).split('\n').length, place.line, `${label} is expected at ${place.file}:${place.line}`);
    let text;
    if (place.first) text = declaration(source, place.first, label);
    else {
      const to = once(source, place.next, `${label} end`);
      assert.ok(to > from, `${label}: anchors are out of order`);
      // A method stops before the line opening the next one; a listener stops after its own closing line.
      const end = place.span === 'before' ? to : to + place.next.length;
      text = source.slice(from, end);
      assert.equal(text.split('\n').length - 1, place.lines, `${label} is expected to span ${place.lines} lines`);
    }
    assert.ok(place.first ? text.endsWith('\n}\n') : text.endsWith('\n'), `${label}: unexpected end of the extracted text`);
    parts[label] = text;
  }
  // Every name the handlers read must be present in the pinned text.
  for (const name of ['saveWorktreePref(choice.worktree)', 'patchDraft(model, trace, choice)', "send('session_workspace'", 'nextStep(model, trace)', 'source_branch: choice.sourceBranch']) {
    assert.ok(parts.onWorkspace.includes(name), `onWorkspace is expected to use ${name}`);
  }
  for (const name of ['worktreeButton.disabled', '!currentTrace', 's.id !== currentTrace', 's.routeState', 'projectsUi.pickWorkspace(', 'handlers.onWorkspace(s.id, s.folder, choice)']) {
    assert.ok(parts.worktreeButton.includes(name), `worktreeButton is expected to use ${name}`);
  }
  return parts;
}

/** Writes `workspace-reference.mjs` into the existing empty `dir` and returns its absolute path. */
export function createReference(repo, dir, { mutations = [] } = {}) {
  checkCheckout(repo);
  assert.ok(statSync(dir).isDirectory(), `${dir} must be a directory`);
  assert.deepEqual(readdirSync(dir), [], `${dir} must be empty`);
  const sources = Object.fromEntries(['app.js', 'view.js', 'state.js'].map(file => [file, show(repo, file)]));
  const parts = extractWorkspace(sources);
  const code = applyMutations([
    HEAD, T_KEY,
    parts.patchDraft.replace(/^export /m, '') + '\n', parts.nextStep.replace(/^export /m, '') + '\n',
    HOST_TOP, parts.onWorkspace, HOST_MIDDLE, parts.worktreeButton, TAIL,
  ].join('\n'), mutations);
  assertPlainModule(code, 'workspace-reference.mjs');
  const file = path.join(path.resolve(dir), 'workspace-reference.mjs');
  writeFileSync(file, code);
  return file;
}
