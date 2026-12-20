# Эталон штатной догрузки ленты потока Canopus

Исполняемая характеристика **штатного** web-хоста Canopus на зафиксированном коммите
`bcc6b5fb7d19e664dbca670511ee9d4637c4f62b`: функции `replayHistory`, `requestHistoryPreview`,
`requestHistory` (`src/web/app.js` 281–345) и метод `onThreadHistory` литерала `handlers`
(`src/web/app.js` 1647–1668). Текст вырезается дословно, условия не переписаны. Алула.js в эталоне нет:
срез показывает, что делает хост сам, до интеграции машины. Результаты фикстуры нельзя переносить на прод.

Эталон ничего не «улучшает»: каждая особенность штатного кода ниже записана как наблюдение, а не как
правка. Адаптер копии DOM и защищённый путь — отдельная работа, здесь их нет.

## Как воспроизвести

```sh
export TMPDIR="$HOME/.bb-scratch/$BB_THREAD_ID/tmp"; mkdir -p "$TMPDIR"
CANOPUS="$HOME/work/canopus" node --test examples/threads/history/reference/native.test.mjs
```

* `CANOPUS` не задан — явный skip только этого файла. Другие переменные не используются.
* `CANOPUS` указывает на репозиторий без коммита (включая сам worktree nova-ui) или не на git — fail.
* Исходники читаются только через `git -C "$CANOPUS" show <SHA>:src/web/<file>` (`spawnSync` без shell,
  с таймаутом) — безопасные `show` / `checkCheckout` / `declaration` взяты из
  `examples/threads/create/reference/native.mjs` и не менялись.
* Сеть, хранилища, сервер, браузер не запускаются. HTTP и `transport.send` — имитации теста, таймеров нет.
* Сгенерированный модуль и реальные исходники `src/web` лежат в своих `mkdtemp` под `TMPDIR` (имя с
  пробелами) и удаляются после прогона. Вне своего каталога тест ничего не пишет.

## Генератор `createHistoryReference(repo, dir, { mutations })`

`dir` — существующая пустая директория. Возвращает абсолютный путь к `history-native.mjs`. Модуль:

* браузерно-совместимый ESM: один именованный экспорт `nativeHistory`, ни `import` (декларация и
  выражение, с пробелом перед скобкой и без), ни `eval` / `new Function`, ни `node:*`, ни записи в
  `globalThis` (проверяется тестом, в том числе искусственными фрагментами через `FORBIDDEN`);
* три функции вырезаны как непрерывный блок (первая строка 281, длины 25 / 27 / 11 строк, блок
  заканчивается прямо перед `function draw() {`), метод — от своей первой строки до первой строки
  `onSnapshot` и обязан заканчиваться собственной строкой `},`. Любое расхождение текста (якорь не
  уникален, номер строки, длина, порядок) падает с сообщением имени якоря.

Экспортирует генератор: `SHA`, `show`, `checkCheckout`, `declaration` (реэкспорт), `FORBIDDEN`,
`MUTATIONS`, `applyMutations`, `createHistoryReference`. Публичные имена и интерфейс коммита `5fe4af1`
не менялись; дальше только добавлялись `MUTATIONS.delta_trace_check_skipped` и `FORBIDDEN`.

## Контракт `nativeHistory(ports)` → `{ request, replay, receive, read, replace, ready, … }`

| Член | Поведение |
|---|---|
| `request(trace)` | точный `requestHistory`: ничего, если поток не в `ui.historyPending` |
| `replay(trace, entries)` | точный `replayHistory`: `true`, когда пересобрал поток |
| `receive(trace, entries, unchanged, from)` | точный `handlers.onThreadHistory` |
| `read()` | текущая модель |
| `replace(model)` | заменяет модель (то же замыкание `model`, что и в `app.js`) |
| `ready(value)` | ставит `threadTransportReady` (**начально `true`**; в `app.js` он сбрасывается в `false` снимком `onSnapshot('loading')` — вне эталона) |
| `requestedHistory`, `requestedPreview`, `attemptedPreview`, `warmedHistory`, `waitingRoute` | те же `Set` замыкания, по ссылке |
| `previewVersion` | та же `Map` замыкания |

Порты (`ports`) читаются по ссылке ровно один раз, при входе:

