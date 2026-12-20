// CLI checks of the controls consumer stand, started by an explicit command:
//   node --test tests/controls-consumer/check-cli.mjs
// They need bash, git, two repositories holding full commits, and Chromium with Playwright, so they are
// not named for the automatic discovery of node --test: not on Windows and not from an archive without .git.
// Environment of the full acceptance: NOVA_UI_REPO, NOVA_UI_REF, ALULA_REPO, ALULA_REF, PYTHON (README.md).
// A check that needs them says so when it skips. A given wrong repository, commit or interpreter fails.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const run = fileURLToPath(new URL('./run.sh', import.meta.url))
const env = {
  NOVA_UI_REPO: process.env.NOVA_UI_REPO, NOVA_UI_REF: process.env.NOVA_UI_REF,
  ALULA_REPO: process.env.ALULA_REPO, ALULA_REF: process.env.ALULA_REF, PYTHON: process.env.PYTHON,
}
const NAMES = Object.keys(env)
// Options of a check: a skip naming what is missing, or none.
const needs = names => {
  const missing = names.filter(name => !env[name])
  return {...(process.platform === 'win32' ? {skip: 'needs bash and git'} : {}),
    ...(missing.length ? {skip: `needs ${missing.join(', ')}`} : {})}
}
const NONE = Object.fromEntries(NAMES.map(name => [name, undefined]))
const SHA = '0123456789abcdef0123456789abcdef01234567'

// run.sh is started without a shell and with a timeout; its arguments may contain spaces.
function start(args, environment = {}) {
  const result = spawnSync('bash', [run, ...args], {
    encoding: 'utf8', timeout: 600000, maxBuffer: 16 * 1024 * 1024, env: {...process.env, ...NONE, ...environment},
  })
  assert.ifError(result.error)
  return result
}

// One directory of this check, removed by t.after even after a failure. run.sh receives a child that
// does not exist yet and creates it itself.
function owned(t) {
  const dir = mkdtempSync(join(tmpdir(), 'controls consumer cli '))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}

function refused(result, message) {
  assert.equal(result.status, 2, `status ${result.status}, stdout ${result.stdout}, stderr ${result.stderr}`)
  assert.ok(result.stderr.includes(message), `stderr: ${result.stderr}`)
  assert.equal(result.stdout, '')
}

test('run.sh requires all six arguments', () => {
  for (const args of [[], ['--nova-ui', '/x'],
    ['--nova-ui', '/x', '--nova-ui-ref', SHA, '--alula-js', '/x', '--alula-ref', SHA, '--python', '/x'], ['--unknown']]) {
    const result = start(args)
    assert.equal(result.status, 2, args.join(' '))
    assert.match(result.stderr, /^run\.sh: /m)
  }
})

test('run.sh refuses an existing scratch directory', {skip: process.platform === 'win32' && 'needs bash and git'}, t => {
  refused(start(['--nova-ui', '/not a repo', '--nova-ui-ref', SHA, '--alula-js', '/not a repo', '--alula-ref', SHA,
    '--python', '/not an interpreter', '--scratch', owned(t)]), 'already exists')
})

test('run.sh refuses an abbreviated commit', {skip: process.platform === 'win32' && 'needs bash and git'}, t => {
  const fresh = join(owned(t), 'not created')
  refused(start(['--nova-ui', '/not a repo', '--nova-ui-ref', '69abd2c', '--alula-js', '/not a repo', '--alula-ref', SHA,
    '--python', '/x', '--scratch', fresh]), 'not a git repository with commit 69abd2c')
  assert.equal(existsSync(fresh), false)
})

test('a given nova-ui repository without the commit is a failure', needs(['NOVA_UI_REPO']), t => {
  refused(start(['--nova-ui', env.NOVA_UI_REPO, '--nova-ui-ref', SHA, '--alula-js', '/not a repo', '--alula-ref', SHA,
    '--python', '/x', '--scratch', join(owned(t), 'not created')]), `is not a git repository with commit ${SHA}`)
})

test('a given alula-js repository without the commit is a failure', needs(['NOVA_UI_REPO', 'NOVA_UI_REF', 'ALULA_REPO']), t => {
  refused(start(['--nova-ui', env.NOVA_UI_REPO, '--nova-ui-ref', env.NOVA_UI_REF, '--alula-js', env.ALULA_REPO,
    '--alula-ref', SHA, '--python', '/x', '--scratch', join(owned(t), 'not created')]),
    `is not a git repository with commit ${SHA}`)
})

test('a given interpreter without Playwright is a failure, not a skip', needs(['NOVA_UI_REPO', 'NOVA_UI_REF', 'ALULA_REPO', 'ALULA_REF']), t => {
  const fresh = join(owned(t), 'not created')
  const result = start(['--nova-ui', env.NOVA_UI_REPO, '--nova-ui-ref', env.NOVA_UI_REF, '--alula-js', env.ALULA_REPO,
    '--alula-ref', env.ALULA_REF, '--python', '/not an interpreter', '--scratch', fresh])
  assert.equal(result.status, 2, `stdout ${result.stdout}, stderr ${result.stderr}`)
  assert.match(result.stderr, /run\.sh: .* is not an executable interpreter/)
  assert.equal(existsSync(fresh), false)
})

test('controls consumer: two offline installs, Chromium on both, four mutations refused', needs(NAMES), t => {
  const scratch = join(owned(t), 'fresh run')
  const result = start(['--nova-ui', env.NOVA_UI_REPO, '--nova-ui-ref', env.NOVA_UI_REF, '--alula-js', env.ALULA_REPO,
    '--alula-ref', env.ALULA_REF, '--python', env.PYTHON, '--scratch', scratch])
  assert.equal(result.status, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`)
  assert.equal(result.stderr, '')
  const last = result.stdout.trimEnd().split('\n').at(-1)
  assert.equal(last, `OK controls consumer: alula=${env.ALULA_REF} nova-ui=${env.NOVA_UI_REF} scratch=${scratch}`)
  const mutations = result.stdout.split('\n').filter(line => /^\[(double-enter|reapply|disabled|contract)\] refused as expected:/.test(line))
  assert.equal(mutations.length, 4, result.stdout)
  assert.match(result.stdout, /\[grew\] refused as expected: \+1 and -1 on unlisted counters/, 'the comparison of the counters was not put to test')
  const report = JSON.parse(readFileSync(join(scratch, 'report', 'report.json'), 'utf8'))
  assert.deepEqual(Object.keys(report).sort(), ['a', 'b'])
  assert.deepEqual(report.a.counters, report.b.counters, 'the two installs behaved the same')
  assert.deepEqual(report.a.counters.chooses, ['Ада', 'Ада', 'Глеб', 'Кира'])
  assert.deepEqual(report.a.barrier.outside.startsWith('stopped'), true)
  assert.deepEqual(Object.values(report.a.barrier.private), [404, 404, 404, 404])
  assert.deepEqual(readdirSync(join(scratch, 'report')).sort(), ['a.png', 'b.png', 'report.json'])
  assert.deepEqual(readdirSync(scratch).filter(name => name.startsWith('install ')), ['install a', 'install b'])
})
