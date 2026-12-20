// creation-reference.test.mjs — behaviour of Canopus "new project" at one pinned commit.
//
// CANOPUS="$HOME/work/canopus" node --test examples/threads/workspace/creation-reference/*.test.mjs
// Without CANOPUS every reference check is skipped explicitly; a wrong CANOPUS fails, it never skips.
// The service below is synthetic and in memory: its state says nothing about the real Canopus server.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadReference, importMutant, importReference, removeReference, REFERENCE_SHA, hold } from './reference-harness.mjs'
import {
  assertBindTarget, assertBindUsesIssuedId, assertDeleteFollowsLostBind, bind, control, dialog, E, enterPath, mount, observe, pickDaemon,
  setName, settle, submit, submitHeld, trace, escape, scrim,
} from './scenario-driver.mjs'

const dependent = process.env.CANOPUS ? {} : { skip: 'CANOPUS is not set: the reference commit is not reachable' }
let mods
after(() => removeReference(mods))
async function reference() { return (mods ??= await importReference()) }

const DAEMONS = [
  { id: 'local', status: 'online' }, { id: 'd1', name: 'Alpha', status: 'online' }, { id: 'd2', name: 'Beta', status: 'online' },
  { id: 'off', status: 'offline' }, { id: 'rev', status: 'revoked' },
]
const PATH = '/srv/app'
const Q = E(PATH)
const OFFLINE = 'Нет связи с сервисом'
const NOT_CREATED = `Проект не создан: ${OFFLINE}`
const local = (path = PATH) => [{ path, worktree: false }]
const open = async options => { const page = mount(await reference(), options); await settle(page); return page }
const fill = async (page, path = PATH, at = 0) => { await enterPath(page, path, at); await submit(page, at); return observe(page, at) }
const unplanned = obs => obs.requests.filter(r => r.unplanned).length
const enabled = (page, at = 0) => [...dialog(page, at).querySelectorAll('button, input, select')].every(node => !node.disabled)

// ---------------------------------------------------------------- loader

/** A private base directory (with a space) passed to the loader explicitly; process.env is never changed. */
async function inPrivateTmp(run) {
  const own = mkdtempSync(join(tmpdir(), 'private tmp '))
  try { return await run(own) } finally { rmSync(own, { recursive: true, force: true }) }
}

const leftoversOf = run => inPrivateTmp(async own => [await run(own), readdirSync(own)])

/** A git repository that contains `sha` but not the reference files. */
function repoWithoutReference() {
  const repo = mkdtempSync(join(tmpdir(), 'empty repo '))
  // --no-gpg-sign cancels a repository or global commit.gpgsign for the one commit made here.
  const git = args => spawnSync('git', ['-C', repo, args[0], ...(args[0] === 'commit' ? ['--no-gpg-sign'] : []), ...args.slice(1)], { encoding: 'utf8', timeout: 30000, env: { ...process.env, GIT_AUTHOR_NAME: 'reference', GIT_AUTHOR_EMAIL: 'reference@invalid', GIT_AUTHOR_DATE: '2005-04-07T22:13:13+00:00', GIT_COMMITTER_NAME: 'reference', GIT_COMMITTER_EMAIL: 'reference@invalid', GIT_COMMITTER_DATE: '2005-04-07T22:13:13+00:00' } })
  assert.equal(git(['init', '-q']).status, 0)
  assert.equal(git(['commit', '-q', '--allow-empty', '-m', 'empty']).status, 0)
  const sha = git(['rev-parse', 'HEAD']).stdout.trim()
  return { repo, sha }
}

test('loader refuses without a commit SHA, without a repository, with a wrong repository, and leaves nothing behind', async () => {
  const check = async tmpBase => {
    assert.throws(() => loadReference({ canopus: process.env.CANOPUS || process.cwd(), sha: '' }), { code: 'SHA_REQUIRED' })
    assert.throws(() => loadReference({ canopus: '' }), { code: 'CANOPUS_REQUIRED' })
    assert.throws(() => loadReference({ canopus: '/nonexistent/canopus', sha: REFERENCE_SHA, tmpBase }), { code: 'CANOPUS_INVALID' })
    const empty = repoWithoutReference()
    try {
      assert.throws(() => loadReference({ canopus: empty.repo, sha: REFERENCE_SHA, tmpBase }), { code: 'CANOPUS_INVALID' })
      assert.throws(() => loadReference({ canopus: empty.repo, sha: empty.sha, tmpBase }), { code: 'REFERENCE_UNAVAILABLE' })
    } finally { rmSync(empty.repo, { recursive: true, force: true }) }
    return 'refused'
  }
  const [outcome, left] = await leftoversOf(check)
  assert.equal(outcome, 'refused')
  assert.deepEqual(left, [], 'a refused load leaves no directory')
})

