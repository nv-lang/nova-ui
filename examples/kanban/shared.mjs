import {votePanel} from '/vote-panel.js'

const names = ['Согласовать макеты доски','Обновить документацию API','Проверить сценарии',
  'Связать события с Алулой','Подготовить данные','Подготовить демо NovaUI',
  'Настроить тесты переходов','Проверить ядро']
const phases = {Todo:'К работе', InProgress:'В работе', Done:'Готово'}
const board = document.querySelector('#board')
const queue = document.querySelector('#approvals')
const output = document.querySelector('output')
const dialog = document.querySelector('dialog')
const selector = dialog.querySelector('select')
const version = document.querySelector('#version')
const roles = [{id:'design', label:'Дизайн'}, {id:'code', label:'Код'}, {id:'docs', label:'Документация'}]
const decisions = {Pending:'идёт голосование', Approve:'одобрено', Reject:'отклонено',
  Cancelled:'отменено', Expired:'срок истёк'}
let selection
let busy = false
let polling = false
let rendered = ''

async function request(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
  })
  if (res.status === 409 && path.endsWith('/extend')) throw new Error('Срок уже изменился или продление недоступно')
  if (res.status === 409 && path.endsWith('/vote')) {
    // 409 also covers a vote that was accepted but lost to a board change, so only a fresh GET tells.
    throw Object.assign(new Error('Доска изменилась либо голос уже учтён иначе; состояние обновлено'), {stale:true})
  }
  if (res.status === 400) throw new Error('Неверные данные запроса')
  if (!res.ok && res.status !== 409) throw new Error('Запрос не выполнен')
  return res.json()
}

function button(text, click) {
  const el = document.createElement('button')
  el.type = 'button'
  el.textContent = text
  el.onclick = click
  return el
}

async function open(card) {
  try {
    const view = await request('/options')
    const choices = view.options[card].moves
    if (!choices.length) return
    selection = {card, revision:view.revision}
    selector.replaceChildren(...choices.map(({event,target}) => new Option(phases[target], event)))
    dialog.querySelector('h2').textContent = names[card]
    dialog.querySelector('input[name=mode][value=single]').checked = true
    dialog.showModal()
  } catch (err) { output.textContent = err.message }
}

