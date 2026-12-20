# Machine: QueueItem

- machine: QueueItem
- revision: 1
- alula_version: 0.34
- language: en

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| reservation | str | "" | — |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | claim { value str }, dispatch, returning, cancel, release, lost, stored, absent, edited, revoke | — |

## States

- Initial state: Queued

### Queued — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(claim { value: identity }) |  | reservation = identity | Reserved |
| signal(revoke) |  |  | Revoked |

### Reserved — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(dispatch) |  |  | Sending |
| signal(returning) |  |  | Restoring |
| signal(cancel) |  |  | Queued |
| signal(revoke) |  |  | Revoked |

### Sending — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(release) |  |  | Queued |
| signal(stored) |  |  | Handed |
| signal(lost) |  |  | Checking |
| signal(revoke) |  |  | Revoked |

### Checking — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(stored) |  |  | Handed |
| signal(absent) |  |  | Queued |
| signal(revoke) |  |  | Revoked |

### Restoring — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(edited) |  |  | Restored |
| signal(release) |  |  | Queued |
| signal(revoke) |  |  | Revoked |

### Handed — end

### Restored — end

### Revoked — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Handed | true | Response("Handed") |
| Restored | true | Response("Restored") |
| Revoked | true | Response("Revoked") |
