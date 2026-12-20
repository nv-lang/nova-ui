# Machine: FirstRequest

- machine: FirstRequest
- revision: 1
- alula_version: 0.34
- language: en

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| client | str | "" | — |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | load, wait, connect, refresh, reserve, stored { value str }, refuse, cancel | — |

## States

- Initial state: Inspect

### Inspect — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(load) |  |  | Loading |
| signal(wait) |  |  | Waiting |
| signal(connect) |  |  | Connecting |
| signal(reserve) |  |  | Reserving |
| signal(refuse) |  |  | Refused |
| signal(cancel) |  |  | Cancelled |

### Loading — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(refresh) |  |  | Inspect |
| signal(refuse) |  |  | Refused |
| signal(cancel) |  |  | Cancelled |

### Waiting — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(refresh) |  |  | Inspect |
| signal(refuse) |  |  | Refused |
| signal(cancel) |  |  | Cancelled |

### Connecting — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(refresh) |  |  | Inspect |
| signal(refuse) |  |  | Refused |
| signal(cancel) |  |  | Cancelled |

### Reserving — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(stored { value: identity }) |  | client = identity | Prepared |
| signal(refuse) |  |  | Refused |
| signal(cancel) |  |  | Cancelled |

### Prepared — end

### Refused — end

### Cancelled — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Prepared | true | Response(client) |
| Refused | true | Response("") |
| Cancelled | true | Response("") |
