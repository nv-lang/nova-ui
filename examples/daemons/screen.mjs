import {keyedList} from '/ui/keyed-list.js'
import {loadDecision} from '/alula/index.mjs'

const statuses = new Map([['online','В сети'],['offline','Не в сети'],['checking','Проверка'],
  ['pending','Ожидание'],['expired','Истёк срок'],['revoked','Отозван'],['refused','Отказано']])
const root = document.querySelector('#daemons')
const template = document.querySelector('#row-template').content.firstElementChild
const initial = JSON.parse(document.querySelector('#initial').textContent)
const decide = loadDecision(JSON.parse(document.querySelector('#policy').textContent))
let sequence = 0

function mount({refs,subscribe}) {
  const {toggle,details} = refs
  details.id = 'details-' + ++sequence
  toggle.setAttribute('aria-controls', details.id)
  const render = open => {
    details.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    toggle.textContent = open ? 'Свернуть' : 'Подробнее'
  }
  render(false)
  function apply(intent) {
    const result = decide({panel:details.hidden ? 'Closed' : 'Open', intent}).name
    if (result === 'Show' || result === 'Hide') render(result === 'Show')
  }
  subscribe('toggle', () => apply('Toggle'))
  const escape = event => { if (event.key === 'Escape') apply('Collapse') }
  toggle.addEventListener('keydown', escape)
  return () => toggle.removeEventListener('keydown', escape)
}

function text(el, value) {
  if (el.textContent !== value) el.textContent = value
}
const list = keyedList(root, {
  key: row => row.id,
  create: () => template.cloneNode(true),
  mount,
  patch({el,refs}, row) {
    const name = row.update_mode === 'hub-binary' ? 'Локальный демон' : row.name || row.id
    text(refs.name,name)
    text(refs.status,statuses.get(row.status) ?? 'Неизвестно')
    text(refs.details,'ID ' + row.id)
    if (el.dataset.status !== row.status) el.dataset.status = row.status
    if (refs.toggle.title !== name) refs.toggle.title = name
  }
})

export function publish({generation,revision,daemons}) {
  if (generation !== initial.generation) return false
  if (Number.isSafeInteger(revision) && revision <= list.revision) return false
  if (!Array.isArray(daemons) || daemons.some(d => !d || typeof d.status !== 'string' ||
      (d.name !== undefined && typeof d.name !== 'string') ||
      (d.update_mode !== undefined && typeof d.update_mode !== 'string'))) {
    throw new TypeError('Invalid daemon snapshot')
  }
  const focused = root.contains(document.activeElement)
  const changed = list.update(revision, daemons)
  document.querySelector('#empty').hidden = daemons.length !== 0
  if (focused && !root.contains(document.activeElement)) document.querySelector('#refresh').focus()
  return changed
}
publish(initial)
document.querySelector('#refresh').onclick = async () => {
  const notice = document.querySelector('output')
  try {
    const response = await fetch('/preview/daemons/snapshot')
    if (!response.ok) throw new Error()
    const snapshot = await response.json()
    if (snapshot.generation !== initial.generation) {
      notice.textContent = 'Источник перезапущен. Обновите страницу.'
      return
    }
    notice.textContent = publish(snapshot) ? 'Список обновлён' : 'Нет новых данных'
  } catch {
    notice.textContent = 'Не удалось обновить список'
  }
}
document.querySelector('#refresh').disabled = false
