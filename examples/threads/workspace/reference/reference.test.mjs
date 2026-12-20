// Host-level reading reference for the Canopus projects API and the loadDiffPatch loader.
// Run: CANOPUS=$HOME/work/canopus node --test examples/threads/workspace/reference/reference.test.mjs
// The standard code is copied from one pinned commit into a scratch directory and used as it is;
// only fixtures and ports are synthetic. Nothing here reaches the network or real user folders.

import assert from 'node:assert/strict'
import { join } from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'
import {
  REF_SHA, assertControl, assertGateway, assertInits, check, controlFailure, createGateway, deferred,
  extractLoadDiffPatch, loadDiffPatch, loadProjects, makeScratch, mutate, openInstance, readReference, sealGlobalFetch,
} from './helpers.mjs'

// ---- fixtures -----------------------------------------------------------------------------------
const P_ID = 'p +1/#?й'
const D_ID = 'd #1+?ß'
const SPECIAL = '/home/fixture/проект +1/#q?x'
const REMOTE = '/home/fixture/remote папка'
const WIN = 'd:\\work\\app'
// encodeURIComponent of the strings above, written out so the test does not restate the condition.
const E_P = 'p%20%2B1%2F%23%3F%D0%B9'
const E_D = 'd%20%231%2B%3F%C3%9F'
const E_SPECIAL = '%2Fhome%2Ffixture%2F%D0%BF%D1%80%D0%BE%D0%B5%D0%BA%D1%82%20%2B1%2F%23q%3Fx'
const E_REMOTE = '%2Fhome%2Ffixture%2Fremote%20%D0%BF%D0%B0%D0%BF%D0%BA%D0%B0'
const E_WIN = 'd%3A%5Cwork%5Capp'
const FAIL = 'Нет связи с сервисом'
const GET_INIT = { method: 'GET', cache: 'no-store', headers: {} }

const PROJECT_FULL = {
  id: P_ID, name: 'Проект', env: 'A=1\n', default_daemon: 'local', worktrees_dir: ' D:/trees/ ',
  folders: [{ path: 'd:\\work\\app\\', branch: ' main ', worktree: false }, { path: 'C:\\w\\t1', worktree: 1 },
    { path: '', worktree: true }, { path: '/x', repo: false }],
  daemon_sources: { local: 'd:/work/app', host: '', n: 5 }, machine_sources: { local: 'dropped' }, extra: 'dropped',
}
const PROJECT_FULL_MODEL = {
  id: P_ID, name: 'Проект',
  folders: [{ path: 'D:/work/app', worktree: false, branch: 'main' }, { path: 'C:/w/t1', worktree: true },
    { path: '/x', worktree: false, repo: false }],
  env: 'A=1\n', defaultDaemon: 'local', daemonSources: { local: 'd:/work/app' }, worktreesDir: 'D:/trees/', envKeys: ['A'],
}
const PROJECT_EMPTY_MODEL = { id: '', name: '', folders: [], env: '', worktreesDir: '', envKeys: [] }

const FOLDERS_BODY = {
  path: ' d:\\work\\app\\ ', parent: 'D:\\work',
  entries: [{ name: 'src', dir: true }, { name: 'a.txt', dir: false }, { dir: true }, { name: 5 }, { name: 'b' }, null],
  last: 'D:\\work\\app\\', recent: ['D:\\r1\\', 7, null, 'D://r2'], repository: 42,
}
const FOLDERS_MODEL = {
  ok: true, path: 'D:/work/app', parent: 'D:/work', entries: [{ name: 'src', dir: true }, { name: 'b' }],
  last: 'D:/work/app', recent: ['D:/r1', 'D:/r2'], repository: '',
}
const FOLDERS_EMPTY = { ok: true, path: '', parent: null, entries: [], last: '', recent: [], repository: '' }

const GIT_BODY = {
  path: ' d:/w/app/ ', branch: 7, dirty: 'yes', is_repo: true, sources: [1, 'a'], worktrees: ['t1', null, 4],
  worktree_inventory: [{ path: '/t1', branch: 'x' }, { branch: 'y' }, null, { path: 5 }, 's'],
}
const GIT_MODEL = {
  ok: true, path: 'D:/w/app', branch: '', dirty: false, isRepo: true, sources: ['a'], worktrees: ['t1'],
  worktreeInventory: [{ path: '/t1', branch: 'x' }],
}
const RAW = { ok: true, status: 200, body: {} }
const FS_GIT_EMPTY = { ok: true, isRepo: false, branch: '', sources: [] }
const GIT_EMPTY = { ok: true, path: '', branch: '', dirty: false, isRepo: false, sources: [], worktrees: [], worktreeInventory: null }

const URLS = {
  repos: '/api/result-repositories',
  reposInspect: `/api/result-repositories/inspect?path=${E_WIN}`,
  list: '/api/projects',
  get: `/api/projects/${E_P}`,
  fsRoot: '/api/fs/list?path=',
  fsRoots: '/api/fs/list?path=&roots=1',
  fsSlash: '/api/fs/list?path=%2F',
  fsSpecial: `/api/fs/list?path=${E_SPECIAL}`,
  fsWin: `/api/fs/list?path=${E_WIN}`,
  gitSpecial: `/api/fs/git?path=${E_SPECIAL}`,
  gitWin: `/api/fs/git?path=${E_WIN}`,
  checkoutRoot: `/api/projects/${E_P}/daemons/${E_D}/checkout?path=`,
  checkoutSetup: `/api/projects/${E_P}/daemons/${E_D}/checkout?path=${E_SPECIAL}&setup=1`,
  daemonFolders: `/api/daemons/${E_D}/folders?path=${E_REMOTE}`,
  daemonCheck: `/api/daemons/${E_D}/checkout?path=${E_REMOTE}`,
  daemonGit: `/api/projects/${E_P}/daemons/${E_D}/git`,
  daemonGitReuse: `/api/projects/${E_P}/daemons/${E_D}/git?reuse=%2Fhome%2Ffixture`,
  checkouts: `/api/projects/${E_P}/checkouts`,
}

