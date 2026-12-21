import {loadDecision} from '../alula/index.mjs'
import {loadSession} from '../alula/session.mjs'
import {assertContract} from '../alula/contract.mjs'
import {policies} from '../interface.mjs'
import {taskPolicies} from './contracts.mjs'
import {finishService} from './finish.mjs'
import {taskController} from './controller.mjs'
import permit from './permit.mjs'
import evidence from './evidence.mjs'
import attempt from './attempt.mjs'
import choice from './choice.mjs'
import question from './question.mjs'
import route from './route.mjs'
import watch from './watch.mjs'

const rules=taskPolicies(policies({loadDecision,loadSession,assertContract}),{permit,evidence,attempt,choice,question,route,watch})
export const openTask=ports=>taskController(rules,ports)
export const openFinish=ports=>finishService(rules,ports)
