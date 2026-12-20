// External consumer: one reply with a picture, a fake recipient and a paged history.
// Whether to send and whether an acknowledgement counts is decided by the
// ReplicaDelivery session. The host checks the attempt address and stores data.
import {bindComposer, fitTextarea, bindAttachments, trackDrafts, mergeRowPage,
        bindReadingPosition} from 'nova-ui-client'
import {loadSession} from 'alula/session'
import {assertContract} from 'alula/contract'

const expected = {
  profile:'alula/session/1', machine:'ReplicaDelivery', revision:1, alula_version:'0.34',
  data:[{name:'attempt',type:'str'},{name:'replica',type:'str'}],
  initial:'Ready', ends:{result:'str'},
  states:[{name:'Ready',kind:'appeal'},{name:'Sending',kind:'appeal'},
    {name:'Uncertain',kind:'appeal'},{name:'Accepted',kind:'end'},{name:'Rejected',kind:'end'}],
  parties:[{name:'host',id:'host',kind:'free_input',signals:[
    {name:'submit',fields:[{name:'text',type:'str'}]},
    {name:'accepted',fields:[{name:'id',type:'str'}]},
    {name:'receipt',fields:[{name:'id',type:'str'}]},
    {name:'lost',fields:[]},{name:'rejected',fields:[]}]}]
}
const statusText = {none:'Скрипты не подключены.', Ready:'Готово к отправке.', Sending:'Отправка…',
  Uncertain:'Квитанция не получена.', Accepted:'Доставлено.', Rejected:'Отклонено.'}

const $ = name => document.querySelector('#' + name)
const input = $('text'), list = $('history'), port = $('port')
const runId = new URLSearchParams(location.search).get('run') ?? 'default'
if (!sessionStorage.getItem('hc-tab')) sessionStorage.setItem('hc-tab', crypto.randomUUID())
const headers = {'x-tab': sessionStorage.getItem('hc-tab'), 'x-run': runId}
const readOptions = {headers, cache:'no-store'}

function fail(message) {
  $('status').textContent = message
  $('status').dataset.state = 'error'
}
function journal(line) {
  const item = document.createElement('li')
  item.textContent = line
  $('journal').append(item)
}

const db = await new Promise((ok, no) => {
  const request = indexedDB.open('history-consumer:' + runId, 1)
  request.onupgradeneeded = () => {
    const d = request.result
    d.createObjectStore('outbox', {keyPath:'attemptId'})
    d.createObjectStore('receipts', {keyPath:'replica'})
    d.createObjectStore('session')
    d.createObjectStore('history')
  }
  request.onsuccess = () => ok(request.result)
  request.onerror = () => no(request.error)
})
// IndexedDB serialises overlapping writers. Compute a proposed result on the
// last committed state, and expose it only after the transaction commits.
function transact(names, work) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, 'readwrite')
    let result, failure
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('Транзакция отменена'))
    const store = name => tx.objectStore(name)
    function protect(action) {
      try { action() } catch (error) { failure = error; tx.abort() }
    }
    function get(name, key, next) {
      const request = store(name).get(key)
      request.onsuccess = () => protect(() => next(request.result))
    }
    protect(() => work({store, get, finish(value) { result = value }}))
  })
}

let factory
try {
  factory = assertContract(loadSession(await (await fetch('delivery.json')).json()), expected)
} catch (error) {
  fail('Машина не прошла договор: ' + error.message)
  throw error
}
const book = trackDrafts()
const urls = new Map()
let run, card = null, file = null, sending = false, ticket = null
const state = () => run.snapshot().state
const data = () => run.snapshot().data
const validId = value => typeof value === 'string' && !!value.trim()

