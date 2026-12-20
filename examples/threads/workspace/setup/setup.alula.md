# Machine: ProjectSetup

- machine: ProjectSetup
- revision: 1
- alula_version: 0.34
- language: en

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| projectId | str | "" | — |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | local, remote, created { value str }, rejected, lost, bind, attached, observed, different, repair, cancel | — |

## States

- Initial state: Draft

### Draft — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(local) |  |  | CreatingLocal |
| signal(remote) |  |  | CreatingRemote |
| signal(cancel) |  |  | Cancelled |

### CreatingLocal — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(created { value: identity }) |  | projectId = identity | LocalReady |
| signal(rejected) |  |  | Rejected |
| signal(lost) |  |  | UnknownLocal |

### CreatingRemote — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(created { value: identity }) |  | projectId = identity | Created |
| signal(rejected) |  |  | Rejected |
| signal(lost) |  |  | UnknownRemote |

### UnknownLocal — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(created { value: identity }) |  | projectId = identity | LocalReady |
| signal(rejected) |  |  | Rejected |

### UnknownRemote — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(created { value: identity }) |  | projectId = identity | Created |
| signal(rejected) |  |  | Rejected |

### Created — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(bind) |  |  | Binding |

### Binding — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(attached) |  |  | Bound |
| signal(rejected) |  |  | Unbound |
| signal(lost) |  |  | Checking |

### Checking — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(attached) |  |  | Bound |
| signal(observed) |  |  | Verified |
| signal(different) |  |  | Conflict |
| signal(rejected) |  |  | Unbound |

### Unbound — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(repair) |  |  | Binding |
| signal(observed) |  |  | Verified |
| signal(different) |  |  | Conflict |

### Conflict — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(observed) |  |  | Verified |

### Cancelled — end

### Rejected — end

### LocalReady — end

### Bound — end

### Verified — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Cancelled | true | Response("Cancelled") |
| Rejected | true | Response("Rejected") |
| LocalReady | true | Response("LocalReady") |
| Bound | true | Response("Bound") |
| Verified | true | Response("Verified") |
