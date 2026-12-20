"""Compare pinned history reads and separately exercise receipt and cursor protection."""
import os
import shutil
import subprocess
import tempfile

from compare_preview import Pair, run_browser
from composer_preview import replace
from native_preview import HERE
from verify_create import page, ERRORS
from verify_composer import attach, PNG

FIELD='#composer-input'


def build(root):
    app=(root/'original/app.js').read_text('utf-8')
    source=(HERE/'history/browser.mjs').read_text('utf-8')
    source=replace(source,'/* PINNED_RECEIPT */','\n'.join(app.splitlines()[1519:1525]))
    source=replace(source,'/* PNG */',PNG)
    (root/'fixture.mjs').write_text(source,encoding='utf-8',newline='\n')
    with tempfile.TemporaryDirectory() as ref:
        subprocess.run(['node','--input-type=module','-e',
                        "import {createHistoryReference} from './native.mjs'; createHistoryReference(process.env.CANOPUS,process.argv[1])",
                        ref],check=True,cwd=HERE/'history/reference')
        shutil.copyfile(os.path.join(ref,'history-native.mjs'),root/'history-native.mjs')


def compare_history(browser,url,width):
    pair=Pair(browser,url,width)
    step=pair.step
    step('ready','undefined',lambda s:len(s['rows'])==1 and s['unread']==['B'])
    step('draft',lambda p:p.locator(FIELD).fill('Новый текст 🪴'))
    step('attachment',lambda p:attach(p,'чертёж.png','picker'),lambda s:len(s['files'])==1)
    step('backward selection',"""{
      const field=document.querySelector('#composer-input')
      field.focus(); field.setSelectionRange(1,7,'backward')
    }""",lambda s:s['focus'][-3:]==[1,7,'backward'])
    step('pending + warm','lab.request()',lambda s:s['pending']==['A'] and s['calls'][-1][0]=='session_warm')
    step('one warm','lab.request()',lambda s:len(s['calls'])==2)
    step('preview','lab.preview(lab.base)',lambda s:s['preview']==['A'] and s['requested']==['A']
         and s['calls'][-1][2]['count']==4 and s['versions'][0][1]['delta'])
    step('delta',"""lab.more=lab.turn('extra','Новое');lab.receive([...lab.more,
        ...lab.more,lab.event('B','user_message',{text:'Чужой ход'})],lab.base.length)""",
         lambda s:len(s['rows'])==2 and len(s['sources'][1][1])==1 and not s['pending']
         and s['calls'][-2:]==[['reconcile'],['drain']] and s['focus'][-3:]==[1,7,'backward'])
    step('late duplicate',"lab.receive(lab.turn('ghost','Повтор'))",lambda s:len(s['rows'])==2)
    step('another request','lab.request()')
    step('preview overlap','lab.preview([...lab.base,...lab.more,...lab.more])',
         lambda s:len(s['rows'])==2 and s['calls'][-1][2]['count']==10)
    step('unchanged','lab.receive([],0,true)',lambda s:not s['preview'] and len(s['rows'])==2)
    step('http unavailable','lab.request();lab.preview(null)',lambda s:s['calls'][-1]==['session_history_get','A',{}])
    step('no session in reply','lab.receive([])',lambda s:s['pending']==['A'] and
         s['calls'][-1]==['flash','loading.history_error'])
    step('repeat full','lab.request()',lambda s:s['requested']==['A'])
    step('full and repeated page',"""lab.receive([...lab.base,...lab.more,...lab.more,
         ...lab.turn('final','Последний')])""",lambda s:len(s['rows'])==3 and len(s['files'])==1)
    step('request before disconnect','lab.request();lab.preview(null)')
    step('reconnect','lab.reconnect()',lambda s:s['calls'][-2:]==[['session_history_get','A',{}]]*2)
    step('receive after reconnect','lab.receive([...lab.base,...lab.more])',lambda s:len(s['rows'])==2)
    step('transport refuses','lab.ok=false;lab.request();lab.preview(null)',
         lambda s:not s['requested'] and s['pending']==['A'])
    step('restoring','lab.ok=true;lab.ui.restoreQueued.set("A",{});lab.request()')
    step('waiting for route','lab.receive(lab.base)',lambda s:s['waiting']==['A'] and len(s['rows'])==1)
    step('waiting cleared','lab.io.waitingRoute.clear();lab.ui.restoreQueued.clear();lab.render()')
    step('card before receipt',"lab.card('local-1','mine','Реплика')",lambda s:len(s['cards'])==1)
    step('server accepted',"lab.live([lab.ack('local-1','server')])",lambda s:s['cards']==[['local-1','accepted','server']])
    step('own history',"lab.live(lab.turn('server','Реплика'))",lambda s:not s['cards'] and len(s['rows'])==2)
    step('new card',"lab.card('local-2','other','Ещё одна')")
    step('history before receipt',"lab.live(lab.turn('history-first','Ещё одна'))",lambda s:len(s['cards'])==1)
    step('late receipt',"lab.live([lab.ack('local-2','history-first')])",
         lambda s:not s['cards'] and len(s['rows'])==3)
    step('another trace',"lab.select('B')",lambda s:not s['text'] and not s['files'])
    step('back to editor',"lab.select('A')",lambda s:s['text']=='Новый текст 🪴' and len(s['files'])==1)
    step('offscreen preview',"lab.request();lab.select('B');lab.preview(lab.base)",
         lambda s:s['preview']==['A'] and not s['requested'])
    step('return to preview',"lab.select('A');lab.request()",lambda s:s['requested']==['A'])
    step('read remaining','lab.receive([],0,true)',lambda s:not s['pending'] and s['unread']==['B']
         and all(call[0]!='user_message' for call in s['calls']))
    step('unchanged ignores mismatched count in parity','lab.request();lab.preview(lab.base)')
    step('unchanged with another count','lab.receive([],92,true)',lambda s:len(s['rows'])==1 and not s['pending'])
    step('target still pending','lab.request();lab.preview(null)')
    step('missing from local snapshot with pending flag',"""{
      const {sessions,...rest}=lab.io.read()
      lab.io.replace({...rest,sessions:{B:sessions.B}})
      lab.receive(lab.base)
    }""",lambda s:len(s['rows'])==1 and s['selected']=='A' and not s['pending'])
    return pair.finish()


