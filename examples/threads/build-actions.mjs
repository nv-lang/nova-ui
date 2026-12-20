// Opt-in test bundle for the native Canopus sidebar. No host permissions are supplied.
import './build-canopus.mjs'
import {copyFileSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
const out=process.argv[3]
for(const path of ['canopus-actions.mjs','../../client/action-opening.js']){
  copyFileSync(new URL(path,import.meta.url),join(out,path.split('/').at(-1)))
}
const table=JSON.parse(readFileSync(new URL('./access/access.json',import.meta.url),'utf8'))
writeFileSync(join(out,'access.mjs'),'export default '+JSON.stringify(table)+'\n')
