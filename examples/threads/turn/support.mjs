import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {policies} from '../create/interface.mjs'
import {jsOnly,loadSession,loadDecision,readTree} from '../source/support.mjs'
import {turnPolicies} from './contracts.mjs'

const {ALULA_JS}=process.env
const {assertContract}=ALULA_JS?await import(pathToFileURL(resolve(ALULA_JS,'src/contract.mjs'))):{}
export {jsOnly}
export const trees=()=>Object.fromEntries(['permit','evidence','attempt'].map(k=>[k,readTree('../turn/policy/'+k)]))
export const prepare=input=>turnPolicies(policies({loadSession,loadDecision,assertContract}),input)
export const policy=ALULA_JS?prepare(trees()):null
