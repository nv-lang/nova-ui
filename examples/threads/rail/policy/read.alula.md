# Machine: RailRead

- machine: RailRead
- revision: 1
- alula_version: 0.34
- language: en

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | dispatch, reply, replace, revoke, unknown, timeout, unsent, offline | — |

## States

- Initial state: Reserved

### Reserved — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(dispatch) |  |  | Waiting |
| signal(replace) |  |  | Cancelled |
| signal(revoke) |  |  | Cancelled |
| signal(unsent) |  |  | Cancelled |
| signal(offline) |  |  | Abandoned |

### Waiting — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(reply) |  |  | Delivered |
| signal(replace) |  |  | Draining |
| signal(revoke) |  |  | Draining |
| signal(unknown) |  |  | Draining |
| signal(timeout) |  |  | Draining |
| signal(unsent) |  |  | Cancelled |
| signal(offline) |  |  | Abandoned |

### Draining — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(reply) |  |  | Discarded |
| signal(unsent) |  |  | Cancelled |
| signal(offline) |  |  | Abandoned |

### Delivered — end

### Discarded — end

### Cancelled — end

### Abandoned — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Delivered | true | Response("Delivered") |
| Discarded | true | Response("Discarded") |
| Cancelled | true | Response("Cancelled") |
| Abandoned | true | Response("Abandoned") |
