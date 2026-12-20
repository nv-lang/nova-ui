import {loadDecision} from './alula/index.mjs'
import {loadSession} from './alula/session.mjs'
import {assertContract} from './alula/contract.mjs'
import {policies} from './interface.mjs'
import {mergeRowPage} from './row-page.js'
import {historyPolicies} from './history-contracts.mjs'
import {historyLoader} from './history-loading.mjs'
import {historyEvidence} from './history-evidence.mjs'
import {historyCards} from './history-cards.mjs'
import {earlierPages} from './history-pages.mjs'
import response from './history-response.mjs'
import opening from './history-opening.mjs'
import projection from './history-projection.mjs'
import page from './search-page.mjs'

const rules=historyPolicies(policies({loadDecision,loadSession,assertContract}),
  {response,opening,projection,page})
export const openHistory=(ports,options)=>historyLoader(rules,ports,options)
export const openHistoryEvidence=(address,point)=>historyEvidence(rules,address,point)
export const openEarlierPages=ports=>earlierPages({...rules,mergeRowPage},ports)
export const openHistoryCards=ports=>historyCards(openHistoryEvidence,ports)
