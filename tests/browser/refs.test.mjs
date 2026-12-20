// Independent acceptance of data-ref conflicts in bind(root, run).
// A duplicate is rejected atomically: before any run, and before any older
// instance loses its refs, subscriptions, listeners or life.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bind } from '../../client/browser.js';
import { html, makeDocument } from './fake-dom.mjs';

const card = id => `<section data-nova="card" data-key="${id}"><input data-ref="title"><button data-action="remove">x</button></section>`;
const twin = '<input data-ref="title"/>';
const add = (el, markup, doc) => el.append(...html(markup, doc));
const button = inst => inst.el.querySelectorAll('[data-action]')[0];
const click = node => node.dispatchEvent({ type: 'click' });
// Every failing step must raise this, with the exact ref name in the message.
const rejected = name => err => err instanceof TypeError &&
  /duplicate data-ref/.test(err.message) && err.message.includes(JSON.stringify(name));

// run only records instances; subscriptions and counters are attached per test.
function harness(markup) {
  const doc = makeDocument();
  const calls = [];
  doc.body.append(...html(markup, doc));
  return { doc, calls, run: inst => calls.push(inst), root: doc.body };
}

function armed(inst, log) {
  inst.onCleanup(() => log.push('cleaned ' + inst.key));
  // Count refreshes without changing behaviour.
  const refresh = inst.refresh;
  inst.refreshes = 0;
  inst.refresh = function () { this.refreshes++; return refresh(); };
  return inst;
}

function snapshot(refs) {
  return Object.fromEntries(Object.entries(refs));
}

function sameRefs(refs, before) {
  assert.deepEqual(Object.keys(refs), Object.keys(before));
  for (const k of Object.keys(before)) assert.equal(refs[k], before[k], `refs[${JSON.stringify(k)}]`);
}

const refreshes = calls => calls.map(x => x.refreshes);
// Recorded payloads are compared by node identity.
function hits(seen, expected) {
  assert.equal(seen.length, expected.length);
  seen.forEach((row, i) => {
    assert.equal(row.length, expected[i].length, `hits[${i}]`);
    row.forEach((node, j) => assert.equal(node, expected[i][j], `hits[${i}][${j}]`));
  });
}

test('first bind: a duplicate in the last component rejects the whole bind before any run', () => {
  const h = harness(card(1) + card(2) + card(3));
  const last = h.root.children[2];
  add(last, twin, h.doc);
  assert.throws(() => bind(h.root, h.run), rejected('title'));
  assert.equal(h.calls.length, 0);
  // Nothing was mounted: a fixed tree starts from scratch, once per component.
  last.children.at(-1).remove();
  const live = bind(h.root, h.run);
  assert.equal(live.size, 3);
  assert.deepEqual(h.calls.map(x => x.key), ['1', '2', '3']);
});

test('first bind: root itself is not a component even when it carries data-nova', () => {
  const h = harness(card(1));
  h.root.setAttribute('data-nova', 'wrap');
  add(h.root, twin, h.doc);
  const live = bind(h.root, h.run);
  assert.equal(h.calls.length, 1);
  assert.equal(live.get(h.root), undefined);
  assert.equal(h.calls[0].refs.title, h.calls[0].el.children[0]);
  assert.deepEqual(Object.keys(h.root._l), []);
});

test('first bind: nesting separates identical ref names into independent refs objects', () => {
  const h = harness('<article data-nova="outer" data-key="o"><b data-ref="title"/><div data-nova="inner" data-key="i"><i data-ref="title"/></div></article>');
  const [outer, inner] = bind(h.root, h.run).values();
  assert.equal(outer.refs.title.tagName, 'B');
  assert.equal(inner.refs.title.tagName, 'I');
  assert.equal(inner.refs.title.closest('[data-nova]'), inner.el);
  assert.deepEqual(Object.keys(outer.refs), ['title']);
});

test('first bind: a duplicate inside a nested component is reported and rejects everything', () => {
  const h = harness(card(0) + '<article data-nova="outer" data-key="o"><b data-ref="title"/><div data-nova="inner" data-key="i"><i data-ref="title"/><u data-ref="title"/></div></article>');
  assert.throws(() => bind(h.root, h.run), rejected('title'));
  assert.equal(h.calls.length, 0);
});

test('first bind: a duplicate among the outer own nodes is not excused by a nested component', () => {
  const h = harness('<article data-nova="outer" data-key="o"><b data-ref="title"/><s data-ref="title"/><div data-nova="inner" data-key="i"><i data-ref="title"/></div></article>');
  assert.throws(() => bind(h.root, h.run), rejected('title'));
  assert.equal(h.calls.length, 0);
});

