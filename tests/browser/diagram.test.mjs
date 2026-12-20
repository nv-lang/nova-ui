import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagram, validateDiagram } from '../../client/diagram.js';

// Minimal DOM: records created elements without touching any global document.
function makeDocument() {
  const created = [];
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.attrs = {};
      this.children = [];
      this.text = '';
      created.push(this);
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    set className(v) {
      this.attrs.class = v;
    }
    set textContent(v) {
      this.text = String(v);
    }
    get textContent() {
      return this.text + this.children.map((c) => c.textContent).join('');
    }
    set tabIndex(v) {
      this.attrs.tabindex = String(v);
    }
    append(...nodes) {
      this.children.push(...nodes);
    }
  }
  return { createElement: (t) => new Element(t), createElementNS: (ns, t) => new Element(t), created };
}

const node = (id, label = id) => ({ id, label });
const edge = (from, to) => ({ from, to });
const fork = () => ({
  version: 1,
  nodes: [node('start', 'Старт'), node('left', 'Ветка A'), node('right', 'Ветка B'), node('end', 'Финиш')],
  edges: [edge('start', 'left'), edge('start', 'right'), edge('left', 'end'), edge('right', 'end')],
});
const invalid = (data) => assert.throws(() => validateDiagram(data), TypeError);
const chain = (n) => ({
  version: 1,
  nodes: Array.from({ length: n }, (_, i) => node('n' + i)),
  edges: Array.from({ length: n - 1 }, (_, i) => edge('n' + i, 'n' + (i + 1))),
});

test('validateDiagram returns an independent deep copy', () => {
  const data = fork();
  const copy = validateDiagram(data);
  assert.deepEqual(copy, data);
  assert.notEqual(copy, data);
  assert.notEqual(copy.nodes, data.nodes);
  assert.notEqual(copy.edges, data.edges);
  assert.notEqual(copy.nodes[0], data.nodes[0]);
  data.nodes[0].label = 'changed';
  data.edges.pop();
  copy.nodes[1].id = 'changed';
  assert.equal(validateDiagram(data).nodes.length, 4);
  assert.equal(copy.nodes[0].label, 'Старт');
});

test('shape: version, arrays and sizes are checked before traversal', () => {
  for (const bad of [null, undefined, 1, 'x', [], new Date(), () => {}]) invalid(bad);
  invalid({ ...fork(), version: 2 });
  invalid({ ...fork(), version: '1' });
  invalid({ nodes: fork().nodes, edges: [] });
  invalid({ version: 1, nodes: fork().nodes });
  invalid({ version: 1, edges: fork().edges });
  invalid({ version: 1, nodes: [], edges: [] });
  invalid({ version: 1, nodes: null, edges: [] });
  invalid({ version: 1, nodes: [node('a')], edges: {} });
  invalid({ ...chain(33), edges: chain(33).edges });
  const wide = { version: 1, nodes: Array.from({ length: 32 }, (_, i) => node('w' + i)), edges: [] };
  assert.equal(validateDiagram(wide).nodes.length, 32);
  const many = {
    version: 1,
    nodes: [node('a'), ...Array.from({ length: 31 }, (_, i) => node('t' + i))],
    edges: Array.from({ length: 31 }, (_, i) => edge('a', 't' + i)),
  };
  for (let i = 0; many.edges.length < 64; i++) {
    for (let j = i + 1; j < 31 && many.edges.length < 64; j++) many.edges.push(edge('t' + i, 't' + j));
  }
  assert.equal(validateDiagram(many).edges.length, 64);
  invalid({ ...many, edges: [...many.edges, edge('t30', 't0')] });
  // Oversized arrays are rejected even when the graph is otherwise broken.
  invalid({ version: 1, nodes: [node('a'), node('a'), node('b')], edges: Array(65).fill(edge('a', 'zzz')) });
});

test('unknown and extra fields, accessors and exotic keys are rejected', () => {
  invalid({ ...fork(), title: 'x' });
  invalid({ ...fork(), nodes: fork().nodes, edges: [], 0: 1 });
  const extraNode = fork();
  extraNode.nodes[0].kind = 'task';
  invalid(extraNode);
  const extraEdge = fork();
  extraEdge.edges[0].label = 'x';
  invalid(extraEdge);
  const missing = fork();
  delete missing.nodes[1].label;
  invalid(missing);
  const getter = fork();
  Object.defineProperty(getter.nodes[0], 'label', { get: () => 'x', enumerable: true });
  invalid(getter);
  const inherited = Object.create({ version: 1 });
  Object.assign(inherited, { nodes: fork().nodes, edges: [] });
  invalid(inherited);
  const symbol = fork();
  symbol.nodes[0][Symbol('x')] = 1;
  invalid(symbol);
  const protoNull = fork();
  const bare = Object.create(null);
  Object.assign(bare, fork());
  protoNull.nodes = [bare.nodes[0], ...bare.nodes.slice(1)];
  assert.equal(validateDiagram(protoNull).nodes.length, 4);
});

