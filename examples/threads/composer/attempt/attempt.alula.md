# Machine: SendAttempt

- machine: SendAttempt
- revision: 1
- alula_version: 0.34
- language: en

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | submit, accept, reject, doubt, revoke | — |

## States

- Initial state: Ready

### Ready — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(submit) |  |  | Waiting |
| signal(revoke) |  |  | Revoked |

### Waiting — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(accept) |  |  | Accepted |
| signal(reject) |  |  | Rejected |
| signal(doubt) |  |  | Unknown |
| signal(revoke) |  |  | Revoked |

### Unknown — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(accept) |  |  | Accepted |
| signal(reject) |  |  | Rejected |
| signal(revoke) |  |  | Revoked |

### Accepted — end

### Rejected — end

### Revoked — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Accepted | true | Response("Accepted") |
| Rejected | true | Response("Rejected") |
| Revoked | true | Response("Revoked") |
