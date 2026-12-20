import {loadDecision} from './alula/index.mjs'
import {loadSession} from './alula/session.mjs'
import {assertContract} from './alula/contract.mjs'
import {policies} from './interface.mjs'
import {compileAnswers} from './answer-policy.mjs'
import {answerBook} from './answer-forms.mjs'
import {choiceForm} from './choice-form.js'
import route from './answer-route.mjs'
import grant from './answer-grant.mjs'
import attempt from './answer-attempt.mjs'

export const answerPolicy=compileAnswers(policies({loadDecision,loadSession,assertContract}),{route,grant,attempt})
export const openAnswers=ports=>answerBook(answerPolicy,choiceForm,ports)