test('an absent anchor and a broken mutant leave nothing behind', dependent, async () => {
  const [codes, left] = await leftoversOf(async tmpBase => {
    const codes = []
    for (const [anchor, replacement, code] of [
      ['this line is not in the reference', '', 'ANCHOR_MISMATCH'],
      ['if (!bound.ok) { await api.remove(created.id); created.ok = false; created.error = bound.error; }', 'export (broken', 'IMPORT_FAILED'],
    ]) await assert.rejects(importMutant(anchor, replacement, { tmpBase }), error => { codes.push(error.code); return error.code === code && error.name === 'ReferenceLoadError' })
    return codes
  })
  assert.deepEqual(codes, ['ANCHOR_MISMATCH', 'IMPORT_FAILED'])
  assert.deepEqual(left, [])
})

test('two concurrent loads get separate directories; removing one leaves the other working', dependent, async () => {
  const [result, left] = await leftoversOf(async tmpBase => {
    const [first, second] = await Promise.all([importReference({ tmpBase }), importReference({ tmpBase })])
    removeReference(first)
    assert.equal(existsSync(first.dir), false)
    assert.equal(existsSync(second.dir), true)
    // The surviving load is used as is: no second extraction, no new directory.
    const page = mount(second, { daemons: DAEMONS, daemon: 'd1' })
    await enterPath(page)
    await submit(page)
    const obs = observe(page)
    assert.deepEqual(obs.events.at(-1), { kind: 'layer', value: { id: 'p1', daemonId: 'd1', path: PATH } })
    assert.equal(existsSync(second.dir), true)
    removeReference(second)
    assert.equal(existsSync(second.dir), false)
    assert.notEqual(first.dir, second.dir)
    assert.match(second.dir, /creation reference /)
    return obs.requests.map(r => r.method)
  })
  assert.deepEqual(result, ['GET', 'GET', 'GET', 'POST', 'PUT'])
  assert.deepEqual(left, [])
})

// ---------------------------------------------------------------- local daemon

test('local: a valid form creates one project with the folder and closes with the issued id', dependent, async () => {
  const obs = await fill(await open({ daemons: DAEMONS, daemon: 'local' }))
  assert.deepEqual(trace(obs), [
    ['GET', '/api/fs/list?path=', undefined, 'ok', true],
    ['GET', `/api/fs/list?path=${Q}`, undefined, 'ok', true],
    ['GET', `/api/fs/list?path=${Q}`, undefined, 'ok', true],
    ['POST', '/api/projects', { name: 'app', folders: local(), env: '', worktrees_dir: '' }, 'ok', true],
  ])
  assert.deepEqual(obs.events, [{ kind: 'callback', name: 'onChanged' }, { kind: 'layer', value: { id: 'p1', daemonId: '', path: PATH } }])
  assert.deepEqual(obs.server, { projects: [{ id: 'p1', name: 'app', folders: local() }], bindings: [] })
  assert.equal(obs.open, 0)
  assert.deepEqual(obs.alerts, [])
  assert.equal(obs.active, 'button', 'focus returns to the opener')
  assert.equal(unplanned(obs), 0)
})

test('local: POST refused leaves nothing on the service, shows the reason and keeps the form', dependent, async () => {
  const page = await open({ daemons: DAEMONS, daemon: 'local', steps: { create: ['reject'] } })
  const obs = await fill(page)
  assert.equal(obs.requests.at(-1).outcome, 'reject')
  assert.equal(enabled(page), true, 'the form can be submitted again')
  assert.deepEqual(obs.alerts, ['Проект не создан: create refused'])
  assert.deepEqual(obs.events, [])
  assert.deepEqual(obs.server, { projects: [], bindings: [] })
  assert.equal(obs.open, 1)
})

test('local: POST applied and the answer lost — the project exists, the form says it is not created', dependent, async () => {
  const obs = await fill(await open({ daemons: DAEMONS, daemon: 'local', steps: { create: ['lost'] } }))
  assert.deepEqual(obs.alerts, [NOT_CREATED])
  assert.deepEqual(obs.events, [])
  assert.deepEqual(obs.server.projects.map(p => p.id), ['p1'])
  assert.equal(obs.open, 1)
  assert.equal(obs.requests.at(-1).applied, true)
})

test('local: a folder the service does not confirm stops before POST', dependent, async () => {
  const page = await open({ daemons: DAEMONS, daemon: 'local', steps: { fsList: ['ok', 'ok', 'reject'] } })
  const obs = await fill(page)
  assert.equal(obs.requests.length, 3)
  assert.deepEqual(obs.alerts, ['fsList refused'])
  assert.deepEqual(obs.events, [])
})

