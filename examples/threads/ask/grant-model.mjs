import {fingerprint} from './answer-proof.mjs'

// Model-only exercise of an opt-in, bounded permission. The native form has
// exactly two choices. It never creates a persistent permission.
function binding(request) {
  const names=['account','generation','project','trace','incarnation','agent',
    'recipient','revision','scope','action','detail']
  if (!request || names.some(k=>typeof request[k]!=='string'||!request[k])) return null
  return fingerprint(names.map(k=>request[k]))
}

export function grantModel(permission,{now,read}) {
  const rules=new Map()
  function evaluate(operation,record) {
    const {subject,decision,consent,expires}=record
    const current=read(subject.trace)
    const lifetime=Number.isSafeInteger(expires)?'Bound':'Unbounded'
    const instant=now()
    return permission({
      operation,decision,consent,lifetime,
      authority:current?.authority ?? 'Unknown',
      binding:binding(subject) && binding(subject)===binding(current)?'Same':'Changed',
      expiry:Number.isSafeInteger(instant) && (lifetime==='Unbounded'||instant<expires)?'Active':'Expired'
    }).name
  }
  function decide(subject,decision,consent,expires) {
    const record={subject:structuredClone(subject),decision,consent,expires}
    const choice=evaluate('Create',record)
    if (choice==='Store') rules.set(binding(record.subject),record)
    return choice
  }
  function use(subject) {
    const id=binding(subject)
    const record=rules.get(id)
    if (!record) return 'Block'
    const result=evaluate('Use',record)
    if (result!=='Reuse') rules.delete(id)
    return result
  }
  function revoke(trace) {
    for (const [id,record] of rules) if (record.subject.trace===trace) rules.delete(id)
  }
  return Object.freeze({decide,use,revoke})
}
