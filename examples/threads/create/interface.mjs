// Consumer-owned names. The expected interface never comes from a candidate
// tree. The public contract checker compares the sets at each named scope.
const list=names=>names.split(' ').filter(Boolean)
const header=(machine,profile,result)=>({
  machine,profile,revision:1,alula_version:'0.34',ends:{result}
})
export function policies({loadDecision,loadSession,assertContract}) {
  function table(tree,machine,result,variants,inputs) {
    const pairs=inputs ? Object.entries(inputs)
      : Object.keys(variants).filter(t=>t!==result).map(type=>[type.toLowerCase(),type])
    return assertContract(loadDecision(tree),{
      ...header(machine,'alula/decision/1',result),
      input:{fields:pairs.map(([name,type])=>({name,type}))},
      types:{variants:Object.entries(variants).map(([name,names])=>({
        name,cases:list(names).map(key=>({name:key}))
      }))}
    })
  }
  function session(tree,machine,initial,signals,appeals,ends,data) {
    const declared=Object.entries(signals).map(([name,field])=>({
      name,fields:field ? [{name:field,type:'str'}] : []
    }))
    const states=(names,kind)=>list(names).map(name=>({name,kind}))
    return assertContract(loadSession(tree),{
      ...header(machine,'alula/session/1','str'),
      ...(data===undefined ? {} : {data}),
      initial,parties:[{name:'host',id:'host',kind:'free_input',signals:declared}],
      states:[...states(appeals,'appeal'),...states(ends,'end')]
    })
  }
  return {table,session}
}