def counts(p):
    return p.evaluate("""()=>{
      const s=lab.state()
      return {cards:s.cards,rows:s.rows,retired:lab.writes.map(x=>x[1]),
        sent:s.calls.filter(x=>x[0]==='user_message').length,unread:s.unread}
    }""")


def historical(browser,url):
    for mode in ('original','guarded'):
        p=page(browser,url,1280,mode)
        for kind in ('full','delta','unchanged'):
            staged=p.evaluate("""async kind=>{
              const id='card-'+kind, server='own-'+kind
              lab.card(id,'mine-'+kind,kind)
              lab.restart()
              lab.record=lab.ack(id,server)
              lab.newEvents=[...lab.turn(server,kind),lab.record]
              lab.request()
              await lab.preview(kind==='full'?null:kind==='delta'?lab.base:[...lab.base,...lab.newEvents])
              return lab.state().cards
            }""",kind)
            assert staged==[['card-'+kind,'unknown','']],(kind,mode,staged)
            p.evaluate("""kind=>{
                if (kind==='full') lab.receive([...lab.base,...lab.newEvents])
                else if (kind==='delta') lab.receive(lab.newEvents,lab.base.length)
                else lab.receive([],0,true)
            }""",kind)
            s=counts(p)
            assert s['cards']==(staged if mode=='original' else []),(mode,kind,s)
            # A live duplicate of the same receipt must not retire a second card.
            p.evaluate('lab.live([lab.record,lab.record]);lab.restart()')
            s=counts(p)
            assert s['sent']==0 and not s['cards'] and len(s['rows'])==2,(kind,mode,s)
            if mode=='guarded':
                assert s['retired'].count('card-'+kind)==1
        p.close()
    print('Full, delta, preview + unchanged: historical receipts left native cards unknown, guarded linked once')


