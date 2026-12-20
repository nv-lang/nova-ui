// Static renderer for a small directed acyclic graph. Pure: it only creates
// elements through the document the caller passes and reads nothing global.
// The contract is documented in docs/diagram.ru.md.

const SVG = 'http://www.w3.org/2000/svg';
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const NODE_KEYS = ['id', 'label'];
const EDGE_KEYS = ['from', 'to'];
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

// Layout constants in px. Text is not measured (no global document), so glyph
// widths are estimated per character class; keep these generous.
const FONT = 13;
const LINE = 18;
const PAD_X = 10;
const PAD_Y = 7;
const MAX_LINES = 3;
const MAX_TEXT = 220;
const COL_GAP = 28;
const ROW_GAP = 28;
const MARGIN = 4;
const ARROW = 9;
// Drawings wider than a 360px phone column scroll and need a keyboard stop.
const KEYBOARD_SCROLL = 336;

function fail(message) {
  throw new TypeError('nova-diagram: ' + message);
}

function isRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasExactKeys(value, keys, where) {
  const own = Reflect.ownKeys(value);
  if (own.some((k) => typeof k !== 'string')) fail(where + ' has non-string keys');
  const names = own.slice().sort();
  const expected = keys.slice().sort();
  if (names.length !== expected.length || names.some((k, i) => k !== expected[i])) {
    fail(where + ' must have exactly keys ' + keys.join(', '));
  }
}

function field(record, key, where) {
  const d = Object.getOwnPropertyDescriptor(record, key);
  // Only plain data values are accepted: no getters, no inherited fields.
  if (!d || !Object.prototype.hasOwnProperty.call(d, 'value')) fail(where + '.' + key + ' must be a data property');
  return d.value;
}

// Array items are read through own data descriptors only: an index getter,
// a hole or an inherited index never executes.
function item(array, i, where) {
  const d = Object.getOwnPropertyDescriptor(array, i);
  if (!d || !Object.prototype.hasOwnProperty.call(d, 'value')) fail(where + ' must be a data item');
  return d.value;
}

function isLabel(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 100) return false;
  if (CONTROL.test(value)) return false;
  return value.trim().length > 0;
}

export function validateDiagram(data) {
  if (!isRecord(data)) fail('data must be a plain object');
  hasExactKeys(data, ['version', 'nodes', 'edges'], 'data');
  if (field(data, 'version', 'data') !== 1) fail('data.version must be 1');
  const nodes = field(data, 'nodes', 'data');
  const edges = field(data, 'edges', 'data');
  if (!Array.isArray(nodes) || nodes.length < 1 || nodes.length > 32) fail('data.nodes must be an array of 1..32 items');
  if (!Array.isArray(edges) || edges.length > 64) fail('data.edges must be an array of up to 64 items');
  for (const [name, list] of [['nodes', nodes], ['edges', edges]]) {
    const d = Object.getOwnPropertyDescriptor(list, 'length');
    if (!d || !Object.prototype.hasOwnProperty.call(d, 'value')) fail('data.' + name + '.length must be a data property');
  }

  const ids = new Map();
  const outNodes = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = item(nodes, i, 'data.nodes');
    const where = 'data.nodes[' + i + ']';
    if (!isRecord(node)) fail(where + ' must be a plain object');
    hasExactKeys(node, NODE_KEYS, where);
    const id = field(node, 'id', where);
    const label = field(node, 'label', where);
    if (typeof id !== 'string' || !ID.test(id)) fail(where + '.id must match ' + ID);
    if (!isLabel(label)) fail(where + '.label must be 1..100 characters without control characters');
    if (ids.has(id)) fail('duplicate node id ' + id);
    ids.set(id, label);
    outNodes.push({ id, label });
  }

  const outEdges = [];
  const seen = new Set();
  for (let i = 0; i < edges.length; i++) {
    const edge = item(edges, i, 'data.edges');
    const where = 'data.edges[' + i + ']';
    if (!isRecord(edge)) fail(where + ' must be a plain object');
    hasExactKeys(edge, EDGE_KEYS, where);
    const from = field(edge, 'from', where);
    const to = field(edge, 'to', where);
    if (!ids.has(from)) fail(where + '.from references an unknown node');
    if (!ids.has(to)) fail(where + '.to references an unknown node');
    if (seen.has(from + '\u0000' + to)) fail('duplicate edge ' + from + ' -> ' + to);
    seen.add(from + '\u0000' + to);
    outEdges.push({ from, to });
  }

  // Longest path in nodes; also detects cycles because the graph is acyclic
  // only when every recursion terminates on a visited node.
  const next = new Map(outNodes.map((n) => [n.id, []]));
  for (const e of outEdges) next.get(e.from).push(e.to);
  const depth = new Map();
  const visit = (id, trail) => {
    if (depth.has(id)) return depth.get(id);
    if (trail.has(id)) fail('cycle through node ' + id);
    trail.add(id);
    let longest = 1;
    for (const to of next.get(id)) longest = Math.max(longest, 1 + visit(to, trail));
    trail.delete(id);
    depth.set(id, longest);
    return longest;
  };
  for (const n of outNodes) if (visit(n.id, new Set()) > 8) fail('longest path exceeds 8 nodes');

  return { version: 1, nodes: outNodes, edges: outEdges };
}

