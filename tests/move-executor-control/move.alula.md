# Machine: MoveExecutor

- machine: MoveExecutor
- revision: 1
- alula_version: 0.34
- language: en

## Data

| name | type | initial |
|---|---|---|
| retries | int | 0 |
| result | str | "" |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| reviewer | reviewer | human(result GateOutcome) | — | — | — | confirm | reviewer_attempt |
| worker | worker | agent(result str) | — | — | — | — | worker_attempt |

## States

- Initial state: Review

### Review — appeal
- Party: reviewer

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(confirm) |  |  | Execute |

### Execute — appeal
- Party: worker
- Idle term: 5000
- Request:

| request_field | expression |
|---|---|
| prompt | "commit operation move-7" |

| Event | Condition | Actions | To | rerun |
|---|---|---|---|---|
| response(answer) |  | result = answer | Applied |  |
| failure(reason in [FailCode.Timeout]) |  | retries += 1 | RetryDecision |  |
| failure(reason) |  |  | Failed |  |

### RetryDecision — fork

| Condition | Actions | To |
|---|---|---|
| retries == 1 |  | Execute |
| else |  | Failed |

### Applied — end

### Failed — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Applied | true | Response(result) |
| Failed | true | Refusal(FailCode.NoResult, "worker did not confirm") |
