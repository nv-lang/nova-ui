import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {policies} from '../create/interface.mjs'
import {jsOnly,loadSession,loadDecision,readTree} from '../source/support.mjs'
import {compileQueue,observeQueue,draftFacts} from '../queue/queue-policy.mjs'
import {queueRecords} from '../queue/queue-records.mjs'
import {turnPolicies} from './contracts.mjs'

const {ALULA_JS}=process.env
const {assertContract}=ALULA_JS?await import(pathToFileURL(resolve(ALULA_JS,'src/contract.mjs'))):{}
export {jsOnly,observeQueue}
export const trees=()=>Object.fromEntries(['permit','evidence','attempt'].map(k=>[k,readTree('../turn/policy/'+k)]))
export const prepare=input=>turnPolicies(policies({loadSession,loadDecision,assertContract}),input)
export const policy=ALULA_JS?prepare(trees()):null
function queue() {
  const sources=['gate','choose','restore','item'].map(k=>[k,readTree('../queue/policy/'+k)])
  const machine=compileQueue(policies({loadSession,loadDecision,assertContract}),Object.fromEntries(sources))
  return {policy:machine,records:queueRecords(machine),draftFacts}
}
export const all=policy?{turn:policy,queue:queue()}:null
