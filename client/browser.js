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
export function bind(root, run) {
  if (typeof run !== 'function') throw new TypeError('bind(root, run): run must be a function');
  let registry = roots.get(root);
  if (!registry) {
    registry = new Map();
    roots.set(root, registry);
  }

  const live = new Map();
  for (const el of root.querySelectorAll('[data-nova]')) {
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

function createInstance(el, name, key, run, registry) {
  const listeners = new Map(); // type -> Set(fn)
  const domListeners = [];
  const cleanups = [];
  let destroyed = false;

  const inst = {
    name,
    key,
    el,
    refs: Object.create(null),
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
      for (const k of Object.keys(inst.refs)) delete inst.refs[k];
      for (const node of el.querySelectorAll('[data-ref]')) {
        if (owns(el, node, '[data-nova]')) inst.refs[node.dataset.ref] = node;
      }
      const events = new Set();
      for (const node of el.querySelectorAll('[data-action]')) {
        if (owns(el, node, '[data-nova]')) events.add(node.dataset.event ?? 'click');
      }
      for (const type of events) {
        if (domListeners.some((x) => x.type === type)) continue;
        const handler = (event) => {
          if (event.target?.closest?.('[data-nova]') !== el) return;
          const target = owns(el, event.target, '[data-action]');
          if ((target?.dataset.event ?? 'click') !== type) return;
          if (target) inst.dispatch(target.dataset.action, { event, el: target });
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
