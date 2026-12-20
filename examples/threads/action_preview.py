"""Install opt-in hooks in a disposable bcc6b5fb export only."""
from verify_canopus import prepare


def instrument(tmp):
    web = prepare(tmp, 'build-actions.mjs')
    view = (web/'candidate.js').read_text('utf-8')
    assert view.count("from './thread-row.js'") == 1
    view = view.replace("from './thread-row.js'", "from './candidate-row.js'")
    view = view.replace('createSideKit(doc, {', 'createSideKit(doc, { actions:deps.actions,')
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
    patch('const moveOpen = menu.sub', """
    const transfer = actions.open('Move',session.id);
    const pin = actions.open('Pin',session.id);
    const archive = actions.open('Archive',session.id);
    const child = actions.open('Child',session.id);
    const moveOpen = menu.sub""")
    patch("handlers.onMoveThread(session.id, id);", "transfer.invoke(()=>handlers.onMoveThread(session.id, id));")
    patch("deps.reparent(session.id, id);", "transfer.invoke(()=>deps.reparent(session.id, id),id?[id]:[]);")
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
    if(info.kind==='session') drag.ticket=actions.open('Move',info.id);""")
    patch("const mode = target(e);\n      if (!mode) return;", """const mode = target(e);
      if (!mode) return;
      const ticket=drag.ticket;
      if(!ticket.allowed([info.id])) {
        const id=drag.id; e.preventDefault(); endDrag(); actions.reject(id); return;
      }""")
    patch("deps.reparent(moved, info.id);","ticket.invoke(()=>deps.reparent(moved, info.id),[info.id]);")
    patch("if (changingParent && deps.reparent(moved, info.parent) === false) return;", """
""")
    patch("(info.reorder || handlers.onReorderThreads)(ids);",
          """ticket.invoke(()=>{
            if(changingParent && deps.reparent(moved, info.parent)===false) return;
            (info.reorder || handlers.onReorderThreads)(ids);
          }, info.parent?[...ids,info.parent]:ids);""")
    patch("const moved = drag.id;\n        clearMark();\n        endDrag();\n        moveThread(moved, projectId);",
          """const moved = drag.id, ticket=drag.ticket;
        clearMark();
        endDrag();
        if(real && !(projects()??[]).some(p=>p.id===projectId)) return actions.reject(moved);
        ticket.invoke(()=>moveThread(moved, projectId));""")
    (web/'candidate-row.js').write_text(source, encoding='utf-8')
    return web