def negative_controls(browser,url):
    for mode in ('original','guarded'):
        p=page(browser,url,1024,mode)
        native=mode=='original'
        p.evaluate("""lab.card('one','shared','Один')
          lab.card('two','shared','Два')
          lab.live(lab.turn('shared','Другое'))""")
        s=counts(p)
        assert len(s['cards'])==(0 if native else 2),s
        assert len(s['rows'])==(2 if native else 4),s
        if not native:
            assert p.locator('.item-delivery[data-state=checking]').count()==2
            assert p.locator('.item-delivery .msg-now').count()==0
        p.evaluate("""lab.card('third','local-3','Три')
          lab.live([lab.ack('third','remote-3',{accepted:false}),...lab.turn('remote-3','Три')])""")
        s=counts(p)
        assert len(s['cards'])==(0 if native else 3),s
        p.evaluate("""lab.card('fourth','local-4','Четыре')
          lab.live([lab.ack('fourth','remote-4',{},'B')])""")
        s=counts(p)
        assert s['cards'][-1]==(['fourth','accepted','remote-4'] if native else ['fourth','sending','']),s
        p.evaluate("""lab.live(lab.turn('remote-4','Четыре'))
          lab.live([lab.ack('fourth','remote-4',{clientTurn:'local-3'})])""")
        assert len(counts(p)['cards'])==(0 if native else 4)
        if not native:
            p.evaluate("""lab.live([lab.ack('fourth','remote-4',{clientTurn:'local-4'})])""")
            assert counts(p)['retired']==['fourth']
        assert counts(p)['sent']==0
        p.close()
    print('Pinned controls: shared client turn, preliminary turn, foreign trace and wrong client turn reproduced')


def race(browser,url,width):
    p=page(browser,url,width,'guarded')
    p.locator(FIELD).fill('Новый черновик')
    attach(p,'новый.png','picker')
    p.evaluate("""async()=>{
      const input=document.querySelector('#composer-input')
      input.focus(); input.setSelectionRange(2,9,'backward')
      lab.card('a','alpha','Одинаково',1)
      lab.card('b','beta','Одинаково',2)
      lab.prev=[...document.querySelectorAll('.item-delivery')]
      lab.live([...lab.turn('server-b','Одинаково','A',2),...lab.turn('server-a','Одинаково','A',1)])
    }""")
    s=counts(p)
    assert len(s['rows'])==5 and len(s['cards'])==2 and not s['retired'],s
    assert p.evaluate('lab.prev.every(el=>el.isConnected && el.classList.contains("item-delivery"))')
    p.evaluate("""lab.restart(); lab.live([lab.ack('a','server-a',{clientTurn:'beta'})])""")
    assert len(counts(p)['cards'])==2
    p.evaluate("""lab.correct=[lab.ack('a','server-a',{clientTurn:'alpha'}),lab.ack('b','server-b')]
      lab.live(lab.correct); lab.live(lab.correct);lab.restart()""")
    s=counts(p)
    assert s['retired']==['a','b'] and not s['cards'] and s['sent']==0,s
    assert len(s['rows'])==3 and [r[1] for r in s['rows']]==['first','server-b','server-a'],s
    for row,n in zip(s['rows'][1:],['2.png','1.png']):
        assert row[2]=='Одинаково' and len(row[3])==1 and n in row[3][0],s
    p.evaluate("""lab.card('third','ctime','Ещё',3)
      lab.node=document.querySelector('.item-delivery')
      lab.live([lab.ack('third','server-c')])
      lab.restart(); lab.live(lab.turn('server-c','Ещё','A',3))""")
    assert p.evaluate("lab.node===document.querySelector('.item-user[data-turn=server-c]')")
    assert counts(p)['retired']==['a','b','third']
    p.evaluate("""lab.card('pending','no-receipt','Одинаково')
      lab.live(lab.turn('no-ack','Одинаково'))
      lab.restart()""")
    s=p.evaluate("lab.state()")
    assert s['focus'][0]=='composer-input' and s['focus'][-3:]==[2,9,'backward'],s['focus']
    assert s['text']=='Новый черновик' and len(s['files'])==1 and 'новый.png' in s['files'][0]
    assert s['cards']==[['pending','unknown','']] and s['unread']==['B']
    assert len(s['rows'])==6
    p.evaluate("""lab.quota=true;lab.live([lab.ack('pending','no-ack')])""")
    assert len(counts(p)['cards'])==1
    p.evaluate("""lab.quota=false;lab.live([lab.ack('pending','no-ack')]);lab.restart()""")
    assert counts(p)['retired']==['a','b','third','pending'] and not counts(p)['cards']
    p.close()
    print(width,'reverse order, distinct attachments, both orders of delivery proof, restart, draft and selection')