// Estimated glyph advance in em for a 13px regular font. The table is the
// widest advance measured in Chromium across DejaVu Sans, Liberation Sans,
// Noto Sans, FreeSans, Ubuntu, Cantarell and Verdana, plus ~10% margin.
// Unknown scripts get the wide default so they can only be overestimated.
const NARROW_ASCII = new Set([0x21, 0x22, 0x27, 0x2c, 0x2e, 0x3a, 0x3b]);

function charWidth(code) {
  if (code === 0x20) return 0.35; // space
  if (code < 0x30 || (code > 0x39 && code <= 0x40)) {
    if (code === 0x40) return 1.15; // @
    if (NARROW_ASCII.has(code)) return 0.4; // ! " ' , . : ;
    return 1.05; // # $ % & ( ) * + - / < = > ?
  }
  if (code <= 0x39) return 0.72; // digits
  if (code <= 0x5a) return code === 0x57 || code === 0x4d ? 1.1 : 0.8; // Latin capitals
  if (code <= 0x60) return 0.9; // [ \ ] ^ _ `
  if (code <= 0x7a) {
    if (code === 0x6d || code === 0x77) return 1.1;
    if ([0x69, 0x6a, 0x6c].includes(code)) return 0.35;
    if ([0x62, 0x64, 0x67, 0x68, 0x6e, 0x70, 0x71, 0x75].includes(code)) return 0.75;
    return 0.65;
  }
  if (code <= 0x7e) return 0.9; // { | } ~
  if (code === 0x7f) return 0.35;
  if (code < 0xa0) return 0.35;
  if (code < 0x100) return 0.85; // Latin-1 supplement
  if (code < 0x1c4) return 0.85; // Latin Extended-A
  if (code <= 0x1cc) return 1.6; // DŽ dŽ dž ĳ LJ Nj dz GJ
  if (code < 0x250) return 0.85;
  if (code < 0x2b0) return 1.2; // IPA and spacing modifiers
  if (code < 0x370) return 0.6;
  if (code < 0x400) return 1.1; // Greek
  if (code <= 0x42f) return 1.2; // Cyrillic capitals, Щ is the widest
  if (code <= 0x45f) return 1.05; // Cyrillic lowercase
  if (code <= 0x52f) return 1.5; // Cyrillic Extended
  if (code < 0x1ea0) return 1.1;
  if (code < 0x2000) return 1.1; // Latin Extended Additional, Greek Extended
  if (code <= 0x200b) return 1.1; // typographic spaces
  if (code <= 0x2027) return 1.1; // dashes, quotes
  if (code <= 0x205e) return 2; // ‰ ‱ and similar
  if (code < 0x2e80) return 1.1;
  if (code < 0xac00) return 1.05; // CJK
  if (code < 0xd7b0) return 1.15; // Hangul
  if (code < 0x1f000) return 1.1;
  if (code < 0x20000) return 1.4; // emoji
  return 1.15;
}

function textWidth(text) {
  let w = 0;
  for (const ch of text) w += charWidth(ch.codePointAt(0));
  return w * FONT;
}