for (const [label, name] of [['__proto__', '__proto__'], ['Unicode', 'заголовок-✓'], ['empty', ''], ['a quote', 'a"b']]) {
  test(`first bind: data-ref with ${label} resolves, and its duplicate is rejected by exact string`, () => {
    const h = harness(card(1) + card(2));
    const [a, b] = h.root.children;
    a.children[0].setAttribute('data-ref', name);
    b.children[0].setAttribute('data-ref', name);
    add(b, twin, h.doc);
    b.children.at(-1).setAttribute('data-ref', name);
    assert.throws(() => bind(h.root, h.run), rejected(name));
    assert.equal(h.calls.length, 0);
    b.children.at(-1).remove();
    const [first, other] = bind(h.root, h.run).values();
    assert.deepEqual(Object.keys(first.refs), [name]);
    assert.equal(first.refs[name], a.children[0]);
    assert.equal(other.refs[name], b.children[0]);
  });
}

test('re-bind: a late duplicate keeps every older instance, refs, focus and subscription', () => {
  const h = harness(card(1) + card(2) + card(3));
  bind(h.root, h.run);
  const log = [];
  const [a, b, c] = h.calls.map(x => armed(x, log));
  const seen = [[], [], []];
  const renamed = [[], []];
  const offs = [a, b, c].map((x, i) => x.subscribe('remove', p => seen[i].push(p.el)));
  [a, b].forEach((x, i) => x.subscribe('rename', p => renamed[i].push(p.el)));
  const before = h.calls.map(x => snapshot(x.refs));
  const rows = (a0, b0, c0) => [[button(a), ...a0], b0, c0];
  a.refs.title.focus();
  // A new and a changed action wait for a successful bind.
  add(a.el, '<button data-action="rename"/>', h.doc);
  const added = a.el.children.at(-1);
  button(b).setAttribute('data-action', 'rename');
  add(c.el, twin, h.doc);

  assert.throws(() => bind(h.root, h.run), rejected('title'));
  assert.equal(h.calls.length, 3);
  assert.deepEqual(refreshes(h.calls), [0, 0, 0]);
  h.calls.forEach((x, i) => sameRefs(x.refs, before[i]));
  assert.deepEqual(log, []);
  assert.equal(h.doc.activeElement, a.refs.title);

  // Older instances keep working, including unsubscribe.
  click(button(a));
  click(button(a));
  offs[0]();
  click(button(a));
  // The conflicting component is silent even by its old button...
  click(button(c));
  // ...and new or changed actions are not served by the old delegated listeners.
  click(added);
  click(button(b));
  hits(seen, rows([button(a)], [], []));
  hits(renamed, [[], []]);

  // Removing the duplicate is not enough: one successful bind, then one call.
  c.el.children.at(-1).remove();
  click(button(c));
  click(added);
  hits(seen, rows([button(a)], [], []));
  hits(renamed, [[], []]);
  const live = bind(h.root, h.run);
  assert.equal(h.calls.length, 3);
  assert.deepEqual(refreshes(h.calls), [1, 1, 1]);
  assert.equal(live.get(c.el), c);
  assert.equal(live.get(a.el), a);
  h.calls.forEach((x, i) => sameRefs(x.refs, before[i]));
  assert.equal(h.doc.activeElement, a.refs.title);
  assert.deepEqual(log, []);
  click(button(c));
  click(added);
  click(button(b));
  hits(seen, rows([button(a)], [], [button(c)]));
  hits(renamed, [[added], [button(b)]]);
});

