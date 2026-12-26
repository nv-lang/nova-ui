import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {model} from '../../../client/model.mjs'

const task = model({
  id: {type: 'integer'}, revision: {type: 'integer'}, future: {}, secret: {skip: true},
  title: {wire: 'task_title', aliases: ['title'], nonblank: true, maxLength: 160},
  note: {nullable: true}, progress: {type: 'integer', min: 0, max: 100}
})
const create = task.pick(['title', 'note', 'progress'])
const patch = create.partial()
const cases = JSON.parse(readFileSync(new URL('../../kanban-donors/cases.json', import.meta.url), 'utf8'),
  (_, v) => v?.repeat && typeof v === 'object' ? v.value.repeat(v.repeat) + (v.suffix ?? '') : v)
for (const {name, input, expected} of cases) {
  for (const codec of [patch, patch.partial(), task.omit(['id','revision','future']).partial()]) {
    const result = codec.parse(JSON.stringify(input))
    const standard = await codec['~standard'].validate(input)
    assert.deepEqual(result, standard, name)
    assert.deepEqual(result.issues ? null : codec.encode(result.value), expected, name)
  }
}
assert.throws(() => task.pick(['secret']))
assert.throws(() => task.pick(['title', 'title']))
assert.throws(() => model({a: {aliases: ['b']}, b: {}}))
assert.deepEqual(patch.parse('{"title":"x","task_title":"x"}').issues[0].path, ['title'])
assert.deepEqual(patch.parse('{"title":"x","t\\u0069tle":"x"}').issues[0].path, ['title'])
assert.deepEqual(patch.decode({task_title: null}).issues[0].path, ['title'])
const old = Object.freeze({id: 42, note: 'before', progress: 10})
assert(patch.decode({progress: 101, note: null}, old).issues)
assert.equal(old.note, 'before')
for (const [update, note] of [[{}, 'before'], [{note: null}, null], [{note: ''}, '']]) {
  const {value} = patch.decode(update, old)
  assert.equal(value.note, note)
  assert.equal(value.id, 42)
}
const interval = model({start: {type:'integer'}, end: {type:'integer'}},
  [row => row.end < row.start && {message: 'interval'}])
assert.deepEqual(interval.partial().decode({end: 2}, {start: 3, end: 4}).issues[0].path, [])
assert.throws(() => interval.schema())
assert.throws(() => patch.schema())
assert.throws(() => patch.openapi())
assert.deepEqual(patch.openapi({strict:false}).components.schemas.Record, patch.schema({strict:false}))
assert.throws(() => model({n: {type: 'integer', min: 2, max: 1}}))
assert.deepEqual(patch.schema({strict:false}).required, [])
assert.equal(create.schema({strict:false}).properties.task_title['x-max-utf16'], 160)
assert.deepEqual(task.schema({strict:false,output:true}).required, ['id','revision','future','task_title','note','progress'])
assert.deepEqual(task.pick(['progress']).schema().properties.progress, {type:'integer', minimum:0, maximum:100})
console.log('PASS', cases.length, 'cases × 3 projections, aliases, atomic merge, paths and schema limits')
