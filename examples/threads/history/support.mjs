import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {policies} from '../create/interface.mjs'
import {jsOnly,loadDecision,loadSession,readTree} from '../source/support.mjs'
import {historyPolicies} from './contracts.mjs'

export {jsOnly}
export function trees() {
  return {
    response:readTree('../history/policy/response'),
    opening:readTree('../history/policy/opening'),
    projection:readTree('../history/projection/projection'),
    page:readTree('../search/policy/page')
  }
}
const {ALULA_JS}=process.env
const {assertContract}=ALULA_JS?await import(pathToFileURL(resolve(ALULA_JS,'src/contract.mjs'))):{}
export const prepare=inputs=>historyPolicies(policies({loadDecision,loadSession,assertContract}),inputs)
export const policy=ALULA_JS?prepare(trees()):null
