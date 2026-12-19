import {bind} from './browser.js'
import {load, start} from './index.mjs'

const decide = load(await (await fetch('/task.json')).json())
const status = document.querySelector('output')
const search = document.querySelector('input')
const dialog = document.querySelector('dialog')
const version = document.querySelector('#version')

bind(document.body, ({el, refs, subscribe}) => {
  const columns = [...el.children]
  const cards = [...el.querySelectorAll('button')].sort((a,b) => a.dataset.key - b.dataset.key)
  const tags = ['Дизайн','API','Тесты','События','Данные','Демо','Тесты','Ядро']
  let rev = Number(document.body.dataset.rev)
  let phases = cards.map(c => c.parentElement.dataset.ref)
  let drag, pending, polling
  const show = message => { status.textContent = message }
  function draw(state) {
    const focus = document.activeElement
    cards.forEach((card,i) => {
      const dest = refs[state[i]]
      if (card.parentElement !== dest) {
        const next = [...dest.querySelectorAll('button')].find(c => Number(c.dataset.key) > i)
        dest.insertBefore(card, next || null)
      }
      card.hidden = !card.textContent.toLowerCase().includes(search.value.trim().toLowerCase())
    })
    for (const col of columns)
      col.firstElementChild.dataset.count = col.querySelectorAll('button:not([hidden])').length
    if (cards.includes(focus) && document.activeElement !== focus) focus.focus({preventScroll:true})
    version.textContent = 'Версия ' + rev
  }
  function accept(text) {
    const [v,...state] = text.trim().split(' ')
    if (!/^\d+$/.test(v) || state.length !== cards.length || state.some(s => !columns.includes(refs[s])))
      throw Error('Invalid snapshot')
    if (+v < rev) return
    if (+v !== rev) dialog.close()
    rev = +v
    phases = state
    draw(state)
  }
  function options(i) {
    const targets = new Map()
    for (const event of ['Start','Complete','Return','Reopen']) {
      const target = decide(start(phases[i], event)).name
      if (columns.includes(refs[target])) targets.set(target,event)
    }
    return targets
  }
  async function move(i,target) {
    const event = options(i).get(target)
    if (pending || !event) return
    pending = true
    show('Сохранение…')
    draw(phases.map((s,j) => j === i ? target : s))
    try {
      const res = await fetch('/drop/'+rev+'/'+i+'/'+event, {
        method:'POST',headers:{'X-NovaUI':'board'},signal:AbortSignal.timeout(6000)
      })
      accept(await res.text())
      show(res.ok ? 'Сохранено' : res.status === 409 ? 'Конфликт · доска обновлена' : 'Ошибка записи')
    } catch {
      draw(phases)
      show('Нет подтверждения')
    } finally { pending = false }
  }
  async function poll() {
    if (drag || pending || polling) return
    polling = true
    const before = rev
    try {
      const res = await fetch('/state',{signal:AbortSignal.timeout(4000)})
      const data = await res.text()
      if (drag || pending || rev !== before) return
      if (!res.ok) throw Error()
      accept(data)
      show('● На связи')
    } catch { if (!pending) show('Нет связи') }
    finally { polling = false }
  }
  function clear() {
    drag = null
    columns.forEach(c => c.classList.remove('allowed'))
  }
  for (const [i,card] of cards.entries()) {
    card.dataset.id = 'NV-'+(101+i)
    card.dataset.tag = tags[i]
    card.draggable = true
    card.ondragstart = e => {
      if (pending) return e.preventDefault()
      drag = {i,targets:options(i)}
      e.dataTransfer.setData('text/plain',card.dataset.id)
      for (const s of drag.targets.keys()) refs[s].classList.add('allowed')
    }
    card.ondragend = clear
  }
  for (const col of columns) {
    const target = col.dataset.ref
    col.ondragover = e => { if (drag?.targets.has(target)) e.preventDefault() }
    col.ondrop = e => {
      e.preventDefault()
      if (!drag) return
      const {i} = drag
      clear()
      move(i,target)
    }
  }
  subscribe('open', ({el:card}) => {
    if (pending) return
    const i = Number(card.dataset.key)
    dialog.querySelector('h2').textContent = card.textContent
    const actions = dialog.querySelector('div')
    actions.replaceChildren()
    for (const target of options(i).keys()) {
      const button = document.createElement('button')
      button.textContent = refs[target].firstElementChild.textContent
      button.onclick = () => { dialog.close(); move(i,target) }
      actions.append(button)
    }
    dialog.showModal()
  })
  search.oninput = () => { if (!pending) draw(phases) }
  draw(phases)
  show('● На связи')
  const timer = setInterval(poll,1200)
  return () => clearInterval(timer)
})
