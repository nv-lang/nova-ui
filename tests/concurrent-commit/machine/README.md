# Concurrent commit

Checked on the Alula 0.34.1 CLI (`alula 0.34.1 (Алула 0.34)`), Faraday
(Selectel), from the repository root:

```sh
alula check tests/concurrent-commit/machine/concurrent.alula.md
alula test tests/concurrent-commit/machine -v
```

Result: `9 of 9 tests passed` on five consecutive runs. The clock is the
clock of the test host.

The machine `Concurrent` is built after `tests/executor-boundary` and
adds what the `Commit` machine leaves outside: the start signal carries
the ID of the operation, and the answer of the executor is a typed
receipt whose fields are compared inside the machine.

## Input and answer

| Direction | Form |
|---|---|
| Start | `signal(start)` of the party `board` with one `str` field: the ID of the operation, `T-1` or `T-2`. In a test: `{"kind": "signal", "name": "start", "input": "T-1"}` |
| Request to `executor` | fields `operation` (= the ID of the start) and `expected_revision` (= 0), idle term 5000 ms. On `Timeout` the same request again with the same ID |
| Answer of `executor` | JSON by the type `Receipt`: `{"operation": str, "status": "approved" \| "conflict", "revision": int>=0}` |
| Result | `Applied` → `answer:applied:<ID>`, `Conflict` → `answer:conflict:<ID>`, `Mismatch` → `refusal:NoResult` |

## Fields of the receipt inside the machine

The party is `agent(result Receipt)`. The engine reads the text of the
answer by the type. On acceptance the fields are copied into the data:

| Datum | Type | Initial | Source |
|---|---|---|---|
| `operation_id` | `str` | `""` | the field of `signal(start)` |
| `revision` | `int>=0` | 0 | grows by one on `Applied` only |
| `got_id` | `str` | `""` | `receipt.operation` |
| `got_status` | `"approved" \| "conflict"` | `"approved"` | `receipt.status` |
| `got_revision` | `int>=0` | 0 | `receipt.revision` |

The fork `Check` compares them in this order. The first row that fits wins.

| # | Condition | To | Journal |
|---|---|---|---|
| 1 | `got_id != operation_id` | `Mismatch` | `receipt_mismatch`, reason `operation` |
| 2 | `got_revision != revision + 1` | `Mismatch` | `receipt_mismatch`, reason `revision` |
| 3 | `got_status == "approved"` | `Applied`, `revision += 1` | `written_once` |
| 4 | `got_status == "conflict"` | `Conflict` | `revision_conflict` |

A refusal of the answer by the host is a separate way out: the row
`failure(reason in [FailCode.FormNotFixed])` after the row of `Timeout`
ends in `InvalidReceipt` with `Refusal(FailCode.FormNotFixed, …)` and the
journal `receipt_invalid`. It is the explicit refusal of the host before
the raw receipt reaches the rows; `got_*` stay initial and the machine
changes no data. The name of the code is a limitation of 0.34.1: the requested
`FailCode.BadOutput` is not a failure code of the CLI (`check`: `BadOutput
is not a failure code`), `FormNotFixed` is the code the specification
gives to a refused answer.

Any other failure of the executor (`ConnectionLost` and the rest) is
taken by the common row `failure(reason)` after the two special rows:
the end `ExecutorFailed`, `Refusal(FailCode.NoResult, …)`, the journal
`executor_failed` with the reason. The order of the rows keeps the
priority: `Timeout` retries, `FormNotFixed` is `InvalidReceipt`, the
rest is `ExecutorFailed`.

The status is not compared in the fork: its type is a closed set, so a
third value never reaches the machine (below).

What was tried and does not work in 0.34.1, both facts of the CLI:

- a binding of the row (`response(receipt)`) does not reach a fork: the
  check refuses the bare name (`the name receipt is not a datum …`);
