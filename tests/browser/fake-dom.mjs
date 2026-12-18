// Minimal DOM stub: enough of the surface client/browser.js touches.
// Supports attribute selectors only ([data-x]) and bubbling events.

class Element {
    constructor(tagName, attrs = {}) {
      this.tagName = tagName.toUpperCase();
      this.attrs = { ...attrs };
      this.children = [];
      this.parentElement = null;
      this.parentNode = null;
      this._l = {};
    }
    get dataset() {
      return Object.fromEntries(
        Object.entries(this.attrs)
          .filter(([k]) => k.startsWith('data-'))
          .map(([k, v]) => [k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v]),
      );
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    get isConnected() {
      return Boolean(this.parentElement?.isConnected ?? this === this.ownerDocument?.body);
    }
    append(...nodes) {
      for (const child of nodes) {
        detach(child);
        child.parentElement = child.parentNode = this;
        this.children.push(child);
      }
      return nodes[0];
    }
    remove() {
      detach(this);
    }
    contains(node) {
      for (let n = node; n; n = n.parentElement) if (n === this) return true;
      return false;
    }
    closest(selector) {
      for (let n = this; n; n = n.parentElement) if (matches(n, selector)) return n;
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (matches(c, selector)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    addEventListener(type, fn) {
      (this._l[type] ??= new Set()).add(fn);
    }
    removeEventListener(type, fn) {
      this._l[type]?.delete(fn);
    }
    dispatchEvent(event) {
      event.target ??= this;
      event.preventDefault ??= () => {};
      for (let n = this; n; n = n.parentElement) {
        for (const fn of [...(n._l[event.type] ?? [])]) fn(event);
      }
    }
    focus() {
      this.ownerDocument.activeElement = this;
    }
}

const VOID = new Set(['INPUT', 'BR', 'HR', 'IMG']);

function detach(child) {
  const p = child.parentElement;
  const i = p ? p.children.indexOf(child) : -1;
  if (i >= 0) p.children.splice(i, 1);
  child.parentElement = child.parentNode = null;
}

function matches(el, selector) {
    const m = /^\[([a-z-]+)\]$/.exec(selector);
    if (!m) throw new Error(`fake-dom: unsupported selector ${selector}`);
    return m[1] in el.attrs;
}

export function makeDocument() {
  const doc = { activeElement: null };
  doc.body = new Element('body');
  doc.body.ownerDocument = doc;
  return doc;
}

export function html(markup, doc = makeDocument()) {
  // <tag data-a="b"> children </tag> | <tag data-a="b"/> | text
// Returns the created top-level elements (already appended to doc.body).
  const root = doc.body;
  const stack = [root];
  const top = [];
  const re = /<\/([\w-]+)>|<([\w-]+)((?:\s+[\w-]+="[^"]*")*)\s*(\/?)>/g;
  let m;
  while ((m = re.exec(markup))) {
    if (m[1]) {
      stack.pop();
    } else {
      const attrs = {};
      const ar = /([\w-]+)="([^"]*)"/g;
      let a;
      while ((a = ar.exec(m[3]))) attrs[a[1]] = a[2];
      const el = stack.at(-1).append(new Element(m[2], attrs));
      el.ownerDocument = doc;
      if (stack.length === 1) top.push(el);
      if (!m[4] && !VOID.has(el.tagName)) stack.push(el);
    }
  }
  return top;
}

