# Machine: SourceRoute

- machine: SourceRoute
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Permit enum Allowed | Denied | Unavailable | Stale
type Intent enum Choose | Resume
type Prior enum Idle | Preparing | Unknown
type Readiness enum Ready | Busy | Interrupt
type Transfer enum Required | Skip
type SourceAction enum Stop | Wait | Remember | Defer | Hold | Select | Apply
```

## Input

| name | type | note |
|---|---|---|
| permit | Permit | — |
| intent | Intent | — |
| prior | Prior | — |
| readiness | Readiness | — |
| transfer | Transfer | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| permit | Permit | input.permit | — |
| intent | Intent | input.intent | — |
| prior | Prior | input.prior | — |
| readiness | Readiness | input.readiness | — |
| transfer | Transfer | input.transfer | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| permit == Permit.Denied \|\| permit == Permit.Stale |  | EndStop |
| permit != Permit.Allowed |  | EndWait |
| prior != Prior.Idle && intent == Intent.Choose |  | EndRemember |
| prior != Prior.Idle |  | EndHold |
| intent == Intent.Choose && readiness == Readiness.Busy |  | EndDefer |
| intent == Intent.Resume && readiness != Readiness.Ready |  | EndHold |
| transfer == Transfer.Required |  | EndSelect |
| else |  | EndApply |

### EndStop — end

### EndWait — end

### EndRemember — end

### EndHold — end

### EndDefer — end

### EndSelect — end

### EndApply — end

## Output

- Result: SourceAction

| end | when | response |
|---|---|---|
| EndStop | true | Response(SourceAction.Stop) |
| EndWait | true | Response(SourceAction.Wait) |
| EndRemember | true | Response(SourceAction.Remember) |
| EndHold | true | Response(SourceAction.Hold) |
| EndDefer | true | Response(SourceAction.Defer) |
| EndSelect | true | Response(SourceAction.Select) |
| EndApply | true | Response(SourceAction.Apply) |
