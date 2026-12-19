// Loopback-only fixture for the Canopus daemon list. No connection to a daemon.
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

const read = path => readFileSync(new URL(path,import.meta.url),'utf8')
const embed = path => JSON.stringify(JSON.parse(read(path))).replaceAll('<','\\u003c')
const generation = randomUUID()
const rows = read('ssr/fragment.html')
const initial = JSON.parse(read('fixture.json'))
const page = empty => read('index.html')
  .replace('<!--rows-->', () => empty ? '' : rows)
  .replace('<!--sample-->', () => rows.split('\n')[0])
  .replace('<!--snapshot-->', () => JSON.stringify({generation,revision:1,
    daemons:empty ? [] : initial.daemons}).replaceAll('<','\\u003c'))
  .replace('<!--tree-->', () => embed('policy/disclosure.json'))
const assets = new Map([
  ['/preview/daemons',['text/html',page(false)]],
  ['/preview/daemons?empty',['text/html',page(true)]],
  ['/screen.mjs',['text/javascript',read('screen.mjs')]],
  ['/ui/browser.js',['text/javascript',read('../../client/browser.js')]],
  ['/ui/keyed-list.js',['text/javascript',read('../../client/keyed-list.js')]]
])
for (const mod of ['index','input','machine','condition','types','shape']) {
  assets.set('/alula/'+mod+'.mjs',['text/javascript',
    readFileSync(join(process.env.ALULA_JS,'src',mod+'.mjs'),'utf8')])
}
const snapshot = JSON.parse(read('fixture.json'))
const server = createServer((req,res) => {
  if (req.method !== 'GET') return res.writeHead(405).end()
  if (req.url === '/preview/daemons/snapshot') {
    const [local, build, edge] = snapshot.daemons
    build.status = build.status === 'offline' ? 'online' : 'offline'
    snapshot.revision++
    const daemons = snapshot.revision % 2 ? [local,build,edge] : [edge,local,build]
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'})
    return res.end(JSON.stringify({generation,revision:snapshot.revision,daemons}))
  }
  const asset = assets.get(req.url)
  if (!asset) return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':asset[0]+'; charset=utf-8','Cache-Control':'no-store'})
  res.end(asset[1])
})
server.listen(Number(process.env.PORT ?? 0),'127.0.0.1',() =>
  console.log('http://127.0.0.1:'+server.address().port+'/preview/daemons'))