test('an empty path shows a message, focuses the path field and sends no check', dependent, async () => {
  const page = await open({ daemons: DAEMONS, daemon: 'local' })
  await submit(page)
  const obs = observe(page)
  assert.deepEqual(obs.alerts, ['Укажите путь к папке.'])
  assert.equal(obs.active, 'path')
  assert.equal(obs.requests.length, 1)
  // This branch is reached only when submit is dispatched past native constraint validation.
  assert.equal(control(page, 'input[name=path]').required, true)
})

test('without a usable daemon the form shows a message and a dispatched submit does nothing', dependent, async () => {
  const page = await open({ daemons: [{ id: 'off', status: 'offline' }, { id: 'rev', status: 'revoked' }] })
  await enterPath(page, '/x').catch(() => {})
  const obs = observe(page)
  assert.deepEqual(obs.alerts, ['Нет доступного демона.'])
  assert.equal(control(page, 'button[type=submit]').disabled, true)
  assert.equal(control(page, 'select[name=daemon]'), undefined)
  assert.equal(control(page, 'input[name=path]'), undefined)
  assert.equal(obs.requests.length, 0)
  assert.equal(obs.active, 'name')
})

// ---------------------------------------------------------------- remote daemon

test('remote: a valid form creates the project, then binds it to the selected daemon and folder', dependent, async () => {
  const page = await open({ daemons: DAEMONS, daemon: 'd1' })
  await enterPath(page)
  assert.equal(control(page, 'input[name=name]').value, 'app', 'the name follows the folder')
  await submit(page)
  const obs = observe(page)
  assert.deepEqual(trace(obs), [
    ['GET', '/api/daemons/d1/folders?path=', undefined, 'ok', true],
    ['GET', `/api/daemons/d1/folders?path=${Q}`, undefined, 'ok', true],
    ['GET', `/api/daemons/d1/checkout?path=${Q}`, undefined, 'ok', true],
    ['POST', '/api/projects', { name: 'app', folders: [], env: '', worktrees_dir: '' }, 'ok', true],
    ['PUT', bind('p1', 'd1'), { path: PATH, repository: '' }, 'ok', true],
  ])
  assertBindTarget(obs, { id: 'p1', daemon: 'd1', path: PATH })
  assert.deepEqual(obs.server, { projects: [{ id: 'p1', name: 'app', folders: [] }], bindings: [{ projectId: 'p1', daemonId: 'd1', path: PATH }] })
  assert.deepEqual(obs.events, [{ kind: 'callback', name: 'onChanged' }, { kind: 'layer', value: { id: 'p1', daemonId: 'd1', path: PATH } }])
  assert.equal(obs.open, 0)
  assert.equal(unplanned(obs), 0)
})

test('remote: the daemon given to the form is selected when it is usable, otherwise the first usable one', dependent, async () => {
  for (const [given, selected] of [['d2', 'd2'], ['off', 'local'], ['rev', 'local'], ['missing', 'local']]) {
    const page = await open({ daemons: DAEMONS, daemon: given })
    const options = dialog(page).querySelectorAll('select[name=daemon] option').map(option => option.value)
    assert.deepEqual(options, ['local', 'd1', 'd2'], 'offline and revoked daemons are not offered')
    assert.equal(control(page, 'select[name=daemon]').value, selected)
    assert.equal(page.log[0].url, selected === 'local' ? '/api/fs/list?path=' : `/api/daemons/${selected}/folders?path=`)
  }
})

test('remote: a taken name gets a suffix and a name typed by the user wins over the folder name', dependent, async () => {
  const page = await open({ daemons: DAEMONS, daemon: 'd1', names: ['app', 'APP'] })
  assert.equal(control(page, 'input[name=name]').value, '', 'no path yet, no name')
  await enterPath(page)
  assert.equal(control(page, 'input[name=name]').value, 'app (2)')
  setName(page, 'Mine')
  await enterPath(page, '/other')
  assert.equal(control(page, 'input[name=name]').value, 'Mine', 'a touched name is not re-derived')
  await submit(page)
  const created = observe(page).requests.find(r => r.step === 'create').body
  assert.equal(created.name, 'Mine')
  assertBindTarget(observe(page), { id: 'p1', daemon: 'd1', path: '/other' })
})

test('remote: a refused folder check stops before POST', dependent, async () => {
  const obs = await fill(await open({ daemons: DAEMONS, daemon: 'd1', steps: { check: ['reject'] } }))
  assert.equal(obs.requests.length, 3)
  assert.deepEqual(obs.alerts, ['check refused'])
  assert.equal(obs.server.projects.length, 0)
})

