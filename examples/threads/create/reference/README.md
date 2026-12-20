# Эталон этапа первой отправки из черновика Canopus

Исполняемая характеристика **штатного** web-хоста Canopus на зафиксированном коммите
`bcc6b5fb7d19e664dbca670511ee9d4637c4f62b`: метод `sendOwnerMessage` литерала `handlers`
(`src/web/app.js` 1017–1124; в задании указано 1030–1125 — по факту метод начинается на 1017) вместе с
обеими ветвями ожидания (реестр проектов и демонов, подключение checkout). Алула.js здесь нет: срез
показывает, что делает хост сам, до интеграции машины. Результаты фикстуры нельзя переносить на прод.

## Как воспроизвести

```sh
CANOPUS=$HOME/work/canopus node --test examples/threads/create/reference/native.test.mjs
```

* `CANOPUS` не задан — явный skip только этого файла. Другие переменные не используются.
* `CANOPUS` указывает на checkout без коммита — fail (`git cat-file -t`).
* Исходники читаются только через `git -C "$CANOPUS" show <SHA>:src/web/<file>` (`spawnSync` без shell,
  с таймаутом), не из рабочего дерева. Сеть, хранилища, секреты, браузер и приложение не используются.
* Немутированный модуль генерируется и импортируется один раз на прогон файла (переменная тестового
  файла, не глобальные объекты приложения); каждая мутация — своя копия в своём `mkdtemp`. Изоляция двух
  `nativeHost` на одном экземпляре доказана чередованием двух ожиданий.
* Объявление без закрывающей строки (или с ней только раньше начала) отклоняется генератором, а не
  вырезается по фиктивной позиции.
* Всё сгенерированное лежит в своих `mkdtemp` под `TMPDIR` (имя с пробелами) и удаляется после прогона.
  Для scratch задайте `TMPDIR=~/.bb-scratch/$BB_THREAD_ID/tmp`.

## Генератор `createReference(repo, dir, { mutations })`

`dir` — существующая пустая директория. Возвращает абсолютный путь к `reference.mjs`. Модуль:

* браузерно-совместимый ESM: один именованный экспорт `nativeHost`, ни одного `import`, ни `node:*`,
  ни `eval` / `new Function`, ни записи в `globalThis` (проверяется тестом);
* содержит точный текст метода (вырезка между якорями, ровно одно совпадение каждого, проверены номер
  первой строки и длина) как метод того же литерала `handlers`; условные выражения не переписаны;
* содержит реальные объявления из `git show`: `environmentDaemon`, `hasDaemonSource`,
  `missingDaemonSource` (`projects.js`), `daemonTurnProblem`, `daemonAgentAllowed`
  (`daemon-settings.js`), `DEFAULT_ROUTE`, `ROUTES`, `routeIds`, `normalizeRoute` (`routes.js`),
  `isHubCommand` (`commands.js`), `makeEvent`, `nextStep`, `dropDrafts`, `nameFromText` (`state.js`),
  `isBusy` (`queue.js`), `needsContextHandoff`, `applyDeferredSource` (`app.js`).

## Контракт `nativeHost(ports)` → `{ send, replace, model, checkout }`

| Член | Поведение |
|---|---|
| `send(trace, text, images, urgent, asText, registryWaited = false, origin = '')` | вызов точного `handlers.sendOwnerMessage` с теми же аргументами. Результат синхронный (`false` или то, что вернул порт `sendMessage`) или `Promise` с тем же содержимым — как в оригинале. **`registryWaited` — шестой позиционный аргумент**, `origin` — седьмой |
| `replace(model)` | заменяет модель, с которой работает этап, пока идёт ожидание |
| `model()` | текущая модель (локальная, с учётом `dropDrafts` и возврата черновика) |
| `checkout(promiseOrNull)` | изменяемое значение `checkoutInProgress` оригинала. Обязан быть сброшен в `null` до разрешения Promise, как делает `finally` оригинала: иначе рекурсивный вход ждёт его же без конца |

Порты (`ports`):

