# Machine: TaskAttempt

- machine: TaskAttempt
- revision: 1
- alula_version: 0.34
- language: en

## Data

| name | type | initial |
|---|---|---|
| operation | str | "" |
| attempt | str | "" |
| turnId | str | "" |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | save { id str }, overwrite { id str }, beginTask { id str }, leave { id str }, close { id str }, confirm, cancel, dispatch, unsent, lost, queued, observed, accepted { turn str }, committed, refused | — |

## States

- Initial state: Draft

### Draft — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(save { id: value }) |  | operation = "Save"<br>attempt = value | ReadyChange |
| signal(overwrite { id: value }) |  | operation = "Save"<br>attempt = value | AskingChange |
| signal(beginTask { id: value }) |  | operation = "Start"<br>attempt = value | Asking |
| signal(leave { id: value }) |  | operation = "Leave"<br>attempt = value | AskingChange |
| signal(close { id: value }) |  | operation = "Close"<br>attempt = value | AskingChange |
| signal(cancel) |  |  | Cancelled |

### Asking — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(confirm) |  |  | Ready |
| signal(cancel) |  |  | Cancelled |

### Ready — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(dispatch) |  |  | Waiting |
| signal(cancel) |  |  | Cancelled |

### Waiting — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(unsent) |  |  | Unsent |
| signal(lost) |  |  | Checking |
| signal(queued) |  |  | Deferred |
| signal(observed) |  |  | Observed |
| signal(accepted { turn: value }) |  | turnId = value | Started |
| signal(refused) |  |  | Refused |

### Deferred — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(lost) |  |  | Checking |
| signal(observed) |  |  | Observed |
| signal(accepted { turn: value }) |  | turnId = value | Started |
| signal(refused) |  |  | Refused |

### Checking — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(queued) |  |  | Deferred |
| signal(observed) |  |  | Observed |
| signal(accepted { turn: value }) |  | turnId = value | Started |
| signal(refused) |  |  | Refused |

### Observed — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(lost) |  |  | Checking |
| signal(queued) |  |  | Deferred |
| signal(accepted { turn: value }) |  | turnId = value | Started |
| signal(refused) |  |  | Refused |

### AskingChange — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(confirm) |  |  | ReadyChange |
| signal(cancel) |  |  | Cancelled |

### ReadyChange — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(dispatch) |  |  | WaitingChange |
| signal(cancel) |  |  | Cancelled |

### WaitingChange — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(unsent) |  |  | Unsent |
| signal(lost) |  |  | CheckingChange |
| signal(observed) |  |  | ObservedChange |
| signal(committed) |  |  | Completed |
| signal(refused) |  |  | Refused |

### CheckingChange — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(observed) |  |  | ObservedChange |
| signal(committed) |  |  | Completed |
| signal(refused) |  |  | Refused |

### ObservedChange — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(lost) |  |  | CheckingChange |
| signal(committed) |  |  | Completed |
| signal(refused) |  |  | Refused |

### Cancelled — end

### Unsent — end

### Started — end

### Completed — end

### Refused — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Cancelled | true | Response("Cancelled") |
| Unsent | true | Response("Unsent") |
| Started | true | Response("Started") |
| Completed | true | Response("Completed") |
| Refused | true | Response("Refused") |