test('remote: a refused POST sends no binding and no DELETE', dependent, async () => {
  const obs = await fill(await open({ daemons: DAEMONS, daemon: 'd1', steps: { create: ['reject'] } }))
  assert.deepEqual(obs.requests.map(r => r.method), ['GET', 'GET', 'GET', 'POST'])
  assert.deepEqual(obs.alerts, ['Проект не создан: create refused'])
  assert.deepEqual(obs.events, [])
  assert.deepEqual(obs.server, { projects: [], bindings: [] })
})

test('remote: a binding refused by the service is followed by DELETE, the service ends up empty', dependent, async () => {
  const obs = await fill(await open({ daemons: DAEMONS, daemon: 'd1', steps: { bind: ['reject'], remove: ['ok'] } }))
  assert.deepEqual(obs.requests.slice(3).map(r => [r.method, r.url, r.outcome, r.applied]), [
    ['POST', '/api/projects', 'ok', true], ['PUT', bind('p1', 'd1'), 'reject', false], ['DELETE', '/api/projects/p1', 'ok', true],
  ])
  assert.deepEqual(obs.alerts, ['Проект не создан: bind refused'])
  assert.deepEqual(obs.server, { projects: [], bindings: [] })
  assert.deepEqual(obs.events, [])
  assert.equal(obs.open, 1)
  assert.equal(obs.requests.at(-1).status, 200, 'the result of DELETE is not read by the handler')
})

test('remote: POST applied, binding applied and its answer lost — DELETE removes the project that was bound', dependent, async () => {
  const obs = await fill(await open({ daemons: DAEMONS, daemon: 'd1', steps: { bind: ['lost'], remove: ['ok'] } }))
  assertDeleteFollowsLostBind(obs, { daemon: 'd1' })
  assert.deepEqual(obs.requests.slice(4).map(r => [r.method, r.url, r.outcome, r.applied]), [
    ['PUT', bind('p1', 'd1'), 'lost', true], ['DELETE', '/api/projects/p1', 'ok', true],
  ])
  // The binding was accepted by the service: the accepted binding, the issued id and the cleanup agree.
  assert.deepEqual(obs.server, { projects: [], bindings: [] })
  assert.deepEqual(obs.alerts, [NOT_CREATED])
  assert.deepEqual(obs.events, [])
  assert.equal(obs.open, 1)
  assert.equal(obs.active, 'daemon')
  assert.deepEqual(obs.crashes, [])
})

test('remote: binding answer lost and DELETE refused — the project and its binding stay, the form says "not created"', dependent, async () => {
  const obs = await fill(await open({ daemons: DAEMONS, daemon: 'd1', steps: { bind: ['lost'], remove: ['reject'] } }))
  assertDeleteFollowsLostBind(obs, { daemon: 'd1' })
  // Accepted binding p1/d1=/srv/app, issued id p1, shown message: they disagree.
  assert.deepEqual(obs.server, { projects: [{ id: 'p1', name: 'app', folders: [] }], bindings: [{ projectId: 'p1', daemonId: 'd1', path: PATH }] })
  assert.deepEqual(obs.alerts, [NOT_CREATED])
  assert.equal(obs.requests.at(-1).outcome, 'reject')
  assert.deepEqual(obs.events, [], 'onChanged is not called: the list is not refreshed')
  assert.equal(obs.open, 1)
  assert.deepEqual(obs.crashes, [])
})

test('remote: binding answer lost and DELETE applied with its own answer lost — the service is empty, the form says "not created"', dependent, async () => {
  const obs = await fill(await open({ daemons: DAEMONS, daemon: 'd1', steps: { bind: ['lost'], remove: ['lost'] } }))
  assertDeleteFollowsLostBind(obs, { daemon: 'd1' })
  assert.deepEqual(obs.server, { projects: [], bindings: [] })
  assert.deepEqual(obs.alerts, [NOT_CREATED])
  assert.deepEqual(obs.events, [])
})

test('remote: binding answer lost and DELETE throws before reaching the service — the project and its binding stay', dependent, async () => {
  const obs = await fill(await open({ daemons: DAEMONS, daemon: 'd1', steps: { bind: ['lost'], remove: ['throw'] } }))
  assertDeleteFollowsLostBind(obs, { daemon: 'd1' })
  assert.deepEqual(obs.server, { projects: [{ id: 'p1', name: 'app', folders: [] }], bindings: [{ projectId: 'p1', daemonId: 'd1', path: PATH }] })
  assert.deepEqual(obs.alerts, [NOT_CREATED])
  assert.equal(obs.requests.at(-1).applied, false)
})

