# Граница квитанции: типизированный ответ агента

Проверено на Alula 0.34.1 (`alula 0.34.1 (Алула 0.34)`), Faraday (Selectel), CLI без Engine.
Нормы — `spec/alula-spec.en.md` репозитория Nova-Alula на теге `v0.34.1` (формат 0.30 от 2026-11-18),
локальная копия `/tmp/alula0341.jMpwjG/repo`; «стр.» ниже — строки этого файла.
Стенды: [Executor boundary](../executor-boundary/README.md) и
[Native Commit](../native-commit/README.md).

## Ответы на три вопроса

1. **Типизированный ответ.** Да. `agent(result Receipt)` с записью
   `type Receipt { operation str, status str, version int>=0 }` проходит `alula check`,
   компилируется, и поля ответа читаются в строки машины (`receipt.operation`).
   Годится и перечисление с полями: ответ `{"case":"Done","fields":{"operation":"T-1","version":2}}`.
2. **Чужая квитанция при корректном request ID.** Engine принимает её как ответ.
   Он сверяет только адрес (`request`) и форму тела, не содержание: квитанция `T-9` версии 7
   для запроса с `operation = T-1` переводит машину в `Applied`, в данных `T-9` и `7`.
   Сверять содержание квитанции обязан хост.
3. **Адресация при двух экземплярах.** Request ID — это `<id стороны>-<номер попытки>`
   (стр. 76). В нём нет экземпляра машины, вызова или машины:
   каждый новый запуск и каждая машина открывают `executor-1` с тем же телом запроса.
   Engine никак не различает их; различает только хост — через адрес доставки (процесс, снимок, поток).

## Пробы CLI

Машина `Receipt` — [Commit](../executor-boundary/commit.alula.md) с типизированным ответом.
`registry.md` и `journal.md` взяты из `tests/executor-boundary` без изменений.

```alula
type Receipt { operation str, status str, version int>=0 }
```

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| executor | executor | agent(result Receipt) | — | — | — | — | executor_attempt |
| board | board | free_input | — | — | — | start | — |

| name | type | initial |
|---|---|---|
| operation | str | "" |
| status | str | "" |
| version | int>=0 | 0 |

Состояния те же, что у `Commit`: `Ready` по `signal(start)` входит в `Writing`; `Writing`
обращается к `executor` с `Idle term: 5000` и полями `operation = "T-1"`, `expected_revision = 0`;
`response(receipt)` записывает `operation`, `status`, `version` из ответа и ведёт в `Applied`
(`Response(operation)`); `failure(reason in [FailCode.Timeout])` пишет `asked_again` и повторяет.

В каждой пробе первым шагом подан `signal(start)`: `Writing`, `sent` и `open` равны `["executor-1"]`,
`executor_attempt: 1`. Ответ подаётся как `{"kind":"answer","name":"receipt","request":R,"input":B}`.

| Проба | R | Тело B | Итог |
|---|---|---|---|
| 01 | `executor-1` | `{"operation":"T-1","status":"applied","version":1}` | `Applied`, `answer:T-1`, данные `T-1`/`applied`/`1` |
| 02 | `executor-1` | `{"operation":"T-9","status":"applied","version":7}` | `Applied`, `answer:T-9`, данные `T-9`/`applied`/`7` |
| 03 | `executor-1` | те же три поля в порядке `version`, `status`, `operation` | `Applied`, `answer:T-1` |
| 17 | `executor-1` | `"version":0` | `Applied`, `answer:T-1`, `version: 0` |
| 18 | `executor-1` | `"status":"whatever"` | `Applied`, статус `whatever`: `str` не закрывает набор слов |
| 14 | `executor-1`, `name:"result"` | как 01 | `Applied`: имя события машина не сверяет |
| 04 | `executor-1` | `ok` | `Writing`, `event_malformed(name=receipt)`, `open: []` |
| 05 | `executor-1` | как 01 плюс `"extra":1` | то же |
| 06 | `executor-1` | без `version` | то же |
| 07 | `executor-1` | `"version":-1` | то же |
| 08 | `executor-1` | `"version":"1"` | то же |
| 15 | `executor-1` | `null` | то же |
| 16 | `executor-1` | `["T-1","applied",1]` | то же |
| 09 | `executor-2` | как 01 | ничего: `Writing`, `open: ["executor-1"]`; затем верный ответ `executor-1` принят |
| 10 | `board-1` | как 01 | ничего: `Writing`, `open: ["executor-1"]` |
| 11 | поле `request` отсутствует | как 01 | ничего: `Writing`, `open: ["executor-1"]` |
| 13 | `executor-1` после `Applied`, до и после `restart` | как 02 | `Applied`, `answer:T-1`, данные не изменились |
| 20 | `executor-1` после `restart` в `Writing` | как 01 | `Applied`: restart хранит открытый запрос |