def viewport(browser,url,width):
    p=page(browser,url,width,'guarded')
    result=p.evaluate("""async()=>{
      const frame=()=>new Promise(done=>{
        const observed=new ResizeObserver(()=>{observed.disconnect();requestAnimationFrame(()=>done())})
        observed.observe(document.body)
      })
      const port=document.querySelector('.log')
      port.style.overflowAnchor='none'
      const row=id=>document.querySelector('.thread .item-user[data-turn="'+id+'"]')
      const position=el=>el.getBoundingClientRect().top-port.getBoundingClientRect().top
      const item=(id,pos,text,revision=1,images=[])=>({id,position:pos,revision,
        value:{role:'user',key:'u:'+id,turn:id,text,at:1788854300000,images}})
      const older=(id,pos)=>item(id,pos,'Сообщение '+id+' — ещё немного текста')
      const receive=(ticket,rows,next)=>lab.pager.receive(ticket,{base:'anchor',rows,next})
      lab.live(Array.from({length:28},(_,i)=>lab.turn('row-'+i,'Основное сообщение '+i)).flat())
      lab.pages()
      await frame()
      const tail=()=>Math.round(port.scrollHeight-port.clientHeight-port.scrollTop)
      const before=tail()
      const read=lab.pager.request()
      port.scrollTop+=position(row('row-13'))-80
      await frame()
      // The user moves once more while the network read is in progress.
      port.scrollTop+=position(row('row-9'))-70
      await frame()
      const anchor=row('row-9'), bubble=anchor.querySelector('.bubble')
      const node=document.createTreeWalker(bubble,NodeFilter.SHOW_TEXT).nextNode()
      const sel=document.getSelection()
      sel.setBaseAndExtent(node,7,node,2)
      const text=sel.toString(), y=position(anchor), max=[]
      const check=async()=>{
        await frame()
        max.push(Math.abs(position(anchor)-y))
        if(row('row-9')!==anchor || sel.toString()!==text || !text || sel.anchorOffset!==7 || sel.focusOffset!==2)
          throw Error('Lost the selected history node')
      }
      const own=Array.from({length:10},(_,i)=>older('earlier-'+i,i+10))
      const first=await receive(read,own,'next')
      await check()
      const shifted=tail()
      // An inserted image acquires its natural size later, above the anchor.
      const img=document.createElement('img')
      img.style.display='block'
      row('earlier-3').querySelector('.bubble').prepend(img)
      await frame()
      img.src='data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="12" height="83"%3E%3C/svg%3E'
      await img.decode()
      await check()
      const updates=[...own.slice(0,2),{...older('server',9),previousId:'earlier-0'},
        item('earlier-4',4,'Исправлено',3),{id:'earlier-2',revision:2,position:12,deleted:true}]
      const second=await receive(lab.pager.request(),updates,'last')
      await check()
      const last=await receive(lab.pager.request(),own,'last')
      await check()
      const actual={before,first,second,last,head:position(anchor),anchor:y,shifted,worst:Math.max(...max),
        updated:row('earlier-4')?.textContent.includes('Исправлено'),
        replaced:!!row('server') && !row('earlier-0'),deleted:!row('earlier-2'),next:lab.pager.request(),
        unique:document.querySelectorAll('.item-user[data-turn="earlier-1"]').length,
        overflow:document.documentElement.scrollWidth-window.innerWidth}
      // New traffic while reading must not jump. At the bottom it must follow.
      lab.live(lab.turn('old-position','Ещё один ход'))
      await check()
      actual.worst=Math.max(...max)
      actual.reading=tail()
      sel.removeAllRanges()
      port.scrollTop=port.scrollHeight
      await frame()
      lab.live(lab.turn('bottom','Теперь вниз'))
      await frame()
      actual.tail=tail()
      return actual
    }""")
    assert result['first']=='Merge' and result['second']=='Merge' and result['last']=='Finish',result
    assert result['next'] is None and result['unique']==1 and result['overflow']<=0,result
    assert all(result[k] for k in ('updated','deleted','replaced')),result
    assert max(abs(result['before']),abs(result['tail']),result['worst'])<=1,result
    assert 0<result['anchor']<150 and min(result['reading'],result['shifted'])>400,result
    p.close()
    print(width,'prepend, late image, overlapping rows, manual anchor, selection and tail',result['worst'])


