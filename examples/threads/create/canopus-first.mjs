import {loadDecision} from './alula/index.mjs'
import {loadSession} from './alula/session.mjs'
import {assertContract} from './alula/contract.mjs'
import {compileFirst} from './first.mjs'
import admission from './admission.mjs'
import workspace from './workspace.mjs'
import request from './request.mjs'
import effect from './effect.mjs'

export const firstPolicy = compileFirst({loadDecision,loadSession,assertContract},{admission,workspace,request,effect})
