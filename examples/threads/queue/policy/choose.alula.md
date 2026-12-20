# Machine: QueueChoice

- machine: QueueChoice
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Intent enum Automatic | Now | Edit
type Address enum Current | Stale | Denied
type Flag enum Yes | No
type Lane enum Idle | AgentCancelled | Busy | Other
type Window enum Open | Hold
type Turn enum Fresh | Used
type QueueAction enum Stop | Return | Urgent | Send
```

## Input

| name | type | note |
|---|---|---|
| intent | Intent | — |
| address | Address | — |
| interrupt | Flag | — |
| delivery | Flag | — |
| lane | Lane | — |
| window | Window | — |
| paused | Flag | — |
| turn | Turn | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| intent | Intent | input.intent | — |
| address | Address | input.address | — |
| interrupt | Flag | input.interrupt | — |
| delivery | Flag | input.delivery | — |
| lane | Lane | input.lane | — |
| window | Window | input.window | — |
| paused | Flag | input.paused | — |
| turn | Turn | input.turn | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| address != Address.Current |  | EndStop |
| intent == Intent.Edit |  | EndReturn |
| interrupt == Flag.Yes \|\| delivery == Flag.Yes |  | EndStop |
| intent == Intent.Now && lane == Lane.Busy |  | EndUrgent |
| intent == Intent.Now |  | EndSend |
| window == Window.Hold \|\| paused == Flag.Yes \|\| turn == Turn.Used |  | EndStop |
| lane == Lane.Idle \|\| lane == Lane.AgentCancelled |  | EndSend |
| else |  | EndStop |

### EndStop — end

### EndReturn — end

### EndUrgent — end

### EndSend — end

## Output

- Result: QueueAction

| end | when | response |
|---|---|---|
| EndStop | true | Response(QueueAction.Stop) |
| EndReturn | true | Response(QueueAction.Return) |
| EndUrgent | true | Response(QueueAction.Urgent) |
| EndSend | true | Response(QueueAction.Send) |
