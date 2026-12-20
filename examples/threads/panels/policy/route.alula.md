# Machine: PanelRoute

- machine: PanelRoute
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Target enum Missing | Archived | Live | Denied | Unknown
type Readiness enum Ready | Loading | Blocked
type Busy enum Idle | Active
type Question enum Pending | None
type Prior enum Free | Sending | Unknown
type Content enum Empty | Text
type Intent enum Edit | Enable | Submit
type PanelAction enum Hide | Stop | Edit | Check | Enable | Queue | Send
```

## Input

| name | type | note |
|---|---|---|
| target | Target | — |
| readiness | Readiness | — |
| busy | Busy | — |
| question | Question | — |
| prior | Prior | — |
| content | Content | — |
| intent | Intent | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| target | Target | input.target | — |
| readiness | Readiness | input.readiness | — |
| busy | Busy | input.busy | — |
| question | Question | input.question | — |
| prior | Prior | input.prior | — |
| content | Content | input.content | — |
| intent | Intent | input.intent | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| target == Target.Archived \|\| target == Target.Denied |  | EndHide |
| target != Target.Live |  | EndStop |
| intent == Intent.Edit |  | EndEdit |
| readiness != Readiness.Ready |  | EndStop |
| prior == Prior.Unknown |  | EndCheck |
| intent == Intent.Enable |  | EndEnable |
| prior == Prior.Sending \|\| content == Content.Empty |  | EndStop |
| busy == Busy.Active \|\| question == Question.Pending |  | EndQueue |
| else |  | EndSend |

### EndHide — end

### EndStop — end

### EndEdit — end

### EndCheck — end

### EndEnable — end

### EndQueue — end

### EndSend — end

## Output

- Result: PanelAction

| end | when | response |
|---|---|---|
| EndHide | true | Response(PanelAction.Hide) |
| EndStop | true | Response(PanelAction.Stop) |
| EndEdit | true | Response(PanelAction.Edit) |
| EndCheck | true | Response(PanelAction.Check) |
| EndEnable | true | Response(PanelAction.Enable) |
| EndQueue | true | Response(PanelAction.Queue) |
| EndSend | true | Response(PanelAction.Send) |