test('node ids and labels', () => {
  const withNode = (n) => ({ version: 1, nodes: [n, node('other')], edges: [] });
  for (const id of ['', 'a b', 'ид', 'a.b', 'a/b', 'a#b', 'x'.repeat(65), 1, null, undefined]) invalid(withNode(node(id)));
  assert.equal(validateDiagram(withNode(node('A-z_0'))).nodes[0].id, 'A-z_0');
  assert.equal(validateDiagram(withNode(node('x'.repeat(64)))).nodes[0].id.length, 64);
  for (const label of ['', '   ', 'x'.repeat(101), 'a\nb', 'a\tb', 'a\u0000b', 'a\u007fb', 'a\u0085b', 1, null, {}]) {
    invalid(withNode(node('bad', label)));
  }
  assert.equal(validateDiagram(withNode(node('ok', 'x'.repeat(100)))).nodes[0].label.length, 100);
  assert.equal(validateDiagram(withNode(node('ok', '<b>bold</b>'))).nodes.find((n) => n.id === 'ok').label, '<b>bold</b>');
  invalid({ version: 1, nodes: [node('a'), node('a', 'other')], edges: [] });
});

test('edges: references, duplicates, cycles, depth', () => {
  invalid({ version: 1, nodes: [node('a')], edges: [edge('a', 'b')] });
  invalid({ version: 1, nodes: [node('a')], edges: [edge('b', 'a')] });
  invalid({ version: 1, nodes: [node('a')], edges: [edge('a', 'a')] });
  invalid({ version: 1, nodes: [node('a'), node('b')], edges: [edge('a', 'b'), edge('a', 'b')] });
  invalid({ version: 1, nodes: [node('a'), node('b')], edges: [edge('a', 'b'), edge('b', 'a')] });
  invalid({
    version: 1,
    nodes: [node('a'), node('b'), node('c'), node('d')],
    edges: [edge('a', 'b'), edge('b', 'c'), edge('c', 'a'), edge('c', 'd')],
  });
  assert.equal(validateDiagram(chain(8)).edges.length, 7);
  invalid(chain(9));
  invalid({
    version: 1,
    nodes: [...chain(9).nodes, node('x')],
    edges: [...chain(9).edges, edge('n0', 'x')],
  });
});

test('diagram builds a detached tree through the given document only', () => {
  const doc = makeDocument();
  const before = doc.created.length;
  assert.equal(typeof globalThis.document, 'undefined');
  const el = diagram(doc, fork());
  assert.ok(el.children.every(function walk(c) {
    return doc.created.includes(c) && c.children.every(walk);
  }));
  assert.equal(doc.created.slice(before).length, 36);
});

test('container structure, selectors and attributes', () => {
  const doc = makeDocument();
  const el = diagram(doc, fork());
  assert.equal(el.tag, 'div');
  assert.equal(el.attrs.class, 'nova-diagram');
  const [scroll, alt] = el.children;
  assert.equal(scroll.tag, 'div');
  assert.equal(scroll.attrs.class, 'nova-diagram__scroll');
  const [svg] = scroll.children;
  assert.equal(svg.tag, 'svg');
  assert.equal(svg.attrs.class, 'nova-diagram__svg');
  assert.equal(svg.attrs['aria-hidden'], 'true');
  assert.ok(svg.attrs.viewBox.startsWith('0 0 '));
  assert.equal(Number(svg.attrs.width), Number(svg.attrs.viewBox.split(' ')[2]));
  const [edges, nodes] = svg.children;
  assert.equal(edges.attrs.class, 'nova-diagram__edges');
  assert.equal(nodes.attrs.class, 'nova-diagram__nodes');
  assert.equal(nodes.children.length, 4);
  assert.deepEqual(nodes.children.map((g) => g.attrs['data-node']), ['start', 'left', 'right', 'end']);
  assert.deepEqual(nodes.children[0].children.map((c) => c.tag), ['rect', 'text']);
  assert.equal(nodes.children[0].children[0].attrs.class, 'nova-diagram__box');
  assert.equal(nodes.children[0].children[1].attrs.class, 'nova-diagram__label');
  assert.equal(nodes.children[0].children[1].text, 'Старт');
  const paths = edges.children.filter((c) => c.tag === 'path');
  const heads = edges.children.filter((c) => c.tag === 'polygon');
  assert.equal(paths.length, 4);
  assert.equal(heads.length, 4);
  assert.ok(paths.every((p) => p.attrs.class === 'nova-diagram__edge' && p.attrs['data-from'] && p.attrs['data-to']));
  assert.ok(heads.every((p) => p.attrs.class === 'nova-diagram__head'));
});

