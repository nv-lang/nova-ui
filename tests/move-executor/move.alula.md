# Machine: Move

- machine: Move
- revision: 1
- alula_version: 0.34
- language: en

A card is dropped, a human confirms the move, then an agent executes it.
The agent gets no request before `confirm`: the states `Ready` and `Waiting`
send nothing. A silent agent goes to the fork `RetryDecision`, as in the
example `Retry` with a bound: one more attempt, then `Exhausted`. Both attempts
carry the same operation in the request field `card`. The answer of a
cancelled request is ignored. The expiry of the human wait is left to the
host: `Waiting` has no idle term and the host delivers the signal `expiry`.

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| pending | ?str | none | — |
| reply | ?str | none | — |
| retries | int>=0 | 0 | yes |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| ui | ui | free_input | — | — | — | drop { card str } | — |
| reviewer | reviewer | human(result GateOutcome) | — | — | — | confirm, cancel, expiry | reviewer_attempt |
| agent | agent | agent(result str) | — | — | — | — | agent_attempt |

## States

- Initial state: Ready

### Ready — appeal
- Party: ui

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(drop { card: picked }) |  | pending = picked | Waiting |

### Waiting — appeal
- Party: reviewer

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(confirm) |  |  | Working |
| signal(cancel) |  | pending = none | Ready |
| signal(expiry) |  | pending = none | Expired |

### Working — appeal
- Party: agent
- Idle term: 5000
- Request:

| request_field | expression |
|---|---|
| prompt | "move the card" |
| card | require(pending) |

| Event | Condition | Actions | To |
| Event | Condition | Actions | To | rerun |
| response(answer) |  | reply = answer | Applied |  |
| failure(reason in [FailCode.Timeout]) |  | retries += 1 | RetryDecision |  |
| failure(reason) |  |  | Exhausted |  |

### RetryDecision — fork

| Condition | Actions | To |
|---|---|---|
| retries == 1 |  | Working |
| else |  | Exhausted |

### Applied — end

### Expired — end

### Exhausted — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Applied | true | Response(require(reply)) |
| Expired | true | Refusal(FailCode.StoppedByHuman, "expired") |
| Exhausted | true | Refusal(FailCode.NoResult, "exhausted") |
