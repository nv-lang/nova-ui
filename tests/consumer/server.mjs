// Loopback-only server for one clean install. Serves the page, the consumer module and the two
// installed packages. Start it with `node --permission --allow-fs-read=<install> --allow-fs-read=<inputs> --allow-fs-read=<harness>`
// so that it cannot read package sources or another install.
import {readFileSync, realpathSync, statSync} from 'node:fs'
import {createRequire} from 'node:module'
import {createServer} from 'node:http'
import {join, relative, resolve, sep} from 'node:path'

const [install, inputs, harness] = process.argv.slice(2).map(p => resolve(p))
if (!install || !inputs || !harness) {
  console.error('usage: server.mjs <install> <inputs> <harness>')
  process.exit(2)
}
const require = createRequire(join(install, 'package.json'))
const read = path => readFileSync(path, 'utf8')
const json = value => JSON.stringify(value).replaceAll('<', '\\u003c')
const vendor = spec => '/vendor/' + relative(join(install, 'node_modules'), require.resolve(spec)).split(sep).join('/')

const importmap = () => json({imports: {
  'alula': vendor('alula'), 'alula/session': vendor('alula/session'), 'nova-ui-client': vendor('nova-ui-client')}})
const tree = name => JSON.parse(read(join(inputs, name)))
// Synthetic host data for the three rows of the Nova fragment.
const initial = {generation: 'acceptance', revision: 1, daemons: [
  {id: 'local', status: 'online', update_mode: 'hub-binary'},
  {id: 'build-1', name: 'Сборка', status: 'offline'},
  {id: 'edge', name: 'edge', status: 'checking'},
]}
const rows = read(join(inputs, 'fragment.html')).split('\n').filter(line => line.trim())
const assets = new Map([
  ['/', ['text/html', read(join(harness, 'app/page.html'))
    .replace('<!--rows-->', () => rows.join('\n'))
    .replace('<!--importmap-->', importmap)
    .replace('<!--policy-->', () => json(tree('disclosure.json')))
    .replace('<!--initial-->', () => json(initial))]],
  ['/app/app.mjs', ['text/javascript', read(join(harness, 'app/app.mjs'))]],
  // The composer page: the built textarea fragment and one compiled Alula tree, nothing else.
  ['/composer/', ['text/html', read(join(harness, 'app/composer.html'))
    .replace('<!--importmap-->', importmap)
    .replace('<!--composer-->', () => read(join(inputs, 'composer.html')).trim())
    .replace('<!--attempt-->', () => json(tree('attempt.json')))]],
  ['/app/composer.mjs', ['text/javascript', read(join(harness, 'app/composer.mjs'))]],
])
const packages = ['alula', 'nova-ui-client'].map(name => realpathSync(join(install, 'node_modules', name)) + sep)

function vendorFile(pathname) {
  if (pathname.includes('\0') || pathname.split('/').includes('..')) return null
  let file
  try { file = realpathSync(join(install, 'node_modules', pathname)) } catch { return null }
  if (!packages.some(dir => file.startsWith(dir))) return null
  try { return statSync(file).isFile() ? file : null } catch { return null }
}

const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') return res.writeHead(405).end()
  if (req.url === '/favicon.ico') return res.writeHead(204).end()
  const asset = assets.get(req.url)
  if (asset) {
    res.writeHead(200, {'Content-Type': asset[0] + '; charset=utf-8'})
    return res.end(asset[1])
  }
  const file = req.url.startsWith('/vendor/') ? vendorFile(req.url.slice('/vendor/'.length)) : null
  if (!file) return res.writeHead(404).end()
  res.writeHead(200, {'Content-Type': file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'})
  res.end(readFileSync(file))
})
server.listen(0, '127.0.0.1', () => console.log(JSON.stringify({
  url: 'http://127.0.0.1:' + server.address().port + '/',
})))
