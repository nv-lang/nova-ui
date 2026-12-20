"""Install opt-in hooks in a disposable bcc6b5fb export only."""
from native_preview import prepare


def instrument(tmp, builder='build-actions.mjs'):
    web = prepare(tmp, builder)
    view = (web/'candidate.js').read_text('utf-8')
    if view.count("from './thread-row.js'") != 1 or view.count('createSideKit(doc, {') != 1:
        raise ValueError('Unexpected thread row import or installation')
    view = view.replace("from './thread-row.js'", "from './candidate-row.js'")
    view = view.replace('createSideKit(doc, {', 'createSideKit(doc, { actions:deps.actions,')
    original = """moveThread: (session, project) => {
      threadSections.delete(session);
      if (pins.has(session)) handlers.onPin(session, false);
      handlers.onMoveThread(session, project);
      refreshSidebar();
    }"""
    if view.count(original) != 1:
        raise ValueError('Unexpected project drop handler')
    view = view.replace(original, """moveThread: (session, project, guard, pin) => {
      const pinned = pins.has(session);
      if (pinned !== effectivePins(threadList(current.model), current.ui.pins).has(session) ||
          (pinned && !pin.allowed())) return deps.actions.reject(session);
      const previous = threadSections.get(session);
      threadSections.delete(session);
      try {
        if (pinned && handlers.onPin(session, false) === false) {
          if (previous !== undefined && !threadSections.has(session)) threadSections.set(session, previous);
          return deps.actions.reject(session);
        }
        if (!guard() || !deps.actions.project(project)) return deps.actions.reject(session);
        if (handlers.onMoveThread(session, project) === false) deps.actions.reject(session);
      } finally {
        refreshSidebar();
      }
    }""")
    (web/'candidate.js').write_text(view, encoding='utf-8')
    source = (web/'thread-row.js').read_text('utf-8')

    def patch(old, new):
        nonlocal source
        if source.count(old) != 1:
            raise ValueError(old)
        source = source.replace(old, new)

    patch('const { handlers, projects, confirm, linkFor, render } = deps;',
          'const { handlers, projects, confirm, linkFor, render, actions } = deps;')
    patch('function askArchive(session) {', 'function askArchive(session, ticket) {')
    patch('    if (session.archived) {', '''    if(!ticket.allowed()) return actions.reject(session.id);
    if (session.archived) {''')
    patch('handlers.onArchiveThread(session.id, false);',
          'ticket.invoke(() => handlers.onArchiveThread(session.id, false));')
    patch('handlers.onArchiveThread(session.id, true, ids);', """
    const latest = (deps.descendants?.(session.id) || []).filter(s=>!s.archived).map(s=>s.id);
    if (latest.length!==ids.length || latest.some(id=>!ids.includes(id))) {
      actions.reject(session.id);
      const fresh=actions.open('Archive',session.id);
      if(latest.length && fresh.allowed(latest)) return askArchive(session,fresh);
      return;
    }
    ticket.invoke(() => handlers.onArchiveThread(session.id, true, ids), ids);""")
    # Submenu changes copy the menu object; symbols survive the spread without
    # disturbing the native JSON render signature.
    patch('let menu = null;', 'const opening = Symbol(); let menu = null;')
    patch('const moveOpen = menu.sub', """
    const {transfer,pin,archive,child} = menu[opening] ??= {
      transfer: actions.open('Move',session.id), pin: actions.open('Pin',session.id),
      archive: actions.open('Archive',session.id), child: actions.open('Child',session.id)
    };
    const moveOpen = menu.sub""")
    # An archive update removes the parent trigger while the submenu is open.
    # Without the trigger positionMenus dereferences a missing anchor.
    patch('const submenu = parentOpen ?', """if(parentOpen && !pickParent) menu.sub='';
    const submenu = parentOpen && pickParent ?""")
    patch('move, pickParent, submenu,', """actions.control(transfer,()=>move),
      pickParent && actions.control(transfer,()=>pickParent),
      transfer.display==='Show' && submenu,""")
    patch("if (e.key === 'ArrowRight' && sub) {", """if (e.key === 'ArrowRight' && sub) {
      if(e.target.getAttribute('aria-disabled')==='true') return;""")
    patch("handlers.onMoveThread(session.id, id);", """{
          if (!actions.project(id)) return actions.reject(session.id);
          transfer.invoke(()=>handlers.onMoveThread(session.id, id));
        }""")
    patch("deps.reparent(session.id, id);", """{
          if (!deps.canNest(session.id,id)) return actions.reject(session.id);
          transfer.invoke(()=>deps.reparent(session.id, id),id?[id]:[]);
        }""")
    patch("menuRow({\n        label: ctx.pinned", "actions.control(pin,()=>menuRow({\n        label: ctx.pinned")
    patch("handlers.onPin(session.id, !ctx.pinned); },\n      }),",
          "pin.invoke(()=>handlers.onPin(session.id, !ctx.pinned)); },\n      })),")
    patch("!session.archived && handlers.onNewChild ? [menuRow({",
          "handlers.onNewChild ? [actions.control(child,()=>menuRow({")
    patch('handlers.onNewChild(session.id); } })]', 'child.invoke(()=>handlers.onNewChild(session.id)); } }))]')
    patch('handlers.onArchiveThread ? [menuRow({','handlers.onArchiveThread ? [actions.control(archive,()=>menuRow({')
    patch('onPick: () => askArchive(session),\n      })]', 'onPick: () => askArchive(session, archive),\n      }))]')
    patch("const label = session.archived ?", "const ticket=actions.open('Archive',session.id); const label = session.archived ?")
    patch("() => askArchive(session));\n    return button;",
          "() => askArchive(session,ticket));\n    return actions.control(ticket,()=>button);")
    patch("drag = { ...info, el };", """drag = { ...info, el };
    if(info.kind==='session') {
      drag.ticket=actions.open('Move',info.id);
      drag.pin=actions.open('Pin',info.id);
    }""")
    patch("const mode = target(e);\n      if (!mode) return;", """const mode = target(e);
      if (!mode) return;
      const ticket=drag.ticket;
      if(!ticket.allowed([info.id])) {
        const id=drag.id; e.preventDefault(); endDrag(); actions.reject(id); return;
      }""")
    patch("deps.reparent(moved, info.id);","ticket.invoke(()=>deps.reparent(moved, info.id),[info.id]);")
    patch("if (changingParent && deps.reparent(moved, info.parent) === false) return;", "")
    patch("(info.reorder || handlers.onReorderThreads)(ids);",
          """ticket.invoke((_, guard)=>{
            if(changingParent && (deps.reparent(moved, info.parent)===false || !guard()))
              return actions.reject(moved);
            if((info.reorder || handlers.onReorderThreads)(ids)===false) actions.reject(moved);
          }, info.parent?[...ids,info.parent]:ids);""")
    patch("const moved = drag.id;\n        clearMark();\n        endDrag();\n        moveThread(moved, projectId);",
          """const moved = drag.id, ticket=drag.ticket, pin=drag.pin;
        clearMark();
        endDrag();
        if(!actions.project(projectId)) return actions.reject(moved);
        ticket.invoke((_,guard)=>moveThread(moved, projectId,guard,pin));""")
    (web/'candidate-row.js').write_text(source, encoding='utf-8')
    return web
