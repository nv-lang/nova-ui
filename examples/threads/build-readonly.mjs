import {mkdirSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs'
import {join} from 'node:path'

const [alula,out]=process.argv.slice(2)
if(!alula||!out) throw Error('Usage: node build-readonly.mjs ALULA_JS NEW_OUTPUT_DIRECTORY')
const files=['threads-readonly.mjs','threads-readonly.css','blocks.js','tree.js','keyed-list.js','browser.js']
mkdirSync(out)
mkdirSync(join(out,'alula'))
for(const file of files) copyFileSync(new URL('../../client/'+file,import.meta.url),join(out,file))
for(const name of ['index','machine','input','types','condition','shape']){
  const file=name+'.mjs'
  copyFileSync(join(alula,'src',file),join(out,'alula',file))
}
const policy=JSON.parse(readFileSync(new URL('../daemons/policy/disclosure.json',import.meta.url),'utf8'))
writeFileSync(join(out,'disclosure.mjs'),'export default '+JSON.stringify(policy)+'\n')
copyFileSync(new URL('readonly.html',import.meta.url),join(out,'readonly.html'))
