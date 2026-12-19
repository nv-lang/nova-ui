# Machine: Commit

- machine: commit
- revision: 1
- alula_version: 0.34
- language: en

The child of the pair. It is started by the machine `Approver` through the
party of the kind `machine` (`approver.alula.md`): the input of the call is
the input of this machine, one field, the ID of the operation. The machine
asks the executor to commit the operation and answers with a typed `Outcome`.
The executor answers with a typed receipt, as in `tests/concurrent-commit`.

## Types

```
type Receipt { operation str, status "approved" | "conflict", revision int>=0 }
type Outcome { operation str, status "approved" | "conflict", revision int>=0 }
```

## Input

| name | type | note |
|---|---|---|
| operation | str | the ID of the operation: the request field of the call |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| operation_id | str | input.operation | — |
| revision | int>=0 | 0 | yes |
| got_id | str | "" | — |
| got_revision | int>=0 | 0 | — |
| got_status | "approved" \| "conflict" | "approved" | — |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| executor | executor | agent(result Receipt) | — | — | — | — | executor_attempt |

- Request limit: 1

## States

- Initial state: WRITING

### WRITING — appeal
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
| response(receipt) |  |  | CHECK |  |
| failure(reason in [FailCode.Timeout]) |  | journal("asked_again", operation: operation_id) | same | yes |
| failure(reason in [FailCode.FormNotFixed]) |  | journal("receipt_invalid", operation: operation_id) | INVALID_RECEIPT |  |
| failure(reason) |  | journal("executor_failed", operation: operation_id, reason: text(reason)) | EXECUTOR_FAILED |  |

### CHECK — fork

The binding of the row does not reach a fork in 0.34.1 (see
`tests/concurrent-commit`), so the fields of the receipt are copied into the
data on acceptance and the fork reads them from the data. The receipt is
taken only when it answers the operation of the request with the revision
that follows the expected one. On `Conflict` the local `revision` stays
0 and the outcome carries the revision of the receipt (`got_revision`): the
board is ahead, and the parent gets that number.

| Condition | Actions | To |
|---|---|---|
| got_id != operation_id | journal("receipt_mismatch", reason: "operation", operation: operation_id) | MISMATCH |
| got_revision != revision + 1 | journal("receipt_mismatch", reason: "revision", operation: operation_id) | MISMATCH |
| got_status == "approved" | revision += 1<br>journal("written_once", operation: operation_id) | APPLIED |
| got_status == "conflict" | journal("revision_conflict", operation: operation_id) | CONFLICT |

### APPLIED — end

### CONFLICT — end

### MISMATCH — end

### INVALID_RECEIPT — end

### EXECUTOR_FAILED — end

## Output

- Result: Outcome

| end | when | response |
|---|---|---|
| APPLIED | true | Response(Outcome { operation: operation_id, status: "approved", revision: revision }) |
| CONFLICT | true | Response(Outcome { operation: operation_id, status: "conflict", revision: got_revision }) |
| INVALID_RECEIPT | true | Refusal(FailCode.FormNotFixed, "invalid receipt: " + operation_id) |
| EXECUTOR_FAILED | true | Refusal(FailCode.NoResult, "executor failed: " + operation_id) |
| MISMATCH | true | Refusal(FailCode.NoResult, "receipt mismatch: " + operation_id) |
