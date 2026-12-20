# Machine: HistoryOpening

- machine: HistoryOpening
- revision: 1
- alula_version: 0.34
- language: en

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| opening | str | "" | — |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | begin { value str }, warm, preview, bypass, request, unavailable, reload, publish, offline, resume, cancel, revoke | — |

## States

- Initial state: Idle

### Idle — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(begin { value: identity }) |  | opening = identity | Previewing |
| signal(cancel) |  |  | Cancelled |
| signal(revoke) |  |  | Revoked |

### Previewing — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(warm) |  |  | Warming |
| signal(preview) |  |  | Ready |
| signal(bypass) |  |  | Ready |
| signal(offline) |  |  | Interrupted |
| signal(cancel) |  |  | Cancelled |
| signal(revoke) |  |  | Revoked |

### Warming — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(preview) |  |  | Ready |
| signal(bypass) |  |  | Ready |
| signal(offline) |  |  | Interrupted |
| signal(cancel) |  |  | Cancelled |
| signal(revoke) |  |  | Revoked |

### Ready — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(request) |  |  | Reading |
| signal(offline) |  |  | Interrupted |
| signal(cancel) |  |  | Cancelled |
| signal(revoke) |  |  | Revoked |

### Reading — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(unavailable) |  |  | Ready |
| signal(reload) |  |  | Ready |
| signal(publish) |  |  | Current |
| signal(offline) |  |  | Interrupted |
| signal(cancel) |  |  | Cancelled |
| signal(revoke) |  |  | Revoked |

### Interrupted — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(resume) |  |  | Ready |
| signal(cancel) |  |  | Cancelled |
| signal(revoke) |  |  | Revoked |

### Current — end

### Cancelled — end

### Revoked — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Current | true | Response("Current") |
| Cancelled | true | Response("Cancelled") |
| Revoked | true | Response("Revoked") |
