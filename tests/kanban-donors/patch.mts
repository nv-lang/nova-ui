import { model } from '../../client/model.mjs'
import { z } from 'zod'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'

type Task = { id: string; title: string; progress: number; note: string | null; revision: number }
type Edit = Partial<Pick<Task, 'title' | 'progress' | 'note'>>
const edit: Edit = { note: null }
// @ts-expect-error Revision is owned by the server.
const forbidden: Edit = { revision: 1 }
// @ts-expect-error A title cannot be cleared.
const clear: Edit = { title: null }
// @ts-expect-error Omission differs from explicit undefined.
const missing: Edit = { note: undefined }

const title = z.string().max(160).refine(s => s.trim() !== '')
const patch = z.strictObject({
  task_title: title.optional(), title: title.optional(),
  note: z.string().nullable().optional(), progress: z.int().min(0).max(100).optional()
}).refine(p => !(p.title !== undefined && p.task_title !== undefined))
  .transform(({title, ...p}) => title === undefined ? p : {...p, task_title: title})

async function standard<T>(schema: StandardSchemaV1<unknown, T>, input: unknown) {
  const result = await schema['~standard'].validate(input)
  if (!result.issues) return result.value
  assert.ok(result.issues.length)
  if (JSON.stringify(input) === '{"progress":101}') assert.deepEqual(result.issues[0].path, ['progress'])
  return null
}

const ui = model({
  title: {wire: 'task_title', aliases: ['title'], nonblank: true, maxLength: 160},
  note: {nullable: true}, progress: {type: 'integer', min: 0, max: 100}
}).partial()

for (const line of readFileSync(0, 'utf8').trimEnd().split('\n')) {
  const input: unknown = JSON.parse(line)
  const parsed = patch.safeParse(input)
  const value = parsed.success ? parsed.data : null
  const adapted = await standard(patch, input)
  assert.deepEqual(adapted, value)
  const row = await standard(ui, input)
  assert.deepEqual(row === null ? null : ui.encode(row), value)
  console.log(JSON.stringify(value))
}
