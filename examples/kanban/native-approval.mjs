import {execFileSync} from 'node:child_process'
import {copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'

const files = ['tree.json', 'registry.md', 'journal.md']

/** One experimental Move proposal, backed by the pinned Nova-Alula worker. */
export function nativeSession(configDir, id, saved) {
  if (
    !((typeof id === 'string' && id.length > 0) || Number.isSafeInteger(id)) ||
    /[\r\n]/.test(String(id))
  ) throw new TypeError('Invalid native instance ID')

  const directory = resolve(configDir)
  const instance = String(id)
  const pins = Object.fromEntries(
    Array.from(readFileSync(join(directory, 'pins'), 'utf8')
      .matchAll(/^.*manifest (contract|artifact) (sha256:[a-f0-9]{64})\s*$/gm),
    ([, kind, value]) => [kind, value])
  )
  if (!pins.contract || !pins.artifact) throw new Error('Missing native Move pins')

  let current = {instance, step: 0, state: 'Ready', data: {pending: ''}, answer: null,
    nativeSnapshot: '', journal: []}
  if (saved !== undefined) {
    if (
      saved?.instance !== instance || !['Waiting','Ready','Applied','Expired'].includes(saved.state) ||
      !Number.isSafeInteger(saved.step) || saved.step < 1 ||
      typeof saved.nativeSnapshot !== 'string' || !saved.nativeSnapshot ||
      typeof saved.data?.pending !== 'string' ||
      !Array.isArray(saved.journal) || saved.journal.some(line => typeof line !== 'string')
    ) throw new TypeError('Invalid waiting Move snapshot')
    current = structuredClone(saved)
  }

  return {
    feed(name, input) {
      const drop = name === 'drop' && current.step === 0
      const resolving = current.state === 'Waiting' && (name === 'confirm' || name === 'cancel' || name === 'expiry')
      if (!drop && !resolving) throw new TypeError('Invalid Move signal or transition')
      if (drop && (typeof input !== 'string' || !input.length)) {
        throw new TypeError('Invalid Move drop payload')
      }

      const workspace = mkdtempSync(join(tmpdir(), 'nova-move-'))
      try {
        for (const file of files) copyFileSync(join(directory, file), join(workspace, file))
        const parameters = {
          ...pins, instance, request: '', answer: drop ? input : name,
          step: String(current.step), snapshot: current.nativeSnapshot,
          history: current.journal.join('\n')
        }
        for (const [file, value] of Object.entries(parameters)) {
          writeFileSync(join(workspace, file), value)
        }
        const output = execFileSync(join(directory, 'worker'), {
          cwd: workspace, encoding: 'utf8', timeout: 10_000
        })
        const [stepLine, nativeSnapshot, ...records] = output.split('\n')
        const step = Number(stepLine)
        const journal = records.filter(line => line.startsWith('J')).map(line => line.slice(1))
        const result = JSON.parse(nativeSnapshot)
        if (
          !Number.isSafeInteger(step) || step <= current.step || step !== result.step ||
          journal.length <= current.journal.length ||
          current.journal.some((line, index) => line !== journal[index])
        ) throw new Error('Invalid native Move step or journal')

        const state = result.state.state
        const data = result.state.data.fields
        const answer = result.final_text
        const expected = {
          drop: ['Waiting', input, ''],
          confirm: ['Applied', current.data.pending, current.data.pending],
          cancel: ['Ready', '', ''],
          expiry: ['Expired', '', 'expired']
        }[name]
        if (state !== expected[0] || data.pending !== expected[1] || answer !== expected[2]) {
          throw new Error(`Unexpected native Move result for ${name}`)
        }
        current = {instance, step, state, data, answer: state === 'Applied' || state === 'Expired' ? answer : null,
          nativeSnapshot, journal}
        return structuredClone(current)
      } finally {
        rmSync(workspace, {recursive: true, force: true})
      }
    },
    snapshot() {
      return structuredClone(current)
    }
  }
}