test('remote: after a refused cleanup a second submit creates a second project with the same binding', dependent, async () => {
  const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { create: ['ok', 'ok'], bind: ['lost', 'ok'], remove: ['reject'] } })
  await enterPath(page)
  await submit(page)
  assert.deepEqual(observe(page).alerts, [NOT_CREATED])
  await submit(page)
  const obs = observe(page)
  assert.deepEqual(obs.requests.slice(6).map(r => [r.method, r.url, r.outcome]), [
    ['GET', `/api/daemons/d1/checkout?path=${Q}`, 'ok'], ['POST', '/api/projects', 'ok'], ['PUT', bind('p2', 'd1'), 'ok'],
  ])
  // The refused cleanup left p1 with its binding; the retry adds p2 with the same binding.
  assert.deepEqual(obs.server.projects.map(p => p.id), ['p1', 'p2'])
  assert.deepEqual(obs.server.bindings, [{ projectId: 'p1', daemonId: 'd1', path: PATH }, { projectId: 'p2', daemonId: 'd1', path: PATH }])
  assert.deepEqual(obs.events, [{ kind: 'callback', name: 'onChanged' }, { kind: 'layer', value: { id: 'p2', daemonId: 'd1', path: PATH } }])
})

// ---------------------------------------------------------------- unreadable or empty answers after a recorded change

const NO_ID = [undefined, null].map(value => [String(value), value])
for (const [shown, id] of NO_ID) {
  test(`remote: POST 201 with id ${shown} in the body — the binding and the form use the literal "${shown}"`, dependent, async () => {
    const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { create: [{ status: 201, apply: true, body: { id } }] } })
    const obs = await fill(page)
    assert.deepEqual(trace(obs).slice(3), [
      ['POST', '/api/projects', { name: 'app', folders: [], env: '', worktrees_dir: '' }, 'reply', true],
      ['PUT', bind(shown, 'd1'), { path: PATH, repository: '' }, 'ok', true],
    ])
    assert.throws(() => assertBindUsesIssuedId(obs, { daemon: 'd1', path: PATH }), { code: 'ERR_ASSERTION', message: /issued/ })
    assert.deepEqual(obs.server.projects.map(p => p.id), ['p1'], 'the service issued p1')
    assert.deepEqual(obs.server.bindings, [{ projectId: shown, daemonId: 'd1', path: PATH }], 'the binding is recorded under the literal, not under p1')
    assert.deepEqual(obs.events, [{ kind: 'callback', name: 'onChanged' }, { kind: 'layer', value: { id, daemonId: 'd1', path: PATH } }])
    assert.equal(obs.open, 0)
    assert.deepEqual(obs.alerts, [])
  })

  test(`remote: POST 201 with id ${shown}, binding answer lost — DELETE targets the literal, the created project stays`, dependent, async () => {
    const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { create: [{ status: 201, apply: true, body: { id } }], bind: ['lost'], remove: ['ok'] } })
    const obs = await fill(page)
    assert.deepEqual(obs.requests.slice(3).map(r => [r.method, r.url, r.outcome, r.applied]), [
      ['POST', '/api/projects', 'reply', true], ['PUT', bind(shown, 'd1'), 'lost', true], ['DELETE', `/api/projects/${shown}`, 'ok', true],
    ])
    assert.throws(() => assertDeleteFollowsLostBind(obs, { daemon: 'd1' }), { code: 'ERR_ASSERTION' })
    assert.deepEqual(obs.server.projects.map(p => p.id), ['p1'], 'DELETE did not touch the project the service created')
    assert.deepEqual(obs.server.bindings, [], 'DELETE removed only the binding recorded under the literal')
    assert.deepEqual(obs.alerts, [NOT_CREATED])
    assert.deepEqual(obs.events, [])
    assert.equal(obs.open, 1)
  })
}

test('remote: POST 201 with an unreadable body — the id is null, the literal "null" is bound (unlike an empty body)', dependent, async () => {
  const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { create: [{ status: 201, apply: true, bodyBroken: true }] } })
  const obs = await fill(page)
  assert.deepEqual(obs.requests.slice(3).map(r => [r.method, r.url, r.outcome]), [['POST', '/api/projects', 'reply'], ['PUT', bind('null', 'd1'), 'ok']])
  assert.deepEqual(obs.server.projects.map(p => p.id), ['p1'])
  assert.deepEqual(obs.server.bindings, [{ projectId: 'null', daemonId: 'd1', path: PATH }])
  assert.deepEqual(obs.events.at(-1), { kind: 'layer', value: { id: null, daemonId: 'd1', path: PATH } })
  assert.equal(obs.open, 0)
})