// This client has exactly one delivery per collection. A peer notification
// triggers a reread but can never prove receipt or issue a second submit.
async function delivery(name, arg = {}) {
  const next = await transact(['session','outbox','receipts'], ({store, get, finish}) => {
    get('session', 'delivery', saved => {
      const session = saved ? factory.resume(saved) : factory.create()
      const {state, data} = session.snapshot()
      function apply(record) {
        const sending = name === 'submit'
        let event = name
        if (name === 'recover') event = state === 'Sending' ? 'lost' : null
        if (name === 'notice') event = null
        if (name === 'accepted' && state === 'Uncertain') event = 'receipt'
        if (event && !sending && name !== 'recover' && data.attempt !== arg.attemptId) event = null
        const result = event && session.transition(event, sending ? arg.attemptId : arg.replica)
        if (result?.status === 'applied') {
          store('session').put(session.checkpoint(), 'delivery')
          if (sending) {
            record = arg
            store('outbox').put(record)
          } else if (session.snapshot().state === 'Accepted') {
            record = {...record, replica:arg.replica}
            store('receipts').put(record)
            store('outbox').delete(data.attempt)
          }
        }
        finish({session, record, event, result})
      }
      if (!data.attempt) return apply(null)
      get(data.replica ? 'receipts' : 'outbox', data.replica || data.attempt, record => {
        if (record?.attemptId !== data.attempt || (data.replica && record.replica !== data.replica))
          throw new Error('Карточка не соответствует точке восстановления')
        apply(record)
      })
    })
  })
  run = next.session
  card = next.record
  const applied = next.result?.status === 'applied'
  if (next.event)
    journal(`${next.event} → ${applied ? `применено (строка ${next.result.row})` : 'проигнорировано'}`)
  if (name === 'notice') {
    const foreign = arg.attemptId !== data().attempt || (data().replica && arg.replica !== data().replica)
    journal(foreign ? 'receipt: чужой адрес' : 'receipt → проигнорировано')
  }
  if (state() === 'Accepted' && ticket?.attemptId === data().attempt) {
    const draft = () => ({text:input.value, files:file ? [file] : []})
    const commit = ticket.owner.plan(draft(), ({same}) => same)
    const result = commit?.(draft())
    ticket = null
    if (result) { input.value = result.text; file = result.files[0] ?? null; editor.sync() }
    $('file-name').textContent = file?.blob.name ?? 'Файл не выбран'
  }
  return applied
}

async function acknowledge(message, name, attemptId) {
  if (message?.attemptId !== attemptId || !validId(message?.replica))
    throw new Error('Неверная квитанция')
  if (await delivery(name, {attemptId, replica:message.replica}))
    channel.postMessage({kind:'receipt', attemptId, replica:message.replica})
  render()
}