| Порт | Сигнатура как в теле оригинала | Обязателен |
|---|---|---|
| `model` | `{ sessions: { [trace]: сессия или черновик } }` — стартовая модель, по значению | да |
| `ui` | **по ссылке**: `projects`, `daemonsLoaded`, `availableDaemons` (читаются после каждого ожидания), `historyPending` / `restoreQueued` / `interruptPending` (`.has`), `handoffStatus` (`Map`: `get` / `set` / `delete`), `awaiting` (записывается) | да |
| `addDelivery(event)` | → `true` / `false` (отказ storage) | да |
| `send(kind, trace, step, input)` | → `true` / `false`, может бросить | да |
| `sendMessage(trace, text, images, reserved, urgent, asText, origin)` | → любое значение, оно становится результатом `send` | да |
| `delivery` | `{ unknown(id), failed(id, state) }` | да |
| `loadProjects()` | → `Promise` | при ожидании реестра |
| `refreshDaemons()` | → **`Promise`** (оригинал зовёт `.catch`) | при ожидании реестра |
| `connectDraftDaemon(trace, project, daemonId, worktree)` | → **`Promise<boolean>`** (оригинал зовёт `.then`) | при подключении демона |
| `watchCreated(trace)`, `flash(text)`, `render()` | фиксация, сообщение, перерисовка | на своих путях |
| `newId()` | генератор id; по умолчанию `id-1`, `id-2`, … | нет |
| `checkout()` | → `Promise` или `null`; читается перед **каждым** входом, включая рекурсивные. Взаимоисключаем с `host.checkout()` | нет |

Отсутствующий порт на пути, где он нужен, даёт `TypeError` — как в оригинале. Порты не попадают в общий
глобальный объект: каждый `nativeHost` замыкает свои `model` и `checkoutInProgress`.

Фикстуры внутри модуля: `ctx = { newId, now: () => 0 }` (реальный `makeEvent` даёт `time: 0`), `t` возвращает
ключ или `key:значение…`. Стабильные id: `turn` = `id-1`, id события = `id-2`, `step` = 0.

Непокрытые пути (ветка source / handoff) **бросают** `Error('reference: uncovered path <имя>')`: вызов
`prepareHandoff` и `sendAfterRestore`. Их условия выбора настоящие (`needsContextHandoff`,
`applyDeferredSource` — из оригинала), имитации нет.

## Что исполняется по-настоящему, что синтетика

| Кусок | Откуда | Как попадает в модуль |
|---|---|---|
| `sendOwnerMessage` | `app.js` 1017–1124 | точный текст, метод литерала `handlers` |
| функции выбора и проверки | см. список выше | точные объявления, `export` снят |
| `nativeHost` и связывание портов | — | тонкие обёртки `(...args) => ports.x(...args)`, условия не трогают |
| `ui`, `model`, transport-подобные порты, `delivery`, `storage` | — | фикстуры теста с той же формой вызова |
| `sendMessage` (доставка, выгрузка, повторы) | — | порт: этап только передаёт аргументы |
| `t`, `ctx` | — | ключи и детерминированные id |

## Функциональность

| Функциональность | Роль машины Алулы | Что делает хост | Граница |
|---|---|---|---|
| Полные параметры `session_created` | нет | `send('session_created', trace, 0, input)` ровно один раз; `creation_client` = id зарезервированного события `user_message`; порядок портов `addDelivery → send → watchCreated → sendMessage` | `sendMessage` — порт |
| Агент и профиль | нет | `agent`, `agent_profile`, `lifecycle_owner`, `approvals`, `parent` — только если есть у черновика | |
| Явный `daemon_id` | нет | `draft.daemonId` попадает в input, даже если он не `direct`, не remote и без родителя | |
| Вычисленный `daemon_id` | нет | без выбора: `environmentDaemon` (выбранный → `defaultDaemon` проекта → первый с папкой → первый в списке → `''`); в input только если демон `direct`, remote или есть `parent` | |
| Отсутствие `daemon_id` | нет | локальный не-`direct` демон без выбора и без родителя — ключа нет; пустой список демонов — ключа нет | |
| `workspace_explicit` | нет | всегда `true` | |
| Источник ветки | нет | `source_branch` только при `projectId`; `branch` только непустой | |
| Local no git | нет | папка с `repo: false` → `worktree: false`, `folder` передаётся | |
| Remote reuse / checkout / worktree | нет | `environment_path` → `reuse`; иначе `worktree === true && route !== 'planning'` → `worktree`, иначе `checkout` | |
| Planning | нет | remote: `worktree: false`, `environment_mode: 'checkout'` | |
| Отказ демона / агента | нет | `turn_compatibility` → flash с сообщением демона; `offline` / `revoked` → flash `daemon.unavailable`; агент не доступен на `direct` → flash `daemon.reason` или литерал; ноль остальных портов | |
| Пропавший проект при registry wait | нет | `loadProjects` один раз; если проекта нет в новом списке — сессия всё равно создаётся с `project` / `project_id` / `folder` из черновика, демон — первый в списке, `worktree: true` | |
| Checkout и смена выбора в `ui` | нет | отправка остаётся Promise; после разрешения читаются текущие `ui.projects`, `ui.availableDaemons` и модель | |
| Удаление исходного draft при ожидании | нет | `dropDrafts` **оставляет** черновик отправляющего потока; если модель заменили на модель без потока — `sendMessage(trace, text, images, null, …)` без `session_created` | |
| Отказ storage | нет | `addDelivery` → `false`: flash `delivery.storage`, модель не тронута, ничего не отправлено | |
| `send` вернул `false` | нет | `delivery.failed(id, 'offline')`, черновик возвращён новой моделью, `render()`, `ui.awaiting` не ставится | |
| `send` бросил | нет | `delivery.unknown(id)`, без `render()`, модель не меняется (черновик уже оставлен `dropDrafts`) | |
| Точное число вызовов | нет | проверяется список имён портов и полные аргументы каждого вызова в каждом сценарии | |

