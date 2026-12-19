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

The tests observe `transfer_id` and `revision` in `data` of the machine
and the attempt IDs in `sent` and `open`. The CLI does not show the body
of the request, so the request fields `operation` and `expected_revision`
are taken from the machine and are not checked by a test.

## Functionality | Role of the Alula machine | What the host does

| Functionality | Role of the Alula machine | What the host does |
|---|---|---|
| Start of a transfer | Sets `transfer_id` on `start`, enters `Writing` | Feeds the signal `start` with the ID of the transfer |
| Ask of the executor | Opens the request with `operation` and `expected_revision`, starts the idle term | Delivers the request to the executor, keeps the clock |
| Retry of a silent executor | On `Timeout` enters `Writing` anew, cancels the open request, sends a new one with the same `transfer_id` and `revision`, grows `executor_attempt` | Pumps the engine after the term |
| Answer of the executor | On the response grows `revision` and ends in `Applied` with `answer:T-1` | Takes the outcome as the consent to the written transfer |
| Write of the transfer | Does not write and does not check the board | Writes with the transfer ID as the idempotency key (`write_once.mjs` is the model) |
| Resume | Keeps the state, the data, the open request and the queue in the snapshot | Restarts from the snapshot |
| Late result of a cancelled attempt | Ignores the answer of a request that is not open | Does nothing; the board has its one write |
| Conflict of an old revision | Not modelled in the machine | Answers `conflict` on an old `base` of a new transfer, the host decides what to do next |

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
