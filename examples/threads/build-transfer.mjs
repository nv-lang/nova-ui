import './build-actions.mjs'
import {copyFileSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const out = process.argv[3]
copyFileSync(new URL('./placement-check.mjs',import.meta.url),join(out,'placement-check.mjs'))
const tree = JSON.parse(readFileSync(new URL('./placement/placement.json',import.meta.url),'utf8'))
writeFileSync(join(out,'placement.mjs'),'export default '+JSON.stringify(tree)+'\n')
