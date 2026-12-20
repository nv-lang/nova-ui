# Машина: Visibility of daemon actions
- machine: DaemonControls
- revision: 1
- alula_version: 0.34
- language: ru

Одна развилка без состояния: строка демона и действие сразу дают решение.
Условия взяты из экрана настроек демонов Canopus (bcc6b5f, render) без
предметной правки. Статусы вне известных, неизвестные права входа и сами
команды проверяет и выполняет хост; машина решает только видимость.

## Типы

```
тип Action перечисление
  | Reissue
  | Update
  | Policy
  | Revoke
тип Status перечисление
  | Online
  | Pending
  | Expired
  | Refused
  | Revoked
  | Other
тип Phase перечисление
  | Pending
  | Active
  | Other
тип Updater перечисление
  | HubBinary
  | Hub
  | Other
тип Target перечисление
  | Different
  | AbsentOrSame
тип Progress перечисление
  | Busy
  | Free
тип Contract перечисление
  | Supported
  | Missing
тип Visibility перечисление
  | Show
  | Hide
```

## Вход

| имя | тип | примечание |
|---|---|---|
| action | Action | Одно из четырёх действий строки |
| status | Status | Other — offline, checking и прочие штатные |
| phase | Phase | Phase зачисления демона |
| updater | Updater | Способ обновления |
| target | Target | Целевая сборка отлична от текущей |
| progress | Progress | Идёт ли операция обновления |
| contract | Contract | Supported — ровно direct и три списка |

## Данные

| имя | тип | начальное | не убывает |
|---|---|---|---|
| action | Action | вход.action | — |
| status | Status | вход.status | — |
| phase | Phase | вход.phase | — |
| updater | Updater | вход.updater | — |
| target | Target | вход.target | — |
| progress | Progress | вход.progress | — |
| contract | Contract | вход.contract | — |

## Состояния

- Начальное состояние: Выбор

### Выбор — развилка

| Условие | Действия | Куда |
|---|---|---|
| action == Action.Reissue && status == Status.Pending |  | EndShow |
| action == Action.Reissue && status == Status.Expired |  | EndShow |
| action == Action.Reissue && status == Status.Refused && phase == Phase.Pending |  | EndShow |
| action == Action.Update && status == Status.Online && updater == Updater.Hub && target == Target.Different && progress == Progress.Free |  | EndShow |
| action == Action.Policy && contract == Contract.Supported && phase == Phase.Active && updater != Updater.HubBinary |  | EndShow |
| action == Action.Revoke && status != Status.Revoked && updater != Updater.HubBinary |  | EndShow |
| иначе |  | EndHide |

### EndShow — конец

### EndHide — конец

## Выход

- Результат: Visibility

| конец | когда | ответ |
|---|---|---|
| EndShow | истина | Ответ(Visibility.Show) |
| EndHide | истина | Ответ(Visibility.Hide) |