| Порт | Сигнатура как в теле оригинала | Обязателен |
|---|---|---|
| `model` | стартовая модель, по значению (`let model = ports.model`) | да |
| `ui` | по ссылке: `historyPending` / `historyPreview` (`Set`), `restoreQueued` (`Map`), `selected`, `sidePanel?.id` — читаются в момент каждого ответа | да |
| `initialModel()`, `reduce(model, event)`, `parseRouteState(input)`, `makeEvent(kind, trace, step, input, ctx)` | чистые функции редьюсера; в тесте — настоящие из `state.js` / `routes.js` | да |
| `delivery` | `{ reconcile(model) }` | да |
| `transport` | `{ send(event) }` → `true` / `false` | да |
| `render()`, `drain()`, `flash(text)` | перерисовка, разбор очереди, сообщение | на своих путях |
| `t(key)` | ключ строки (`loading.history_error`) | при неудачной пересборке |
| `ctx` | `{ newId, now }` для `makeEvent` | да |
| `fetch(url, opts)` | **обязана быть тестовой реализацией**: возвращает `Promise` ответа `{ ok, json() }` | да |
| `AbortSignal` | **обязан быть тестовой реализацией**: `{ timeout(ms) }` возвращает сигнал; эталон вызывает `timeout(3500)` | да |

Настоящие `fetch` и `AbortSignal` из эталона недостижимы: модуль берёт их только из `ports`, и тест
доказывает подменой глобалов, что они не читаются. Хост подаёт все порты сам.

## Что исполняется по-настоящему, что синтетика

| Кусок | Откуда | Как попадает |
|---|---|---|
| `replayHistory`, `requestHistoryPreview`, `requestHistory`, `onThreadHistory` | `app.js` 281–345, 1647–1668 | точный текст |
| `initialModel`, `reduce`, `makeEvent`, `parseRouteState` | `state.js`, `routes.js` коммита | импорт настоящих файлов, вычитанных `git show` в scratch |
| `ui`, `model`, `delivery`, `transport`, `render`, `drain`, `flash`, `t`, `ctx`, `fetch`, `AbortSignal` | — | фикстуры теста с той же формой вызова |
| `drainRestoreQueue`, `applyThreadIndex`, очистка `waitingRoute` по `route_state`, `onSnapshot` | `app.js` | не входят: `drain` — порт |

## Функциональность

| Функциональность | Роль машины Алулы | Что делает хост | Граница |
|---|---|---|---|
| Предпросмотр по HTTP | нет | `fetch('/api/session-history/<trace>', { cache: 'no-store', signal: AbortSignal.timeout(3500) })`; тело — массив событий либо объект `{ entries, route }` | ответ — порт `fetch` |
| `session_warm` пока HTTP висит | нет | один раз на поток, помечается `warmedHistory`; отказ `send` → не помечается, повтор при следующем `request` | `transport.send` — порт |
| Повторный `request` при pending | нет | ни второго HTTP, ни второго `session_warm` | |
| `session_history_get` после предпросмотра | нет | `{ count, last, delta: true }` из `previewVersion`; без предпросмотра — `{}` | |
| Дельта при совпадающем `from` | нет | `reduce(model, event)` только для событий своего trace; сообщение об ошибке не показывается | |
| Пересборка при несовпадении | нет | `replayHistory` от ответа; поля `indexTask*`, `taskDetails` модели сохраняются | |
| Маршрут потока | нет | живой `routeStep ≥ 0` → маршрут модели; иначе `parseRouteState(preview.route)`, `routeStep` не выдумывается | `route` в файле предпросмотра — объект состояния маршрута |
| Завершение ответа | нет | `ui.historyPending` / `historyPreview` и пять признаков снимаются, порядок `delivery.reconcile → drain → render` | `reconcile`, `drain`, `render` — порты |
| `restoreQueued` | нет | ответ ставит trace в `waitingRoute` | сама очередь не трогается; снимает `route_state` / `drainRestoreQueue` вне эталона |
| Отказ HTTP (404, 5xx, сеть, abort, не-массив) | нет | без flash, без модели; в `finally` уходит `get` без версии | |
| Несогласованная история | нет | ответ без запроса, чужой trace, поток не в pending — ноль вызовов; неудачная пересборка → `flash('loading.history_error')`, поток остаётся pending | |
| Два открытия на одном модуле | нет | независимые `Set` / `Map` / модель у каждого `nativeHistory` | |
| `threadTransportReady` | нет | `false` останавливает `warm` и `get`, но не HTTP-предпросмотр | ставит хост через `ready()` |

