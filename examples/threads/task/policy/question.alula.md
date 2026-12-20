# Machine: FinishQuestion

- machine: FinishQuestion
- revision: 1
- alula_version: 0.34
- language: en

## Data

| name | type | initial |
|---|---|---|
| requestId | str | "" |
| answerId | str | "" |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | offer { id str }, take { id str }, expire, dismiss, reject, closed, mergeCalled, fastCalled, fullCalled, lost | — |

## States

- Initial state: Draft

### Draft — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(offer { id: value }) |  | requestId = value | Open |

### Open — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(take { id: value }) |  | answerId = value | Recorded |
| signal(expire) |  |  | Expired |

### Recorded — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(dismiss) |  |  | Dismissed |
| signal(reject) |  |  | Rejected |
| signal(closed) |  |  | Closed |
| signal(mergeCalled) |  |  | MergeRequested |
| signal(fastCalled) |  |  | FastRequested |
| signal(fullCalled) |  |  | FullRequested |
| signal(lost) |  |  | Unknown |

### Expired — end

### Dismissed — end

### Rejected — end

### Closed — end

### MergeRequested — end

### FastRequested — end

### FullRequested — end

### Unknown — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Expired | true | Response("Expired") |
| Dismissed | true | Response("Dismissed") |
| Rejected | true | Response("Rejected") |
| Closed | true | Response("Closed") |
| MergeRequested | true | Response("MergeRequested") |
| FastRequested | true | Response("FastRequested") |
| FullRequested | true | Response("FullRequested") |
| Unknown | true | Response("Unknown") |
