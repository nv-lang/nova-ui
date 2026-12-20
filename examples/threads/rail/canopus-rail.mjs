import {loadDecision} from '../alula/index.mjs'
import {loadSession} from '../alula/session.mjs'
import {assertContract} from '../alula/contract.mjs'
import {policies} from '../interface.mjs'
import {railPolicies} from './contracts.mjs'
import {railReader} from './reader.mjs'
import read from './read.mjs'
import reply from './reply.mjs'
import turn from './turn.mjs'

const rules=railPolicies(policies({loadDecision,loadSession,assertContract}),{read,reply,turn})
export const openRail=ports=>railReader(rules,ports)
