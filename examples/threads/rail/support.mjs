import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {policies} from '../create/interface.mjs'
import {jsOnly,loadDecision,loadSession,readTree} from '../source/support.mjs'
import {railPolicies} from './contracts.mjs'

export {jsOnly}
export function trees() {
  return {
    turn:readTree('../rail/policy/turn'),
    reply:readTree('../rail/policy/reply'),
    read:readTree('../rail/policy/read')
  }
}
const {ALULA_JS}=process.env
const {assertContract}=ALULA_JS?await import(pathToFileURL(resolve(ALULA_JS,'src/contract.mjs'))):{}
export const prepare=inputs=>railPolicies(policies({loadDecision,loadSession,assertContract}),inputs)
export const policy=ALULA_JS?prepare(trees()):null