test('re-bind: a late duplicate holds back key, name, type and owner changes until a valid bind', () => {
  const h = harness(card(1) + card(2) + card(3));
  bind(h.root, h.run);
  const log = [];
  const [a, b, c] = h.calls.map(x => armed(x, log));
  const old = [a, b, c];
  const seen = [];
  a.subscribe('remove', p => seen.push('old a'));
  b.subscribe('remove', p => seen.push('old b'));
  const moved = button(b);
  const typed = button(a);
  a.el.setAttribute('data-key', '9');
  b.el.setAttribute('data-nova', 'panel');
  typed.setAttribute('data-event', 'change');
  a.el.append(moved);
  add(c.el, twin, h.doc);

  assert.throws(() => bind(h.root, h.run), rejected('title'));
  assert.equal(h.calls.length, 3);
  assert.deepEqual(refreshes(h.calls), [0, 0, 0]);
  assert.deepEqual([a.key, b.name, moved.closest('[data-nova]')], ['1', 'card', a.el]);
  assert.deepEqual(log, []);
  click(moved);
  typed.dispatchEvent({ type: 'change' });
  click(typed);
  click(button(c));
  assert.deepEqual(seen, []);

  c.el.children.at(-1).remove();
  const live = bind(h.root, h.run);
  assert.equal(h.calls.length, 5);
  const [a2, b2] = h.calls.slice(3);
  assert.deepEqual([a2.key, a2.name, b2.name, b2.key], ['9', 'card', 'panel', '2']);
  assert.equal(live.get(c.el), c);
  assert.deepEqual(refreshes(h.calls.slice(0, 3)), [0, 0, 1]);
  assert.deepEqual(h.calls.slice(3).map(x => x.refreshes), [undefined, undefined]);
  // Old instances were released once; new ones own the moved and retyped nodes.
  assert.deepEqual(log, ['cleaned 1', 'cleaned 2']);
  a2.subscribe('remove', p => seen.push(['a2', p.el === moved]));
  b2.subscribe('remove', p => seen.push('b2'));
  click(moved);
  typed.dispatchEvent({ type: 'change' });
  click(typed);
  assert.deepEqual(seen, [['a2', true], ['a2', false]]);
  bind(h.root, h.run);
  click(moved);
  assert.deepEqual(seen, [['a2', true], ['a2', false], ['a2', true]]);
});

test('re-bind: only the conflicting component goes silent; nested and sibling instances keep working', () => {
  const h = harness(card(1) + '<article data-nova="outer" data-key="o"><b data-ref="title"/><button data-action="remove"/><div data-nova="inner" data-key="i"><button data-action="remove"/></div></article>');
  bind(h.root, h.run);
  const [sib, outer, inner] = h.calls.map(x => armed(x, []));
  const seen = [];
  for (const [i, x] of [sib, outer, inner].entries()) x.subscribe('remove', () => seen.push(i));
  const before = snapshot(outer.refs);
  add(outer.el, twin, h.doc);

  assert.throws(() => bind(h.root, h.run), rejected('title'));
  click(button(outer));
  click(button(inner));
  click(button(sib));
  assert.deepEqual(seen, [2, 0]);
  outer.el.children.at(-1).remove();
  click(button(outer));
  assert.deepEqual(seen, [2, 0]);

  // An explicit valid refresh re-arms it alone: same refs object, no run.
  outer.refresh();
  sameRefs(outer.refs, before);
  click(button(outer));
  assert.deepEqual(seen, [2, 0, 1]);
  assert.equal(h.calls.length, 3);
  bind(h.root, h.run);
  assert.deepEqual(refreshes(h.calls), [1, 2, 1]);
  click(button(outer));
  click(button(inner));
  assert.deepEqual(seen, [2, 0, 1, 1, 2]);
});

test('re-bind: explicit refresh reports a duplicate before changing refs or subscriptions', () => {
  const h = harness(card(1));
  bind(h.root, h.run);
  const [a] = h.calls;
  const before = snapshot(a.refs);
  const seen = [];
  a.subscribe('remove', p => seen.push('first'));
  add(a.el, twin, h.doc);
  assert.throws(() => a.refresh(), rejected('title'));
  sameRefs(a.refs, before);
  const off = a.subscribe('remove', p => seen.push('second'));
  assert.equal(typeof off, 'function');
  // The component with the conflict is silent until a valid refresh.
  click(button(a));
  assert.deepEqual(seen, []);

  a.el.children.at(-1).remove();
  a.refresh();
  sameRefs(a.refs, before);
  click(button(a));
  assert.deepEqual(seen, ['first', 'second']);
  off();
  click(button(a));
  assert.deepEqual(seen, ['first', 'second', 'first']);
  assert.equal(h.calls.length, 1);
});

test('re-bind: a new icon inside an allowed button is served by one delegated listener', () => {
  const h = harness(card(1) + card(2));
  bind(h.root, h.run);
  const [a, b] = h.calls;
  add(button(a), '<img data-ref="icon"/>', h.doc);
  const icon = button(a).children[0];
  add(b.el, twin, h.doc);
  const seen = [];
  a.subscribe('remove', p => seen.push(p));

  assert.throws(() => bind(h.root, h.run), rejected('title'));
  b.el.children.at(-1).remove();
  bind(h.root, h.run);
  assert.deepEqual(Object.keys(a.refs), ['title', 'icon']);
  icon.dispatchEvent({ type: 'click', target: icon });
  icon.dispatchEvent({ type: 'click', target: icon });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].el, button(a));
  assert.equal(seen[0].event.target, icon);
  assert.equal(a.el._l.click.size, 1);
});
