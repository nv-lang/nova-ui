import './build-actions.mjs'
import {copyFileSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const out = process.argv[3]
copyFileSync(new URL('./placement-check.mjs',import.meta.url),join(out,'placement-check.mjs'))
copyFileSync(new URL('./layout-repair.mjs',import.meta.url),join(out,'layout-repair.mjs'))
for(const name of ['placement','repair']) {
  const tree = JSON.parse(readFileSync(new URL('./'+name+'/'+name+'.json',import.meta.url),'utf8'))
  writeFileSync(join(out,name+'.mjs'),'export default '+JSON.stringify(tree)+'\n')
}
