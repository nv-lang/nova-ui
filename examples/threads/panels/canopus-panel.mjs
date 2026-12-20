import {bindDraftForm} from './draft-form.js'
import {loadDecision} from './alula/index.mjs'
import {assertContract} from './alula/contract.mjs'
import {policies} from './interface.mjs'
import {compilePanels} from './panel-policy.mjs'
import {panelForm} from './panel-form.mjs'
import route from './panel-route.mjs'

const panelPolicy=compilePanels(policies({loadDecision,assertContract}),route)
export const bindPanel=options=>panelForm(panelPolicy,bindDraftForm,options)