def wire(browser,url,width):
    p=page(browser,url,width,'guarded')
    outcome=p.evaluate("""async()=>{
      const {io}=lab
      lab.request()
      await lab.preview(null)
      const reads=()=>lab.calls.filter(c=>c[0]==='session_history_get' && c[1]==='A').length
      io.cancel('A')
      lab.select('B'); lab.select('A')
      lab.request()
      await lab.preview(null)
      const before=reads()
      lab.receive([...lab.base,...lab.turn('dropped','Устаревший ответ')])
      const after=reads()
      const held=!document.body.textContent.includes('Устаревший ответ')
      lab.reconnect()
      const old=lab.old('A',[...lab.base,...lab.turn('old','Прежнее соединение')],false,0)
      const valid=lab.receive([...lab.base,...lab.turn('good','Свежая история')])
      return [before,after,reads(),held,old,valid,lab.state().rows.map(r=>r[1]),lab.state().unread]
    }""")
    assert outcome==[1,2,3,True,False,True,['first','good'],['B']],outcome
    p.evaluate("""async()=>{
      lab.card('orphan','local','Секрет до отзыва')
      lab.pages()
      lab.oldPager=lab.pager
      lab.query=lab.pager.request()
      await lab.pager.receive(lab.query,{base:'anchor',rows:[{
        id:'early',position:0,revision:1,
        value:{role:'user',key:'u:early',turn:'early',text:'Ранняя запись',images:[]}
      }],next:'more'})
      lab.query=lab.pager.request()
      lab.request()
      await lab.preview(null)
      lab.select('B')
    }""")
    p.locator(FIELD).fill('Сохранить B')
    attach(p,'свой-B.png','picker')
    outcome=p.evaluate("""async()=>{
      const field=document.querySelector('#composer-input')
      field.focus();field.setSelectionRange(1,4,'backward')
      lab.revoke('A')
      const clean=lab.pagePoint==null
      const ignored=lab.receive([...lab.base,...lab.turn('late','Секрет после отзыва')])
      const late=await lab.oldPager.receive(lab.query,{base:'anchor',rows:[],next:null})
      lab.live([lab.ack('orphan','old')])
      const {text,files,focus,selected,calls}=lab.state()
      return {clean,ignored,late,selected,files,text,focus,history:!!lab.session('A'),
        stale:/Секрет|Ранняя запись/.test(document.body.textContent),
        saved:lab.stored.has('user:p:A:1'),cards:lab.delivery().items('A').length,
        submitted:calls.filter(c=>c[0]==='user_message').length}
    }""")
    assert outcome['focus'][0]=='composer-input' and outcome['focus'][-3:]==[1,4,'backward'],outcome
    assert outcome['text']=='Сохранить B' and len(outcome['files'])==1 and 'свой-B.png' in outcome['files'][0]
    assert outcome['selected']=='B' and outcome['clean'] and outcome['late']=='Drop',outcome
    assert not any(outcome[k] for k in ['ignored','history','stale','saved','cards','submitted']),outcome
    p.close()
    print(width,'one read per trace, A/B/A, replaced connection, withdrawal and other editor')


def demo(browser,url,width):
    from playwright.sync_api import expect
    p=page(browser,url,width,demo=True)
    p.goto(url+'?history=guarded')
    expect(p.locator('html')).to_have_attribute('data-booted','1')
    waiting=p.locator('.thread .item-user[data-state="checking"]')
    expect(waiting).to_have_count(1)
    ticket=waiting.element_handle()
    recovered=p.locator('.thread .item-user[data-turn="recovered"]')
    expect(recovered).to_have_count(1)
    assert recovered.evaluate('(node,card)=>node===card',ticket)
    expect(waiting).to_have_count(0)
    expect(p.locator('.thread .item-user').filter(has_text='Вы получили моё последнее сообщение?')).to_have_count(1)
    expect(p.locator('.thread').get_by_text('Да, вопрос пришёл один раз. Ответ восстановлен из истории.',exact=True)).to_have_count(1)
    editor=p.locator(FIELD)
    editor.fill('Черновик с файлом')
    attach(p,'моё.png','picker')
    editor.evaluate("e=>{e.focus();e.setSelectionRange(1,6,'backward')}")
    first=p.locator('.thread .item-user[data-turn="recent-0"]')
    y=first.evaluate("""async node=>{
      document.querySelector('.log').scrollTop=0
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      return node.getBoundingClientRect().top
    }""")
    expect(p.locator('.thread .item-user[data-turn="before-0"]')).to_have_count(1)
    expect(first).to_have_count(1)
    expect(p.locator('.thread .item-user')).to_have_count(11)
    assert abs(y-first.evaluate('node=>node.getBoundingClientRect().top'))<=1
    expect(editor).to_be_focused()
    expect(editor).to_have_value('Черновик с файлом')
    assert editor.evaluate('e=>[e.selectionStart,e.selectionEnd,e.selectionDirection]')==[1,6,'backward']
    expect(p.locator('.attach img')).to_have_count(1)
    assert p.evaluate('document.documentElement.scrollWidth<=window.innerWidth')
    p.close()
    print(width,'exported checking to history, same node, earlier page, focus, file and selection')


