# Machine: FirstEffect

- machine: FirstEffect
- revision: 1
- alula_version: 0.34
- language: en

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| operation | str | "" | — |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | begin { value str }, accept, reject, doubt, absent | — |

## States

- Initial state: Ready

### Ready — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(begin { value: identity }) |  | operation = identity | Pending |

### Pending — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(accept) |  |  | Accepted |
| signal(reject) |  |  | Rejected |
| signal(doubt) |  |  | Checking |

### Checking — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(accept) |  |  | Accepted |
| signal(reject) |  |  | Rejected |
| signal(absent) |  |  | Absent |

### Accepted — end

### Rejected — end

### Absent — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Accepted | true | Response(operation) |
| Rejected | true | Response("") |
| Absent | true | Response("") |
