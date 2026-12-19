import {keyedList} from '/ui/keyed-list.js'
import {loadDecision} from '/alula/index.mjs'

const statuses = new Map([['online','В сети'],['offline','Не в сети'],['checking','Проверка']])
const root = document.querySelector('#daemons')
const template = root.firstElementChild.cloneNode(true)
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
    text(refs.status,statuses.get(row.status))
    text(refs.details,'ID ' + row.id)
    if (el.dataset.status !== row.status) el.dataset.status = row.status
    if (refs.toggle.title !== name) refs.toggle.title = name
  }
})

export function publish({revision,daemons}) {
  if (Number.isSafeInteger(revision) && revision <= list.revision) return false
  if (!Array.isArray(daemons) || daemons.some(d => !d || !statuses.has(d.status) ||
      (d.name !== undefined && typeof d.name !== 'string') ||
      (d.update_mode !== undefined && typeof d.update_mode !== 'string'))) {
    throw new TypeError('Invalid daemon snapshot')
  }
  return list.update(revision, daemons)
}
publish(JSON.parse(document.querySelector('#initial').textContent))
document.querySelector('#refresh').onclick = async () => {
  const notice = document.querySelector('output')
  try {
    const response = await fetch('/preview/daemons/snapshot')
    if (!response.ok) throw new Error()
    notice.textContent = publish(await response.json()) ? 'Список обновлён' : 'Нет новых данных'
  } catch {
    notice.textContent = 'Не удалось обновить список'
  }
}
document.querySelector('#refresh').disabled = false
