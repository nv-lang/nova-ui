// Run separately from the dependency-free Node suite. The test is executed
// outside the checkout, against the package's public entry point.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const cli = 'node_modules/npm/bin/npm-cli.js'
const bin = dirname(process.execPath)
const underNpm = process.argv[2] ? resolve(process.argv[2]) :
  [join(bin, cli), join(bin, '../lib', cli), join(bin, '../share', cli)].find(f => existsSync(f))
assert.ok(underNpm && existsSync(underNpm), 'Expected npm-cli.js beside Node or its explicit path')
const scratch = mkdtempSync(join(tmpdir(), 'composer-reentry-'))
try {
  const tarballs = join(scratch, 'tarballs'), install = join(scratch, 'install with space'), external = join(install, 'external')
  for (const dir of [tarballs, install, external]) mkdirSync(dir)
  const offline = ['--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--no-progress', '--loglevel=error']
  const env = {...process.env, npm_config_registry: 'http://127.0.0.1:9/', npm_config_update_notifier: 'false', NO_UPDATE_NOTIFIER: '1'}
  const npm = (args, cache, timeout) => spawnSync(process.execPath, [underNpm, ...args, '--cache', join(scratch, cache), ...offline],
    {cwd: scratch, env, encoding: 'utf8', timeout, maxBuffer: 1 << 20})

  const packed = npm(['pack', fileURLToPath(new URL('../../client', import.meta.url)), '--json', '--pack-destination', tarballs], 'cache-pack', 60000)
  assert.equal(packed.error, undefined, packed.error?.message)
  assert.equal(packed.status, 0, packed.stderr)
  const [entry] = JSON.parse(packed.stdout)
  assert.equal(entry.name, 'nova-ui-client')
  assert.equal(entry.filename, 'nova-ui-client-' + entry.version + '.tgz')
  writeFileSync(join(install, 'package.json'), JSON.stringify({name: 'composer-reentry-consumer', private: true,
    dependencies: {'nova-ui-client': '../tarballs/' + entry.filename}}, null, 2))
  const installed = npm(['install', '--prefix', install], 'cache-install', 120000)
  assert.equal(installed.error, undefined, installed.error?.message)
  assert.equal(installed.status, 0, installed.stderr)

  const here = readFileSync(new URL('../browser/composer-reentry.test.mjs',import.meta.url), 'utf8')
  const lines = here.split('\n'), index = lines.findIndex(line => line.startsWith('import ') && line.includes("from '../../client/index.js'"))
  assert.ok(index > 0 && lines.lastIndexOf(lines[index]) === index, 'one source import line')
  const copy = join(external, 'composer-reentry.test.mjs')
  const changed = [...lines]
  changed[index] = "import {bindComposer} from 'nova-ui-client'"
  writeFileSync(copy, changed.join('\n'))
  assert.deepEqual(readFileSync(copy, 'utf8').split('\n').flatMap((line, i) => line === lines[i] ? [] : [i]), [index])

  // Avoid inheriting the test runner's internal reporting channel.
  const plain = {...process.env}
  delete plain.NODE_TEST_CONTEXT
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', copy],
    {cwd: external, env: {...plain, TMPDIR: scratch}, encoding: 'utf8', timeout: 120000, maxBuffer: 8 << 20})
  assert.equal(run.error, undefined, run.error?.message)
  assert.equal(run.status, 0, run.stdout + run.stderr)
  const count = name => Number(run.stdout.match(new RegExp('^# ' + name + ' (\\d+)$', 'm'))?.[1])
  const summary = run.stdout.split('\n').filter(line => /^(not ok|# (tests|suites|pass|fail|cancelled|skipped|todo) )/.test(line)).join('\n')
  assert.equal(count('tests'), 8, summary)
  assert.equal(count('pass'), 8, summary)
  for (const name of ['fail', 'cancelled', 'skipped', 'todo']) assert.equal(count(name), 0, name)
  console.log(summary)
} finally {
  rmSync(scratch, {recursive:true, force:true})
}
