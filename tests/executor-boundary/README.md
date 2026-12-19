# Executor boundary

Checked on the Alula 0.34.1 CLI (`alula 0.34.1 (Алула 0.34)`), Faraday
(Selectel), from the repository root:

```sh
alula check tests/executor-boundary/commit.alula.md
alula test tests/executor-boundary -v
node --test tests/executor-boundary/write_once.mjs
```

Result: `4 of 4 tests passed` on five consecutive runs, `5 pass` in Node
on three consecutive runs. The clock is the clock of the test host.

The machine `Commit` asks the executor `agent` to write one transfer with
`Idle term: 5000`. A `Timeout` reruns the state: the open request is
cancelled and a new one is sent.

## Two IDs

| ID | Where it lives | On a retry |
|---|---|---|
| Transfer ID, `transfer_id` = `T-1` | Data of the machine, the request field `operation` | The same |
| Attempt ID, `executor-1`, `executor-2` | Given by the engine, the counter `executor_attempt` | New, the counter grows |

The retry sends the transfer ID again with the same `revision`. The
executor gets no way to tell a retry from a new transfer except by the
transfer ID, so the write side needs it as an idempotency key.

## Scenarios

| Scenario | Order around the 5000 ms deadline | End state | Outcome | Attempts |
|---|---|---|---|---|
| `answer-before-pump` | pump at 4999, answer of `executor-1` at 5000 without a pump, pump | `Applied` | `answer:T-1` | 1 |
| `pump-before-answer` | pump at 5000, late answer of `executor-1`, answer of `executor-2` | `Applied` | `answer:T-1` | 2 |
| `queued-answer-restart-pump` | answer of `executor-1` queued at 5000, restart, pump | `Applied` | `answer:T-1` | 1 |
| `restart-during-retry` | pump at 5000, restart, late answer of `executor-1`, answer of `executor-2`, restart, late answer again, pump | `Applied` | `answer:T-1` | 2 |

## Semantics of the engine, verified by the CLI

1. A deadline is taken by the pump. `advance` on 5000 ms alone changes
   nothing: `open` still holds `executor-1`.
2. The pump takes the queued events of communication before it checks the
   deadlines. An answer queued before the pump is taken, and no retry
   happens, even when the clock is past the term.
3. After the pump at the deadline the retry has already happened. The late
   answer of the cancelled `executor-1` leaves the machine in `Writing`
   with `open: [executor-2]`, `executor_attempt: 2`, `revision: 0`, an
   empty journal and the transfer ID unchanged.
4. A restart is a resume from the snapshot. It keeps the state, the data,
   the open request, `sent`, and the queue of the events not yet taken.
5. In an end state a restart keeps the result, and a late answer of a
   cancelled attempt does not change it.

The late answer is not an error of the test: the engine takes it and
does nothing with it.

## Model of the host, not verified by the CLI

`write_once.mjs` is a model of the store of the board. The Alula CLI
knows nothing about it: the machine ends in `Applied` on the response of
the executor and does not check what the executor has written. The
model shows what the write side has to do so that the criteria hold on
the board:

- The key of a write is the transfer ID. The attempt ID is not part of
  it.
- A known ID with the same payload (`base`, `card`, `target`), in any order of
  the fields, returns
  the stored receipt as it is. Two attempts give one write, and the
  revision does not change.
- A known ID with another payload is `key_mismatch`, nothing is written.
- Only a new ID compares `base` with the one `boardRevision`. An old
  `base` is `conflict`, nothing is written. A new ID with the current
  `base` writes once and grows the revision.

A real executor can break these rules: the model says what it must do,
not what it does. The host Kanban is not changed by these tests.