test('no DOM ids, so identical node ids on one page never collide', () => {
  const doc = makeDocument();
  diagram(doc, fork());
  const second = diagram(doc, fork());
  assert.ok(doc.created.every((el) => !('id' in el.attrs) && !('id' in el)));
  assert.ok(doc.created.every((el) => !/url\(|href/.test(JSON.stringify(el.attrs))));
  assert.ok(second.children[0].children[0].children[1].children.every((g) => g.attrs['data-node']));
});

test('diagram revalidates and throws TypeError on invalid input', () => {
  assert.throws(() => diagram(makeDocument(), { version: 1, nodes: [], edges: [] }), TypeError);
  assert.throws(() => diagram(makeDocument(), chain(9)), TypeError);
  assert.throws(() => diagram(null, fork()), TypeError);
  assert.throws(() => diagram({}, fork()), TypeError);
});

test('layout: layers grow left to right, edges point to targets, no overlaps', () => {
  const doc = makeDocument();
  const box = (g) => ({ x: +g.children[0].attrs.x, y: +g.children[0].attrs.y, w: +g.children[0].attrs.width, h: +g.children[0].attrs.height });
  const el = diagram(doc, fork());
  const groups = el.children[0].children[0].children[1].children;
  const b = Object.fromEntries(groups.map((g) => [g.attrs['data-node'], box(g)]));
  assert.ok(b.start.x < b.left.x && b.start.x < b.right.x);
  assert.ok(b.left.x < b.end.x && b.right.x < b.end.x);
  assert.ok(b.left.y + b.left.h <= b.right.y || b.right.y + b.right.h <= b.left.y);
  const svg = el.children[0].children[0];
  assert.ok(b.end.x + b.end.w <= Number(svg.attrs.width));
  assert.ok(Math.max(b.left.y + b.left.h, b.right.y + b.right.h, b.end.y + b.end.h) <= Number(svg.attrs.height));
  for (const p of svg.children[0].children.filter((c) => c.tag === 'path')) {
    const from = b[p.attrs['data-from']];
    const to = b[p.attrs['data-to']];
    const [x1, y1] = p.attrs.d.slice(1).split('C')[0].split(' ').map(Number);
    const [x2, y2] = p.attrs.d.split(' ').slice(-2).map(Number);
    assert.equal(x1, from.x + from.w);
    assert.ok(y1 > from.y && y1 < from.y + from.h);
    assert.ok(x2 <= to.x && x2 > to.x - 12);
    assert.ok(y2 > to.y && y2 < to.y + to.h);
  }
});

test('layout: long labels wrap to at most three lines inside the box', () => {
  const doc = makeDocument();
  diagram(doc, {
    version: 1,
    nodes: [node('a', 'UnbreakableToken'.repeat(4)), node('b', 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя '.repeat(3).trim().slice(0, 100)), node('c', '中文标签测试文本比较长需要换行处理的的情况说明文字续行')],
    edges: [edge('a', 'b'), edge('a', 'c')],
  });
  const lines = doc.created.filter((e) => e.attrs.class === 'nova-diagram__label');
  assert.equal(lines.length, 8);
  assert.deepEqual(doc.created.filter((e) => e.attrs['data-node']).map((g) => g.children.filter((c) => c.tag === 'text').length), [3, 3, 2]);
  assert.ok(lines.every((l) => l.text.length > 0));
  assert.ok(lines.some((l) => l.text.endsWith('…')));
});

test('text alternative lists nodes and one line per edge for assistive technology', () => {
  const doc = makeDocument();
  const el = diagram(doc, fork());
  const alt = el.children[1];
  assert.equal(alt.attrs.class, 'nova-diagram__alt');
  assert.equal(alt.tag, 'div');
  const [nodesList, edgesList] = alt.children;
  assert.deepEqual(nodesList.children.map((li) => li.text), ['Старт', 'Ветка A', 'Ветка B', 'Финиш']);
  assert.deepEqual(edgesList.children.map((li) => li.text), [
    'Старт → Ветка A',
    'Старт → Ветка B',
    'Ветка A → Финиш',
    'Ветка B → Финиш',
  ]);
  const html = diagram(makeDocument(), { ...fork(), nodes: fork().nodes.map((n, i) => (i ? n : node('start', '<img src=x onerror=1>'))) });
  assert.ok(html.children[1].children[0].children[0].text.includes('<img'));
  assert.equal(doc.created.filter((e) => e.tag === 'img').length, 0);
  assert.equal(doc.created.filter((e) => 'innerhtml' in e || 'outerhtml' in e).length, 0);
});

test('keyboard scroll stop only when the drawing is wider than a phone', () => {
  const compact = { version: 1, nodes: [node('a', 'In'), node('b', 'Work'), node('c', 'Out')], edges: [edge('a', 'b'), edge('b', 'c')] };
  assert.ok(!('tabindex' in diagram(makeDocument(), compact).children[0].attrs));
  const wideChain = { ...chain(8), nodes: chain(8).nodes.map((n, i) => ({ ...n, label: 'Step ' + i + ' of the flow' })) };
  assert.equal(diagram(makeDocument(), wideChain).children[0].attrs.tabindex, '0');
});

test('input is not mutated and repeated calls are deterministic', () => {
  const data = fork();
  const snapshot = JSON.stringify(data);
  const a = JSON.stringify(diagram(makeDocument(), data), (k, v) => (k === 'children' ? undefined : v));
  const b = JSON.stringify(diagram(makeDocument(), data), (k, v) => (k === 'children' ? undefined : v));
  assert.equal(JSON.stringify(data), snapshot);
  assert.equal(a, b);
});

test('module exposes only the contract', async () => {
  const mod = await import('../../client/diagram.js');
  assert.deepEqual(Object.keys(mod).sort(), ['diagram', 'validateDiagram']);
});

test('review 1: class attribute is set only when a class is given', () => {
  const doc = makeDocument();
  const alt = diagram(doc, fork()).children[1];
  const lists = [...alt.children];
  assert.deepEqual(lists.map((l) => l.attrs.class), ['nova-diagram__alt-list', 'nova-diagram__alt-list']);
  assert.ok(lists.flatMap((l) => l.children).every((li) => !('class' in li.attrs)));
  assert.ok(doc.created.every((el) => el.attrs.class !== 'undefined' && el.className !== 'undefined'));
});

test('review 2: widest glyphs stay inside the box for long unbreakable labels', () => {
  // Widest advances measured in Chromium at 13px (DejaVu Sans), in em.
  const measured = { Ш: 1.07, Щ: 1.094, Ж: 1.078, '@': 1.016, W: 0.989, m: 0.975, M: 0.889 };
  for (const [ch, advance] of Object.entries(measured)) {
    const doc = makeDocument();
    const label = ch.repeat(80);
    const el = diagram(doc, { version: 1, nodes: [node('a', label), node('b')], edges: [edge('a', 'b')] });
    const g = el.children[0].children[0].children[1].children[0];
    const [rect, ...texts] = g.children;
    assert.ok(texts.length <= 3, ch);
    assert.ok(texts.at(-1).text.endsWith('…'), ch);
    for (const t of texts) {
      // Measured width plus the 10px padding must not exceed the box.
      assert.ok([...t.text].length * advance * 13 + 20 <= Number(rect.attrs.width), ch + ' ' + t.text);
    }
    assert.equal(rect.attrs.height, String(texts.length * 18 + 11));
    // The full label survives in the text alternative.
    assert.ok(el.children[1].children[0].children[0].text.startsWith(ch.repeat(80)));
  }
});

test('review 3: index getters, holes and inherited indices are never executed', () => {
  let ran = 0;
  const getter = () => {
    ran++;
    return node('a');
  };
  const withGetter = fork();
  Object.defineProperty(withGetter.nodes, '0', { get: getter, enumerable: true, configurable: true });
  invalid(withGetter);
  const edgeGetter = fork();
  Object.defineProperty(edgeGetter.edges, '0', { get: getter, enumerable: true, configurable: true });
  invalid(edgeGetter);
  const hole = fork();
  delete hole.nodes[1];
  invalid(hole);
  const edgeHole = fork();
  delete edgeHole.edges[1];
  invalid(edgeHole);
  const proto = fork();
  Object.setPrototypeOf(proto.nodes, { 1: node('ghost') });
  delete proto.nodes[1];
  invalid(proto);
  const frozen = fork();
  Object.freeze(frozen.nodes);
  Object.freeze(frozen.nodes[0]);
  assert.equal(validateDiagram(frozen).nodes.length, 4);
  assert.equal(ran, 0);
});

test('review 4: colours mix currentColor with transparency, not canvas keywords', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../../client/diagram.css', import.meta.url), 'utf8');
  const declarations = css.replace(/\/\*[^]*?\*\//g, '').split('\n').filter((l) => /:\s*(color-mix|#[0-9a-f]|rgb|hsl|canvas)/.test(l));
  assert.equal(declarations.length, 3);
  assert.ok(declarations.every((l) => /color-mix\(in srgb, currentColor \d+%, transparent\)/.test(l)));
  assert.ok(!/\bcanvas\b|\bCanvas\b/i.test(css.replace(/\/\*[^]*?\*\//g, '')));
});
