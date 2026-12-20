// Loopback-only server for one clean install of nova-ui-client and alula. The closed HTTP set is
// the page, host.mjs and the installed files reached from the public exports and their relative
// imports. Start with `node --permission --allow-fs-read=...` for the install, the harness, the
// fragment and the tree, so that neither the package sources nor another install are readable.
// usage: server.mjs <install> <fragment.html> <tree.json> <harness dir>
import {readFileSync, realpathSync} from 'node:fs'
import {createRequire} from 'node:module'
import {createServer} from 'node:http'
import {dirname, join, relative, resolve, sep} from 'node:path'

const [install, fragment, tree, harness] = process.argv.slice(2).map(p => realpathSync(resolve(p)))
if (!install || !fragment || !tree || !harness) {
  console.error('usage: server.mjs <install> <fragment.html> <tree.json> <harness dir>')
  process.exit(2)
}
const require = createRequire(join(install, 'package.json'))
const inside = (dir, file) => file.startsWith(dir + sep)
const json = value => JSON.stringify(value).replaceAll('<', '\\u003c')
const text = path => readFileSync(path, 'utf8')

// Only these public exports are entries; everything else is found by following relative imports.
const entries = ['nova-ui-client', 'alula', 'alula/contract']
const files = new Map() // absolute file -> URL path
const imports = /(?:^|[;\s])(?:import|export)\s+(?:[^'"`;]*?\sfrom\s+)?['"]([^'"]+)['"]/g
function admit(file) {
  if (files.has(file)) return
  const cut = file.indexOf(sep + 'node_modules' + sep)
  const base = file.slice(0, cut) + sep + 'node_modules' + sep
  if (cut < 0 || !inside(install, file) || realpathSync(base) + sep !== base)
    throw Error('Module outside the install: ' + file)
  files.set(file, '/vendor/' + relative(join(install, 'node_modules'), file).split(sep).join('/'))
  for (const match of text(file).matchAll(imports)) {
    const spec = match[1]
    if (!spec.startsWith('.')) throw Error('Unexpected bare import ' + spec + ' in ' + file)
    const next = realpathSync(resolve(dirname(file), spec))
    if (!next.startsWith(base)) throw Error('Import leaves its package: ' + spec)
    admit(next)
  }
}
for (const spec of entries) admit(realpathSync(require.resolve(spec)))
if ([...files.keys()].filter(f => f.endsWith(sep + 'alula' + sep + 'src' + sep + 'contract.mjs')).length !== 1)
  throw Error('alula/contract was not resolved inside the install')

const vendor = file => files.get(file)
const assets = new Map([
  ['/', ['text/html', text(join(harness, 'page.html'))
    .replace('<!--fragment-->', () => text(fragment).trim())
    .replace('<!--tree-->', () => json(JSON.parse(text(tree))))
    .replace('<!--importmap-->', () => json({imports: Object.fromEntries(entries.map(spec => [spec,
      vendor(realpathSync(require.resolve(spec)))]))}))]],
  ['/host.mjs', ['text/javascript', text(join(harness, 'host.mjs'))]],
])

const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') return res.writeHead(405).end()
  const path = req.url
  console.log(JSON.stringify({served: path})) // the driver compares every line with the announced set
  const asset = assets.get(path)
  if (asset) {
    res.writeHead(200, {'Content-Type': asset[0] + '; charset=utf-8'})
    return res.end(asset[1])
  }
  if (path === '/favicon.ico') return res.writeHead(204).end()
  // A file is served only when the module walk admitted it; no path is joined from the URL.
  const file = [...files].find(([, url]) => url === path)
  if (!file) return res.writeHead(404).end()
  res.writeHead(200, {'Content-Type': 'text/javascript; charset=utf-8'})
  res.end(text(file[0]))
})
server.listen(0, '127.0.0.1', () => console.log(JSON.stringify({
  url: 'http://127.0.0.1:' + server.address().port + '/',
  allowed: [...assets.keys(), ...files.values()].sort(),
  install,
})))
