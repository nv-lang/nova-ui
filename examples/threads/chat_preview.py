"""Add one agent-only paragraph hook to the pinned, temporary web export."""
from action_preview import instrument


def chat_preview(tmp):
    web = instrument(tmp, 'build-preview.mjs')
    candidate = web/'candidate.js'
    source = candidate.read_text('utf-8')
    for old,new in [
        ("from './novaui/canopus-list.mjs'", "from './novaui/canopus-preview.mjs'"),
        ('function proseNodes(text) {', 'function proseNodes(text,context=null) {'),
        ("if (p.type === 'p') out.push(h(doc, 'p', {}, ...spans(p.text)));",
         "if (p.type === 'p') out.push(context?.render(p.text) ?? h(doc, 'p', {}, ...spans(p.text)));"),
        ("const prose = h(doc, 'div', { class: 'prose' }, ...proseNodes(item.text));",
         "const prose = h(doc, 'div', { class: 'prose' }, ...proseNodes(item.text,entry.nova));"),
        ("const items = timeline(session).filter", """const messageFor = deps.chatBlocks?.timeline(session);
    const items = timeline(session).filter"""),
        ('const sig = JSON.stringify(item);', """entry.nova = messageFor?.(item);
      const scope = deps.chatBlocks?.epoch();
      if (scope !== entry.epoch) entry.wasStreaming = false;
      entry.epoch = scope;
      const sig = JSON.stringify([item,entry.nova?.revision,scope]);""")
    ]:
        if source.count(old) != 1:
            raise ValueError('Unexpected native view anchor: '+old)
        source = source.replace(old,new)
    text = "node.replaceChildren(h(doc, 'span', { class: 'sr', text: t('chat.agent') }), prose);"
    if source.count(text) != 1:
        raise ValueError('Unexpected native text anchor')
    source = source.replace(text, """if (entry.wasStreaming && node.lastElementChild?.matches('.prose')) {
          updateAgentText(node.lastElementChild,prose);
        } else {
          """+text+"""
        }
        entry.wasStreaming = item.streaming;""")
    source = "import {updateAgentText} from './novaui/canopus-preview.mjs';\n"+source
    candidate.write_text(source,encoding='utf-8')
    return web