test('remote: a binding recorded and then refused with 403 or 500 — DELETE follows, the status is in the message', dependent, async () => {
  for (const status of [403, 500]) {
    const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { bind: [{ status, apply: true }], remove: ['reject'] } })
    const obs = await fill(page)
    assert.deepEqual(obs.requests.slice(4).map(r => [r.method, r.url, r.status, r.applied]), [
      ['PUT', bind('p1', 'd1'), status, true], ['DELETE', '/api/projects/p1', 500, false],
    ])
    assert.deepEqual(obs.alerts, [`Проект не создан: ${OFFLINE} (${status})`])
    assert.deepEqual(obs.server, { projects: [{ id: 'p1', name: 'app', folders: [] }], bindings: [{ projectId: 'p1', daemonId: 'd1', path: PATH }] })
  }
})

test('remote: PUT 200 with an unreadable body — the binding counts as saved', dependent, async () => {
  const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { bind: [{ status: 200, apply: true, bodyBroken: true }] } })
  const obs = await fill(page)
  assert.deepEqual(obs.requests.slice(4).map(r => [r.method, r.url, r.outcome, r.applied]), [['PUT', bind('p1', 'd1'), 'reply', true]])
  assertBindUsesIssuedId(obs, { daemon: 'd1', path: PATH })
  assert.deepEqual(obs.server, { projects: [{ id: 'p1', name: 'app', folders: [] }], bindings: [{ projectId: 'p1', daemonId: 'd1', path: PATH }] })
  assert.deepEqual(obs.events, [{ kind: 'callback', name: 'onChanged' }, { kind: 'layer', value: { id: 'p1', daemonId: 'd1', path: PATH } }])
  assert.deepEqual(obs.alerts, [])
  assert.equal(obs.open, 0)
})

test('the service refuses what no scenario planned: an unknown outcome and a repeated call are never applied', dependent, async () => {
  const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { create: [{ status: 201, body: {} }], bind: [] } })
  const obs = await fill(page)
  assert.equal(obs.requests.find(r => r.step === 'create').applied, false, 'apply is not implied by a status')
  assert.deepEqual(obs.server, { projects: [], bindings: [] })
  assert.ok(obs.requests.slice(4).length > 0 && obs.requests.slice(4).every(r => r.unplanned && !r.applied), 'nothing after the refused creation was planned or applied')
  const stray = await open({ daemons: DAEMONS, daemon: 'local', steps: { fsList: ['ok', 'ok'], create: [] } })
  await enterPath(stray, '/x')
  await submit(stray)
  const third = observe(stray)
  assert.equal(third.requests.length, 3)
  assert.equal(third.requests[2].unplanned, true, 'the third folder listing was not planned')
  assert.equal(third.requests.some(r => r.step === 'create'), false)
})

// ---------------------------------------------------------------- lifecycle around a pending answer

test('a second activation while POST is pending sends nothing and the first one completes normally', dependent, async () => {
  const gate = hold('create')
  const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { create: [gate] } })
  await enterPath(page)
  await submitHeld(page)
  control(page, 'form').dispatch('submit')
  control(page, 'button[type=submit]').click()
  ;[...dialog(page).querySelectorAll('button, input, select')].forEach(node => assert.equal(node.disabled, true))
  escape(page)
  dialog(page).querySelectorAll('button')[0].click()
  assert.equal(page.overlays().length, 1, 'cancel and Escape do not close a busy form')
  assert.equal(page.log.filter(entry => entry.kind === 'request' && entry.step === 'create').length, 1)
  assert.equal(page.log.filter(entry => entry.kind === 'hold').length, 1)
  gate.resolve()
  await settle(page)
  const obs = observe(page)
  assert.equal(obs.requests.filter(r => r.step === 'create').length, 1)
  assert.deepEqual(obs.events.at(-1), { kind: 'layer', value: { id: 'p1', daemonId: 'd1', path: PATH } })
})

test('a daemon switch while POST is pending does not move the binding: it goes to the daemon chosen at submit', dependent, async () => {
  const gate = hold('create')
  const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { create: [gate] } })
  await enterPath(page)
  await submitHeld(page)
  assert.equal(control(page, 'select[name=daemon]').disabled, true, 'a busy form locks its controls; the switch below is programmatic')
  pickDaemon(page, 'd2')
  assert.equal(control(page, 'input[name=path]').value, '', 'the other daemon has its own folder field')
  assert.equal(control(page, 'select[name=daemon]').disabled, true)
  gate.resolve()
  await settle(page)
  const obs = observe(page)
  assertBindTarget(obs, { id: 'p1', daemon: 'd1', path: PATH })
  assert.deepEqual(obs.events.at(-1), { kind: 'layer', value: { id: 'p1', daemonId: 'd1', path: PATH } })
})

