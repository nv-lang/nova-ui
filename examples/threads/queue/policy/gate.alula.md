# Machine: QueueWindow

- machine: QueueWindow
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Flag enum Yes | No
type Phase enum Preparing | Deferred | Clear
type Window enum Hold | Open
```

## Input

| name | type | note |
|---|---|---|
| recent | Flag | — |
| restore | Flag | — |
| history | Flag | — |
| paused | Flag | — |
| question | Flag | — |
| workspace | Flag | — |
| manual | Flag | — |
| handoff | Phase | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| recent | Flag | input.recent | — |
| restore | Flag | input.restore | — |
| history | Flag | input.history | — |
| paused | Flag | input.paused | — |
| question | Flag | input.question | — |
| workspace | Flag | input.workspace | — |
| manual | Flag | input.manual | — |
| handoff | Phase | input.handoff | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| recent == Flag.Yes |  | EndHold |
| restore == Flag.Yes |  | EndHold |
| history == Flag.Yes |  | EndHold |
| paused == Flag.Yes |  | EndHold |
| question == Flag.Yes |  | EndHold |
| workspace == Flag.Yes |  | EndHold |
| manual == Flag.Yes |  | EndHold |
| handoff != Phase.Clear |  | EndHold |
| else |  | EndOpen |

### EndHold — end

### EndOpen — end

## Output

- Result: Window

| end | when | response |
|---|---|---|
| EndHold | true | Response(Window.Hold) |
| EndOpen | true | Response(Window.Open) |
