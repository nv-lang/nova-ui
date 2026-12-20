import './build-actions.mjs'
import {copyFileSync} from 'node:fs'
import {join} from 'node:path'

const out = process.argv[3]
for (const file of ['diagram.js','diagram.css','message-blocks.js','message-blocks.css','stream-text.js'])
  copyFileSync(new URL('../../client/'+file,import.meta.url),join(out,file))
copyFileSync(new URL('./canopus-chat.mjs',import.meta.url),join(out,'canopus-chat.mjs'))
