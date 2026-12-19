# Machine: Commit

- machine: Commit
- revision: 1
- alula_version: 0.34
- language: en

A host asks an executor to write one transfer. The logical ID of the
transfer (`transfer_id`) is fixed at the start and never changes. The ID of
an attempt (`executor-N`, the counter `executor_attempt`) is given by the
engine and grows with every rerun. A silent executor is asked again with
the same `transfer_id` and the same `revision`: the executor must write
once, whatever the number of attempts.

## Data

| name | type | initial |
|---|---|---|
| transfer_id | str | "" |
| revision | int>=0 | 0 |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| executor | executor | agent(result str) | — | — | — | — | executor_attempt |
| board | board | free_input | — | — | — | start | — |

## States

- Initial state: Ready

### Ready — appeal
- Party: board

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(start) |  | transfer_id = "T-1" | Writing |

### Writing — appeal
- Party: executor
- Idle term: 5000

- Request:

| request_field | expression |
|---|---|
| operation | transfer_id |
| expected_revision | revision |

| Event | Condition | Actions | To | rerun |
|---|---|---|---|---|
| response(receipt) |  | revision += 1<br>journal("written_once", operation: transfer_id) | Applied |  |
| failure(reason in [FailCode.Timeout]) |  | journal("asked_again", operation: transfer_id) | same | yes |

### Applied — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Applied | true | Response(transfer_id) |