// Greedy word wrap, falling back to character breaks for long words.
function wrap(label) {
  const width = (text) => [...text].reduce((w, ch) => w + charWidth(ch.codePointAt(0)), 0);
  const limit = MAX_TEXT / FONT;
  // Split into words and single spaces; words longer than a line are cut.
  const tokens = [];
  for (const ch of label) {
    if (/\s/.test(ch)) tokens.push({ space: true, text: ch });
    else if (tokens.length && !tokens.at(-1).space) tokens.at(-1).text += ch;
    else tokens.push({ space: false, text: ch });
  }
  const pieces = [];
  for (const t of tokens) {
    let rest = t.text;
    while (width(rest) > limit) {
      let cut = 1;
      const chars = [...rest];
      while (cut < chars.length && width(chars.slice(0, cut + 1).join('')) <= limit) cut++;
      pieces.push({ space: t.space, text: chars.slice(0, cut).join('') });
      rest = chars.slice(cut).join('');
    }
    if (rest) pieces.push({ space: t.space, text: rest });
  }
  const lines = [];
  let line = '';
  for (const p of pieces) {
    if (line && width(line + p.text) > limit) {
      lines.push(line.trimEnd());
      line = '';
      if (p.space) continue;
    }
    line += p.text;
  }
  if (line) lines.push(line.trimEnd());
  if (lines.length <= MAX_LINES) return lines;
  const kept = lines.slice(0, MAX_LINES).map((s) => s.trimEnd());
  let last = kept[MAX_LINES - 1];
  while (last && width(last + '\u2026') > limit) last = [...last].slice(0, -1).join('');
  kept[MAX_LINES - 1] = last.trimEnd() + '\u2026';
  return kept;
}