## Наблюдения (условия не подменены)

1. **HTTP-предпросмотр не ждёт транспорта.** `requestHistoryPreview` вызывается до проверки
   `threadTransportReady`; при неготовом транспорте предпросмотр всё равно применяется в модель.
2. **`unchanged` с несовпадающим `from` при наличии предпросмотра** не применяет ни дельту, ни пересборку:
   поток остаётся таким, каким его собрал предпросмотр, признаки снимаются. Без предпросмотра тот же ответ —
   неудачная пересборка и flash.
3. **Снятый pending с запоздалым ответом.** Если `ui.historyPending` очистили, пока HTTP висит, предпросмотр
   не применяется и `get` не уходит; но `attemptedPreview` и `warmedHistory` сохраняют trace до
   `onThreadHistory`. Повторный pending того же trace идёт сразу в `get` без версии и без нового `warm`.
4. **Поток ушёл из модели, но остался в pending.** Предпросмотр не применяется (нет сессии), а `get` всё же
   уходит в `finally`; ответ authority может собрать сессию заново.
5. **A → B → A.** `get` уходит, только если в момент окончания HTTP поток выбран, открыт в боковой панели
   или стоит в `restoreQueued`. Предпросмотр A, законченный пока выбран B, не даёт `get`; при возврате на A
   хост должен позвать `request(A)` снова — тогда уходит `get` с версией без нового HTTP.
6. **Неудачная пересборка оставляет поток pending.** После flash `historyPending` остаётся, следующий
   `request` повторяет `get` без нового предпросмотра.
7. **Повтор события по одному id.** В пересборке редьюсер получает пустой `seen` (`{ ...history, seen: {} }`),
   защиту даёт собственная карта `replayHistory`; карта модели пополняется только id событий своего trace
   (`task_details` в неё не попадает — свойство редьюсера). Каталог из пересборки в модель не попадает.
8. **Чужой trace.** В пересборке события чужого trace отфильтровываются целиком; в дельте — условием
   `event.trace === trace`. Событие чужого trace без сессии редьюсер и так игнорирует, поэтому проверка
   дельты наблюдаема на `agent_catalog` (проверка пересборки — на карте `seen`).
9. **Отказ `send`.** Не помечается ни `warmedHistory`, ни `requestedHistory`; ответ на не отправленный `get`
   игнорируется, `get` повторяется с той же версией.

## Отрицательные контроля

Мутации применяются только к извлечённой копии во временном каталоге; каждая должна менять ровно одно
конкретное утверждение теста.

| Мутация | Точная правка | Кто ловит |
|---|---|---|
| `trace_check_skipped` | из условия пересборки убрано `event.trace !== trace \|\|` | `the id of an event of another trace must not be marked as seen` |
| `replay_instead_of_delta` | `from === previewVersion.get(trace)?.count` → `false` | `the delta must extend the previewed thread` |
| `from_mismatch_accepted` | условие дельты → `usingPreview && from > 0` | `a mismatching from must rebuild the thread from the answer` |
| `delta_trace_check_skipped` | из дельты убрано `if (event.trace === trace)` | `an event of another trace must not reach the model` |

Иная ошибка (`TypeError`, якорь, генератор) пойманной мутацией не засчитывается: тест ждёт ровно
сообщение утверждения с кодом `ERR_ASSERTION`.

## Границы и различия с желаемой защитой

* Эталон — **описание**, а не защита. `replace()` принимает любую модель, `receive()` верит аргументам,
  `request()` не проверяет форму trace. Защищённый путь (проверка входов, копия DOM) — отдельно.
* Не исполняются: `view.js`, `drain` и очередь, `applyThreadIndex`, сервер, доставка, хранилище, транспорт.
  `flash` в `app.js` ещё перерисовывает и ставит таймер — здесь это порт.
* `waitingRoute` снимается только вне эталона (`route_state` в `app.js`, `drainRestoreQueue`).
* `t` — ключ строки, не текст `labels-ru.js`.
* Шаблоны гигиены читают текст, а не синтаксис: строка, содержащая запрещённую форму, тоже отклоняется.
* Браузерный запуск сгенерированного модуля в прогон не входит.