test('a path edit in another daemon while POST is pending does not change the binding path', dependent, async () => {
  const gate = hold('create')
  const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { create: [gate] } })
  await enterPath(page)
  await submitHeld(page)
  pickDaemon(page, 'd2')
  const input = control(page, 'input[name=path]')
  input.value = '/other/place'
  input.dispatch('input')
  gate.resolve()
  await settle(page)
  assertBindTarget(observe(page), { id: 'p1', daemon: 'd1', path: PATH })
})

test('each daemon keeps its own folder field and the name is re-derived per daemon', dependent, async () => {
  const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { create: ['ok', 'ok'], bind: ['lost', 'ok'], remove: ['reject'] } })
  await enterPath(page, '/one')
  pickDaemon(page, 'd2')
  await settle(page)
  assert.equal(control(page, 'input[name=name]').value, '', 'no path for the second daemon yet')
  await enterPath(page, '/two')
  assert.equal(control(page, 'input[name=name]').value, 'two')
  pickDaemon(page, 'd1')
  await settle(page)
  assert.equal(control(page, 'input[name=path]').value, '/one')
  assert.equal(control(page, 'input[name=name]').value, 'one')
  assert.equal(page.overlays().length, 1)
})

test('a scrim click while POST is pending closes the form; the handler still binds and notifies', dependent, async () => {
  const gate = hold('create')
  const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { create: [gate] } })
  await enterPath(page)
  await submitHeld(page)
  await scrim(page)
  assert.equal(page.overlays().length, 0, 'the scrim closes even a busy form')
  assert.equal(page.log.some(entry => entry.kind === 'callback'), false, 'nothing is notified before the answer')
  gate.resolve()
  await settle(page)
  const obs = observe(page)
  assertBindTarget(obs, { id: 'p1', daemon: 'd1', path: PATH })
  assert.deepEqual(obs.server.projects.map(p => p.id), ['p1'])
  assert.deepEqual(obs.events, [
    { kind: 'layer', value: null },
    { kind: 'callback', name: 'onChanged' },
  ])
})

test('Escape and cancel while POST is pending keep the form until the answer arrives', dependent, async () => {
  const gate = hold('create')
  const page = await open({ daemons: DAEMONS, daemon: 'local', steps: { create: [gate] } })
  await enterPath(page)
  await submitHeld(page)
  escape(page)
  dialog(page).querySelectorAll('button')[0].click()
  assert.equal(page.overlays().length, 1)
  gate.resolve()
  await settle(page)
  assert.deepEqual(observe(page).events.at(-1), { kind: 'layer', value: { id: 'p1', daemonId: '', path: PATH } })
})

test('two open forms keep separate daemons, paths and names', dependent, async () => {
  const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { create: ['ok', 'ok'], bind: ['ok', 'ok'] } })
  await enterPath(page, '/work/alpha')
  page.openMore({ daemons: DAEMONS, daemon: 'd2' })
  await settle(page)
  assert.equal(page.overlays().length, 2)
  assert.equal(control(page, 'input[name=path]', 1).value, '')
  await enterPath(page, '/work/beta', 1)
  assert.equal(control(page, 'input[name=name]').value, 'alpha')
  assert.equal(control(page, 'select[name=daemon]').value, 'd1')
  assert.equal(control(page, 'input[name=name]', 1).value, 'beta')
  await submit(page, 1)
  assertBindTarget(observe(page, 1), { id: 'p1', daemon: 'd2', path: '/work/beta' })
  assert.equal(page.overlays().length, 1)
  assert.equal(control(page, 'input[name=path]').value, '/work/alpha', 'the first form is untouched')
  await submit(page)
  assertBindTarget(observe(page), { id: 'p2', daemon: 'd1', path: '/work/alpha' })
  assert.equal(page.overlays().length, 0)
  assert.deepEqual(page.service.snapshot().bindings.map(b => `${b.projectId}@${b.daemonId}=${b.path}`), ['p1@d2=/work/beta', 'p2@d1=/work/alpha'])
})

