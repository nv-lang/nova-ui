# DaemonControls: видимость действий одной строки

Одна машина Алулы `DaemonControls` с одной развилкой `Vybor` и без состояния:
шесть полей фактов строки демона и одно из четырёх действий сразу дают `Visibility` — `Show` или `Hide`.
Исходник — [controls.alula.md](controls.alula.md), дерево machine/2 для браузера и
Node.js — [controls.json](controls.json), получен командой `alula compile` версии
0.34.1 и сравнивается с ней побайтно в тесте. Проверка — [controls.test.mjs](controls.test.mjs).

Условия взяты из экрана настроек демонов Canopus (bcc6b5f, `src/web/daemon-settings.js`,
`render`) без предметной правки. Экран вызывает машину четыре раза для одной строки —
по разу на каждое действие.

## Таблица решения

| действие | условие Show | строка |
|---|---|---|
| `Reissue` | `status == Pending` | 1 |
| `Reissue` | `status == Expired` | 2 |
| `Reissue` | `status == Refused && phase == Pending` | 3 |
| `Update` | `status == Online && updater == Hub && target == Different && progress == Free` | 4 |
| `Policy` | `contract == Supported && phase == Active && updater != HubBinary` | 5 |
| `Revoke` | `status != Revoked && updater != HubBinary` | 6 |
| иначе | — | `Hide`, строка 7 |

Действие берётся первым совпавшим условием; три строки `Reissue` ведут в один конец
`EndShow`. Номера строк — технические имена развилки: их возвращает только `explain` в
alula-js, в CLI тест проверяет конец и исход. Поля, не названные в условии выбранной
строки, на решение не влияют: например, для `Revoke` не важны `phase`, `target`,
`progress` и `contract`.

Соответствие эталону: `Other` статуса — штатные `offline` и `checking`;
`AbsentOrSame` — цель отсутствует или равна текущей сборке; `Busy` — фаза операции
`queued`, `downloading`, `restarting` или `checking`; `Supported` — ровно `transport == direct`
и три списка capabilities. `HubBinary` — `update_mode == hub-binary`, `Hub` — `hub`.

## Имена

Поля входа в порядке объявления: `action`, `status`, `phase`, `updater`, `target`,
`progress`, `contract`. Типы названы по полям с заглавной буквы.

| поле | тип | случаи |
|---|---|---|
| `action` | `Action` | `Reissue`, `Update`, `Policy`, `Revoke` |
| `status` | `Status` | `Online`, `Pending`, `Expired`, `Refused`, `Revoked`, `Other` |
| `phase` | `Phase` | `Pending`, `Active`, `Other` |
| `updater` | `Updater` | `HubBinary`, `Hub`, `Other` |
| `target` | `Target` | `Different`, `AbsentOrSame` |
| `progress` | `Progress` | `Busy`, `Free` |
| `contract` | `Contract` | `Supported`, `Missing` |

Результат — `Visibility` (`Show`, `Hide`). Машина: `machine: DaemonControls`,
`revision: 1`, `alula_version: 0.34`; состояния `Vybor`, `EndShow`, `EndHide`.

```js
import {readFileSync} from 'node:fs'
import {loadDecision} from '<alula-js>/src/index.mjs'

const tree = JSON.parse(readFileSync('controls.json', 'utf8'))
const decide = loadDecision(tree) // дерево читается один раз
const row = {status: 'Online', phase: 'Active', updater: 'Hub', target: 'Different', progress: 'Free', contract: 'Supported'}
decide({...row, action: 'Update'})        // { $variant: 'Visibility', name: 'Show' }
decide.explain({...row, action: 'Update'})
// { fork: 'Vybor', row: 4, end: 'EndShow', result: { $variant: 'Visibility', name: 'Show' } }
```

## Одновременная видимость

Четыре условия независимы, поэтому одна строка даёт набор видимых действий.
Перебор 432 строк (все поля, кроме действия) даёт ровно девять наборов:

| видимые действия | строк | свидетель |
|---|---|---|
| ничего | 128 | `Online`, `Pending`, `HubBinary`, `Busy` |
| `Reissue` | 56 | `Pending`, `Pending`, `HubBinary`, `Busy` |
| `Revoke` | 99 | `Online`, `Pending`, `Hub`, `Busy` |
| `Policy` | 8 | `Revoked`, `Active`, `Hub`, `Busy`, `Supported` |
| `Reissue`, `Revoke` | 96 | `Pending`, `Pending`, `Hub`, `Busy` |
| `Policy`, `Revoke` | 23 | `Online`, `Active`, `Hub`, `Busy`, `Supported` |
| `Update`, `Revoke` | 5 | `Online`, `Pending`, `Hub`, `Different`, `Free` |
| `Reissue`, `Policy`, `Revoke` | 16 | `Pending`, `Active`, `Hub`, `Busy`, `Supported` |
| `Update`, `Policy`, `Revoke` | 1 | `Online`, `Active`, `Hub`, `Different`, `Free`, `Supported` |

