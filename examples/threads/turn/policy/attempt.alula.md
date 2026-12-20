# Machine: TurnAttempt

- machine: TurnAttempt
- revision: 1
- alula_version: 0.34
- language: en

## Data

| name | type | initial |
|---|---|---|
| operation | str | "" |
| binding | str | "" |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | stop { ticket str }, steer { ticket str }, withdraw, dispatch, unsent, lost, ended, stopped, accepted, refused | — |

## States

- Initial state: Draft

### Draft — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(stop { ticket: value }) |  | operation = "Cancel"<br>binding = value | StopReady |
| signal(steer { ticket: value }) |  | operation = "Steer"<br>binding = value | SteerReady |

### StopReady — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(withdraw) |  |  | Withdrawn |
| signal(dispatch) |  |  | StopWaiting |

### StopWaiting — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(unsent) |  |  | Unsent |
| signal(lost) |  |  | StopChecking |
| signal(ended) |  |  | StopObserved |
| signal(stopped) |  |  | Stopped |
| signal(refused) |  |  | Refused |

### StopChecking — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(unsent) |  |  | Unsent |
| signal(ended) |  |  | StopObserved |
| signal(stopped) |  |  | Stopped |
| signal(refused) |  |  | Refused |

### StopObserved — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(unsent) |  |  | Unsent |
| signal(stopped) |  |  | Stopped |
| signal(refused) |  |  | Refused |

### SteerReady — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(withdraw) |  |  | Withdrawn |
| signal(dispatch) |  |  | SteerWaiting |

### SteerWaiting — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(unsent) |  |  | Unsent |
| signal(lost) |  |  | SteerChecking |
| signal(ended) |  |  | SteerObserved |
| signal(accepted) |  |  | Accepted |
| signal(refused) |  |  | Refused |

### SteerChecking — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(unsent) |  |  | Unsent |
| signal(ended) |  |  | SteerObserved |
| signal(accepted) |  |  | Accepted |
| signal(refused) |  |  | Refused |

### SteerObserved — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(unsent) |  |  | Unsent |
| signal(accepted) |  |  | Accepted |
| signal(refused) |  |  | Refused |

### Withdrawn — end

### Unsent — end

### Stopped — end

### Accepted — end

### Refused — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Withdrawn | true | Response("Withdrawn") |
| Unsent | true | Response("Unsent") |
| Stopped | true | Response("Stopped") |
| Accepted | true | Response("Accepted") |
| Refused | true | Response("Refused") |
