  ui.pane='chat'
  ui.selected='root'
  ui.commands=[{name:'help',description:'Help',arguments:''}]
  const reports=[], open=[], pending=[]
  let mode='accept', seq=0
  const next = (action,args) => {
    const [trace,text,images=[],toggle,asText]=args
    calls.push([action,trace,text,images.map(i=>[i.id,i.name,i.blob.size]),args.length,toggle??null,asText??null])
    if (mode==='sync') return true
    if (mode==='refuse') return false
    if (mode==='pending') return new Promise((resolve,reject)=>pending.push({resolve,reject}))
    if (mode==='unknown') return undefined
    if (mode==='throw') throw Error('No confirmation')
    return Promise.resolve(true)
  }
  const live=new Set(), dropped=[]
  const create=URL.createObjectURL.bind(URL), release=URL.revokeObjectURL.bind(URL)
  URL.createObjectURL=blob=>{ const url=create(blob); live.add(url); return url }
  URL.revokeObjectURL=url=>{ if (!live.delete(url)) dropped.push(url); release(url) }
  const feed=(kind,text='')=>{
    model=reduce(model,{trace:'root',step:++seq,time:50+seq,id:'composer-'+seq,kind,input:{turn:'active',text}})
    draw()
  }
  window.scenario={
    reports, open,
    change(value){mode=value},
    answer(ok){const p=pending.shift(); if(!p) throw Error('No pending handoff'); p.resolve(ok)},
    reject(){pending.shift().reject(Error('Response lost'))},
    select(id){ui.selected=id;draw()},
    stream(){
      feed('user_message','Initial question')
      feed('agent_chunk','Начало ответа')
    },
    chunk(){feed('agent_chunk',' и продолжение')},
    done(){feed('agent_done')},
    async paste(base64,name,method='paste'){
      const data=new DataTransfer()
      data.items.add(new File([Uint8Array.from(atob(base64), x=>x.charCodeAt(0))],name,{type:'image/png'}))
      const target=document.querySelector('#composer-input')
      if(method==='drop'){
        const fire=name=>target.dispatchEvent(new DragEvent(name,{dataTransfer:data,bubbles:true,cancelable:true}))
        fire('dragenter')
        fire('dragover')
        if (!target.closest('.box').dataset.drop) throw Error('Missing drop marker')
        fire('drop')
        if (target.closest('.box').dataset.drop) throw Error('Stale drop marker')
      }else{
        if(method==='mixed') data.setData('text/plain','also text')
        const accepted=target.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
        if(accepted!==(method==='mixed')) throw Error('Wrong paste consumption')
      }
    },
    stats(){
      const input=document.querySelector('#composer-input')
      const area=input.closest('.composer')
      const send=area.querySelector('.send-btn')
      return {
        text:input.value,focused:input===document.activeElement,range:[input.selectionStart,input.selectionEnd,input.selectionDirection],
        input:[input.offsetHeight,input.scrollHeight,input.scrollTop],size:[area.offsetWidth,area.offsetHeight],
        button:[send.disabled,send.hidden],urls:live.size,duplicates:dropped.length,
        files:Array.from(area.querySelectorAll('.attach'),el=>[el.dataset.id,el.querySelector('img').alt]),
        calls
      }
    }
  }
