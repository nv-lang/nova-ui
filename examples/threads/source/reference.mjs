// Build a test-only, disconnected copy. The pinned handlers and their inner
// functions are copied verbatim. Each dependency with an effect is a port.
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {show,declaration,SHA} from '../create/reference/native.mjs'

export function sourceReference(repo,file) {
  const app=show(repo,'app.js')
  const take=(from,to)=>{
    assert.equal(app.split(from).length,2,from)
    assert.equal(app.split(to).length,2,to)
    assert.ok(app.indexOf(from)<app.indexOf(to))
    return app.slice(app.indexOf(from),app.indexOf(to))
  }
  const block=first=>declaration(app,first,first)
  const text=`// Test-only source handler reference at ${SHA}
export function openReference(ports) {
  const {native,ui,ctx,transport,postImage,timers,queue,flash,delivery,read,replace,draw,
    sendAfterRestore}=ports
  const {makeEvent,nextStep,normalizeRoute,isBusy,isHubCommand,daemonTurnProblem,beginSwitch,undoSwitch,
    uploadImages,messageInput,t,safeError,retryOffline}=native
  const {newId}=ctx
  const pendingHandoffApprovals=new Map()
  const threadTransportReady=true
  let model=read()
  const refresh=()=>{model=read()}
  const render=()=>{replace(model);draw()}
  const addDelivery=(...args)=>ports.addDelivery(...args)
  const retryMessage=()=>{throw Error('Unexpected offline retry in source reference')}
  ${block('function send(kind, trace, step, input) {')}
  ${block("function sendMessage(trace, text, images = [], reserved = null, urgent = false, asText = false, origin = '') {")}
  ${block('function attemptMessage(item, attempt = 0) {')}
  ${block('function needsContextHandoff(session, source) {')}
  ${block('function applyDeferredSource(trace) {')}
  ${block('function sendModelProbe(trace, probe) {')}
  ${block('async function prepareHandoff(trace, choice, text, images, asText = false) {')}
  const handlers={
${take('  onSend(trace, text, images = [], urgent = false, asText = false, origin = ', '  onTerminalAuth(kind, trace, input) {')}
  }
  function drain() {
    for (const trace of ui.handoffStatus.keys()) applyDeferredSource(trace)
  }
  function notice(event) {
    refresh()
    const changed=true
${take('        const handoff = ui.handoffStatus.get(event.trace);','        if (event.kind === \'turn_interrupt_pending\') {')}
${take('        const completed = handoff?.phase === \'preparing\'','      } catch (e) {\n        reportError(e);')}
  }
  const wrap=fn=>(...args)=>{refresh();return fn(...args)}
  return {handlers:Object.fromEntries(Object.keys(handlers).map(key=>[key,wrap(handlers[key])])),
    notice,drain:wrap(drain),approvals:id=>[...(pendingHandoffApprovals.get(id)||[])]}
}
`
  assert.doesNotMatch(text,/\beval\b|new Function|\bfetch\(|\bWebSocket\b/)
  writeFileSync(file,text)
}
