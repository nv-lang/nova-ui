import {loadDecision} from './alula/index.mjs'
import {loadSession} from './alula/session.mjs'
import {assertContract} from './alula/contract.mjs'
import {policies} from './interface.mjs'
import {searchController,searchPolicies,splitHistory} from './search-controller.mjs'
import choice from './search-choice.mjs'
import page from './search-page.mjs'

const compiled=searchPolicies(policies({loadDecision,loadSession,assertContract}),choice,page)
export const openSearch=ports=>searchController(compiled,ports)
export const openSplitHistory=ports=>splitHistory(compiled,ports)
