# Машина: Взаимодействие с доской

- machine: BoardInteraction
- revision: 1
- alula_version: 0.34
- language: ru

## Имена

| имя | JSON-имя |
|---|---|
| текущая_фаза | phase |
| команда | input_event |
| Выбор | Choose |
| Фаза | Phase |
| Событие | InputEvent |
| Решение | Decision |

## Типы

```
тип Фаза перечисление
  | Ready
  | Dragging
  | Pending
тип Событие перечисление
  | Drag
  | Cancel
  | Drop
  | Submit
  | Open
  | Poll
  | Filter
  | Saved
  | Conflict
  | Rejected
  | Lost
тип Решение перечисление
  | Begin
  | Clear
  | Send
  | Allow
  | Commit
  | Refresh
  | Rollback
  | Uncertain
  | Ignore
```

## Вход

| имя | тип | примечание |
|---|---|---|
| текущая_фаза | Фаза | Состояние интерфейса |
| команда | Событие | Команда |

## Данные

| имя | тип | начальное | не убывает |
|---|---|---|---|
| текущая_фаза | Фаза | вход.текущая_фаза | — |
| команда | Событие | вход.команда | — |

## Состояния

- Начальное состояние: Выбор

### Выбор — развилка

| Условие | Действия | Куда |
|---|---|---|
| текущая_фаза == Фаза.Ready && команда == Событие.Drag |  | EndBegin |
| текущая_фаза == Фаза.Dragging && команда == Событие.Cancel |  | EndClear |
| текущая_фаза == Фаза.Dragging && команда == Событие.Drop |  | EndSend |
| текущая_фаза == Фаза.Ready && команда == Событие.Submit |  | EndSend |
| текущая_фаза == Фаза.Ready && (команда == Событие.Open \|\| команда == Событие.Poll) |  | EndAllow |
| текущая_фаза != Фаза.Pending && команда == Событие.Filter |  | EndAllow |
| текущая_фаза == Фаза.Pending && команда == Событие.Saved |  | EndCommit |
| текущая_фаза == Фаза.Pending && команда == Событие.Conflict |  | EndRefresh |
| текущая_фаза == Фаза.Pending && команда == Событие.Rejected |  | EndRollback |
| текущая_фаза == Фаза.Pending && команда == Событие.Lost |  | EndUncertain |
| иначе |  | EndIgnore |

### EndBegin — конец

### EndClear — конец

### EndSend — конец

### EndAllow — конец

### EndCommit — конец

### EndRefresh — конец

### EndRollback — конец

### EndUncertain — конец

### EndIgnore — конец

## Выход

- Результат: Решение

| конец | когда | ответ |
|---|---|---|
| EndBegin | истина | Ответ(Решение.Begin) |
| EndClear | истина | Ответ(Решение.Clear) |
| EndSend | истина | Ответ(Решение.Send) |
| EndAllow | истина | Ответ(Решение.Allow) |
| EndCommit | истина | Ответ(Решение.Commit) |
| EndRefresh | истина | Ответ(Решение.Refresh) |
| EndRollback | истина | Ответ(Решение.Rollback) |
| EndUncertain | истина | Ответ(Решение.Uncertain) |
| EndIgnore | истина | Ответ(Решение.Ignore) |