async function send(text) {
  if (!text.trim() || sending || !run || state() !== 'Ready') return
  const attemptId = crypto.randomUUID(), tempId = 'local-' + attemptId
  const {blob} = file ?? {}
  const owner = book.capture('reply', {text, files:file ? [file] : []})
  sending = true
  try {
    let attachment = null
    if (blob) {
      let binary = ''
      for (const byte of new Uint8Array(await blob.arrayBuffer())) binary += String.fromCharCode(byte)
      attachment = {name:blob.name, type:blob.type, size:blob.size, sha256:await sha256(blob), bytes:btoa(binary)}
    }
    const applied = await delivery('submit', {attemptId, tempId, text, name:blob?.name, type:blob?.type,
      sha256:attachment?.sha256, blob:blob ?? null})
    if (!applied) { render(); return }
    ticket = {attemptId, owner}
    render()
    try {
      const response = await fetch('api/attempt', {method:'POST', headers,
        body:JSON.stringify({attemptId, tempId, text, attachment})})
      if (!response.ok) throw new Error('HTTP ' + response.status)
      await acknowledge(await response.json(), 'accepted', attemptId)
    } catch {
      await delivery('lost', {attemptId})
      render()
    }
  } catch (error) { journal('Запись не завершена: ' + error.message) }
  finally { sending = false }
}
async function sha256(blob) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
  return [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

// The recipient repeats an acknowledgement it already issued; it never repeats the submit.
async function reconcile() {
  if (!card || state() !== 'Uncertain') return
  const {attemptId} = card
  try {
    const response = await fetch('api/receipt?attemptId=' + encodeURIComponent(attemptId), readOptions)
    if (!response.ok) { journal('receipt: квитанции ещё нет (' + response.status + ')'); return }
    await acknowledge(await response.json(), 'receipt', attemptId)
  } catch (error) { journal('receipt: получатель не отвечает') }
}

function details(pairs) {
  const dl = document.createElement('dl')
  for (const [term, value] of pairs)
    dl.append(Object.assign(document.createElement('dt'), {textContent:term}),
      Object.assign(document.createElement('dd'), {textContent:value}))
  return dl
}
const fileLine = file => file ? `${file.name} · ${file.size} байт · ${file.sha256}` : 'без файла'
function renderHistory() {
  const attempt = data().attempt
  const rows = (snapshot?.rows ?? []).filter(row => !row.deleted)
  list.replaceChildren(...rows.map(row => {
    const value = row.value
    const item = document.createElement('li')
    item.dataset.id = row.id
    item.dataset.revision = row.revision
    item.className = value.kind
    if (value.kind === 'note') { item.textContent = value.text; return item }
    const confirmed = state() === 'Accepted' && value.attemptId === attempt && row.id === data().replica
    if (confirmed) item.dataset.confirmed = 'true'
    item.append(Object.assign(document.createElement('p'), {className:'text', textContent:value.text}))
    if (value.note) item.append(Object.assign(document.createElement('p'), {className:'note', textContent:value.note}))
    if (value.attachment) {
      const image = Object.assign(document.createElement('img'), {alt:'Приложенная картинка'})
      item.append(image)
      if (confirmed && card?.blob) image.src = url(row.id, card.blob)
    }
    item.append(details([['ID', row.id], ['Файл', fileLine(value.attachment)],
      ['Статус', confirmed ? 'подтверждено' : value.attemptId === attempt ? 'ожидает подтверждения' : 'реплика другого автора']]))
    return item
  }))
}
function url(replica, blob) {
  if (!urls.has(replica)) urls.set(replica, URL.createObjectURL(blob))
  return urls.get(replica)
}
function renderOutbox() {
  const box = $('outbox')
  const {attempt, replica} = data()
  const replaced = replica && snapshot?.rows.some(row => row.id === replica &&
    (row.deleted || row.value.attemptId === attempt))
  const shown = replaced ? null : card
  if (!shown) { box.replaceChildren(); return }
  const delivered = state() === 'Accepted'
  const item = document.createElement('li')
  item.dataset.id = shown.tempId
  if (delivered) item.dataset.confirmed = 'true'
  item.append(Object.assign(document.createElement('p'), {textContent:shown.text}))
  if (shown.blob) item.append(Object.assign(document.createElement('img'), {alt:shown.name, src:url(shown.replica ?? 'outbox', shown.blob)}))
  item.append(details([['Файл', shown.blob ? fileLine({name:shown.name, size:shown.blob.size, sha256:shown.sha256}) : 'без файла'],
    ['Статус', delivered ? `доставлено · ID ${data().replica}` : state() === 'Uncertain' ? 'квитанция не получена' : 'отправляется']]))
  box.replaceChildren(item)
}
function render() {
  $('status').textContent = statusText[state()] ?? state()
  $('status').dataset.state = state()
  renderOutbox()
  reading.update(renderHistory)
}

// Each tab follows its own cursor. A committed snapshot and its cursor chain
// move together even if a peer never received a notification.
const historyRecord = fn => transact(['history'], ({get, store, finish}) => {
  get('history', 'collection', current => {
    const previous = current ?? {snapshot:null, trail:['start']}
    if (!fn) { finish(previous); return }
    const updated = fn(previous)
    store('history').put(updated, 'collection')
    finish(updated)
  })
})
const savedHistory = await historyRecord()
let {snapshot, trail} = savedHistory
let loading = false
async function loadHistory() {
  const asked = trail.at(-1)
  if (loading || asked === 'end') return
  loading = true
  $('retry').hidden = true
  $('history-note').textContent = 'История загружается…'
  try {
    const response = await fetch('api/history?cursor=' + encodeURIComponent(asked), readOptions)
    if (!response.ok) throw new Error('HTTP ' + response.status)
    const page = await response.json()
    if (page.cursor !== asked || page.index !== trail.length || !validId(page.next) || trail.includes(page.next))
      throw new Error('Неверный порядок страниц')
    const proposed = [...trail, page.next]
    const committed = await historyRecord(previous => {
      if (proposed.some((key, i) => i < previous.trail.length && previous.trail[i] !== key))
        throw new Error('Курсоры вкладок расходятся')
      const furthest = previous.trail.length > proposed.length ? previous.trail : proposed
      return {snapshot:mergeRowPage(previous.snapshot, page.rows), trail:furthest, cursor:furthest.at(-1)}
    })
    trail = proposed
    snapshot = committed.snapshot
    render()
    channel.postMessage({kind:'page'})
  } catch (error) {
    $('history-note').textContent = 'Загрузка остановлена. ' + error.message
    $('retry').hidden = false
  } finally {
    loading = false
    if ($('retry').hidden) $('history-note').textContent = trail.at(-1) === 'end' ? 'История загружена целиком.' : 'Загружена часть истории.'
  }
  if ($('retry').hidden && trail.at(-1) !== 'end') return loadHistory()
}

const channel = new BroadcastChannel('history-consumer:' + runId)
channel.onmessage = async ({data:message}) => {
  try {
    if (message?.kind === 'receipt') await delivery('notice', message)
    else if (message?.kind === 'page') {
      snapshot = (await historyRecord()).snapshot
      journal('страница от другой вкладки')
    } else return
    render()
  } catch (error) { journal('Ошибка чтения: ' + error.message) }
}

const reading = bindReadingPosition(port, list, {key:row => row.dataset.id})
const editor = bindComposer(input, {button:$('send'), send, resize:fitTextarea,
  edit() { book.edit('reply') }})
bindAttachments(input, {button:$('attach'), drop:document.querySelector('#reply-panel'), accept:'image/png',
  add([picked]) { file = {id:'picture', blob:picked}; $('file-name').textContent = picked.name }})
$('retry').addEventListener('click', loadHistory)
editor.sync()
await delivery('recover')
render()
await Promise.all([reconcile(), loadHistory()])