const ok = (body) => ({ status: 200, body })

// ---- unconditional: the extraction refuses a text without the pinned shape -----------------------
const FAKE_VIEW = `${'  function before() {}\n\n'}  async function loadDiffPatch(trace, path, key) {\n` +
  '    const state = reviewState(trace);\n    const generation = state.generation;\n' +
  '    const loading = { state: \'loading\', trace, path };\n    diffPatches.set(key, loading);\n    let entry;\n    try {\n' +
  '      const body = await fetchDiff(trace, path);\n' +
  '      entry = typeof body?.patch === \'string\' ? { state: \'ok\' } : { state: \'error\' };\n' +
  '      if (diffPatches.get(key) !== loading) return;\n' +
  '      if (generation === state.generation && typeof body?.undo === \'string\') state.undo = body.undo;\n' +
  '    } catch {\n      entry = { state: \'error\' };\n    }\n' +
  '    if (diffPatches.get(key) === loading) diffPatches.set(key, { ...entry, trace, path });\n  }\n\n' +
  '  function toggleDiffPanel(entry, item, path, viewKey) {\n  }\n'

describe('helpers without CANOPUS', () => {
  test('a control counts only when the first line of the message is exactly its code', () => {
    assertControl('control.identity.undo', 'control.identity.undo')
    assertControl('url.checkout.setup\n\n+ actual - expected', 'url.checkout.setup')
    assert.throws(() => assertControl('control.identity.undo\n\ndiff', 'control.identity'), /another assertion/)
    assert.throws(() => assertControl('control.generation\n\ndiff', 'control.identity.undo'), /another assertion/)
    assert.throws(() => assertControl('control.identity.undo.extra', 'control.identity.undo'), /another assertion/)
    assert.throws(() => assertControl('x control.identity.undo', 'control.identity.undo'), /another assertion/)
    assert.throws(() => assertControl(null, 'control.identity.undo'), /the control survived/)
  })
  test('a control that ends without a failed assertion survived; other errors are not counted', async () => {
    assert.equal(await controlFailure(async () => {}), null, 'controlFailure.nothingFailed')
    assert.equal(await controlFailure(() => { assert.equal(1, 2, 'some.code') }), 'some.code\n\n1 !== 2\n', 'controlFailure.assertion')
    await assert.rejects(controlFailure(() => { throw new TypeError('fixture: import broke') }), TypeError, 'controlFailure.rethrows')
    await assert.rejects(controlFailure(() => Promise.reject(new SyntaxError('fixture: bad copy'))), SyntaxError, 'controlFailure.rethrowsSyntax')
  })
  test('the gateway records every init as it was passed', async () => {
    const gateway = createGateway({ '/x': { status: 200, body: null } })
    const init = { method: 'GET', cache: 'no-store', headers: {} }
    await gateway.fetchFn()('/x', init)
    await gateway.fetchFn()('/x', init)
    assertInits(gateway.counters, [init, init], 'gateway.inits')
    assertGateway(gateway.counters, [{ url: '/x', method: 'GET' }, { url: '/x', method: 'GET' }], 'gateway.inits')
  })
})

