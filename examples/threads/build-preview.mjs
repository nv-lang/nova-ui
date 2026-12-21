// Build a self-contained ESM distribution. The output must be a new directory.
import './build-transfer.mjs'
import './build-chat.mjs'
import {copyFileSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {createHash} from 'node:crypto'

const [alula,out] = process.argv.slice(2)
const entry = 'canopus-preview.mjs'
copyFileSync(new URL('./'+entry,import.meta.url),join(out,entry))
for (const name of ['session.mjs','contract.mjs'])
  copyFileSync(join(alula,'src',name),join(out,'alula',name))
for (const name of ['composer.js','attachments.js','drafts.js','attachment-previews.js','choice-form.js','draft-form.js','field.js','combobox.js','dialog.js','reading-position.js','row-page.js'])
  copyFileSync(new URL('../../client/'+name,import.meta.url),join(out,name))
for (const name of ['editor.mjs','canopus-composer.mjs','card-store.mjs','outbox.mjs','card-mailbox.mjs'])
  copyFileSync(new URL('./composer/'+name,import.meta.url),join(out,name))
for (const name of ['route','receipt','attempt','card']) {
  const source = new URL('./composer/'+name+'/'+name+'.json',import.meta.url)
  const tree = JSON.parse(readFileSync(source,'utf8'))
  const moduleName = name==='card' ? 'delivery-card' : name
  writeFileSync(join(out,moduleName+'.mjs'),'export default '+JSON.stringify(tree)+'\n')
}
for (const name of ['first','selection','interface','canopus-first'])
  copyFileSync(new URL('./create/'+name+'.mjs',import.meta.url),join(out,name+'.mjs'))
for (const name of ['admission','request','effect','workspace']) {
  const folder = name === 'workspace' ? name : 'policy'
  const source = new URL('./create/'+folder+'/'+name+'.json',import.meta.url)
  const tree = JSON.parse(readFileSync(source,'utf8'))
  writeFileSync(join(out,name+'.mjs'),'export default '+JSON.stringify(tree)+'\n')
}
for (const name of ['source-policy','source-proof','source-registry','source-switch','canopus-source'])
  copyFileSync(new URL('./source/'+name+'.mjs',import.meta.url),join(out,name+'.mjs'))
for (const name of ['context','route','attempt']) {
  const folder = name === 'context' ? name : 'policy'
  const source = new URL('./source/'+folder+'/'+name+'.json',import.meta.url)
  const tree = JSON.parse(readFileSync(source,'utf8'))
  writeFileSync(join(out,'source-'+name+'.mjs'),'export default '+JSON.stringify(tree)+'\n')
}
for (const name of ['canopus-queue','page-queue','queue-records','queue-policy','queue-journal'])
  copyFileSync(new URL('./queue/'+name+'.mjs',import.meta.url),join(out,name+'.mjs'))
for (const name of ['gate','choose','restore','item']) {
  const tree = JSON.parse(readFileSync(new URL('./queue/policy/'+name+'.json',import.meta.url),'utf8'))
  writeFileSync(join(out,'queue-'+name+'.mjs'),'export default '+JSON.stringify(tree)+'\n')
}
for (const name of ['contracts','loading','evidence','cards','pages'])
  copyFileSync(new URL('./history/'+name+'.mjs',import.meta.url),join(out,'history-'+name+'.mjs'))
copyFileSync(new URL('./history/canopus-history.mjs',import.meta.url),join(out,'canopus-history.mjs'))
for (const name of ['projection','opening','response']) {
  const folder = name==='projection'?name:'policy'
  const tree = JSON.parse(readFileSync(new URL('./history/'+folder+'/'+name+'.json',import.meta.url),'utf8'))
  writeFileSync(join(out,'history-'+name+'.mjs'),'export default '+JSON.stringify(tree)+'\n')
}
for (const name of ['canopus-search','search-controller'])
  copyFileSync(new URL('./search/'+name+'.mjs',import.meta.url),join(out,name+'.mjs'))
for (const name of ['choice','page']) {
  const tree = JSON.parse(readFileSync(new URL('./search/policy/'+name+'.json',import.meta.url),'utf8'))
  writeFileSync(join(out,'search-'+name+'.mjs'),'export default '+JSON.stringify(tree)+'\n')
}
for (const name of ['contracts','reader','project','environment'])
  copyFileSync(new URL('./workspace/'+name+'.mjs',import.meta.url),join(out,'workspace-'+name+'.mjs'))
copyFileSync(new URL('./workspace/canopus-workspace.mjs',import.meta.url),join(out,'canopus-workspace.mjs'))
for (const [folder,name] of [['policy','read'],['permit','permit'],['setup','setup'],['route','route']]) {
  const tree = JSON.parse(readFileSync(new URL('./workspace/'+folder+'/'+name+'.json',import.meta.url),'utf8'))
  writeFileSync(join(out,'workspace-'+name+'.mjs'),'export default '+JSON.stringify(tree)+'\n')
}
mkdirSync(join(out,'turn'))
copyFileSync(new URL('./turn/turn.css',import.meta.url),join(out,'turn','turn.css'))
for (const name of ['contracts','command','records','ledger','dispatch','events','fifo','controller','controls','canopus-turn'])
  copyFileSync(new URL('./turn/'+name+'.mjs',import.meta.url),join(out,'turn',name+'.mjs'))
for (const name of ['permit','evidence','attempt']) {
  const tree = JSON.parse(readFileSync(new URL('./turn/policy/'+name+'.json',import.meta.url),'utf8'))
  writeFileSync(join(out,'turn',name+'.mjs'),'export default '+JSON.stringify(tree)+'\n')
}
mkdirSync(join(out,'task'))
for (const name of ['contracts','controller','journal','command','controls','service','finish','finish-ui','stages','canopus-task'])
  copyFileSync(new URL('./task/'+name+'.mjs',import.meta.url),join(out,'task',name+'.mjs'))
for (const name of ['permit','attempt','evidence','choice','question','route','watch']) {
  const tree = JSON.parse(readFileSync(new URL('./task/policy/'+name+'.json',import.meta.url),'utf8'))
  writeFileSync(join(out,'task',name+'.mjs'),'export default '+JSON.stringify(tree)+'\n')
}
copyFileSync(new URL('./workspace/storage/journal.mjs',import.meta.url),join(out,'task','storage.mjs'))
mkdirSync(join(out,'rail'))
for (const name of ['contracts','reader','reports','slots','turns','canopus-rail'])
  copyFileSync(new URL('./rail/'+name+'.mjs',import.meta.url),join(out,'rail',name+'.mjs'))
for (const name of ['reply','read','turn']) {
  const tree = JSON.parse(readFileSync(new URL('./rail/policy/'+name+'.json',import.meta.url),'utf8'))
  writeFileSync(join(out,'rail',name+'.mjs'),'export default '+JSON.stringify(tree)+'\n')
}
for (const name of ['panel-policy','panel-form','canopus-panel'])
  copyFileSync(new URL('./panels/'+name+'.mjs',import.meta.url),join(out,name+'.mjs'))
const panel = new URL('./panels/policy/route.json',import.meta.url)
writeFileSync(join(out,'panel-route.mjs'),'export default '+JSON.stringify(JSON.parse(readFileSync(panel,'utf8')))+'\n')
for (const name of ['answer-policy','answer-proof','answer-forms','canopus-answer'])
  copyFileSync(new URL('./ask/'+name+'.mjs',import.meta.url),join(out,name+'.mjs'))
for (const name of ['route','grant','attempt']) {
  const source = new URL('./ask/policy/'+name+'.json',import.meta.url)
  const tree = JSON.parse(readFileSync(source,'utf8'))
  writeFileSync(join(out,'answer-'+name+'.mjs'),'export default '+JSON.stringify(tree)+'\n')
}
for (const name of ['daemon-rows','daemon-policy','daemon-example'])
  copyFileSync(new URL('../daemons/native/'+name+'.mjs',import.meta.url),join(out,name+'.mjs'))
for (const name of ['controls','permit']) {
  const source = new URL('../daemons/'+name+'/'+name+'.json',import.meta.url)
  const tree = JSON.parse(readFileSync(source,'utf8'))
  writeFileSync(join(out,'daemon-'+name+'.mjs'),'export default '+JSON.stringify(tree)+'\n')
}
await import(pathToFileURL(join(out,'daemon-example.mjs')))
const {loadDecision} = await import(pathToFileURL(join(out,'alula/index.mjs')))
const {default:table} = await import(pathToFileURL(join(out,'placement.mjs')))
if (typeof loadDecision(table).explain !== 'function') throw Error('Expected Alula.js with decision explanations')
await import(pathToFileURL(join(out,entry)))
await import(pathToFileURL(join(out,'card-mailbox.mjs')))
await import(pathToFileURL(join(out,'queue-journal.mjs')))

function revision(dir,env) {
  let value = process.env[env]
  if (!value) {
    try {
      value = execFileSync('git',['-C',dir,'rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()
    } catch { return null }
  }
  if (!/^[a-f0-9]{40}$/.test(value)) throw Error('Expected a Git commit in '+env)
  return value
}
const files = {}
function visit(rel) {
  for (const file of readdirSync(join(out,rel),{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)) {
    const name = rel + file.name
    if (file.isDirectory()) visit(name+'/')
    else if (file.isFile()) {
      const path = join(out,name)
      let data = readFileSync(path)
      // A Windows working copy can contain CRLF even when the archive is LF.
      if (/\.(?:m?js|css|html)$/.test(name) && data.includes(13)) {
        const lf = Buffer.from(data.toString('utf8').replaceAll('\r\n','\n'))
        if (!lf.equals(data)) writeFileSync(path,lf)
        data = lf
      }
      files[name] = {bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}
    } else throw Error('Unexpected asset: '+name)
  }
}
visit('')
const manifest = {version:1,entry,styles:['message-blocks.css','diagram.css'],
  canopus:'bcc6b5fb7d19e664dbca670511ee9d4637c4f62b',
  novaUI:revision(fileURLToPath(new URL('../../',import.meta.url)),'NOVA_UI_COMMIT'),
  alulaJS:revision(alula,'ALULA_JS_COMMIT'),files}
writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n')
console.log('Canopus preview:',Object.keys(files).length,'assets')