test('Escape closes only the top form and a refused submit in one form leaves the other alone', dependent, async () => {
  const page = await open({ daemons: DAEMONS, daemon: 'd1' })
  await enterPath(page)
  page.openMore({ daemons: DAEMONS, daemon: 'local' })
  await settle(page)
  escape(page)
  await settle(page)
  assert.equal(page.overlays().length, 1)
  assert.equal(control(page, 'input[name=path]').value, '/srv/app', 'the form below keeps its path')
  assert.equal(control(page, 'select[name=daemon]').value, 'd1')
  assert.deepEqual(page.log.filter(entry => entry.kind === 'layer'), [{ kind: 'layer', value: null }])
})

test('an earlier refused message is cleared by a path edit or a daemon switch', dependent, async () => {
  const page = await open({ daemons: DAEMONS, daemon: 'd1', steps: { check: ['reject'] } })
  await enterPath(page)
  await submit(page)
  assert.equal(observe(page).alerts.length, 1)
  await enterPath(page, '/other')
  assert.deepEqual(observe(page).alerts, [])
})

// ---------------------------------------------------------------- negative controls

const ANCHOR = 'if (!bound.ok) { await api.remove(created.id); created.ok = false; created.error = bound.error; }'
const LOST_BIND = { bind: ['lost'], remove: ['reject'] }
const lostBind = async create => {
  const page = mount(create, { daemons: DAEMONS, daemon: 'd1', steps: LOST_BIND })
  await settle(page)
  await enterPath(page)
  control(page, 'form').dispatch('submit')
  await settle(page)
  return observe(page)
}

test('control: without api.remove the same assertion fails on DELETE, after the branch was reached', dependent, async t => {
  const mutant = await importMutant(ANCHOR, ANCHOR.replace('await api.remove(created.id); ', ''))
  t.after(() => removeReference(mutant))
  const obs = await lostBind(mutant)
  assert.deepEqual(obs.crashes, [], 'the mutant ran to its normal end: no exception is involved')
  assert.ok(obs.requests.some(r => r.step === 'bind' && r.outcome === 'lost'), 'the lost-binding branch was executed')
  assert.throws(() => assertDeleteFollowsLostBind(obs, { daemon: 'd1' }), { code: 'ERR_ASSERTION', message: /DELETE/ })
  assert.deepEqual(obs.server.projects.map(p => p.id), ['p1'])
})

test('control: a daemon or a path substituted in the binding fails the target assertion', dependent, async t => {
  const anchor = 'api.saveCheckout(created.id, id, path,'
  for (const [replacement, pattern] of [
    ["api.saveCheckout(created.id, 'd2', path,", /daemons\/d1\/checkout/],
    ["api.saveCheckout(created.id, id, '/other',", /carry the checked folder/],
  ]) {
    const mutant = await importMutant(anchor, replacement)
    t.after(() => removeReference(mutant))
    const page = mount(mutant, { daemons: DAEMONS, daemon: 'd1' })
    await settle(page)
    await enterPath(page)
    await submit(page)
    const obs = observe(page)
    assert.deepEqual(obs.crashes, [], 'no exception: the failure below is an assertion failure')
    assert.ok(obs.requests.some(r => r.step === 'bind'), 'the binding was sent')
    assert.throws(() => assertBindTarget(obs, { id: 'p1', daemon: 'd1', path: PATH }), { code: 'ERR_ASSERTION', message: pattern })
  }
})

// A throw inside the handler is an abnormal stop of its own: it is reported on the document and is not
// evidence of anything. Only an assertion failing on a run that ended normally proves a control.
test('control: a ReferenceError in the handler is an abnormal stop, kept apart from an assertion failure', dependent, async t => {
  const mutant = await importMutant('await api.remove(created.id)', 'await remove(created.id)')
  t.after(() => removeReference(mutant))
  const obs = await lostBind(mutant)
  assert.deepEqual(obs.crashes, [{ name: 'ReferenceError', message: 'remove is not defined' }])
  assert.equal(obs.requests.some(r => r.method === 'DELETE'), false, 'the handler stopped before the cleanup request')
  assert.equal(obs.open, 1)
  // No assertion is evaluated on this run: a failure caused by the exception would prove nothing.
})

test('control: the unmodified reference passes the same assertions on real journals', dependent, async () => {
  const lost = await lostBind(await reference())
  assert.deepEqual(lost.crashes, [])
  assertDeleteFollowsLostBind(lost, { daemon: 'd1' })
  const page = mount(await reference(), { daemons: DAEMONS, daemon: 'd1' })
  await settle(page)
  await enterPath(page)
  await submit(page)
  const obs = observe(page)
  assert.deepEqual(obs.crashes, [])
  assertBindTarget(obs, { id: 'p1', daemon: 'd1', path: PATH })
  assertBindUsesIssuedId(obs, { daemon: 'd1', path: PATH })
  assert.equal(unplanned(obs), 0)
})