describe('extraction signature', () => {
  test('a text with both anchors and the pinned fragments passes', () => {
    assert.match(extractLoadDiffPatch(FAKE_VIEW), /^  async function loadDiffPatch\(trace, path, key\) \{\n/)
  })
  test('a missing or doubled anchor fails instead of guessing', () => {
    assert.throws(() => extractLoadDiffPatch(''), /anchors are not unique/)
    assert.throws(() => extractLoadDiffPatch(FAKE_VIEW + FAKE_VIEW), /anchors are not unique/)
    assert.throws(() => extractLoadDiffPatch(FAKE_VIEW.replace('toggleDiffPanel', 'other')), /anchors are not unique/)
  })
  test('a dropped loading check or undo guard fails as a changed signature', () => {
    assert.throws(() => extractLoadDiffPatch(FAKE_VIEW.replace('if (diffPatches.get(key) !== loading) return;\n', '')), /signature changed/)
    assert.throws(() => extractLoadDiffPatch(FAKE_VIEW.replace('generation === state.generation && ', '')), /signature changed/)
  })
})

describe(`Canopus ${REF_SHA.slice(0, 8)} read from CANOPUS`, { skip: process.env.CANOPUS ? false : 'CANOPUS is not set' }, () => {
  let scratch, sources, createProjectsApi, mount, sealed, readError

  // A wrong repository or SHA is a failure of every dependent test, never a skip or a cancellation.
  before(async () => {
    try {
      sources = readReference()
      sealed = sealGlobalFetch()
      scratch = await makeScratch()
      const projects = await loadProjects(scratch.dir, sources)
      createProjectsApi = projects.createProjectsApi
      mount = await loadDiffPatch(scratch.dir, extractLoadDiffPatch(sources.view))
    } catch (error) {
      readError = error
    }
  })

  beforeEach(() => { if (readError) throw readError })

  after(async () => {
    if (scratch) await scratch.remove()
    let touched = 0
    try {
      if (scratch) await scratch.remove()
    } finally {
      // restore global fetch even when removing the scratch directory fails
      touched = sealed?.touched.count ?? 0
      sealed?.restore()
    }
    if (sealed) assert.equal(touched, 0, 'the reference never touched global fetch')
    if (readError) throw readError
  })

  const open = (routes, failText) => {
    const gateway = createGateway(routes)
    return { api: createProjectsApi(gateway.fetchFn, failText), counters: gateway.counters }
  }

  // ---- request sweep: exact URLs and init --------------------------------------------------------
  // [code, expected call, call to make]
  const SWEEP = [
    ['url.repos.list', URLS.repos, (api) => api.listResultRepos(), RAW],
    ['url.repos.inspect', URLS.reposInspect, (api) => api.inspectResultRepo(WIN), RAW],
    ['url.projects.list', URLS.list, (api) => api.list(), { ok: true, projects: [] }],
    ['url.projects.get', URLS.get, (api) => api.get(P_ID), { ok: true, project: PROJECT_EMPTY_MODEL }],
    ['url.fs.root', URLS.fsRoot, (api) => api.fsList(), FOLDERS_EMPTY],
    ['url.fs.roots', URLS.fsRoots, (api) => api.fsList('', { roots: true }), FOLDERS_EMPTY],
    ['url.fs.root.slash', URLS.fsSlash, (api) => api.fsList('/'), FOLDERS_EMPTY],
    ['url.fs.special', URLS.fsSpecial, (api) => api.fsList(SPECIAL), FOLDERS_EMPTY],
    ['url.fs.windows', URLS.fsWin, (api) => api.fsList(WIN), FOLDERS_EMPTY],
    ['url.fs.git.special', URLS.gitSpecial, (api) => api.fsGit(SPECIAL), FS_GIT_EMPTY],
    ['url.fs.git.windows', URLS.gitWin, (api) => api.fsGit(WIN), FS_GIT_EMPTY],
    ['url.checkout.root', URLS.checkoutRoot, (api) => api.checkoutFolders(P_ID, D_ID), FOLDERS_EMPTY],
    ['url.checkout.setup', URLS.checkoutSetup, (api) => api.checkoutFolders(P_ID, D_ID, SPECIAL, true), FOLDERS_EMPTY],
    ['url.daemon.folders', URLS.daemonFolders, (api) => api.daemonFolders(D_ID, REMOTE), FOLDERS_EMPTY],
    ['url.daemon.check', URLS.daemonCheck, (api) => api.daemonCheck(D_ID, REMOTE), { ok: true, path: REMOTE }],
    ['url.daemon.git', URLS.daemonGit, (api) => api.daemonGit(P_ID, D_ID), GIT_EMPTY],
    ['url.daemon.git.reuse', URLS.daemonGitReuse, (api) => api.daemonGit(P_ID, D_ID, '/home/fixture'), GIT_EMPTY],
    ['url.checkouts', URLS.checkouts, (api) => api.checkouts(P_ID), RAW],
  ]

  // One call per sweep row; every real { url, init } is handed to `seen` with the row code.
  // Results are compared only over the gateway: a recording fetch answers every URL with the same empty body.
  const runSweep = async (api, seen, withResults) => {
    for (const [code, url, make, expected] of SWEEP) {
      const result = await make(api)
      if (withResults) check(result, expected, code)
      check(await seen(), { url, init: GET_INIT }, code)
    }
  }

  test('request sweep: 18 rows, exact URLs and init for Unicode, space, +, #, ?, root and both folder kinds', async () => {
    const { api, counters } = open(Object.fromEntries(SWEEP.map(([, url]) => [url, ok({})])))
    await runSweep(api, async () => ({ url: counters.calls.at(-1).url, init: counters.inits.at(-1) }), true)
    assertGateway(counters, SWEEP.map(([, url]) => ({ url, method: 'GET' })), 'sweep')
    assertInits(counters, SWEEP.map(() => GET_INIT), 'sweep')
    check({ fetchFn: counters.fetchFn, hits: counters.hits, rejected: counters.rejected }, { fetchFn: 18, hits: 18, rejected: [] }, 'sweep.counters')
  })

  // ---- list, get --------------------------------------------------------------------------------
  test('list: full and short projects, garbage filtered, unknown and empty bodies', async () => {
    const listBody = { projects: [PROJECT_FULL, null, { id: '' }, { id: 5 }, { id: 'p2', folders: 'x' }, 'junk'], other: 1 }
    const { api, counters } = open({ [URLS.list]: ok(listBody), [URLS.get]: ok(PROJECT_FULL) })
    const r = await api.list()
    check(r.projects.length, 2, 'list.count')
    check(r.projects[0], PROJECT_FULL_MODEL, 'list.full')
    check(r.projects[0].env, 'A=1\n', 'list.env.kept') // env_keys is absent here, so the value stays as the server sent it
    check(r.projects[1], { ...PROJECT_EMPTY_MODEL, id: 'p2' }, 'list.garbage')
    assert.equal(Object.keys(r).join(), 'ok,projects', 'list.keys')
    const g = await api.get(P_ID)
    check(g, { ok: true, project: PROJECT_FULL_MODEL }, 'get.full')
    assertGateway(counters, [{ url: URLS.list, method: 'GET' }, { url: URLS.get, method: 'GET' }], 'list/get')
  })

  test('list: env_keys carries only names; env values are not invented', async () => {
    const { api } = open({ [URLS.list]: ok({ projects: [{ id: 'p1', env_keys: ['A', 3, 'B'], folders: [{ path: '/a' }] }] }) })
    check(await api.list(), { ok: true, projects: [{ id: 'p1', name: '', folders: [{ path: '/a', worktree: false }], env: '', worktreesDir: '', envKeys: ['A', 'B'] }] }, 'list.env_keys')
  })

  test('list and get: unknown body shapes become empty, null body is an empty project', async () => {
    for (const body of [null, {}, { projects: {} }, [], 'text', { projects: null }]) {
      const { api } = open({ [URLS.list]: ok(body) })
      check(await api.list(), { ok: true, projects: [] }, 'list.unknown')
    }
    const { api } = open({ [URLS.get]: ok(null) })
    check(await api.get(P_ID), { ok: true, project: PROJECT_EMPTY_MODEL }, 'get.null')
  })

  // ---- failures: status, payload, network -------------------------------------------------------
  test('status errors keep status and the server text; empty text falls back', async () => {
    const cases = [
      [{ status: 404, body: { error: ' Не найдено ' } }, { ok: false, status: 404, error: 'Не найдено' }],
      [{ status: 404, body: { error: '  ' } }, { ok: false, status: 404, error: `${FAIL} (404)` }],
      [{ status: 500 }, { ok: false, status: 500, error: `${FAIL} (500)` }],
      [{ status: 500, broken: true }, { ok: false, status: 500, error: `${FAIL} (500)` }],
      [{ status: 400, body: { error: 5 } }, { ok: false, status: 400, error: `${FAIL} (400)` }],
    ]
    for (const [reply, expected] of cases) {
      const { api, counters } = open({ [URLS.get]: reply })
      check(await api.get(P_ID), expected, 'status.error')
      assertGateway(counters, [{ url: URLS.get, method: 'GET' }], 'status.error')
    }
    const { api } = open({ [URLS.get]: ok({ error: ' Не найдено ' }) })
    check(await api.get(P_ID), { ok: true, project: PROJECT_EMPTY_MODEL }, 'status.200-is-not-an-error')
  })

  test('network failure and a throwing fetch give status 0 with the stock fail text', async () => {
    const { api, counters } = open({ [URLS.list]: { throw: new TypeError('fixture: offline') } })
    check(await api.list(), { ok: false, status: 0, error: FAIL }, 'network.status0')
    check(await api.list(), { ok: false, status: 0, error: FAIL }, 'network.status0.again')
    assertGateway(counters, [1, 2].map(() => ({ url: URLS.list, method: 'GET' })), 'network.status0')
    let reads = 0
    const broken = createProjectsApi(() => { reads += 1; throw new TypeError('fixture: no fetch today') })
    check(await broken.fsList(), { ok: false, status: 0, error: FAIL }, 'network.fetchFnThrows')
    check(await broken.fsGit(SPECIAL), { ok: false, isRepo: false, branch: '', error: FAIL }, 'network.fetchFnThrows.fsGit')
    check(await broken.daemonGit(P_ID, D_ID), { ok: false, status: 0, error: FAIL }, 'network.fetchFnThrows.daemonGit')
    assert.equal(reads, 3, 'network.fetchFnThrows.reads')
  })

  test('a custom fail text replaces the stock one', async () => {
    const { api } = open({ [URLS.list]: { throw: new TypeError('offline') } }, 'Шлюз недоступен')
    check(await api.list(), { ok: false, status: 0, error: 'Шлюз недоступен' }, 'failText.custom')
    const other = open({ [URLS.list]: { status: 503 } }, 'Шлюз недоступен')
    check(await other.api.list(), { ok: false, status: 503, error: 'Шлюз недоступен (503)' }, 'failText.custom.status')
  })

  test('fetchFn is read at every call, so a swapped gateway is honoured', async () => {
    const first = createGateway({ [URLS.list]: ok({ projects: [{ id: 'first' }] }) })
    const second = createGateway({ [URLS.list]: ok({ projects: [{ id: 'second' }] }) })
    let reads = 0
    const api = createProjectsApi(() => { reads += 1; return reads % 2 ? first.fetchFn() : second.fetchFn() })
    assert.deepEqual((await api.list()).projects.map((p) => p.id), ['first'], 'fetchFn.swap.first')
    assert.deepEqual((await api.list()).projects.map((p) => p.id), ['second'], 'fetchFn.swap.second')
    assert.equal(first.counters.fetchFn, 1, 'fetchFn.swap.firstReads')
    assert.equal(first.counters.hits, 1, 'fetchFn.swap.firstHits')
    assert.equal(second.counters.hits, 1, 'fetchFn.swap.secondHits')
    assert.equal(reads, 2, 'fetchFn.swap.reads')
  })

  test('a non-GET or an unexpected URL makes the gateway throw and the API report a failure', async () => {
    const { api, counters } = open({})
    check(await api.update(P_ID, { name: 'x' }), { ok: false, status: 0, error: FAIL }, 'gateway.nonGet')
    check(await api.fsList('no such path'), { ok: false, status: 0, error: FAIL }, 'gateway.unexpectedUrl')
    check(await api.fsList('no such path'), { ok: false, status: 0, error: FAIL }, 'gateway.unexpectedUrl')
    check(counters.rejected.length, 3, 'gateway.rejected.count')
    check(counters.rejected[0], { reason: 'method', url: URLS.get, method: 'PUT' }, 'gateway.rejected.method')
    check(counters.rejected[1], { reason: 'url', url: '/api/fs/list?path=no%20such%20path' }, 'gateway.rejected.url')
    check(counters.rejected[2], { reason: 'url', url: '/api/fs/list?path=no%20such%20path' }, 'gateway.rejected.url.again')
    assert.equal(counters.hits, 0, 'gateway.rejected.hits')
  })

  // ---- folders ----------------------------------------------------------------------------------
  test('fsList: normalisation of the answer, filtering, safe root listing', async () => {
    const { api, counters } = open({
      [URLS.fsRoot]: ok(FOLDERS_BODY), [URLS.fsRoots]: ok({}), [URLS.fsSlash]: ok(null),
      [URLS.fsSpecial]: ok({ path: ' d:\\work\\app\\', repository: '/repo', last: 5, parent: 7, entries: null, recent: 'x' }),
    })
    check(await api.fsList(), FOLDERS_MODEL, 'fs.model')
    check(await api.fsList('', { roots: true }), FOLDERS_EMPTY, 'fs.emptyBody')
    check(await api.fsList('/'), FOLDERS_EMPTY, 'fs.nullBody')
    check(await api.fsList(SPECIAL), { ...FOLDERS_EMPTY, path: 'D:/work/app', repository: '/repo' }, 'fs.wrongTypes')
    assertGateway(counters, [URLS.fsRoot, URLS.fsRoots, URLS.fsSlash, URLS.fsSpecial].map((url) => ({ url, method: 'GET' })), 'fsList')
  })

  test('a local folder is listed through /api/fs and a remote one through the daemon', async () => {
    const local = open({ [URLS.fsSpecial]: ok({ path: SPECIAL, parent: '/home/fixture' }) })
    check(await local.api.fsList(SPECIAL), { ...FOLDERS_EMPTY, path: SPECIAL, parent: '/home/fixture' }, 'local.fsList')
    const remote = open({ [URLS.daemonFolders]: ok({ path: REMOTE, parent: '/home/fixture' }) })
    check(await remote.api.daemonFolders(D_ID, REMOTE), { ...FOLDERS_EMPTY, path: REMOTE, parent: '/home/fixture' }, 'remote.daemonFolders')
    const checkout = open({ [URLS.checkoutSetup]: ok({ path: SPECIAL, parent: '/home/fixture' }) })
    check(await checkout.api.checkoutFolders(P_ID, D_ID, SPECIAL, true), { ...FOLDERS_EMPTY, path: SPECIAL, parent: '/home/fixture' }, 'remote.checkoutFolders')
    check(local.counters.calls[0].url.includes('/daemons/'), false, 'local.noDaemon')
    check(remote.counters.calls[0].url.includes('/daemons/'), true, 'remote.daemonInUrl')
  })

  test('checkoutFolders without setup and daemonFolders with an empty path ask for the root', async () => {
    const { api, counters } = open({ [URLS.checkoutRoot]: ok({}), [URLS.daemonFolders.slice(0, -E_REMOTE.length)]: ok({}) })
    check(await api.checkoutFolders(P_ID, D_ID), FOLDERS_EMPTY, 'checkout.root')
    check(await api.daemonFolders(D_ID), FOLDERS_EMPTY, 'daemonFolders.root')
    assertGateway(counters, [{ url: URLS.checkoutRoot, method: 'GET' }, { url: URLS.daemonFolders.slice(0, -E_REMOTE.length), method: 'GET' }], 'folder.roots')
  })

  test('error of a folder listing is passed as it is, without the folder fields', async () => {
    const { api } = open({ [URLS.daemonFolders]: { status: 403, body: { error: 'Демон недоступен' } } })
    check(await api.daemonFolders(D_ID, REMOTE), { ok: false, status: 403, error: 'Демон недоступен' }, 'folders.error')
  })

  // ---- git --------------------------------------------------------------------------------------
  test('fsGit and daemonGit: branch, dirty, sources, worktrees and worktree_inventory', async () => {
    const { api, counters } = open({ [URLS.gitSpecial]: ok(GIT_BODY), [URLS.daemonGit]: ok(GIT_BODY), [URLS.daemonGitReuse]: ok({}) })
    check(await api.fsGit(SPECIAL), { ok: true, isRepo: true, branch: '', sources: ['a'] }, 'fsGit.model')
    check(await api.daemonGit(P_ID, D_ID), GIT_MODEL, 'daemonGit.model')
    check(await api.daemonGit(P_ID, D_ID, '/home/fixture'), GIT_EMPTY, 'daemonGit.emptyBody')
    assertGateway(counters, [URLS.gitSpecial, URLS.daemonGit, URLS.daemonGitReuse].map((url) => ({ url, method: 'GET' })), 'git')
  })

  test('git: branch is kept as sent, non-repo answers, failure shapes differ by method', async () => {
    const { api } = open({ [URLS.gitWin]: ok({ is_repo: 'yes', branch: ' main ', sources: 'a' }), [URLS.daemonGitReuse]: ok({ is_repo: 1 }) })
    check(await api.fsGit(WIN), { ok: true, isRepo: false, branch: ' main ', sources: [] }, 'fsGit.types')
    const failed = open({ [URLS.gitWin]: { status: 500 } })
    check(await failed.api.fsGit(WIN), { ok: false, isRepo: false, branch: '', error: `${FAIL} (500)` }, 'fsGit.failure')
    const reuse = open({ [`/api/projects/${E_P}/daemons/${E_D}/git?reuse=${E_WIN}`]: { status: 500 } })
    check(await reuse.api.daemonGit(P_ID, D_ID, WIN), { ok: false, status: 500, error: `${FAIL} (500)` }, 'daemonGit.reuse.failure')
  })

  test('daemonGit failure keeps status and has no git fields; daemonCheck falls back to the asked path', async () => {
    const { api } = open({ [URLS.daemonGit]: { status: 409, body: { error: 'Папка занята' } } })
    check(await api.daemonGit(P_ID, D_ID), { ok: false, status: 409, error: 'Папка занята' }, 'daemonGit.failure')
    const asks = open({ [URLS.daemonCheck]: ok({ path: ' d:\\w\\ ' }), [`/api/daemons/${E_D}/checkout?path=%2Fplain`]: ok({}) })
    check(await asks.api.daemonCheck(D_ID, REMOTE), { ok: true, path: 'D:/w' }, 'daemonCheck.normalized')
    check(await asks.api.daemonCheck(D_ID, '/plain'), { ok: true, path: '/plain' }, 'daemonCheck.fallback')
  })

  test('checkouts and result repositories pass the body through untouched', async () => {
    const body = { checkouts: [{ daemon_id: 'local', path: 'd:/a', repository: 'r', branch: 'x', extra: 1 }] }
    const repos = { repositories: [{ path: 'd:/r', branches: ['main'] }] }
    const { api, counters } = open({ [URLS.checkouts]: ok(body), [URLS.repos]: ok(repos), [URLS.reposInspect]: ok({ is_repository: true }) })
    check(await api.checkouts(P_ID), { ok: true, status: 200, body }, 'checkouts.raw')
    check(await api.listResultRepos(), { ok: true, status: 200, body: repos }, 'repos.raw')
    check(await api.inspectResultRepo(WIN), { ok: true, status: 200, body: { is_repository: true } }, 'repos.inspect.raw')
    assertGateway(counters, [URLS.checkouts, URLS.repos, URLS.reposInspect].map((url) => ({ url, method: 'GET' })), 'raw')
  })

  // ---- concurrency of API instances -------------------------------------------------------------
  test('two API instances interleave on separate gateways without crossing answers', async () => {
    const a = deferred(), b = deferred(), c = deferred(), d = deferred()
    const left = open({ [URLS.list]: () => a.promise, [URLS.fsSpecial]: () => c.promise })
    const right = open({ [URLS.list]: () => b.promise, [URLS.daemonFolders]: () => d.promise })
    const work = Promise.all([left.api.list(), right.api.list(), left.api.fsList(SPECIAL), right.api.daemonFolders(D_ID, REMOTE)])
    check(left.counters.calls.length, 2, 'interleave.left.started')
    check(right.counters.calls.length, 2, 'interleave.right.started')
    d.resolve(ok({ path: REMOTE })); b.resolve(ok({ projects: [{ id: 'right' }] }))
    c.resolve(ok({ path: SPECIAL })); a.resolve(ok({ projects: [{ id: 'left' }] }))
    const [l1, r1, l2, r2] = await work
    check(l1.projects.map((p) => p.id), ['left'], 'interleave.left.list')
    check(r1.projects.map((p) => p.id), ['right'], 'interleave.right.list')
    check(l2.path, SPECIAL, 'interleave.left.folders')
    check(r2.path, REMOTE, 'interleave.right.folders')
    assertGateway(left.counters, [{ url: URLS.list, method: 'GET' }, { url: URLS.fsSpecial, method: 'GET' }], 'interleave.left')
    assertGateway(right.counters, [{ url: URLS.list, method: 'GET' }, { url: URLS.daemonFolders, method: 'GET' }], 'interleave.right')
  })

  // ---- loadDiffPatch: an isolated instance per opening -------------------------------------------
  const loading = (path) => ({ state: 'loading', trace: 'tr1', path })
  const okEntry = (path, patch, extra = {}) => ({ state: 'ok', patch, truncated: extra.truncated === true, reviewable: Array.isArray(extra.hunks), hunks: extra.hunks || [], trace: 'tr1', path })
  const errorEntry = (path, error) => ({ state: 'error', error, trace: 'tr1', path })

  test('loadDiffPatch: full patch, empty patch, truncated patch', async () => {
    const hunks = [{ file: 'a.js' }]
    const full = openInstance(mount, { queue: [{ patch: '@@ -1 +1 @@\n-b\n+a\n', hunks, undo: 'undo:full' }] })
    const run = full.loadDiffPatch('tr1', '/f', 'k1')
    check([...full.diffPatches], [['k1', loading('/f')]], 'diff.loading.entry')
    check(full.calls, [{ trace: 'tr1', path: '/f' }], 'diff.loading.fetch')
    await run
    check([...full.diffPatches], [['k1', okEntry('/f', '@@ -1 +1 @@\n-b\n+a\n', { hunks })]], 'diff.full.entry')
    check(full.state.undo, 'undo:full', 'diff.full.undo')
    check(full.state.generation, 'g1', 'diff.full.generation')

    const empty = openInstance(mount, { queue: [{ patch: '', undo: 'undo:empty' }] })
    await empty.loadDiffPatch('tr1', '', 'k1')
    check(empty.diffPatches.get('k1'), okEntry('', ''), 'diff.empty.entry')
    check(empty.state.undo, 'undo:empty', 'diff.empty.undo')

    const cut = openInstance(mount, { queue: [{ patch: 'p', truncated: true, hunks: 'not an array', undo: 'undo:cut' }] })
    await cut.loadDiffPatch('tr1', '/f', 'k1')
    check(cut.diffPatches.get('k1'), okEntry('/f', 'p', { truncated: true }), 'diff.truncated.entry')
    check(cut.state.undo, 'undo:cut', 'diff.truncated.undo')
  })

  test('loadDiffPatch: hunks and truncated are only true for the strict shapes', async () => {
    const inst = openInstance(mount, { queue: [{ patch: 'p', truncated: 'yes', hunks: null, undo: 5 }] })
    await inst.loadDiffPatch('tr1', '/f', 'k1')
    check(inst.diffPatches.get('k1'), okEntry('/f', 'p'), 'diff.strict.entry')
    check(inst.state.undo, 'undo:none', 'diff.strict.undoNotString')
  })

  test('loadDiffPatch: error messages, missing patch, undo untouched', async () => {
    // undo follows any answer carrying a string undo, the entry state does not matter: stock boundary.
    for (const [body, entry, undo] of [
      [{ error: 'файл бинарный', undo: 'undo:x' }, errorEntry('/f', 'T[diffs.error_why why=файл бинарный]'), 'undo:x'],
      [{ error: '', undo: 'undo:x' }, errorEntry('/f', 'T[diffs.error]'), 'undo:x'],
      [{}, errorEntry('/f', 'T[diffs.error]'), 'undo:none'],
      [null, errorEntry('/f', 'T[diffs.error]'), 'undo:none'],
      [{ patch: 5, error: 'нет', undo: 7 }, errorEntry('/f', 'T[diffs.error_why why=нет]'), 'undo:none'],
    ]) {
      const inst = openInstance(mount, { queue: [body] })
      await inst.loadDiffPatch('tr1', '/f', 'k1')
      check(inst.diffPatches.get('k1'), entry, 'diff.error.entry')
      check(inst.state.undo, undo, 'diff.error.undo')
    }
    const thrown = openInstance(mount, { queue: [() => { throw new TypeError('fixture: read refused') }] })
    await thrown.loadDiffPatch('tr1', '/f', 'k1')
    check(thrown.diffPatches.get('k1'), errorEntry('/f', 'T[diffs.error]'), 'diff.throw.entry')
    check(thrown.state.undo, 'undo:none', 'diff.throw.undoUntouched')
  })

  test('loadDiffPatch: two parallel loads of one key, A then B, older answer arrives last', async () => {
    const a = deferred(), b = deferred()
    const inst = openInstance(mount, { queue: [a.promise, b.promise] })
    const first = inst.loadDiffPatch('tr1', '/a', 'k')
    const second = inst.loadDiffPatch('tr1', '/b', 'k')
    const secondLoading = inst.diffPatches.get('k')
    check(secondLoading, loading('/b'), 'replace.loading.entry')
    b.resolve({ patch: 'B', undo: 'undo:B' })
    await second
    check(inst.diffPatches.get('k'), okEntry('/b', 'B'), 'replace.newer.entry')
    check(inst.state.undo, 'undo:B', 'replace.newer.undo')
    a.resolve({ patch: 'A', undo: 'undo:A' })
    await first
    check(inst.diffPatches.get('k'), okEntry('/b', 'B'), 'replace.identity.stale')
    check(inst.state.undo, 'undo:B', 'replace.identity.undo')
    check(inst.diffPatches.size, 1, 'replace.identity.size')
    check(inst.calls, [{ trace: 'tr1', path: '/a' }, { trace: 'tr1', path: '/b' }], 'replace.calls')
  })

  test('loadDiffPatch: two parallel loads of one key, older answer arrives first', async () => {
    const a = deferred(), b = deferred()
    const inst = openInstance(mount, { queue: [a.promise, b.promise] })
    const first = inst.loadDiffPatch('tr1', '/a', 'k')
    const second = inst.loadDiffPatch('tr1', '/b', 'k')
    const holder = inst.diffPatches.get('k')
    a.resolve({ patch: 'A', undo: 'undo:A' })
    await first
    check(inst.diffPatches.get('k'), holder, 'replace.olderFirst.stillLoading')
    check(inst.diffPatches.get('k'), loading('/b'), 'replace.olderFirst.entry')
    check(inst.state.undo, 'undo:none', 'replace.olderFirst.undo')
    b.resolve({ patch: 'B', undo: 'undo:B' })
    await second
    check(inst.diffPatches.get('k'), okEntry('/b', 'B'), 'replace.olderFirst.final')
    check(inst.state.undo, 'undo:B', 'replace.olderFirst.finalUndo')
  })

  test('loadDiffPatch: a stale failure or stale thrown read never replaces the newer loading entry', async () => {
    for (const stale of [{ error: 'старая' }, () => { throw new TypeError('fixture: old read refused') }]) {
      const b = deferred()
      const inst = openInstance(mount, { queue: [stale, b.promise] })
      const first = inst.loadDiffPatch('tr1', '/a', 'k')
      const second = inst.loadDiffPatch('tr1', '/b', 'k')
      const holder = inst.diffPatches.get('k')
      await first
      check(inst.diffPatches.get('k'), holder, 'replace.staleFailure.identity')
      b.resolve({ patch: 'B', undo: 'undo:B' })
      await second
      check(inst.diffPatches.get('k'), okEntry('/b', 'B'), 'replace.staleFailure.final')
      check(inst.state.undo, 'undo:B', 'replace.staleFailure.undo')
    }
  })

  test('loadDiffPatch: two different keys are independent, undo holds the last answer', async () => {
    const a = deferred(), b = deferred()
    const inst = openInstance(mount, { queue: [a.promise, b.promise] })
    const ra = inst.loadDiffPatch('tr1', '/a', 'ka')
    const rb = inst.loadDiffPatch('tr1', '/b', 'kb')
    check([...inst.diffPatches.keys()].sort(), ['ka', 'kb'], 'keys.loading')
    b.resolve({ patch: 'B', undo: 'undo:B' })
    await rb
    check(inst.diffPatches.get('ka'), loading('/a'), 'keys.a.stillLoading')
    check(inst.diffPatches.get('kb'), okEntry('/b', 'B'), 'keys.b.done')
    a.resolve({ patch: 'A', undo: 'undo:A' })
    await ra
    check(inst.diffPatches.get('ka'), okEntry('/a', 'A'), 'keys.a.done')
    check(inst.diffPatches.get('kb'), okEntry('/b', 'B'), 'keys.b.kept')
    check(inst.state.undo, 'undo:A', 'keys.undo.last')
  })

  // Pinned before any change: the stock function fills the map after the generation moved on
  // while undo keeps its old value. Reported, not repaired: the reference stays as it is.
  test('loadDiffPatch characterisation: generation moved during the load, the answer still fills the map', async () => {
    const answer = deferred()
    const inst = openInstance(mount, { queue: [answer.promise] })
    const run = inst.loadDiffPatch('tr1', '/f', 'k1')
    inst.state.generation = 'g2'
    inst.state.undo = 'undo:g2'
    answer.resolve({ patch: 'from-g1', hunks: [], undo: 'undo:stale' })
    await run
    check(inst.diffPatches.get('k1'), okEntry('/f', 'from-g1', { hunks: [] }), 'generation.stalePatch.filled')
    check(inst.state.undo, 'undo:g2', 'generation.undo.kept')
  })

  test('loadDiffPatch: several instances interleave without leaking into each other', async () => {
    const gates = Array.from({ length: 4 }, deferred)
    const instances = gates.map((_, i) => openInstance(mount, { generation: `g${i}`, undo: `undo:${i}`, queue: [gates[i].promise] }))
    const runs = instances.map((inst, i) => inst.loadDiffPatch('tr1', `/p ${i}`, 'shared-key'))
    for (const [i, inst] of instances.entries()) {
      check(inst.diffPatches.get('shared-key'), loading(`/p ${i}`), 'isolation.loading')
      check(inst.calls, [{ trace: 'tr1', path: `/p ${i}` }], 'isolation.calls')
    }
    for (const i of [2, 0, 3, 1]) {
      gates[i].resolve({ patch: `P${i}`, undo: `undo:answer${i}` })
      await runs[i]
    }
    for (const [i, inst] of instances.entries()) {
      check(inst.diffPatches.size, 1, 'isolation.size')
      check(inst.diffPatches.get('shared-key'), okEntry(`/p ${i}`, `P${i}`), 'isolation.entry')
      check(inst.state.undo, `undo:answer${i}`, 'isolation.undo')
    }
  })

  test('mount refuses ports that are not the four the function closes over', () => {
    assert.throws(() => mount({}), TypeError, 'mount.noPorts')
    assert.throws(() => mount({ reviewState: () => ({}), diffPatches: new Map(), fetchDiff: async () => null, t: null }), TypeError, 'mount.tNotFunction')
    assert.throws(() => mount({ reviewState: () => ({}), diffPatches: {}, fetchDiff: async () => null, t: (k) => k }), TypeError, 'mount.mapNotMap')
  })

  // ---- negative controls on temporary copies ----------------------------------------------------
  // [name, file, from, to, code of the assertion that must fail]
  const API_CONTROLS = [
    ['checkoutFolders loses &setup=1', 'projectsApi', "+ (setup ? '&setup=1' : '')", '', 'url.checkout.setup'],
    ['GET loses cache no-store', 'projectsApi', "cache: 'no-store', ", '', 'url.repos.list'],
    ['daemonGit keeps non-string worktrees', 'projectsApi', ".filter(path => typeof path === 'string')", '', 'git.worktrees.filter'],
  ]
  const VIEW_CONTROLS = [
    ['the loading identity check before undo is removed', "      if (diffPatches.get(key) !== loading) return;\n", '', 'control.identity.undo'],
    ['the generation guard of undo is removed', 'generation === state.generation && ', '', 'control.generation'],
  ]

  for (const [name, file, from, to, code] of API_CONTROLS) {
    test(`control: ${name} is caught by "${code}"`, async () => {
      const changed = { ...sources, [file]: mutate(sources[file], from, to) }
      const dir = join(scratch.dir, `control ${code}`)
      const loaded = await loadProjects(dir, changed)
      const message = await controlFailure(async () => {
        const calls = []
        // the same sweep checks as the positive test, over a recording fetch that answers anything
        await runSweep(loaded.createProjectsApi(() => async (url, init) => {
          calls.push({ url, init }); return { ok: true, status: 200, json: async () => null }
        }), async () => calls.pop(), false)
        const gateway = createGateway({ [URLS.daemonGit]: ok(GIT_BODY) })
        check(await loaded.createProjectsApi(gateway.fetchFn).daemonGit(P_ID, D_ID), GIT_MODEL, 'git.worktrees.filter')
      })
      assertControl(message, code)
    })
  }

  for (const [name, from, to, code] of VIEW_CONTROLS) {
    test(`control: ${name} is caught by "${code}"`, async () => {
      const dir = join(scratch.dir, `control ${code}`)
      const changedMount = await loadDiffPatch(dir, mutate(extractLoadDiffPatch(sources.view), from, to))
      const message = await controlFailure(async () => {
        const b = deferred()
        const inst = openInstance(changedMount, { queue: [{ patch: 'A', undo: 'undo:A' }, b.promise] })
        const first = inst.loadDiffPatch('tr1', '/a', 'k')
        const second = inst.loadDiffPatch('tr1', '/b', 'k')
        await first
        check(inst.diffPatches.get('k'), loading('/b'), 'control.identity')
        check(inst.state.undo, 'undo:none', 'control.identity.undo')
        b.resolve({ patch: 'B', undo: 'undo:B' })
        await second
        const answer = deferred()
        const moved = openInstance(changedMount, { queue: [answer.promise] })
        const run = moved.loadDiffPatch('tr1', '/f', 'k')
        moved.state.generation = 'g2'
        answer.resolve({ patch: 'p', undo: 'undo:stale' })
        await run
        check(moved.state.undo, 'undo:none', 'control.generation')
      })
      assertControl(message, code)
    })
  }
})