### Уходит ли модель в другом событии

В `session_created` этап не кладёт ни `model`, ни `effort`, ни `family` отдельными ключами. Единственное
место — `input.source = draft.source` **по ссылке**: если у черновика задан `source` (например
`{ family, model, effort }`), модель уходит внутри него; если не задан — ключа `source` нет, и на этом
этапе модель не передаётся нигде. Событие `user_message` — за портом `sendMessage`, эталон его не видит.

## Отрицательные контроли

Мутации применяются только к извлечённой копии во временном каталоге. Сценарий один для всех: черновик с
явным `daemonId: 'local'`, демон не `direct`, `defaultDaemon` проекта — `remote`.

| Мутация | Точная правка | Кто ловит |
|---|---|---|
| `creation_client_turn` | `input.creation_client = reserved.id` → `reserved.clientTurn` | `assertCreated`: `creation_client` = id события |
| `workspace_explicit_false` | `input.workspace_explicit = true` → `false` | `assertCreated`: `workspace_explicit === true` |
| `daemon_id_local` | из условия убрано `draft.daemonId \|\|` | `assertCreated`: набор ключей input |

Любая иная ошибка (якорь, `TypeError`) читается как проблема сборки и не засчитывается пойманной мутацией.

## Найденные особенности

1. **Черновик не удаляется.** `dropDrafts(model, trace)` убирает все черновики, кроме отправляющего.
   После создания сессии черновик остаётся в модели; при `send === false` он же возвращается записью.
2. **Пропавший проект не замечается.** После ожидания реестра проект ищется по `draft.projectId`; если его
   нет, `project` / `project_id` / `folder` всё равно уходят из черновика, демон — первый в списке,
   `worktree: true` без проверки папки.
3. **Выбранный демон вне списка отказывается как «нет папки».** `draft.daemonId` отсутствует в
   `availableDaemons`, но у проекта есть его папка: flash `missingDaemonSource`, отправки нет.
4. **Удалённый при ожидании поток не защищён.** Если модель заменили на модель без trace, после ожидания
   уходит `sendMessage(trace, text, images, null, …)` без создания сессии и без `addDelivery`.
5. **Порты должны возвращать Promise.** `refreshDaemons(...).catch` и `connectDraftDaemon(...).then`
   без Promise — `TypeError`. Отказ `refreshDaemons` глотается, отказы `loadProjects`,
   `connectDraftDaemon` и checkout проходят наружу как rejected Promise — catch на них нет.
6. **`checkoutInProgress` нужно сбрасывать.** Оригинал делает это в `finally`; эталон оставляет
   ответственность держателю значения.
7. **`registryWaited` после `connectDraftDaemon` сбрасывается в `false`** — повторный вход может снова ждать
   реестр, если `ui.projects` / `ui.daemonsLoaded` всё ещё не готовы.
8. **Не свойство хоста.** На неполной синтетической фикстуре черновика без `lastStep` событие
   `session_source` получает `step: NaN` (`nextStep`). Это особенность фикстуры, а не штатного `addDraft`
   (он не извлекается); рядом в тесте стоит полный черновик с корректным шагом.
9. **Переключатель `worktree` не задан** (`undefined`): для локального демона `worktree: true`, для remote —
   `checkout`.

## Границы

* `view.js`, очередь, сервер, доставка (`sendMessage`, `addDelivery`), хранилище и транспорт не исполняются.
* Ветки source и handoff не имитируются: непокрытые пути бросают.
* Названия режимов и flash — ключи строк, не тексты `labels-ru.js`; два литерала (`missingDaemonSource`
  и текст про агента) — из оригинала.
* Браузерный запуск сгенерированного модуля в этот прогон не входит: проверяется только гигиена текста.
