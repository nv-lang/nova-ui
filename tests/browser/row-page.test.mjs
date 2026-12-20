import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mergeRowPage} from '../../client/index.js'

const row = (id, revision=1, position=3) => ({id,revision,position,value:{text:'same',files:[id]}})
const json = value => JSON.parse(JSON.stringify(value))

test('overlap, replay, order and edits are based on identity and revision', () => {
  const a=row('A'), b=row('B')
  const first=mergeRowPage(null,[b,a])
  assert.deepEqual(first.rows,[a,b])
  const changed={...row('B',2,1), value:{text:'edit',files:['B']}}
  const next=mergeRowPage(json(first),[a,changed,b])
  assert.deepEqual(next.rows,[changed,a])
  assert.deepEqual(mergeRowPage(next,[{...changed,value:{files:['B'],text:'edit'}},a]),next)
  a.value.files.push('late edit')
  changed.value.files.length=0
  assert.deepEqual(next.rows.map(r=>r.value.files),[['B'],['A']])
  next.rows[1].value.text='local'
  assert.deepEqual(first.rows,[row('A'),row('B')])
})

test('replacement chains, tombstones and old pages survive a JSON round trip', () => {
  const first=mergeRowPage(null,[row('old'),row('keep')])
  const page=[{...row('final'),previousId:'middle'},{...row('middle'),previousId:'old'}]
  const next=mergeRowPage(first,page)
  assert.deepEqual(next.rows,[row('final'),row('keep')])
  assert.deepEqual(mergeRowPage(first,page.reverse()).rows,next.rows)
  const tombstone={id:'final',revision:3,position:3,deleted:true}
  const saved=mergeRowPage(next,[{...tombstone,value:'must be purged'}])
  const late=mergeRowPage(json(saved),[row('old',10),row('middle'),row('final',2)])
  assert.deepEqual(late.rows,[tombstone,row('keep')])
  assert.deepEqual(mergeRowPage(late,[]),saved)
})

test('inconsistent revisions and broken identity proofs never replace a valid snapshot', () => {
  const first=mergeRowPage(null,[row('a')])
  for (const bad of [
    [null],[row('')],[row('b',-1)],[row('b',1,0.5)],[{...row('b'),deleted:1}],
    [{...row('b'),value:undefined}],[{...row('a'),value:['a']}],[row('a',1,2)],
    [{...row('a'),previousId:'a'}],[{...row('x'),previousId:''}],
    [{...row('b'),previousId:'a'},{...row('c'),previousId:'a'}],
    [{...row('b'),previousId:'a'},{...row('a'),previousId:'b'}]
  ]) assert.throws(()=>mergeRowPage(first,bad),TypeError)
  for (const aliases of [[['a','absent']],[['a','b',3]],[['a']],['ab']])
    assert.throws(()=>mergeRowPage({...first,aliases},[]),TypeError)
  assert.deepEqual(first,{rows:[row('a')],aliases:[]})
})