function draw(view) {
  // A polling redraw must not steal focus from the queue button the user is about to press.
  const active = document.activeElement
  const focusKey = queue.contains(active) && active.tagName === 'BUTTON'
    ? [active.closest('[data-approval]').dataset.approval, active.closest('[data-role]')?.dataset.role ?? '',
      active.dataset.vote ?? '', active.textContent] : null
  const {phases: cards, revision} = view.board
  version.textContent = 'Версия ' + revision
  for (const [phase,label] of Object.entries(phases)) {
    let column = board.querySelector('[data-phase="' + phase + '"]')
    if (!column) {
      column = document.createElement('div')
      column.className = 'ui-column'
      column.dataset.phase = phase
      const title = document.createElement('h2')
      title.className = 'heading'
      title.textContent = label
      column.append(title)
      board.append(column)
    }
    column.firstElementChild.dataset.count = cards.filter(current => current === phase).length
    cards.forEach((current,card) => {
      if (current !== phase) return
      let item = board.querySelector('[data-card="' + card + '"]')
      if (!item) {
        item = button(names[card], () => open(card))
        item.className = 'ui-button'
        item.dataset.card = card
        item.dataset.id = 'NV-' + (101 + card)
      }
      if (item.parentElement !== column) {
        const next = [...column.querySelectorAll('button')].find(el => +el.dataset.card > card)
        column.insertBefore(item, next ?? null)
      }
    })
  }
  queue.replaceChildren(...view.entries.map(entry => {
    const row = document.createElement('div')
    row.dataset.approval = entry.id
    const label = document.createElement('span')
    label.textContent = names[entry.card] + ' · ' + ({
      pending:'Ожидает решения', approved:'Перенесена', cancelled:'Отменено',
      expired:'Срок истёк', conflict:'Конфликт версий', rejected:'Отклонена'
    })[entry.status]
    row.append(label)
    const group = view.groups?.[entry.id]
    // Demo without auth: the role is picked by the user, all three are open at once.
    const votes = group?.votes ?? {}
    const done = group && group.decision !== 'Pending'
    if (group) {
      // A person votes under any role: this demo has no sign-in.
      const note = document.createElement('span')
      note.dataset.note = ''
      note.textContent = 'Группа 2 из 3 · роли без входа, роль выбирает человек'
      const score = document.createElement('span')
      score.dataset.score = ''
      score.textContent = 'За ' + Object.values(votes).filter(v => v === 'yes').length +
        ' · Против ' + Object.values(votes).filter(v => v === 'no').length
      const verdict = document.createElement('span')
      verdict.dataset.decision = group.decision
      verdict.textContent = 'Решение: ' + (decisions[group.decision] ?? group.decision)
      row.append(note, score, verdict)
      // The role is chosen by the demo user, so actions stay open until the server decides.
      row.append(votePanel({roles, votes, closed:group.closed ?? [],
        onVote:done ? undefined : (role, vote) => act(async () => {
          await request('/approvals/' + entry.id + '/vote', {role, vote})
        })}))
    } else if (entry.status === 'pending') {
      row.append(button('Подтвердить', () => act(async () => {
        await request('/approvals/' + entry.id + '/confirm',{})
      })))
    }
    if (entry.status === 'pending' && !done) {
      row.append(button('Отменить', () => act(async () => {
        await request('/approvals/' + entry.id + '/cancel',{})
      })))
      const deadline = view.deadlines?.[entry.id]
      if (deadline !== undefined) {
        const time = typeof deadline === 'number' ? deadline : deadline.deadline
        const timerRev = typeof deadline === 'number' ? 1 : deadline.timer_rev
        if (!group) label.textContent += ' · до ' + new Date(time).toLocaleTimeString('ru-RU')
        row.append(button('Продлить на минуту', () => act(async () => {
          await request('/approvals/' + entry.id + '/extend', {timer_rev:timerRev, ttl_ms:60000})
        })))
      }
    }
    return row
  }))
  if (!focusKey) return
  const row = queue.querySelector('[data-approval="' + focusKey[0] + '"]')
  const again = row && (focusKey[1] ? row.querySelector('[data-role="' + focusKey[1] + '"] [data-vote="' + focusKey[2] + '"]')
    : [...row.querySelectorAll('button')].find(el => el.textContent === focusKey[3]))
  if (again) again.focus()
  else if (row) row.querySelector('button')?.focus()
}

let generation = 0
async function refresh(background = false) {
  const ticket = ++generation
  const view = await request('/approvals')
  if (ticket !== generation || (background && busy)) return
  const next = JSON.stringify([view.board,view.entries,view.deadlines,view.groups])
  if (next !== rendered) {
    draw(view)
    rendered = next
  }
}

async function act(action = refresh) {
  if (busy) return
  busy = true
  try {
    await action()
    if (action !== refresh) await refresh()
    output.textContent = ''
  } catch (err) {
    output.textContent = err.message
    if (err.stale) await refresh().catch(() => {})
  } finally {
    busy = false
  }
}

dialog.querySelector('#close').onclick = () => dialog.close()
dialog.querySelector('form').onsubmit = event => {
  event.preventDefault()
  act(async () => {
    const chosen = dialog.querySelector('input[name=mode]:checked').value
    await request('/approvals',{...selection,event:selector.value,...(chosen === 'single' ? {} : {mode:chosen})})
    dialog.close()
  })
}
await act()
setInterval(async () => {
  if (busy || polling) return
  polling = true
  try {
    await refresh(true)
  } catch (err) {
    if (!busy) output.textContent = err.message
  } finally {
    polling = false
  }
}, 800)
