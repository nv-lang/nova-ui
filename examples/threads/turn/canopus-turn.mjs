import {loadDecision} from '../alula/index.mjs'
import {loadSession} from '../alula/session.mjs'
import {assertContract} from '../alula/contract.mjs'
import {policies} from '../interface.mjs'
import {queuePolicy} from '../canopus-queue.mjs'
import {draftFacts} from '../queue-policy.mjs'
import {queueRecords} from '../queue-records.mjs'
import {turnPolicies} from './contracts.mjs'
import {turnController} from './controller.mjs'
import permit from './permit.mjs'
import evidence from './evidence.mjs'
import attempt from './attempt.mjs'

const turn=turnPolicies(policies({loadDecision,loadSession,assertContract}),{permit,evidence,attempt})
const queue={policy:queuePolicy,records:queueRecords(queuePolicy),draftFacts}
export const openTurn=ports=>turnController({turn,queue},ports)
