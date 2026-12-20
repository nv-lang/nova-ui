// The only Canopus-specific boundary in the standalone indicator kit.
// Branch aggregation, labels, unread counts, DOM and CSS stay in the host.
import {loadDecision} from './alula/index.mjs'
import indicator from './indicator.mjs'

const decide = loadDecision(indicator)
const glyphs = new Set(['done','running','silent','permission','question','error'])
const merges = new Set(['done','ready','unmerged'])
export function indicatorStatus(glyph, merge, mailCount, unread){
  if (!glyphs.has(glyph) || (merge !== null && !merges.has(merge?.kind)) ||
      !Number.isSafeInteger(mailCount) || mailCount < 0 || typeof unread !== 'boolean')
    throw TypeError('Invalid Canopus indicator facts')
  const result = decide({glyph:glyph==='done'?'Done':'Other',
    merge:merge===null?'Absent':'Present',notice:mailCount>0||unread?'Present':'Absent'})
  switch(result.name){
    case 'Glyph': return glyph
    case 'Merge': return merge.kind
    case 'Unread': return 'unread'
    case 'Idle': return 'idle'
    default: throw TypeError('Unknown indicator choice')
  }
}
