# Machine: StageWatch

- machine: StageWatch
- revision: 1
- alula_version: 0.34
- language: en

## Data

| name | type | initial |
|---|---|---|
| address | str | "" |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| host | host | free_input | — | — | — | watch { ticket str }, opened, paused, finished, skipped | — |

## States

- Initial state: Fresh

### Fresh — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(watch { ticket: value }) |  | address = value | Pending |

### Pending — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(opened) |  |  | Running |
| signal(finished) |  |  | Done |
| signal(skipped) |  |  | Skipped |

### Running — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(paused) |  |  | Paused |
| signal(finished) |  |  | Done |

### Paused — appeal
- Party: host

| Event | Condition | Actions | To |
|---|---|---|---|
| signal(opened) |  |  | Running |
| signal(finished) |  |  | Done |

### Done — end

### Skipped — end

## Output

- Result: str

| end | when | response |
|---|---|---|
| Done | true | Response("Done") |
| Skipped | true | Response("Skipped") |
