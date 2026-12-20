# Эталон выбора рабочей среды (onWorkspace) — bcc6b5fb

Самостоятельный запускаемый Node-эталон штатного обработчика выбора исходной ветки и рабочей папки
Canopus на коммите `bcc6b5fb7d19e664dbca670511ee9d4637c4f62b`, без исправлений и обходов. Образец —
`examples/threads/create/reference/`: исходники читаются только через `git show <SHA>:<path>` и
вклеиваются дословно в один сгенерированный ESM, который импортируется по `pathToFileURL` из scratch.

Здесь только контроль JavaScript. Машины Алулы, CLI Алулы, NovaUI и Chromium в этом эталоне нет:
UI с Chromium и усиленные проверки выполняются отдельно.

## Граница вырезки (что дословно, что подставное)

| Функциональность | Роль машины Алулы | Что делает хост | Граница |
|---|---|---|---|
| `onWorkspace(trace, folder, choice)` — `src/web/app.js:1208–1216`, 9 строк | Нет — контроль JS | Входит дословно как метод литерала `handlers` внутри `workspaceHost(ports)` | Только обработчик. `handlers` — не `Proxy` страницы: другие методы отсутствуют |
| Кнопка Worktree — `src/web/view.js:1404–1415`, 12 строк | Нет — контроль JS | Создание кнопки и `worktreeButton.addEventListener('click', …)` от начала до конца, дословно | Зависимости страницы — подставные: `h`, `icon`, `t`, `projectsUi.pickWorkspace`, `currentTrace`, `current.session` |
| `patchDraft(model, id, patch)` — `src/web/state.js:974` | Нет — контроль JS | Дословно, снят `export` | — |
| `nextStep(model, trace)` — `src/web/state.js:98` | Нет — контроль JS | Дословно, снят `export` | — |
| `pickWorkspace({ folder, worktree, sourceBranch, preparation })` — `src/web/projects-ui.js:596` | Нет — реальный UI, проверяется независимо | **Не вырезается.** Хост держит `projectsUi.pickWorkspace`, который пишет аргументы в журнал и возвращает управляемый promise | Тело формы, чтение Git, `api.fsGit`, список веток — вне эталона |
| `saveWorktreePref(on)` — `src/web/app.js:81` | Нет — контроль JS | Подставная: только запись в журнал (`saveWorktreePref`, `[on]`) | Реальная пишет ключ `canopus-console-draft-worktree` в `localStorage`; здесь ни storage, ни настроек пользователя нет |
| `send`, `render` | Нет — контроль JS | Подставные с журналом; `send` возвращает результат порта | Транспорт, очередь, журнал событий — вне эталона |
| `h(doc, tag, props, …)`, `icon(doc, name)` | Нет — контроль JS | Простые объекты-приёмники: тег, свойства, дети, `disabled`, `addEventListener`/`listeners` | Настоящего DOM нет |
| `t(key, vars)` | Нет — контроль JS | Возвращает ключ (как в образце) | Строки интерфейса не проверяются |
| `model`, `currentTrace`, `current` | Нет — контроль JS | Те же изменяемые привязки, что в `app.js` / `view.js`: `ports.model`, `show(trace, session)`, `replace(next)` | Модель, выбор потока и их обновление приходят извне |

Каждый якорь должен встречаться ровно один раз, стоять на закреплённой строке и занимать
закреплённое число строк (`PLACES` в `native.mjs`). Сдвиг, переименование, дублирование или
изменение длины — ошибка с точным сообщением, не skip и не «примерное» совпадение.

## Контракт функции

```js
import { createReference, MUTATIONS, SHA, show, extractWorkspace, declaration, FORBIDDEN } from './native.mjs';

// repo — git-репозиторий, содержащий коммит SHA; dir — существующий пустой каталог.
const file = createReference(repo, dir, { mutations: [] }); // абсолютный путь к workspace-reference.mjs
const { workspaceHost } = await import(pathToFileURL(file).href);
```

`createReference(repo, dir, { mutations })`
- читает `app.js`, `view.js`, `state.js` только через `git show`;
- `repo` — любой репозиторий с объектом `bcc6b5fb`, включая bare без рабочего дерева: исходники читаются только из объектов git, наличие файлов в рабочем дереве не требуется;
- репозиторий без коммита — ошибка `CANOPUS=… does not contain commit …`; непустой `dir` — ошибка, ничего не пишется;
- `mutations` — имена из `MUTATIONS`, применяются только к извлечённой копии, каждый якорь ровно один раз;
- генерация детерминирована; `FORBIDDEN` — статический `import`, выражение `import(…)`, `eval`, `new Function`, `node:`, `globalThis` — каждое отбраковывается (паттерны проверены на искусственных фрагментах).

`workspaceHost(ports)` → объект:

| Член | Что делает |
|---|---|
| `ports.model` | исходная модель `{ sessions: { [id]: сессия } }` |
| `ports.log(entry)` | журнал: `{ name, args }` для `h`, `icon`, `pickWorkspace`, `saveWorktreePref`, `send`, `render` |
| `ports.pickWorkspace(arg)` | управляемый диалог: возвращает promise ответа (`{ worktree, sourceBranch }` или `null` — отмена) |
| `ports.send(...args)` | возвращает то, что возвращает транспорт (`false` — отказ) |
| `ports.render()` | без результата |
| `host.click()` | запускает слушателей кнопки; promise завершается, когда слушатель дошёл до конца |
| `host.button` | приёмник кнопки: `props`, `disabled`, `listeners` |
| `host.handlers.onWorkspace(trace, folder, choice)` | прямой вызов дословного обработчика |
| `host.show(trace, session)` | то же, что `render` страницы делает с `currentTrace` / `current.session` |
| `host.replace(model)`, `host.model()` | замена и чтение привязки `model` |
| `host.current()` | `{ trace, session }` |

