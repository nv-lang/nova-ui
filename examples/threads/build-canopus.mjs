// Separate opt-in build. Does not change the read-only distribution.
import './build-readonly.mjs'
import {copyFileSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const out=process.argv[3]
for(const path of ['canopus-list.mjs','canopus-indicator.mjs','../../client/native-rows.js','../../client/native-forest.js']){
  copyFileSync(new URL(path,import.meta.url),join(out,path.split('/').at(-1)))
}
for(const name of ['indicator','priority']){
  const table=JSON.parse(readFileSync(new URL('./'+name+'/'+name+'.json',import.meta.url),'utf8'))
  writeFileSync(join(out,name+'.mjs'),'export default '+JSON.stringify(table)+'\n')
}