def early_read(browser,url,width):
    from playwright.sync_api import expect
    # Fire a real scroll while only the preview is visible. The delta arms
    # the earlier-page listener later, with no further scroll required.
    for mode in ('top','away','other','bottom'):
        p=page(browser,url,width,demo=True)
        p.goto(url+'?history=guarded')
        pending=p.locator('.thread .item-user[data-state="checking"]')
        expect(pending).to_have_count(1)
        port=p.locator('.log')
        rows=p.locator('.thread .item-user')
        earlier=p.locator('.thread .item-user[data-turn="before-0"]')
        first=p.locator('.thread .item-user[data-turn="recent-0"]')
        recovered=p.locator('.thread .item-user[data-turn="recovered"]')
        p.wait_for_function("document.querySelector('.log').scrollTop>64")
        if mode!='bottom':
            y=first.evaluate("""async node=>{
              const port=document.querySelector('.log')
              await new Promise(done=>{
                port.addEventListener('scroll',done,{once:true})
                port.scrollTop=0
              })
              await new Promise(done=>requestAnimationFrame(done))
              return node.getBoundingClientRect().top
            }""")
        if mode=='away':
            port.evaluate('node=>node.scrollTop=63')
        if mode=='other':
            p.locator('.session-item[data-thread-menu-id="theme"]').first.evaluate('node=>node.click()')
            editor=p.locator(FIELD)
            editor.fill('Не менять при завершении другой истории')
            editor.evaluate('e=>{e.focus();e.setSelectionRange(2,5)}')
            before=rows.all_text_contents()
            p.clock.run_for(2500)
            assert rows.all_text_contents()==before
            expect(earlier).to_have_count(0)
            expect(recovered).to_have_count(0)
            expect(editor).to_be_focused()
            expect(editor).to_have_value('Не менять при завершении другой истории')
            assert editor.evaluate('e=>[e.selectionStart,e.selectionEnd]')==[2,5]
        else:
            expect(pending).to_have_count(1)
            expect(recovered).to_have_count(1)
            # Advance beyond the simulated page response even on no-op paths.
            p.clock.run_for(800)
            if mode=='top':
                expect(rows).to_have_count(11)
                assert abs(y-first.evaluate('n=>n.getBoundingClientRect().top'))<=1
            else:
                expect(rows).to_have_count(9)
                expect(earlier).to_have_count(0)
                assert port.evaluate('e=>e.scrollTop>4')
            port.evaluate("e=>{e.scrollTop=0;e.dispatchEvent(new Event('scroll'));e.dispatchEvent(new Event('scroll'))}")
            p.clock.run_for(800)
            expect(earlier).to_have_count(1)
            expect(rows).to_have_count(11)
        p.close()
    print(width,'early top, moving away, switching threads, tail and repeated scroll OK')


def run(browser,url):
    widths=(1280,1024,390)
    counts=[compare_history(browser,url,width) for width in widths]
    assert counts==[38,38,38],counts
    print('114/114 history comparisons')
    historical(browser,url)
    negative_controls(browser,url)
    for width in widths:
        race(browser,url,width)
        wire(browser,url,width)
        viewport(browser,url,width)
        demo(browser,url,width)
        early_read(browser,url,width)


if __name__=='__main__':
    run_browser(build,run)
