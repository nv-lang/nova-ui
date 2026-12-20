# Машина: Допуск

- machine: CommandPermit
- revision: 1
- alula_version: 0.34
- language: ru

Чистая политика допуска без состояния: пять типизированных фактов одного
снимка дают один исход. Выбирается первая подходящая строка.

## Имена

| имя | JSON-имя |
|---|---|
| видимость | visibility |
| допуск | permit |
| факты | facts |
| цель | subject |

## Типы

```
тип Видимость перечисление
  | Show
  | Hide
тип Допуск перечисление
  | Allowed
  | Denied
  | Unknown
тип Факты перечисление
  | Known
  | Incomplete
тип Цель перечисление
  | Current
  | Changed
тип Запрос перечисление
  | Free
  | Pending
  | Unknown
тип Permission перечисление
  | Hidden
  | Unavailable
  | Check
  | Stale
  | Busy
  | Ready
```

## Вход

| имя | тип | примечание |
|---|---|---|
| видимость | Видимость | Решение соседней машины о видимости |
| допуск | Допуск | Право хоста на действие, включая revoked активной Policy |
| факты | Факты | Полнота снимка о действии |
| цель | Цель | Не изменилась ли цель с момента снимка |
| запрос | Запрос | Состояние прежней попытки хоста |

## Данные

| имя | тип | начальное | не убывает |
|---|---|---|---|
| видимость | Видимость | вход.видимость | — |
| допуск | Допуск | вход.допуск | — |
| факты | Факты | вход.факты | — |
| цель | Цель | вход.цель | — |
| запрос | Запрос | вход.запрос | — |

## Состояния

- Начальное состояние: Выбор

### Выбор — развилка

| Условие | Действия | Куда |
|---|---|---|
| видимость == Видимость.Hide |  | EndHidden |
| допуск != Допуск.Allowed |  | EndUnavailable |
| запрос == Запрос.Unknown |  | EndCheck |
| факты == Факты.Incomplete |  | EndUnavailable |
| цель == Цель.Changed |  | EndStale |
| запрос == Запрос.Pending |  | EndBusy |
| иначе |  | EndReady |

### EndHidden — конец

### EndUnavailable — конец

### EndCheck — конец

### EndStale — конец

### EndBusy — конец

### EndReady — конец

## Выход

- Результат: Permission

| конец | когда | ответ |
|---|---|---|
| EndHidden | истина | Ответ(Permission.Hidden) |
| EndUnavailable | истина | Ответ(Permission.Unavailable) |
| EndCheck | истина | Ответ(Permission.Check) |
| EndStale | истина | Ответ(Permission.Stale) |
| EndBusy | истина | Ответ(Permission.Busy) |
| EndReady | истина | Ответ(Permission.Ready) |
