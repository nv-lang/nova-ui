// Splice the pinned page, view and event constructors into a disposable ESM.
// The server and browser APIs are deliberately outside this reference.
import assert from 'node:assert/strict'
import {readdirSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {SHA,show,checkCheckout} from '../../create/reference/native.mjs'
import {FORBIDDEN} from '../../rail/reference/native.mjs'

const changes=Object.freeze({
  staleBase:['{ base, text }','{ base: text, text }'],
  wrongLegacy:['legacy: base === null','legacy: !base'],
  wrongStep:['return s ? s.lastStep + 1 : 0','return s ? s.lastStep : 0'],
  releaseOnlyRoute:[" || (event.kind === 'error' && !event.input?.turn)",''],
  sendNumber:["'route_task_close', input: {}","'route_task_close', input: { number: '038' }"],
  wrongProposal:['{ action, proposal }','{ action, proposal: 1 }'],
  wrongRequest:["'question_answer', trace, nextStep(model, trace), answer","'question_answer', trace, nextStep(model, trace), { ...answer, request: 'mcp-other' }"],
  staleEdit:['taskDraftEdits.get(trace) !== edit || ','']
})

function lines(source,file) {
  const body=source.split('\n')
  return (first,last,anchor,end)=>{
    const label=file+':'+first+'-'+last
    assert.equal(body.filter(row=>row.trimStart().startsWith(anchor)).length,1,label+' anchor')
    assert.ok(body[first-1]?.trimStart().startsWith(anchor),label+' position')
    if (end) assert.ok(body[last-1]?.trimEnd().endsWith(end),label+' end')
    return body.slice(first-1,last).join('\n')
  }
}

export function createTaskReference(repo,dir,{mutation}={}) {
  checkCheckout(repo)
  assert.deepEqual(readdirSync(dir),[],'expected an empty directory')
  const [app,view,state,routes,queue]=['app','view','state','routes','queue'].map(
    name=>lines(show(repo,name+'.js'),name+'.js'))
  let code=`// Canopus ${SHA}
${state(93,101,'export function makeEvent','}')}
${queue(8,10,'export function isBusy','}')}
${routes(362,365,'export const taskCloseAvailable','};')}
const routeSignal = {
${routes(475,475,'taskClose: () =>',',')}
}

export function taskHost({h,doc,box,projectsUi,transport,ctx,flash,t}) {
  let model, current, currentTrace;
${app(421,425,'function send(kind,','}')}
${app(711,711,'const signal = (trace,',';')}
  const handlers = {
${app(809,811,'onOwnerAction(trace,','},')}
${app(1197,1199,'onAnswer(trace,','},')}
${app(1200,1205,'onSaveTaskDraft(trace,','},')}
${app(1250,1250,'onTaskClose(trace,','},')}
  };

${view(2261,2332,'const taskDraftEdits =','});')}
${view(394,402,'function threadTask(s)','}')}
${view(4645,4648,'function currentTaskDetails(session)','}')}
  const view = {
${view(5371,5371,'taskDraftReply(trace)',',')}
  };
  const card = () => false;
  function closeControl(session) {
${view(4656,4660,'const task = session.routeState?.task?.number ? session.routeState.task : sidebarTask(session);',';')}
${view(4664,4667,'const closeButton = taskCloseAvailable',';')}
    return closeButton;
  }
  return {
    controls: {text:taskDraftText,save:taskDraftSave,start:taskDraftStart,hint:taskDraftHint,card:taskDraftCard},
    handlers,
    show(session) {
      model={sessions:{[session.id]:session}};
      current={session};
      currentTrace=session.id;
      renderTaskDraft(session,isBusy(session.state));
      return closeControl(session);
    },
    receive(event) {
${app(1518,1518,"if (event.kind === 'route_state' || (event.kind === 'error' && !event.input?.turn))",';')}
    },
    pending(trace) { return taskDraftPending.has(trace); }
  };
}
`
  if (mutation!==undefined) {
    assert.ok(Object.hasOwn(changes,mutation),'unknown mutation')
    const [before,after]=changes[mutation]
    assert.equal(code.split(before).length,2,'mutation anchor '+mutation)
    code=code.replace(before,after)
  }
  for (const [name,pattern] of FORBIDDEN) assert.doesNotMatch(code,pattern,name)
  const file=resolve(dir,'task-reference.mjs')
  writeFileSync(file,code,{flag:'wx'})
  return file
}