- `event.receipt` passes the check and is a machine defect at run time
  (`unknown_field`, `no field receipt in Event`, the result is
  `refusal:NoResult`).

The copy into data on acceptance is the working form: the checks go
through the data of the machine, and the tests see every compared field.

## A status outside the set: a control, not an open request

A receipt `{"operation": "T-1", "status": "done", "revision": 1}` is
refused by the response codec before any row. The test
`invalid-status` fixes what the engine does, checked on the CLI:

1. the journal gets `event_malformed` (`name=receipt`), `got_*` do not
   change;
2. `open` becomes `[]`: the request `executor-1` is closed. Natively the
   event `request_closed` precedes `event_malformed`; the CLI report
   shows `event_malformed` only;
3. the state stays `Writing`. The pump at 5000 ms and later sends
   nothing: there is no `Timeout` for a closed request, `sent` stays
   `["executor-1"]`, `executor_attempt` stays 1;
4. a correct answer for `executor-1` afterwards is ignored;
5. a restart keeps this: the same state, no request, no retry.

So a malformed answer leaves the machine in `Writing` without an open
request and without a way out. The executor must answer by the type; the
machine does not recover from this by itself. The same happens for a
missing or unknown field, a non-object text and a negative revision
(probed on the CLI, one run each, without a test).

## Scenarios

| Test | Start | Answer of `executor-1` | End | Outcome | Attempts |
|---|---|---|---|---|---|
| `applied` | `T-1` | `approved`, revision 1 | `Applied` | `answer:applied:T-1` | 1 |
| `applied-t2` | `T-2` | `approved`, revision 1 | `Applied` | `answer:applied:T-2` | 1 |
| `conflict` | `T-1` | `conflict`, revision 1 | `Conflict` | `answer:conflict:T-1` | 1 |
| `foreign-operation` | `T-1` | `T-2`, `approved`, revision 1 | `Mismatch` | `refusal:NoResult` | 1 |
| `wrong-revision` | `T-2` | `T-2`, `approved`, revision 2 | `Mismatch` | `refusal:NoResult` | 1 |
| `timeout-retry` | `T-1` | silence, then a late and a good answer | `Applied` | `answer:applied:T-1` | 2 |
| `invalid-status` | `T-1` | `done`, revision 1 | stays `Writing` | `none` | 1 |
| `executor-failed` | `T-1` | `failure` `ConnectionLost` from the host | `ExecutorFailed` | `refusal:NoResult` | 1 |
| `invalid-receipt-refused` | `T-2` | `failure` `FormNotFixed` from the host | `InvalidReceipt` | `refusal:FormNotFixed` | 1 |

In `timeout-retry` the late receipt of the cancelled `executor-1` is
ignored, and the receipt of `executor-2` is checked as any other.

## Responsibilities

| Functionality | Alula machine | Host |
|---|---|---|
| ID of the operation | Remembers the field of `signal(start)` and keeps it over a retry and a restart | Feeds `start` with one ID: `T-1` or `T-2` |
| Request | Sends `operation` and `expected_revision`, keeps the clock | Delivers the request to the executor |
| Reading of the answer | Reads the text by `Receipt`, copies the fields into the data | The executor answers with a JSON object by the type |
| Check of the receipt | Compares the operation and the revision, separates `Applied`, `Conflict` and `Mismatch`; changes no data on `Mismatch` | Decides what to do after `Mismatch` or `Conflict`: the write of the host may already have happened |
| Refused or failed answer | `InvalidReceipt` on `FormNotFixed`, `ExecutorFailed` on any other failure | Refuses an answer off the type before the machine, reports the failure |
| Retry | On `Timeout` sends the same ID and revision again | Writes once by the ID of the operation |
| Malformed answer | Writes `event_malformed`, closes the request, does not retry | Must not let the executor answer off the type |

The CLI does not show the body of the request: the fields `operation`
and `expected_revision` are read from `operation_id` and `revision` of
the machine and are not checked by a test. The worker is not changed.
