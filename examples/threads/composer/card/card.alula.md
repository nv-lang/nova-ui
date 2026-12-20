# Machine: DeliveryCard

- machine: DeliveryCard
- revision: 1
- alula_version: 0.34
- language: en

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | upload, send, missing, forget, revoke, uploaded, fail, doubt, absent, accept, reject, retry | — |

## States

- Initial state: Stored

### Stored — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(upload) |  |  | Uploading |
| signal(send) |  |  | Sending |
| signal(missing) |  |  | Missing |
| signal(forget) |  |  | Forgotten |
| signal(revoke) |  |  | Revoked |

### Uploading — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(uploaded) |  |  | Stored |
| signal(fail) |  |  | Paused |
| signal(doubt) |  |  | CheckingFile |
| signal(forget) |  |  | Forgotten |
| signal(revoke) |  |  | Revoked |

### CheckingFile — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(uploaded) |  |  | Stored |
| signal(absent) |  |  | Paused |
| signal(forget) |  |  | Forgotten |
| signal(revoke) |  |  | Revoked |

### Sending — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(accept) |  |  | Accepted |
| signal(reject) |  |  | Rejected |
| signal(doubt) |  |  | Unknown |
| signal(forget) |  |  | Forgotten |
| signal(revoke) |  |  | Revoked |

### Unknown — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(accept) |  |  | Accepted |
| signal(reject) |  |  | Rejected |
| signal(absent) |  |  | Paused |
| signal(forget) |  |  | Forgotten |
| signal(revoke) |  |  | Revoked |

### Paused — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(retry) |  |  | Stored |
| signal(forget) |  |  | Forgotten |
| signal(revoke) |  |  | Revoked |

### Missing — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(forget) |  |  | Forgotten |
| signal(revoke) |  |  | Revoked |

### Accepted — end

### Rejected — end

### Forgotten — end

### Revoked — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Accepted | true | Response("Accepted") |
| Rejected | true | Response("Rejected") |
| Forgotten | true | Response("Forgotten") |
| Revoked | true | Response("Revoked") |
