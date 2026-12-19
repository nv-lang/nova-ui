# Machine: Concurrent

- machine: Concurrent
- revision: 1
- alula_version: 0.34
- language: en

A host asks an executor to commit one operation on the shared board. The
start signal carries the ID of the operation (`operation_id`); the
machine remembers it and sends it in every attempt with the revision the
machine expects (`expected_revision`, 0 at the start). The executor answers with a typed
receipt. The machine takes the receipt only when it answers this very
operation with the next revision; the outcomes `Applied` and `Conflict`
are separate.

## Types

```
type Receipt { operation str, status "approved" | "conflict", revision int>=0 }
```

The fields are copied into the data of the machine on acceptance
(`got_id`, `got_status`, `got_revision`) and checked by the fork `Check`.
The status is a closed set and the revision is not negative: an answer
that is not a `Receipt` is refused by the response codec of the engine
before any row of the machine (journal: `request_closed`,
`event_malformed`; `open` is empty, the machine stays in `Writing` and
does not retry by itself, see README). A receipt of another operation or
with a revision that is not the next one is refused by the fork as
`Mismatch`.

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| operation_id | str | "" | — |
| revision | int>=0 | 0 | yes |
| got_id | str | "" | — |
| got_revision | int>=0 | 0 | — |
| got_status | "approved" \| "conflict" | "approved" | — |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| executor | executor | agent(result Receipt) | — | — | — | — | executor_attempt |
| board | board | free_input | — | — | — | start { operation str } | — |

## States

- Initial state: Ready

### Ready — appeal
- Party: board

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(start { operation: requested }) |  | operation_id = requested | Writing |

### Writing — appeal
- Party: executor
- Idle term: 5000

- Request:

| request_field | expression |
|---|---|
| operation | operation_id |
| expected_revision | revision |

- On accept:

| event | actions |
| response(receipt) | got_id = receipt.operation<br>got_revision = receipt.revision<br>got_status = receipt.status |

| Event | Condition | Actions | To | rerun |
|---|---|---|---|---|
| response(receipt) |  |  | Check |  |
| failure(reason in [FailCode.Timeout]) |  | journal("asked_again", operation: operation_id) | same | yes |
| failure(reason in [FailCode.FormNotFixed]) |  | journal("receipt_invalid", operation: operation_id) | InvalidReceipt |  |
| failure(reason) |  | journal("executor_failed", operation: operation_id, reason: text(reason)) | ExecutorFailed |  |

### Check — fork

The value of the response is typed: the party `executor` has the result
`Receipt`, and the engine reads the text of the answer by this type. The
binding of a row does not reach a fork in 0.34.1 (the check refuses the
bare name, and `event.receipt` is a machine defect at run time), so the
fields of the receipt are copied into the data on acceptance and the
fork reads them from the data of the machine.

The receipt is taken only when it answers the operation of the request
with the revision that follows the expected one. A foreign operation or
another revision is a mismatch: the machine rejects the receipt and
changes no data. The write of the host may already have happened: the
outcome says that the receipt is not taken, not that the board is intact.
The status is not compared here: both of its values are taken, and a text
outside the set does not reach the fork.

| Condition | Actions | To |
|---|---|---|
| got_id != operation_id | journal("receipt_mismatch", reason: "operation", operation: operation_id) | Mismatch |
| got_revision != revision + 1 | journal("receipt_mismatch", reason: "revision", operation: operation_id) | Mismatch |
| got_status == "approved" | revision += 1<br>journal("written_once", operation: operation_id) | Applied |
| got_status == "conflict" | journal("revision_conflict", operation: operation_id) | Conflict |

### Applied — end

### Conflict — end

### InvalidReceipt — end

### ExecutorFailed — end

### Mismatch — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Applied | true | Response("applied:" + operation_id) |
| Conflict | true | Response("conflict:" + operation_id) |
| InvalidReceipt | true | Refusal(FailCode.FormNotFixed, "invalid receipt: " + operation_id) |
| ExecutorFailed | true | Refusal(FailCode.NoResult, "executor failed: " + operation_id) |
| Mismatch | true | Refusal(FailCode.NoResult, "receipt mismatch: " + operation_id) |