### Не читающийся ответ закрывает запрос

Проба 19: `start`, ответ `ok` на `executor-1`, затем `advance 5000`, `pump`, `restart`,
`advance 10000`, `pump`. На каждом шаге: `Writing`, `outcome: none`, `sent: ["executor-1"]`,
`open: []`, `executor_attempt: 1`, данные пустые, журнал шага пуст (кроме `event_malformed(name=receipt)`
на шаге ответа). События `failure` нет, строка `Timeout` не срабатывает, `executor-2` не открывается.
Проба 22: после таймаута (`executor-2` открыт) ответ `ok` на `executor-2` даёт то же — `Writing`, `open: []`.
Проба 04: верный ответ на `executor-1` после такого отказа тоже ничего не меняет.

### Поздний ответ после таймаута

Проба 12: `advance 5000` (без pump) оставляет `open: ["executor-1"]`; `pump` открывает `executor-2`
с журналом `asked_again(operation=)`; ответ на `executor-1` ничего не меняет; ответ на `executor-2` даёт
`Applied`. Проба 21 повторяет это с чужой, но правильно оформленной квитанцией `T-9`: она тоже
отброшена. Это совпадает с `reply_discarded` нативного стенда
([verify.mjs](../native-commit/verify.mjs), `reason === 'closed_request'`), который здесь не запускался.

### Перечисление с полями

Машина та же, но `type Outcome enum` с формами `Done { operation str, version int>=0 }` и
`Conflict { base int>=0 }`, строки `response: Outcome.Done { operation: op, version: v }` и
`response: Outcome.Conflict { base: b }`. `alula check`: `ok`.

| Тело B | Итог |
|---|---|
| `{"case":"Done","fields":{"operation":"T-1","version":2}}` | `Applied`, `answer:T-1`, статус `done`, `version: 2` |
| `{"case":"Conflict","fields":{"base":0}}` | `Applied`, `answer:conflict`, `version: 0` |
| `{"case":"Nope","fields":{}}` | `Writing`, `event_malformed(name=receipt)` |
| `{"operation":"T-1","version":2}` (форма записи) | `Writing`, `event_malformed(name=receipt)` |

`alula test` на этом каталоге даёт `2 of 4 tests passed`: последние две пробы ждут `Applied`
и расходятся ровно на `state`, `journal`, двух полях данных и `outcome`.

### Два экземпляра

В одном каталоге машины `alpha` и `beta` — копии `Receipt`, отличающиеся только именем.
Обе открывают `executor-1` с `operation = "T-1"`, `expected_revision = 0`; скомпилированные деревья
различаются только полем `machine`. Все 23 пробы `Receipt` в каждом запуске тоже открывают `executor-1`.

## Таблица ролей