Сценарии в `native.test.mjs` не ждут по времени: слушатель кнопки до первого `await` выполняется
синхронно, ответ диалога — разрешение сохранённого promise, ожидание — только `await` сохранённого
обещания клика. `setImmediate` и клики без ожидания не используются.

## Команды

```sh
CANOPUS="$HOME/work/canopus" node --test examples/threads/workspace/choice-reference/native.test.mjs
```

- без `CANOPUS` — skip 21 теста, которому нужен репозиторий (`skip` с объяснением); два чистых теста (закрытие декларации, паттерны гигиены) проходят;
- `CANOPUS` без коммита или не репозиторий — fail;
- `TMPDIR` — место scratch (каталоги с пробелом в имени), убираются после прогона.

## Результаты

Worktree `ff261bb` + эти файлы, Node v24.21.0, `CANOPUS=$HOME/work/canopus`:
23 теста, 23 pass. Тот же результат — из `git archive HEAD` в каталоге с пробелом в пути и на bare-репозитории
без рабочего дерева. Без `CANOPUS`: 2 pass, 21 skip. Неверный `CANOPUS`: 2 pass, 21 fail.

Зафиксированное поведение эталона:

- **Черновик**: `pickWorkspace` получает `{ folder: s.projectId ? s.folder : '', worktree: s.worktree !== false, sourceBranch: s.sourceBranch || '' }`;
  ответ → `saveWorktreePref(choice.worktree)`, `model = patchDraft(model, trace, choice)`, `render()`.
  Новый объект модели и сессии, остальные сессии — те же объекты, текст, файлы, история, шаг и окружение сохраняются.
- **Обычный поток**: `{ folder, worktree: rs && rs.useTree !== false, sourceBranch: rs && rs.sourceBranch || '' }`;
  ответ → `send('session_workspace', trace, lastStep + 1, { worktree: choice.worktree, source_branch: choice.sourceBranch })`.
  Ровно два поля, ref передаётся байт-в-байт (`refs/heads/…`, `refs/remotes/…`, пустая строка).
- Отмена (`null`, `undefined`, `''`), отключённая кнопка, отсутствие выбранного trace или сессии, чужой `s.id` — журнал пуст.
- Отказ `send` (`false`) — один вызов, без повтора, уведомления и `render`; `onWorkspace` возвращает `undefined` (результат `send` не возвращается).
- Удаление потока или смена папки во время диалога — старый ответ отброшен (guard `s.folder !== folder`).
- local и remote: `daemonId` обработчиком не читается, форма вызовов одинакова.

## Реально пропущенные старые ответы и устаревшие переходы (НЕ объявляются безопасными)

Guard один — по папке. Следующие ответы эталон пропускает и применяет:

1. Смена проекта при той же папке (в том числе пустой) — ответ применяется к новому проекту.
2. Смена daemon — применяется без изменений.
3. Удаление и повторная регистрация того же id с той же папкой — старый ответ применяется к новому потоку.
4. A → B → A — применяется; ответ приходит по `s.id`, а не по выбранному trace.
5. Черновик → реальная сессия с тем же id во время диалога — ответ уходит как `session_workspace` (и обратно: в черновик).
6. Замена объекта сессии и мутация её поля различаются: обработчик держит объект, прочитанный в момент клика.
   Аргументы диалога — снимок на момент клика. Замена объекта с другой папкой — ответ отброшен;
   мутация `folder` того же объекта — не замечена и ответ применён.
7. Второй выбор одновременно с первым: кнопка не блокируется, открываются два диалога, применяются оба
   в порядке ответов; для обычного потока оба `send` несут один и тот же шаг.

Плюс: `choice` накладывается на черновик целиком (`patchDraft(model, trace, choice)`): любой лишний ключ
попадает в сессию, а ключ `folder` в ответе сбрасывает `environmentPath`. Реальная форма возвращает ровно
`{ worktree, sourceBranch }`.

## Ограничения

- Тело `pickWorkspace` не входит: режим `preparation`, чтение Git, список веток и их сокращённые подписи не проверяются.
  Обработчик кнопки `preparation` не передаёт.
- У обычной сессии без `routeState` диалог получает `worktree: undefined`; значение по умолчанию (`= true`) — внутри реальной формы.
- `onWorkspace` не читает выбор: применяется к сессии из модели и без выбранного trace.
- Права приложений не моделируются — их нет в эталоне.
- Два чистых теста не обращаются к `CANOPUS`: при неверном `CANOPUS` проходят, остальные падают.
- Нужен репозиторий (checkout или bare) с объектом `bcc6b5fb`; рабочее дерево не обязательно.
- `refs/heads/feature/with slash` — не ref Git, а недоверенная строка: проверяется только то, что она проходит байт-в-байт.

## Мутации (только в копии)

| Мутация | Что ломает | Именованное утверждение |
|---|---|---|
| `guard_folder_removed` | убран guard на папку | `an answer for another folder must be dropped: onWorkspace guards the session folder` |
| `worktree_inverted` | инвертирован `worktree` в `send` | `session_workspace.worktree must be the place chosen in the dialog` |
| `ref_shortened` | ref сокращён до имени ветки | `session_workspace.source_branch must be the full ref chosen in the dialog` |
| `pref_not_saved` | не сохраняется настройка | `the draft choice must be saved as the console preference` |
| `foreign_session_allowed` | кнопка отвечает за чужую сессию | `the button must refuse a session whose id is not the selected trace` |
| `dialog_mode_inverted` | диалог открывается в режиме, противоположном черновику | `the dialog must open in the mode of the draft` |

Каждый мутант импортируется, тот же сценарий проходит на эталоне и падает на своём утверждении.
