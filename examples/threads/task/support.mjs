import {policies} from '../create/interface.mjs'
import {jsOnly,loadSession,loadDecision,readTree} from '../source/support.mjs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {taskPolicies} from './contracts.mjs'

const {ALULA_JS}=process.env
const {assertContract}=ALULA_JS?await import(pathToFileURL(resolve(ALULA_JS,'src/contract.mjs'))):{}
export {jsOnly}
export function trees() {
  return Object.fromEntries(['permit','evidence','attempt','choice','question','route','watch'].map(k=>[k,readTree('../task/policy/'+k)]))
}
export const prepare=trees=>taskPolicies(policies({loadSession,loadDecision,assertContract}),trees)
export const policy=ALULA_JS?prepare(trees()):null
