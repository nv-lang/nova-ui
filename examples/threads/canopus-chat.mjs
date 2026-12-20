import {messageBlocks} from './message-blocks.js'
import {diagram,validateDiagram} from './diagram.js'
import {loadDecision} from './alula/index.mjs'
import disclosure from './disclosure.mjs'

const choose = loadDecision(disclosure)

// The embedding host owns the authorized manifest, not the message author.
export function chatBlocks(doc,{generation,threadId}) {
  const registry = messageBlocks(doc,{
    generation,threadId,
    renderers:{diagram:{decode:validateDiagram,render:diagram,label:'Диаграмма'}},
    disclose:(open,intent)=>choose({panel:open?'Open':'Closed',intent}).name
  })
  return {
    publish:registry.publish,
    destroy:registry.destroy,
    timeline(session) {
      const agents = new Map()
      if (session.id === threadId) {
        for (const message of session.messages) {
          if (message.role === 'agent' && message.status === 'done')
            agents.set(message.turn,message)
        }
      }
      return item => {
        if (item.type !== 'text' || item.streaming || !item.turn) return null
        const original = agents.get(item.turn)
        // Do not infer message boundaries inside tool output or partial segments.
        if (!original || item.key !== original.key + ':s0' || item.text !== original.text) return null
        return registry.forMessage({threadId,generation,id:original.key,source:item.text,
          role:original.role,complete:original.status==='done'})
      }
    }
  }
}
