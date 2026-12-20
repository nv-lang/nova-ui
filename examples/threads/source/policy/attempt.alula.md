# Machine: SourceAttempt

- machine: SourceAttempt
- revision: 1
- alula_version: 0.34
- language: en

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| attempt | str | "" | — |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | begin { value str }, reserve, issue, direct, abandon, doubt, switched, received, sourceDenied, messageDenied, absent | — |

## States

- Initial state: Chosen

### Chosen — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(begin { value: identity }) |  | attempt = identity | Preparing |
| signal(abandon) |  |  | NotSent |

### Preparing — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(reserve) |  |  | Reserved |
| signal(abandon) |  |  | NotSent |

### Reserved — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(issue) |  |  | Sent |
| signal(direct) |  |  | Switching |
| signal(abandon) |  |  | NotSent |

### Sent — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(switched) |  |  | AwaitMessage |
| signal(received) |  |  | AwaitSource |
| signal(sourceDenied) |  |  | NoSource |
| signal(messageDenied) |  |  | NoMessage |
| signal(doubt) |  |  | Checking |
| signal(absent) |  |  | Rejected |

### Checking — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(switched) |  |  | AwaitMessage |
| signal(received) |  |  | AwaitSource |
| signal(sourceDenied) |  |  | NoSource |
| signal(messageDenied) |  |  | NoMessage |
| signal(absent) |  |  | Rejected |

### AwaitMessage — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(received) |  |  | Complete |
| signal(messageDenied) |  |  | SelectedOnly |

### AwaitSource — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(switched) |  |  | Complete |
| signal(sourceDenied) |  |  | DeliveredOnly |

### NoSource — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(received) |  |  | DeliveredOnly |
| signal(messageDenied) |  |  | Rejected |

### NoMessage — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(switched) |  |  | SelectedOnly |
| signal(sourceDenied) |  |  | Rejected |

### Switching — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(switched) |  |  | Selected |
| signal(sourceDenied) |  |  | Rejected |
| signal(doubt) |  |  | CheckingSource |
| signal(absent) |  |  | Rejected |

### CheckingSource — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(switched) |  |  | Selected |
| signal(sourceDenied) |  |  | Rejected |
| signal(absent) |  |  | Rejected |

### NotSent — end

### Rejected — end

### Complete — end

### SelectedOnly — end

### DeliveredOnly — end

### Selected — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| NotSent | true | Response("NotSent") |
| Rejected | true | Response("Rejected") |
| Complete | true | Response("Complete") |
| SelectedOnly | true | Response("SelectedOnly") |
| DeliveredOnly | true | Response("DeliveredOnly") |
| Selected | true | Response("Selected") |
