# Machine: ReplicaDelivery

- machine: ReplicaDelivery
- revision: 1
- alula_version: 0.34
- language: en

## Data

| name | type | initial |
|---|---|---|
| attempt | str | "" |
| replica | str | "" |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | submit { text str }, accepted { id str }, receipt { id str }, lost, rejected | — |

## States

- Initial state: Ready

### Ready — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(submit { text: body }) |  | attempt = body | Sending |

### Sending — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(accepted { id: ref }) |  | replica = ref | Accepted |
| signal(lost) |  |  | Uncertain |
| signal(rejected) |  |  | Rejected |

### Uncertain — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(receipt { id: ref }) |  | replica = ref | Accepted |
| signal(lost) |  |  | Uncertain |
| signal(rejected) |  |  | Rejected |

### Accepted — end

### Rejected — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Accepted | true | Response(replica) |
| Rejected | true | Response("Rejected") |
