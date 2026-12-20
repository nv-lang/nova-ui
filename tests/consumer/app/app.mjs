// Independent consumer of nova-ui-client and alula: bare specifiers only, resolved by the import map.
// attach() is deliberately unguarded: the acceptance distinguishes library guarantees from host ones.
import {keyedList} from 'nova-ui-client'
import {loadDecision} from 'alula'

const statuses = new Map([['online','В сети'],['offline','Не в сети'],['checking','Проверка'],
  ['pending','Ожидание'],['expired','Истёк срок'],['revoked','Отозван'],['refused','Отказано']])
const read = id => JSON.parse(document.querySelector(id).textContent)
const root = document.querySelector('#daemons')
const initial = read('#initial')
const stats = {loads: 0, decides: 0}
const lists = new Set()

function loadPolicy() {
  const policy = loadDecision(read('#policy'))
  stats.loads++
  return policy
}
const decide = loadPolicy()
const counted = input => { stats.decides++; return decide(input) }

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
    const result = counted({panel:details.hidden ? 'Closed' : 'Open', intent}).name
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

export function attach() {
  const list = keyedList(root, {
    key: row => row.id,
    create: () => { throw new Error('The acceptance list only adopts SSR rows') },
    mount,
    patch({el,refs}, row) {
      const name = row.update_mode === 'hub-binary' ? 'Локальный демон' : row.name || row.id
      text(refs.name,name)
      text(refs.status,statuses.get(row.status) ?? 'Неизвестно')
      text(refs.details,'ID ' + row.id)
      if (refs.toggle.title !== name) refs.toggle.title = name
      if (el.dataset.status !== row.status) el.dataset.status = row.status
    }
  })
  list.update(initial.revision, initial.daemons)
  lists.add(list)
  return list
}

export function detach() {
  for (const list of lists) list.destroy()
  lists.clear()
}

attach()
window.__consumer = {stats, attach, detach}