| Функциональность | Роль машины Алулы | Роль хоста | Ограничение | Норма | Контроль |
|---|---|---|---|---|---|
| Тип квитанции | Объявляет тип результата стороны, читает поля ответа в данные | Пишет ответ текстом JSON по кодеку | Ответ агента всегда текст; без `parse` — читается прямо в тип | стр. 55, 77, 87 | 01, 03, 17 |
| Статус как набор слов | Может объявить статус литеральным множеством или формой перечисления | Пишет только допустимое слово | `str` пропускает любое слово (18) | стр. 260 | 18, перечисление |
| Сверка квитанции с операцией | Не сверяет: принимает любые значения полей | Сверяет `operation` и `version` с ожидаемыми, чужое отвергает | Engine не знает, какая квитанция чья | стр. 87 (кодек читает форму, не смысл) | 02, 21 |
| Версия | Хранит `int>=0`, растёт сама по своему правилу | Решает, какая версия ожидаема | Отрицательная или строковая версия — не ошибка машины, а отказ чтения | стр. 93 | 07, 08, 17 |
| Чужой или поздний адрес | Ничего не делает | Адресует ответ по `request` и по экземпляру | `request` вне `open` отбрасывается молча; CLI не показывает причину | стр. 76, 981 (`reply_discarded`) | 09, 10, 11, 12, 13 |
| Ответ не по форме | Остаётся в состоянии без открытого запроса | Обязан доставлять ответ, читающийся в тип | `event_malformed` закрывает запрос; таймаут и повтор не приходят — машина стоит до внешнего сигнала | стр. 95 (только факт события), стр. 85 (отказ с `parse` — иначе) | 04–08, 15, 16, 19, 22 |
| Идентификатор попытки | Ничего: даёт Engine | Не использует `executor-N` как ключ записи | Один и тот же в каждом экземпляре; растёт только внутри одного снимка | стр. 76, 79, 274 | 23, `alpha`/`beta`, 12 |
| Идентификатор экземпляра | Нет: в request ID только сторона и номер | Различает экземпляры каналом доставки (процесс, снимок, поток) | Спецификация даёт `trace` только запросу стороны `machine`; для агента его нет | стр. 335, 379 | `alpha`/`beta` |
| Идентификатор операции | Несёт `transfer_id` в поле запроса и ждёт его в квитанции | Ключ идемпотентности — `transfer_id`, не `executor-N` | Значение сверяет только хост | [Executor boundary](../executor-boundary/README.md) | [write_once.mjs](../executor-boundary/write_once.mjs) |

## Воспроизведение

Пробы лежали во временном каталоге и в репозиторий не входят; файлы собираются из таблиц выше.

```sh
alula check receipt.alula.md
alula compile receipt.alula.md -o receipt.alula.json
alula test <каталог с пробами Receipt>   # 23 of 23 tests passed — три прогона подряд
alula test <каталог alpha и beta>         # 2 of 2 tests passed
alula run receipt.alula.md 19-malformed-then-timeout.alula.test.json   # ok
alula check tests/executor-boundary/commit.alula.md                    # ok
alula test tests/executor-boundary                                     # 4 of 4 tests passed, дважды
node --test tests/executor-boundary/write_once.mjs                     # pass 5
```

Ожидание шага задаётся полями `state`, `outcome`, `journal`, `sent`, `open`, `queue`, `data`;
`journal` относится к одному шагу, его элемент — `{"code": …, "params": {…}}`.
Контрольная замена: если в ожидании пробы 02 написать `answer:T-1`, CLI отвечает
`outcome: expected "answer:T-1", got "answer:T-9"`.

## Границы

- CLI `alula run` показывает журнал машины и `open`, но не журнал Engine: `request_closed`
  по нечитающемуся ответу подтверждён только нативным стендом, здесь он не запускался.
- CLI не показывает тело запроса; `operation` и `expected_revision` взяты из текста машины.
- `alula test` запускает каждую пробу в новом Engine. Два живых экземпляра с общим исполнителем
  CLI не моделирует; вывод об адресации следует из нормы и одинаковых `executor-1`, не из гонки.
- Нативный стенд и его сборка не запускались: проба только CLI.
- Сторона с `parse` не проверялась: отказ чтения с `parse` идёт иначе (стр. 85).
