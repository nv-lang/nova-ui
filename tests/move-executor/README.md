# Move executor

Faraday (Selectel), Alula 0.34.1 CLI, from the repository root:

```sh
alula --version
alula check tests/move-executor/move.alula.md
alula test tests/move-executor -v
```

Result on 0.34.1: `ok`, `5 of 5 tests passed`.

The machine is the pattern of `tests/move-expiry/move.alula.md` (a card is
dropped, a human confirms) followed by the bounded retry of the example
`Retry`: the agent state `Working` with an idle term of 5000 ms and the fork
`RetryDecision`. The expiry of the human wait is left to the host: `Waiting`
has no idle term, the host delivers the signal `expiry`.

| Функциональность | Роль машины Алулы | Что выполняет хост |
|---|---|---|
| Перенос карточки | `Ready` принимает `drop`, `Waiting` ждёт решения человека | показывает карточку, шлёт сигнал `drop` |
| Подтверждение человеком | `confirm` переводит в `Working`, `cancel` возвращает в `Ready` (`pending = none`); `cancel` тестами не покрыт | диалог подтверждения, шлёт `confirm` или `cancel` |
| Истечение ожидания человека | по сигналу `expiry` заканчивает в `Expired` (`refusal:StoppedByHuman`); своего таймера нет | держит таймер и шлёт `expiry` |
| Работа агента | открывает запрос `agent-1` только после `confirm`, поля `prompt = "move the card"` и `card = require(pending)` | доставляет запрос агенту, возвращает `answer` |
| Родной таймаут | 5000 ms тишины: `retries += 1`, fork `RetryDecision`, один rerun `agent-2` | в тесте продвигает часы (`advance`) и вызывает `pump`; срок проверяет Engine, `failure` с кодом `Timeout` в тест не подаётся |
| Другой отказ | `failure` не `Timeout` заканчивает в `Exhausted` (`refusal:NoResult`) | доносит код отказа агента |
| Исчерпание попыток | вторая тишина: fork идёт в `Exhausted` (`refusal:NoResult`) | принимает отказ, поздние ответы не меняют исход |
| Поздние ответы | ответ отменённого запроса игнорируется | доставляет ответ с ID запроса |

Card `7` is dropped, the clock advances 5000 ms and is pumped: nothing is
sent. Only `confirm` opens the agent request `agent-1`.

| Test | Path | End state | Outcome |
|---|---|---|---|
| `confirm-then-answer` | `confirm` → `agent-1` answers | `Applied` | `answer:moved:7` |
| `timeout-on-boundary-late-answer-ignored` | 4999 ms: still `agent-1`; 1 ms more: `agent-2`; the answer of `agent-1` is ignored; `agent-2` answers | `Applied` | `answer:moved:7` |
| `timeout-twice-exhausted` | rerun, restart with `agent-2` open and `retries: 1`, second timeout, the late answers of `agent-1` and `agent-2` are each checked, restart | `Exhausted` | `refusal:NoResult` |
| `failure-not-timeout-exhausted` | `failure` with the code `BadOutput` on `agent-1`, a late answer, restart | `Exhausted` | `refusal:NoResult` |
| `host-expiry-before-confirm` | an answer of `agent-1` is ignored in `Waiting`, the host sends `expiry` | `Expired` | `refusal:StoppedByHuman` |

Checked request IDs: before `confirm` `sent: []` and `open: []`; after it
`sent: ["agent-1"]`, `open: ["agent-1"]`; on the boundary 4999 ms `open:
["agent-1"]`, at 5000 ms `sent: ["agent-1", "agent-2"]`, `open: ["agent-2"]`;
the late answer of `agent-1` leaves `open: ["agent-2"]` and `reply` unset;
after `Exhausted` `open: []` for both late answers.

The mutation of the row `failure(reason)` to `Working` in a scratch copy
(`alula check` still `ok`) fails `failure-not-timeout-exhausted` on 16 points
from step 6 on: `Working`, `open: [agent-2]`, `outcome: none`; the other four
tests stay green.

Limits of the CLI test host: it checks the request IDs and the open set, but
not the content of the request, so the field `card = require(pending)` is
checked by `alula check` only. The timer of the agent is driven by `advance`
and `pump`; no real clock is used.
