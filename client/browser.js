// Browser adapter for Nova UI. Binds server-rendered markup to component callbacks and Alula.js
// machines without reimplementing the interpreter.
//
// Markup contract:
//   <div data-nova="component" data-key="id"> ... </div>   component instance
//   data-ref="name"                                        DOM ref, scoped to the closest component
//   data-action="type" [data-event="click"]                DOM event -> subscription `type`
//
// bind(root, run) is idempotent: the same element with the same name and key
// keeps its instance (node, refs object, subscriptions), so focus and other
// browser state survive. Elements removed from the root, or whose name/key
// changed, are cleaned up.

const roots = new WeakMap(); // root -> Map(element -> instance)

// run is the mount callback, not the Alula decision function.
// The callback can close over load(tree) and call it with start(phase, event).
export function bind(root, run, include = null) {
  if (typeof run !== 'function') throw new TypeError('bind(root, run): run must be a function');
  let registry = roots.get(root);
  if (!registry) {
    registry = new Map();
    roots.set(root, registry);
  }

  // Preflight the entire mount before running any component or changing an
  // existing one. A conflict in the last row must not partially rebind the first.
  const nodes = Array.from(root.querySelectorAll('[data-nova]'));
  const components = include ? nodes.filter(include) : nodes;
  for (const el of components) collectRefs(el);

  const live = new Map();
  for (const el of components) {
    const name = el.dataset.nova;
    const key = el.dataset.key ?? '';
    let inst = registry.get(el);
    if (inst && (inst.name !== name || inst.key !== key)) {
      inst.destroy();
      inst = null;
    }
    if (!inst) {
      inst = createInstance(el, name, key, run, registry);
      registry.set(el, inst);
    } else {
      inst.refresh();
    }
    live.set(el, inst);
  }

  for (const [el, inst] of registry) {
    if (!live.has(el)) {
      inst.destroy();
      registry.delete(el);
    }
  }
  return live;
}

// After an ambiguous refresh, delegated events stay disabled for just this
// instance until its next valid refresh. Siblings and children remain live.
const ambiguous = new WeakSet();

function collectRefs(el) {
  const refs = Object.create(null);
  for (const node of el.querySelectorAll('[data-ref]')) {
    if (node.closest('[data-nova]') !== el) continue;
    const ref = node.dataset.ref;
    if (Object.hasOwn(refs, ref)) {
      ambiguous.add(el);
      throw new TypeError('bind: duplicate data-ref ' + JSON.stringify(ref));
    }
    refs[ref] = node;
  }
  return refs;
}

function createInstance(el, name, key, run, registry) {
  const listeners = new Map(); // type -> Set(fn)
  const domListeners = [];
  const cleanups = [];
  let destroyed = false;
  let actions = new WeakMap();

  const inst = {
    name,
    key,
    el,
    refs: Object.create(null),
    isCurrent() {
      return !destroyed && !ambiguous.has(el) && el.dataset.nova === name &&
        (el.dataset.key ?? '') === key;
    },
    dispatch(type, payload) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(payload);
    },
    subscribe(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      return () => listeners.get(type)?.delete(fn);
    },
    onCleanup(fn) {
      if (typeof fn === 'function') cleanups.push(fn);
    },
    refresh() {
      if (destroyed) return;
      const refs = collectRefs(el);
      const events = new Set();
      const next = new WeakMap();
      for (const node of el.querySelectorAll('[data-action]')) {
        if (node.closest('[data-nova]') !== el) continue;
        const type = node.dataset.event ?? 'click';
        next.set(node, {type, action: node.dataset.action});
        events.add(type);
      }
      for (const k of Object.keys(inst.refs)) delete inst.refs[k];
      Object.assign(inst.refs, refs);
      actions = next;
      ambiguous.delete(el);
      for (const type of events) {
        if (domListeners.some((x) => x.type === type)) continue;
        const handler = (event) => {
          if (!inst.isCurrent() || event.target?.closest?.('[data-nova]') !== el) return;
          const target = owns(el, event.target, '[data-action]');
          const bound = actions.get(target);
          if (!bound || bound.type !== type || (target.dataset.event ?? 'click') !== type ||
              bound.action !== target.dataset.action) return;
          inst.dispatch(bound.action, { event, el: target });
        };
        el.addEventListener(type, handler);
        domListeners.push({ type, handler });
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      registry.delete(el);
      for (const { type, handler } of domListeners) el.removeEventListener(type, handler);
      for (const fn of cleanups.splice(0)) fn();
      listeners.clear();
      for (const k of Object.keys(inst.refs)) delete inst.refs[k];
    },
  };

  inst.refresh();
  try {
    const result = run(inst);
    if (typeof result === 'function') inst.onCleanup(result);
  } catch (error) {
    inst.destroy();
    throw error;
  }

  return inst;
}

// closest(selector) from node, but only when it stays inside owner.
function owns(owner, node, selector) {
  const found = node?.closest?.(selector);
  return found && owner.contains(found) && found.closest('[data-nova]') === owner ? found : null;
}
