import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bind } from '../../client/browser.js';
import { html, makeDocument } from './fake-dom.mjs';

function card(id) {
  return `<section data-nova="card" data-key="${id}"><input data-ref="title"><button data-action="remove">x</button></section>`;
}

function harness() {
  const doc = makeDocument();
  const calls = [];
  const run = (inst) => {
    calls.push(inst);
    inst.onCleanup(() => (inst.cleaned = true));
    return undefined;
  };
  return { doc, calls, run, root: doc.body };
}

test('two instances are isolated', () => {
  const h = harness();
  h.root.append(...html(card(1) + card(2), h.doc));
  const live = bind(h.root, h.run);
  const [a, b] = h.calls;
  assert.equal(live.size, 2);
  assert.notEqual(a, b);
  assert.notEqual(a.refs, b.refs);
  assert.equal(a.refs.title.parentElement, a.el);
  assert.equal(b.refs.title.parentElement, b.el);
  assert.notEqual(a.refs.title, b.refs.title);

  const seenA = [];
  const seenB = [];
  a.subscribe('remove', (p) => seenA.push(p));
  b.subscribe('remove', (p) => seenB.push(p));
  b.refs.title.dispatchEvent({ type: 'click' });
  b.el.querySelectorAll('[data-action]')[0].dispatchEvent({ type: 'click' });
  assert.equal(seenA.length, 0);
  assert.equal(seenB.length, 1);
  assert.equal(seenB[0].el.dataset.action, 'remove');
});

test('repeated mount keeps instance, refs and focus', () => {
  const h = harness();
  h.root.append(...html(card(1), h.doc));
  bind(h.root, h.run);
  const a = h.calls[0];
  const title = a.refs.title;
  title.focus();
  let hits = 0;
  const off = a.subscribe('remove', () => hits++);
  h.root.querySelectorAll('[data-nova]')[0].append(...html('<b data-ref="badge"/>', h.doc));

  const live = bind(h.root, h.run);
  assert.equal(h.calls.length, 1);
  assert.equal(live.get(a.el), a);
  assert.equal(a.refs.title, title);
  assert.equal(a.refs.badge.tagName, 'B');
  assert.equal(h.doc.activeElement, title);

  off();
  a.el.querySelectorAll('[data-action]')[0].dispatchEvent({ type: 'click' });
  assert.equal(hits, 0);
  bind(h.root, h.run);
  a.el.querySelectorAll('[data-action]')[0].dispatchEvent({ type: 'click' });
  assert.equal(hits, 0);
});

test('removal runs cleanup; key change is a new instance', () => {
  const h = harness();
  h.root.append(...html(card(1) + card(2), h.doc));
  bind(h.root, h.run);
  const [a, b] = h.calls;

  a.el.remove();
  const live = bind(h.root, h.run);
  assert.equal(live.size, 1);
  assert.equal(a.cleaned, true);
  assert.equal(b.cleaned, undefined);

  let hits = 0;
  b.subscribe('remove', () => hits++);
  b.el.setAttribute('data-key', '3');
  bind(h.root, h.run);
  assert.equal(h.calls.length, 3);
  assert.equal(b.cleaned, true);
  assert.equal(h.calls[2].key, '3');
  b.el.querySelectorAll('[data-action]')[0].dispatchEvent({ type: 'click' });
  assert.equal(hits, 0);
  bind(h.root, h.run);
  assert.equal(h.calls.length, 3);
  assert.equal(h.calls[2].cleaned, undefined);
});

test('run cleanup function and invalid run', () => {
  const h = harness();
  h.root.append(...html(card(1), h.doc));
  let cleaned = 0;
  bind(h.root, () => () => cleaned++);
  h.root.children[0].remove();
  bind(h.root, () => () => cleaned++);
  assert.equal(cleaned, 1);
  assert.throws(() => bind(h.root, null), TypeError);
});

test('failed mount and manual destroy release handlers before remount', () => {
  const h = harness();
  h.root.append(...html(card(1), h.doc));
  let hits = 0;
  const init = inst => {
    assert.ok(inst.refs.title);
    inst.subscribe('remove', () => hits++);
  };
  assert.throws(() => bind(h.root, inst => {
    init(inst);
    throw new Error('mount failed');
  }), /mount failed/);
  const [first] = bind(h.root, init).values();
  first.destroy();
  const [second] = bind(h.root, init).values();
  assert.notEqual(first, second);
  second.el.querySelectorAll('[data-action]')[0].dispatchEvent({ type: 'click' });
  assert.equal(hits, 1);
});
