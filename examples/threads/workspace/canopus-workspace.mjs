import {loadDecision} from './alula/index.mjs'
import {loadSession} from './alula/session.mjs'
import {assertContract} from './alula/contract.mjs'
import {policies} from './interface.mjs'
import {workspacePolicies} from './workspace-contracts.mjs'
import {workspaceReads} from './workspace-reader.mjs'
import {projectSetup} from './workspace-project.mjs'
import {environmentRoute} from './workspace-environment.mjs'
import route from './workspace-route.mjs'
import read from './workspace-read.mjs'
import permit from './workspace-permit.mjs'
import setup from './workspace-setup.mjs'

const rules=workspacePolicies(policies({loadDecision,loadSession,assertContract}),{read,permit,route,setup})
export const openWorkspaceReads=ports=>workspaceReads(rules.read,ports)
export const openEnvironment=ports=>environmentRoute(rules.route,ports)
export const openProjectSetup=ports=>projectSetup(rules,ports)
