// Keep the native <ul> and <li> shells. Buttons are still created by the
// pinned renderer and connect to fresh contexts, even after a reorder.
import {nativeRows,keepViewport} from './native-rows.js'
import {rowToken} from './daemon-policy.mjs'

const help={
  Unavailable:'Действие недоступно',
  Check:'Исход предыдущей операции уточняется',
  Stale:'Параметры изменились',
  Busy:'Операция выполняется'
}
export function daemonRows({doc,dialog,list,close,authority,empty,renderRow}) {
  let next=0
  const contexts=new WeakMap()
  const bindings=new WeakMap()
  const rows=nativeRows(list,{
    key:row=>row.key,
    shell:row=>Object.assign(doc.createElement('li'),{className:row.daemon?'daemon-entry':'muted'}),
    render(row) {
      if (!row.daemon) {
        const fragment=doc.createDocumentFragment()
        fragment.append(empty())
        return fragment
      }
      const identity=row.token
      const rendered=renderRow(row.daemon,identity,(button,action)=>{
        const reason=row.access[action]
        if (reason!=='Ready') {
          button.disabled=true
          button.title=help[reason] ?? help.Unavailable
        }
        if (authority) button.addEventListener('click',event=>{
          if (!button.isConnected || button.disabled || !dialog.open) event.stopImmediatePropagation()
        },true)
        bindings.set(button,{key:row.key,action})
      })
      const fragment=doc.createDocumentFragment()
      fragment.append(...rendered.childNodes)
      return fragment
    }
  })
  function update(snapshot) {
    const plan=snapshot.daemon_details.map(daemon=>{
      const token=rowToken(snapshot,daemon)
      const key=JSON.stringify([token.generation,token.id,token.registration])
      const access={}
      for(const action of Object.keys(token.visible))
        access[action]=authority ? authority.judge(token,action,snapshot).name : 'Ready'
      return {key,daemon,token,access}
    })
    if (!plan.length) plan.push({key:'empty'})
    function locate(active) {
      return bindings.get(active)
    }
    function resolve(target) {
      const row=[...list.children].find(child=>contexts.get(child)===target.key)
      if (!row) return close
      const buttons=[...row.querySelectorAll('button:enabled')]
      return buttons.find(button=>bindings.get(button)?.action===target.action) ?? buttons[0] ?? close
    }
    function commit() {
      rows.update(next++,plan)
      plan.forEach((row,i)=>contexts.set(list.children[i],row.key))
    }
    keepViewport(dialog,authority ? locate : ()=>null,resolve,commit)
  }
  return {update,destroy:rows.destroy}
}
