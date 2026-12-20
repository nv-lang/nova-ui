import {createStore} from './store.mjs'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

const read=p=>readFileSync(new URL(p,import.meta.url),'utf8')
const generation=randomUUID()
const initial={generation,revision:1,threads:[
  ['workspace',null,'Canopus','active'],['sidebar','workspace','Панель потоков','running'],
  ['keyboard','sidebar','Клавиатура','idle'],['chat','workspace','Чат','idle'],['ui',null,'NovaUI','active']
].map(([id,parentId,title,status])=>({id,parentId,title,status}))}
const store=createStore(initial)
const rows=read('ssr/fragment.html')
const page=empty=>read('index.html').replace('<!--rows-->',()=>empty?'':rows)
  .replace('<!--initial-->',JSON.stringify(empty?{...initial,revision:0,threads:[]}:initial))
  .replace('<!--policy-->',()=>read('../daemons/policy/disclosure.json'))
const js=new Map([['/recovery.mjs',read('recovery.mjs')],['/screen.mjs',read('screen.mjs')]])
for(const file of ['browser','keyed-list','tree','blocks']) js.set('/ui/'+file+'.js',read('../../client/'+file+'.js'))
for(const mod of ['index','input','machine','condition','types','shape'])
  js.set('/alula/'+mod+'.mjs',readFileSync(join(process.env.ALULA_JS,'src',mod+'.mjs'),'utf8'))

createServer(async(req,res)=>{
  function send(code,body,type='application/json'){
    res.writeHead(code,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'})
    res.end(type==='application/json'?JSON.stringify(body):body)
  }
  if(req.method==='GET'){
    if(req.url==='/preview/threads'||req.url==='/') return send(200,page(false),'text/html')
    if(req.url==='/preview/threads?empty') return send(200,page(true),'text/html')
    if(js.has(req.url)) return send(200,js.get(req.url),'text/javascript')
    if(req.url==='/snapshot') return send(200,store.snapshot())
    if(/^\/receipt\/[\w-]{1,128}$/.test(req.url)){
      if(req.headers['x-generation'] && req.headers['x-generation']!==generation) return send(409,{snapshot:store.snapshot()})
      const receipt=store.lookup(req.url.slice(9))
      return receipt?send(receipt.code,receipt.body):send(404,{})
    }
  }
  if(req.method==='POST'&&req.url==='/move'){
    if(req.headers['x-generation']!==generation) return send(409,{snapshot:store.snapshot()})
    try {
      let raw=''
      req.setEncoding('utf8')
      for await(const chunk of req){
        raw+=chunk
        if(raw.length>4096) return send(413,{})
      }
      const result=store.move(JSON.parse(raw))
      return send(result.code,result.body)
    } catch {return send(400,{})}
  }
  send(404,{})
}).listen(Number(process.env.PORT||0),'127.0.0.1',function(){
  console.log('http://127.0.0.1:'+this.address().port+'/preview/threads')
})