`Update`, `Policy` и `Revoke` видны одновременно ровно на одной строке:
`status == Online`, `updater == Hub`, `target == Different` и `progress == Free`
открывают `Update`; `updater != HubBinary`, `status != Revoked`, `contract == Supported`
и `phase == Active` открывают `Policy` и `Revoke` — на `Hub` оба неравенства верны. `Update` исключает `Reissue` (разный статус) и
всегда идёт с `Revoke`; `Policy` идёт с `Revoke`, пока статус не `Revoked`.

## Роли

| Функциональность | Роль машины Алулы | Что делает хост | Граница |
|---|---|---|---|
| Видимость одного действия | Развилка из шести условий и «иначе», ответ `Visibility` | Четыре раза вызывает машину для одной строки, по разу на действие | Каждое решение не зависит от остальных трёх |
| Условия эталона | Перечисления семи полей, `==`, `!=`, `&&` | Переводит поля демона в случаи перечислений до вызова | Случай вне перечисления — ошибка вызова, а не `Hide` |
| Объяснение | `explain` даёт развилку, строку, конец и результат | Использует для диагностики и отладки | Строка — номер условия эталона, не команды |
| Проверка входа | Только форма и перечисления | Проверяет статусы вне известных и неизвестные права входа | Машина не отличает «скрыто» от «недоступно» |
| Команды | Нет | Выполняет reissue, update, policy, revoke, подтверждения и запросы | Ни сети, ни реальных демонов, ни рабочих настроек |

## Запуск

Нужны Node.js 24, исходники alula-js (349386b, экспорт `loadDecision`) и исполняемый
файл Алулы 0.34.1. `ALULA_JS` — каталог alula-js, `ALULA_CLI` — путь к `alula`.
Четыре режима: обе — 8 проверок; только `ALULA_JS` — 5 проходят, 3 пропускаются; только
`ALULA_CLI` — 4 проходят, 4 пропускаются; без обеих — 1 проходит, 7 пропускаются.
Пропускаются только проверки, которым нужна отсутствующая переменная; заданный неверный
путь — сбой (`ALULA_CLI` — 3 падения, `ALULA_JS` — ошибка загрузки модуля).
Из корня nova-ui:

```sh
export ALULA_JS=/path/to/alula-js
export ALULA_CLI=/path/to/alula-0.34.1-bin
node --test examples/daemons/controls/controls.test.mjs
```

Что проверяет тест:

- имена JSON: поля, перечисления, машина, состояние, строки и конец;
- все 1728 входов дают типизированный результат и `explain` (row, end, result),
  совпадающие с независимой записью условий эталона; каждая строка выбирается;
- одновременная видимость: 432 замороженные строки дают девять наборов с числами из
  таблицы выше; четыре порядка вызовов на одних фактах дают тот же набор; свидетель
  тройки один;
- 80 неверных входов без повторов отвергаются `decide` и `explain` с `TypeError`,
  переданный замороженный вход не меняется;
- мутант дерева (строка 4 сравнивает `progress` с `Busy` вместо `Free`) загружается,
  но расходится на 12 входах;
- CLI: версия 0.34.1, `compile` побайтно равен `controls.json`;
- CLI: один запуск `alula test` по каталогу из 1728 тестов, каждый с ожидаемыми
  состоянием и исходом, отчёт `1728 of 1728 tests passed`;
- контроль CLI: по одному файлу на пробу (`alula run`): верное ожидание даёт код 0,
  неверное состояние или исход даёт код 1 с описанием расхождения; отсутствующий файл —
  код 2 без отчёта. Вывод нормализуется от CRLF.

## Границы

- Машина не хранит состояние и не знает DOM, фокуса, подтверждений и прав.
- Статус `Other` и фаза `Other` скрыты внутри перечислений: машина не различает
  штатные `offline` и `checking`, это дело хоста.
- `Reissue`, `Policy` и `Revoke` видны вместе, когда статус `Pending` или `Expired`
  при фазе `Active`: эталон допускает такое сочетание полей, правка не внесена.
- Алула 0.34.1 и alula-js 349386b несоответствий не показали.
