# Machine: SearchPage

- machine: SearchPage
- revision: 1
- alula_version: 0.34
- language: en

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | read, wait, partial, complete, fail, retry, cancel | — |

## States

- Initial state: Idle

### Idle — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(read) |  |  | Reading |
| signal(cancel) |  |  | Cancelled |

### Reading — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(wait) |  |  | Waiting |
| signal(partial) |  |  | Indexing |
| signal(complete) |  |  | Done |
| signal(fail) |  |  | Failed |
| signal(cancel) |  |  | Cancelled |

### Waiting — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(retry) |  |  | Reading |
| signal(cancel) |  |  | Cancelled |

### Indexing — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(retry) |  |  | Reading |
| signal(cancel) |  |  | Cancelled |

### Done — end

### Failed — end

### Cancelled — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Done | true | Response("Done") |
| Failed | true | Response("Failed") |
| Cancelled | true | Response("Cancelled") |
