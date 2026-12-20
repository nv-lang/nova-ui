// Standalone status adapter, no dependency on the rest of the Canopus preview.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

const [alula, out] = process.argv.slice(2)
if (!alula || !out) throw Error('Usage: node build-indicator.mjs ALULA_JS NEW_DIRECTORY')
const ui = fileURLToPath(new URL('../../',import.meta.url))
const parent = 'examples/threads/'
const entry = 'canopus-indicator.mjs'
const digest = data => createHash('sha256').update(data).digest('hex')
const lf = text => text.replaceAll('\r\n','\n')
function repository(root, key) {
  const git = (...args) => execFileSync('git',['-C',root,...args],{encoding:'utf8'})
  const sha = process.env[key] || git('rev-parse','HEAD').trim()
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('Expected exact source revision for '+key)
  // A source checkout must match the pinned commit for every copied module.
  // For extracted archives the caller provides the revision explicitly.
  const checkout = !process.env[key]
  const read = path => {
    const data = lf(readFileSync(join(root,path),'utf8'))
    if (checkout && data !== lf(git('show',sha+':'+path))) throw Error('Modified source '+path)
    return data
  }
  return {sha,read}
}
const source = repository(ui,'NOVA_UI_COMMIT')
const engine = repository(resolve(alula),'ALULA_JS_COMMIT')
const table = JSON.parse(source.read(parent+'indicator/indicator.json'))
if (table.machine !== 'Indicator' || table.revision !== 1 || table.alula_version !== '0.34')
  throw Error('Unexpected indicator table version')

const files = {}
mkdirSync(out)
mkdirSync(join(out,'alula'))
function write(name, text) {
  writeFileSync(join(out,name),text,{flag:'wx'})
  files[name] = {bytes:Buffer.byteLength(text),sha256:digest(text)}
}
write(entry,source.read(parent+entry))
write('indicator.mjs','export default '+JSON.stringify(table)+'\n')
for (const name of ['index','machine','input','shape','condition','types'])
  write('alula/'+name+'.mjs',engine.read('src/'+name+'.mjs'))

// Check the shipped graph using the same entry and relative imports as the browser.
const {indicatorStatus} = await import(pathToFileURL(join(out,entry)))
for (const [glyph,merge,mail,unread,expected] of [
  ['running',{kind:'ready'},1,true,'running'], ['done',{kind:'ready'},1,true,'ready'],
  ['done',null,0,true,'unread'], ['done',null,0,false,'idle']
]) if (indicatorStatus(glyph,merge,mail,unread)!==expected) throw Error('Unexpected indicator result')
const manifest = {version:1,entry,canopus:'bcc6b5fb7d19e664dbca670511ee9d4637c4f62b',
  novaUI:source.sha,alulaJS:engine.sha,table:{machine:table.machine,revision:table.revision,
    alulaVersion:table.alula_version,sha256:digest(JSON.stringify(table))},files}
writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'})
console.log('Indicator v1:',Object.keys(files).length,'ES modules,',
  Object.values(files).reduce((n,file)=>n+file.bytes,0),'bytes')
