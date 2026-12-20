# Machine: AnswerAttempt

- machine: AnswerAttempt
- revision: 1
- alula_version: 0.34
- language: en

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| choice | str | "" | — |
| text | str | "" | — |
| binding | str | "" | — |
| mode | str | "" | — |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | pick { value str }, edit { value str }, claim { value str }, answer, skip, once, remember, decline, reject, accept, doubt, absent, expire, cancel | — |

## States

- Initial state: Open

### Open — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(pick { value: item }) |  | choice = item | Open |
| signal(edit { value: item }) |  | text = item | Open |
| signal(claim { value: item }) |  | binding = item | Open |
| signal(answer) |  | mode = "answer" | Pending |
| signal(skip) |  | mode = "skip" | Pending |
| signal(once) |  | mode = "once" | Pending |
| signal(remember) |  | mode = "remember" | Pending |
| signal(decline) |  | mode = "decline" | Pending |
| signal(expire) |  |  | Expired |
| signal(cancel) |  |  | Cancelled |

### Pending — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(accept) |  |  | Committed |
| signal(reject) |  |  | Open |
| signal(doubt) |  |  | Checking |
| signal(expire) |  |  | Checking |
| signal(cancel) |  |  | Checking |

### Checking — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(accept) |  |  | Committed |
| signal(reject) |  |  | Open |
| signal(absent) |  |  | Open |

### Committed — end

### Expired — end

### Cancelled — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Committed | true | Response("Committed") |
| Expired | true | Response("Expired") |
| Cancelled | true | Response("Cancelled") |
