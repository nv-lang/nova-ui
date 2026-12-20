import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {policies} from '../create/interface.mjs'
import {jsOnly,loadDecision,loadSession,readTree} from '../source/support.mjs'
import {workspacePolicies} from './contracts.mjs'

export {jsOnly}
export function trees() {
  return {
    route:readTree('../workspace/route/route'),
    read:readTree('../workspace/policy/read'),
    permit:readTree('../workspace/permit/permit'),
    setup:readTree('../workspace/setup/setup')
  }
}
const {ALULA_JS}=process.env
const {assertContract}=ALULA_JS?await import(pathToFileURL(resolve(ALULA_JS,'src/contract.mjs'))):{}
export const prepare=inputs=>workspacePolicies(policies({loadDecision,loadSession,assertContract}),inputs)
export const policy=ALULA_JS?prepare(trees()):null
