# Machine: Approver

- machine: Approver
- revision: 1
- alula_version: 0.34
- language: en

The parent of the pair. It receives the ID of an operation as its input
(the field `operation` of the event `start`), waits for the human (the
party of the kind `human`, its signals `confirm` and `cancel`), and only
then starts the child `commit` (`commit.alula.md`) through the party of
the kind `machine`.

- `confirm` of the human starts the child: the input of the call is the
  request table of the state `CALLING`, the end of the child becomes the
  event `response` (its `Outcome`) or the event `failure` (the code of its
  refusal).
- `cancel` of the human ends the parent before any request is sent: the
  child is not started (`sent` stays empty, there is no child to observe).

In the tests of the CLI the words of the human are fed by the host as
signals of the party `human` (`{"kind": "signal", "name": "confirm"}`),
the way a host does it; no agent or person is imitated inside the pair.

## Input

| name | type | note |
|---|---|---|
| operation | str | the ID of the operation |

## Types

```
type Outcome { operation str, status "approved" | "conflict", revision int>=0 }
```

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| operation_id | str | input.operation | — |
| child_outcome | ?Outcome | none | — |
| child_code | str | "" | — |
| child_revision | int>=0 | 0 | — |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| human | human | human(result GateOutcome) | — | — | — | confirm, cancel | human_attempt |
| writer | commit | machine commit | — | — | — | — | writer_attempt |

- Request limit: 1

## States

- Initial state: WAITING

### WAITING — appeal
- Party: human

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(confirm) |  | journal("human_confirmed", operation: operation_id) | CALLING |
| signal(cancel) |  | journal("human_cancelled", operation: operation_id) | CANCELLED |

### CALLING — appeal
- Party: writer

- Request:

| request_field | expression |
|---|---|
| operation | operation_id |

| Event | Condition | Actions | To |
|---|---|---|---|
| response(outcome) |  | child_outcome = outcome<br>child_revision = outcome.revision | VERDICT |
| failure(reason) |  | child_code = text(reason)<br>journal("child_failed", operation: operation_id, code: child_code) | CHILD_FAILED |

### VERDICT — fork

The binding of the row does not reach a fork in 0.34.1, so the outcome of
the child is kept in the data and the fork reads it from there. A receipt
of another operation is not an outcome of this call: it is `Mismatch`.

| Condition | Actions | To |
|---|---|---|
| require(child_outcome).operation != operation_id | journal("outcome_foreign", operation: operation_id) | CHILD_FAILED |
| require(child_outcome).status == "approved" | journal("child_applied", operation: operation_id, revision: text(require(child_outcome).revision)) | APPROVED |
| require(child_outcome).status == "conflict" | journal("child_conflict", operation: operation_id, revision: text(child_revision)) | CONFLICT |

### APPROVED — end

### CONFLICT — end

### CANCELLED — end

### CHILD_FAILED — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| APPROVED | true | Response("approved:" + operation_id) |
| CONFLICT | true | Response("conflict:" + operation_id + ":" + text(child_revision)) |
| CANCELLED | true | Refusal(FailCode.Cancelled, "cancelled:" + operation_id) |
| CHILD_FAILED | true | Refusal(FailCode.NoResult, "child failed: " + operation_id) |
