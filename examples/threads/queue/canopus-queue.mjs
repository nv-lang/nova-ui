import {loadDecision} from './alula/index.mjs'
import {loadSession} from './alula/session.mjs'
import {assertContract} from './alula/contract.mjs'
import {policies} from './interface.mjs'
import {compileQueue} from './queue-policy.mjs'
import {pageQueue} from './page-queue.mjs'
import gate from './queue-gate.mjs'
import choose from './queue-choose.mjs'
import restore from './queue-restore.mjs'
import item from './queue-item.mjs'

export const queuePolicy=compileQueue(policies({loadDecision,loadSession,assertContract}),
  {gate,choose,restore,item})
export const openQueue=ports=>pageQueue(queuePolicy,ports)
