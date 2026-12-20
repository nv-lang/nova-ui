import {loadDecision} from './alula/index.mjs'
import {loadSession} from './alula/session.mjs'
import {assertContract} from './alula/contract.mjs'
import {policies} from './interface.mjs'
import {compileSource} from './source-policy.mjs'
import context from './source-context.mjs'
import route from './source-route.mjs'
import attempt from './source-attempt.mjs'

export const sourcePolicy=compileSource(policies({loadDecision,loadSession,assertContract}),{context,route,attempt})