function layout(data) {
  const checked = validateDiagram(data);
  const nodes = checked.nodes.map((n) => ({ ...n, box: null, layer: 0, y: 0, text: wrap(n.label) }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const pred = new Map(nodes.map((n) => [n.id, []]));
  const succ = new Map(nodes.map((n) => [n.id, []]));
  for (const e of checked.edges) {
    succ.get(e.from).push(e.to);
    pred.get(e.to).push(e.from);
  }
  // Layers follow the longest incoming path so every edge goes to the right.
  const order = [];
  const done = new Set();
  const sort = (id) => {
    if (done.has(id)) return;
    done.add(id);
    for (const to of succ.get(id)) {
      if (!done.has(to)) sort(to);
    }
    order.push(id);
  };
  for (const n of nodes) sort(n.id);
  // order is reversed topological: process from the end.
  const topo = order.reverse();
  for (const id of topo) {
    const p = pred.get(id);
    byId.get(id).layer = p.length ? Math.max(...p.map((x) => byId.get(x).layer)) + 1 : 0;
  }
  const depth = Math.max(...nodes.map((n) => n.layer)) + 1;
  const layers = Array.from({ length: depth }, () => []);
  for (const n of nodes) layers[n.layer].push(n);

  for (const n of nodes) {
    n.width = Math.max(48, Math.ceil(Math.max(...n.text.map(textWidth)) + PAD_X * 2));
    n.height = n.text.length * LINE + PAD_Y * 2 - 3;
  }
  const colWidth = layers.map((col) => Math.max(...col.map((n) => n.width)));

  // Two barycenter sweeps reduce crossings between adjacent layers.
  for (let pass = 0; pass < 4; pass++) {
    const forward = pass % 2 === 0;
    const range = forward ? layers : layers.slice().reverse();
    const pos = new Map();
    for (const n of nodes) pos.set(n.id, 0);
    for (const col of range) {
      col.forEach((n, i) => pos.set(n.id, i));
    }
    for (const col of range) {
      const rank = new Map(col.map((n, i) => [n.id, i]));
      col.sort((a, b) => {
        const na = (forward ? pred : succ).get(a.id);
        const nb = (forward ? pred : succ).get(b.id);
        const ba = na.length ? na.reduce((s, x) => s + pos.get(x), 0) / na.length : rank.get(a.id);
        const bb = nb.length ? nb.reduce((s, x) => s + pos.get(x), 0) / nb.length : rank.get(b.id);
        return ba - bb || rank.get(a.id) - rank.get(b.id);
      });
    }
  }

  // Vertical placement: a node targets the mean of its predecessors.
  let x = MARGIN;
  for (let l = 0; l < depth; l++) {
    const col = layers[l];
    col.forEach((n, i) => {
      const p = pred.get(n.id).map((id) => byId.get(id));
      let want;
      if (p.length) want = p.reduce((s, q) => s + q.y + q.height / 2, 0) / p.length - n.height / 2;
      else want = i ? col[i - 1].y + col[i - 1].height + ROW_GAP : MARGIN;
      n.y = i ? Math.max(want, col[i - 1].y + col[i - 1].height + ROW_GAP) : Math.max(MARGIN, want);
      n.x = x + Math.round((colWidth[l] - n.width) / 2);
    });
    // Pull leaves up to close gaps left by the packing above.
    for (let i = col.length - 2; i >= 0; i--) {
      const n = col[i];
      const p = pred.get(n.id).map((id) => byId.get(id));
      const want = p.length ? p.reduce((s, q) => s + q.y + q.height / 2, 0) / p.length - n.height / 2 : MARGIN;
      n.y = Math.max(want, Math.min(n.y, col[i + 1].y - ROW_GAP - n.height));
    }
    x += colWidth[l] + COL_GAP;
  }
  for (const col of layers) for (const n of col) n.y = Math.round(n.y);

  const width = x - COL_GAP + MARGIN;
  const height = Math.max(...nodes.map((n) => n.y + n.height)) + MARGIN;
  const routes = checked.edges.map((e) => {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    const x1 = a.x + a.width;
    const y1 = a.y + a.height / 2;
    const x2 = b.x;
    const y2 = b.y + b.height / 2;
    const bend = Math.max(20, (x2 - x1) * 0.4);
    return {
      from: e.from,
      to: e.to,
      path: 'M' + x1 + ' ' + y1 + 'C' + (x1 + bend) + ' ' + y1 + ' ' + (x2 - bend) + ' ' + y2 + ' ' + (x2 - ARROW) + ' ' + y2,
      arrow: (x2) + ',' + y2 + ' ' + (x2 - ARROW) + ',' + (y2 - ARROW / 2) + ' ' + (x2 - ARROW) + ',' + (y2 + ARROW / 2),
    };
  });
  return { nodes, byId, width, height, routes, edges: checked.edges };
}

function svgEl(doc, tag, attrs, text) {
  const el = doc.createElementNS(SVG, tag);
  for (const k of Object.keys(attrs)) el.setAttribute(k, attrs[k]);
  if (text !== undefined) el.textContent = text;
  return el;
}

export function diagram(doc, data) {
  if (!doc || typeof doc.createElementNS !== 'function' || typeof doc.createElement !== 'function') {
    fail('document with createElement and createElementNS is required');
  }
  const { nodes, width, height, routes, edges, byId } = layout(data);
  const make = (tag, cls, text) => {
    const el = doc.createElement(tag);
    if (cls !== undefined) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const container = make('div', 'nova-diagram');
  const scroll = make('div', 'nova-diagram__scroll');
  if (width > KEYBOARD_SCROLL) scroll.tabIndex = 0;
  const svg = svgEl(doc, 'svg', { class: 'nova-diagram__svg', width, height, viewBox: '0 0 ' + width + ' ' + height, 'aria-hidden': 'true', focusable: 'false' });
  const edgesGroup = svgEl(doc, 'g', { class: 'nova-diagram__edges' });
  const nodesGroup = svgEl(doc, 'g', { class: 'nova-diagram__nodes' });
  for (const r of routes) {
    edgesGroup.append(svgEl(doc, 'path', { class: 'nova-diagram__edge', d: r.path, 'data-from': r.from, 'data-to': r.to }));
    edgesGroup.append(svgEl(doc, 'polygon', { class: 'nova-diagram__head', points: r.arrow, 'data-to': r.to }));
  }
  nodes.forEach((n, i) => {
    const g = svgEl(doc, 'g', { class: 'nova-diagram__node', 'data-node': n.id, 'data-index': i });
    g.append(svgEl(doc, 'rect', { class: 'nova-diagram__box', x: n.x, y: n.y, width: n.width, height: n.height, rx: 6 }));
    n.text.forEach((line, k) => {
      g.append(svgEl(doc, 'text', {
        class: 'nova-diagram__label',
        x: n.x + n.width / 2,
        y: n.y + PAD_Y + LINE * k + (LINE + FONT) / 2 - 2,
        'data-line': k,
      }, line));
    });
    nodesGroup.append(g);
  });
  svg.append(edgesGroup, nodesGroup);
  scroll.append(svg);
  container.append(scroll);

  // Text alternative for assistive technology: one line per edge.
  const alt = make('div', 'nova-diagram__alt');
  const nodesList = make('ul', 'nova-diagram__alt-list');
  for (const n of nodes) nodesList.append(make('li', undefined, n.label));
  const edgesList = make('ul', 'nova-diagram__alt-list');
  for (const e of edges) edgesList.append(make('li', undefined, byId.get(e.from).label + ' \u2192 ' + byId.get(e.to).label));
  alt.append(nodesList, edgesList);
  container.append(alt);
  return container;
}
