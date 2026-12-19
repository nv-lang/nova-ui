// 16 пар (yes, no): настоящие исполнения CLI и Alula.js, мутация дерева, README.
import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'

const {ALULA_CLI, ALULA_JS} = process.env
assert.ok(ALULA_CLI && ALULA_JS, 'set ALULA_CLI and ALULA_JS')
const here = new URL('./', import.meta.url)
const COUNTS = ['Zero', 'One', 'Two', 'Three']
// Ожидание записано по правилу задания, а не скопировано из таблицы машины.
const expect = (yes, no) => yes + no > 3 ? 'Invalid' : yes >= 2 ? 'Approve' : no >= 2 ? 'Reject' : 'Pending'
const pairs = []
for (let yes = 0; yes <= 3; yes++) for (let no = 0; no <= 3; no++) pairs.push([yes, no])
assert.equal(pairs.length, 16)
const input = (yes, no) => ({yes: {$variant: 'GolosaDa', name: COUNTS[yes]}, no: {$variant: 'GolosaProtiv', name: COUNTS[no]}})
const outcome = verdict => 'answer:' + JSON.stringify({$variant: 'Reshenie', name: verdict})

const src = readFileSync(new URL('quorum.alula.md', here), 'utf8')
const wrapper = readFileSync(new URL('decision.mjs', here), 'utf8')
const readme = readFileSync(new URL('README.md', here), 'utf8')
const committed = readFileSync(new URL('quorum.json', here), 'utf8')

// В JS нет дубля условий: ни имён решений, ни сравнений счётчиков.
assert.doesNotMatch(wrapper, /Approve|Reject|Pending|Invalid/)
assert.doesNotMatch(wrapper, /from\s+['"][^'"]*alula|import\(['"]/)

// README: каждая пара и её решение перечислены, команды запуска названы.
for (const [yes, no] of pairs) assert.match(readme, new RegExp(`\\| ${yes} \\| ${no} \\| ${expect(yes, no)} \\|`), `README lacks ${yes},${no}`)
assert.match(readme, /ALULA_CLI/)
assert.match(readme, /quorum\.test\.mjs/)

const scratch = mkdtempSync(join(tmpdir(), 'quorum-test-'))
try {
  writeFileSync(join(scratch, 'quorum.alula.md'), src)
  const compile = spawnSync(ALULA_CLI, ['compile', 'quorum.alula.md', '-o', 'quorum.json'], {cwd: scratch, encoding: 'utf8', timeout: 30000})
  assert.equal(compile.status, 0, compile.stderr)
  const fresh = readFileSync(join(scratch, 'quorum.json'), 'utf8')
  assert.equal(fresh, committed, 'committed quorum.json differs from a fresh compile')
  const tree = JSON.parse(fresh)

  // CLI: настоящая машина, по одному тесту на пару.
  const cliDir = join(scratch, 'cli')
  mkdirSync(cliDir)
  writeFileSync(join(cliDir, 'quorum.json'), fresh)
  writeFileSync(join(cliDir, 'quorum.alula.md'), src)
  pairs.forEach(([yes, no], i) => {
    const verdict = expect(yes, no)
    writeFileSync(join(cliDir, `pair-${i}.alula.test.json`), JSON.stringify({kind: 'test', machine: 'Quorum', name: `pair-${i}`,
      start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: input(yes, no)},
        expect: {state: verdict, outcome: outcome(verdict)}}]}))
  })
  const cli = spawnSync(ALULA_CLI, ['test', cliDir], {encoding: 'utf8', timeout: 120000})
  const report = cli.stdout + cli.stderr
  assert.equal(cli.status, 0, report)
  assert.match(report, /16 of 16 tests passed/)

  // Alula.js: load над тем же деревом через quorum(load); оба исполнения на всех 16 парах.
  const {load, loadDecision} = await import(pathToFileURL(join(ALULA_JS, 'src', 'index.mjs')).href)
  const rawDecide = (yes, no) => load(tree)(input(yes, no)).name
  const {quorum: quorumApi} = await import(new URL('decision.mjs', here))
  for (const [yes, no] of pairs) {
    if (loadDecision) assert.equal(quorumApi(load, tree, loadDecision)(yes, no), expect(yes, no))
    assert.equal(rawDecide(yes, no), expect(yes, no), `load ${yes},${no}`)
    assert.equal(quorumApi(load)(yes, no), expect(yes, no), `quorum(load) ${yes},${no}`)
  }
  assert.throws(() => quorumApi(load)(4, 0), RangeError)
  assert.throws(() => quorumApi(load)(1.5, 0), RangeError)
  assert.throws(() => quorumApi(null), TypeError)

  // Мутация: строка Invalid получает условие строки Reject — мутант обязан расходиться,
  // мутант обязан расходиться на (0,2), (0,3), (1,2) и (3,1).
  const mutant = structuredClone(tree)
  const fork = mutant.states.find(s => s.name === mutant.initial)
  fork.rows[0].cond = fork.rows[2].cond
  const wrong = pairs.filter(([yes, no]) => load(mutant)(input(yes, no)).name !== expect(yes, no))
  assert.deepEqual(wrong, [[0, 2], [0, 3], [1, 2], [3, 1]])
  const mutDir = join(scratch, 'mutant')
  mkdirSync(mutDir)
  writeFileSync(join(mutDir, 'quorum.json'), JSON.stringify(mutant))
  // CLI читает машину из исходника: условие Reject в тексте машины.
  const rejectLine = src.split('\n').find(l => /^\| голоса_против == ГолосаПротив\.Два/.test(l)).replace(/\| Reject \|$/, '| Invalid |')
  writeFileSync(join(mutDir, 'quorum.alula.md'), src.replace(/^\| \(голоса_за == ГолосаДа\.Три.*$/m, rejectLine))
  writeFileSync(join(mutDir, 'pair-0.alula.test.json'), JSON.stringify({kind: 'test', machine: 'Quorum', name: 'pair-0',
    start_at: 1000, steps: [{do: 'feed', event: {kind: 'start', input: input(0, 2)},
      expect: {state: 'Reject', outcome: outcome('Reject')}}]}))
  const mut = spawnSync(ALULA_CLI, ['test', mutDir], {encoding: 'utf8', timeout: 120000})
  assert.notEqual(mut.status, 0, 'CLI did not notice the mutant')
  assert.match(mut.stdout + mut.stderr, /0 of 1 tests passed/)

  const tally = {}
  for (const [yes, no] of pairs) tally[expect(yes, no)] = (tally[expect(yes, no)] ?? 0) + 1
  console.log(`cli 16 of 16, js 16 of 16, quorum(load) 16 of 16, mutant differs on ${wrong.length} pairs (js) and 1 (cli)`,
    JSON.stringify(tally))
} finally {
  rmSync(scratch, {recursive: true, force: true})
}
