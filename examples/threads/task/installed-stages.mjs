// Run as an external consumer with the two installed dependencies.
// See README.md for the application-owned modules and trees to copy.
import {actionOpening} from 'nova-ui-client'
import {loadDecision} from 'alula'
import {loadSession} from 'alula/session'
import {assertContract} from 'alula/contract'
import {policies} from './interface.mjs'
import {taskPolicies} from './contracts.mjs'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const docs=Object.fromEntries(['attempt','question','choice','permit','evidence','route','watch'].map(k=>[k,JSON.parse(readFileSync(new URL('./'+k+'.json',import.meta.url)))]))
const policy=taskPolicies(policies({loadDecision,loadSession,assertContract}),docs)
let session=policy.watch.create()
session.transition('watch','export/1')
let revision=1,access='Allowed'
const open=()=>actionOpening(()=>({generation:'export',revision,facts:()=>({lifecycle:session.snapshot().state,capability:access})}),
 ({action,lifecycle,capability,target})=>policy.route({access:capability,target:target==='Current'?'Same':'Changed',phase:lifecycle,intent:action,kind:'Required'}).name===action?'Show':'Hide','Open','stage1')
const old=open()
revision++
assert.equal(old.invoke(()=>assert.fail()),false)
const revoked=open()
access='Denied'
assert.equal(revoked.invoke(()=>assert.fail()),false)
access='Allowed'
const current=open()
assert.equal(current.invoke(()=>session.transition('opened')),true)
assert.equal(current.invoke(()=>assert.fail()),false)
session=policy.watch.resume(JSON.parse(JSON.stringify(session.checkpoint())))
assert.equal(session.snapshot().state,'Running')
assert.equal(session.snapshot().data.address,'export/1')
console.log('Installed packages: stale, denied, open once, resume OK')
