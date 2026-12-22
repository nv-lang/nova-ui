import * as signals from './signals.js'
import {bindReactive} from './reactive.js'
import handlers from './handlers.js'
import {machines} from './machines.mjs'

const status = document.querySelector('#status')
const editor = document.querySelector('#editor')
const input = editor.querySelector('input')
const review = document.querySelector('#review')
const labels = new Map([['Todo', 'В планах'], ['InProgress', 'В работе'], ['Done', 'Готово']])
const next = {Todo: 'InProgress', InProgress: 'Done', Done: 'InProgress'}
const storageKey = 'novaui.kanban.v1'
const seed = ['Подготовить макеты', 'Собрать прототип', 'Обсудить цели']
const tree = async path => (await fetch(path)).json()

function start({decide, move}) {
  let saved = localStorage.getItem(storageKey)
  let board = saved === null ? {
    version: 1, pending: null,
    cards: [...labels.keys()].map((phase, i) => ({key: String(i), phase, title: seed[i]}))
  } : JSON.parse(saved)
  let refresh, editing, dragging, opener
  const find = id => board.cards.find(card => card.key === id)
  const validTitle = s => typeof s === 'string' && s.length <= 160 && s.trim() !== ''
  const keys = new Set()
  if (board.version !== 1 || !Array.isArray(board.cards)) throw Error('Invalid board')
  for (const {key, phase, title} of board.cards) {
    if (typeof key !== 'string' || !key || keys.has(key) || !labels.has(phase) || !validTitle(title))
      throw Error('Invalid card')
    keys.add(key)
  }

  function allowed(card, target) {
    return labels.has(target) && ['Start', 'Complete', 'Reopen', 'Return'].some(input_event =>
      decide({phase: card.phase, input_event}).name === target)
  }

  const token = (card, target) => JSON.stringify([card.key, card.title, card.phase, target])
  function restore() {
    const {key, target, checkpoint} = board.pending
    const card = find(key)
    const session = move.resume(checkpoint)
    const {state, data} = session.snapshot()
    if (!card || !allowed(card, target) || state !== 'Waiting' || data.pending !== token(card, target))
      throw Error('Invalid pending move')
    return {session, card, target}
  }

  function showReview() {
    const {card, target} = restore()
    const focused = document.activeElement
    opener = focused.closest('article')?.dataset.key === card.key ? focused : null
    review.querySelector('h2').textContent = 'Переместить в «' + labels.get(target) + '»?'
    review.querySelector('p').textContent = card.title
    review.showModal()
  }

  function save(cards, pending = null) {
    const value = {version: 1, cards, pending}
    const json = JSON.stringify(value)
    try {
      if (localStorage.getItem(storageKey) !== saved) throw Error('Stale board')
      localStorage.setItem(storageKey, json)
    } catch {
      const message = 'Не удалось сохранить. Проверьте хранилище и обновите страницу.'
      status.textContent = message
      const dialog = document.querySelector('dialog[open]')
      if (dialog) dialog.querySelector('h2').textContent = message
      return false
    }
    saved = json
    board = value
    refresh()
    status.textContent = 'Сохранено в этом браузере'
    return true
  }

  function propose(key, target) {
    const card = find(key)
    if (!card || board.pending || editor.open || card.phase === target) return
    if (!allowed(card, target)) {
      status.textContent = 'Такой переход недоступен. Перемещайте задачу по одному этапу.'
      return
    }
    const session = move.create()
    const {snapshot} = session.transition('drop', token(card, target))
    if (snapshot.state !== 'Waiting') throw Error('Move did not open')
    if (save(board.cards, {key, target, checkpoint: session.checkpoint()})) showReview()
  }

  function finish(event) {
    if (!board.pending) return
    const {session, card, target} = restore()
    const {snapshot} = session.transition(event)
    const apply = event === 'confirm'
    if (apply ? snapshot.state !== 'Applied' || snapshot.answer !== token(card, target)
              : snapshot.state !== 'Ready') throw Error('Invalid result')
    const cards = board.cards.map(c => apply && c === card ? {...c, phase: target} : c)
    if (!save(cards)) return
    review.close()
    const row = [...document.querySelectorAll('article')].find(el => el.dataset.key === card.key)
    const focus = !apply && opener?.isConnected ? opener : row?.querySelector('button')
    opener = null
    focus?.focus()
  }

  function edit(key = null) {
    if (board.pending || editor.open) return
    editing = key
    editor.querySelector('h2').textContent = key === null ? 'Новая задача' : 'Изменить задачу'
    input.value = key === null ? '' : find(key).title
    editor.showModal()
    input.select()
  }

  function lane(phase) {
    const canReturn = decide({phase, input_event: 'Return'}).name === 'Todo'
    return board.cards.filter(c => c.phase === phase).map(c => ({
      key: c.key, title: c.title, canReturn, nextLabel: labels.get(next[phase]) + ' →'
    }))
  }

  if (board.pending !== null) restore()
  bindReactive(document, handlers, signals, {
    board(ctx) {
      refresh = ctx.refresh
      return {
        actions: {create: () => edit()},
        snapshot: () => ({todo: lane('Todo'), working: lane('InProgress'), done: lane('Done')})
      }
    },
    card: () => ({
      actions: {
        edit,
        next: key => propose(key, next[find(key).phase]),
        returnToPlan: key => propose(key, 'Todo')
      },
      snapshot: () => ({})
    })
  })

  editor.querySelector('button').onclick = () => editor.close()
  editor.querySelector('form').onsubmit = e => {
    e.preventDefault()
    const title = input.value.trim()
    if (!validTitle(title)) return input.focus()
    const cards = editing === null
      ? [...board.cards, {key: crypto.randomUUID(), phase: 'Todo', title}]
      : board.cards.map(c => c.key === editing ? {...c, title} : c)
    if (save(cards)) editor.close()
  }
  review.querySelector('button').onclick = () => finish('cancel')
  review.querySelector('button:last-child').onclick = () => finish('confirm')
  review.oncancel = e => { e.preventDefault(); finish('cancel') }

  const main = document.querySelector('main')
  main.ondragstart = e => {
    dragging = e.target.closest('article')?.dataset.key
    if (dragging) e.dataTransfer.setData('text/plain', dragging)
  }
  main.ondragend = () => { dragging = null }
  main.ondragover = e => { if (dragging && e.target.closest('[data-lane]')) e.preventDefault() }
  main.ondrop = e => {
    e.preventDefault()
    const target = e.target.closest('[data-lane]')?.dataset.lane
    if (dragging && target) propose(dragging, target)
    dragging = null
  }
  status.textContent = 'Перетащите карточку или нажмите кнопку перехода'
  if (board.pending) showReview()
}

try {
  start(machines(await tree('task.json'), await tree('move.json')))
} catch (error) {
  document.querySelector('main').inert = true
  status.textContent = 'Доска недоступна. Проверьте данные и версии машин.'
  console.error(error)
}
