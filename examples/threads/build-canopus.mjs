// Separate opt-in build. Does not change the read-only distribution.
import './build-readonly.mjs'
import {copyFileSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const out=process.argv[3]
for(const path of ['canopus-list.mjs','../../client/native-rows.js']){
  copyFileSync(new URL(path,import.meta.url),join(out,path.split('/').at(-1)))
}
const table=JSON.parse(readFileSync(new URL('./indicator/indicator.json',import.meta.url),'utf8'))
writeFileSync(join(out,'indicator.mjs'),'export default '+JSON.stringify(table)+'\n')
