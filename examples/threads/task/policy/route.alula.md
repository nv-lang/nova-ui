# Machine: RoutePermit

- machine: RoutePermit
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Access enum Allowed | Denied | Unknown
type Target enum Same | Changed | Unproved
type Phase enum Pending | Running | Paused | Done | Skipped
type Intent enum Open | Pause | Resume | Complete | Skip | Reset
type Kind enum Required | Optional
type RouteAction enum Block | Refresh | Reject | Open | Pause | Resume | Complete | Skip | Reset
```

## Input

| name | type | note |
|---|---|---|
| access | Access | — |
| target | Target | — |
| phase | Phase | — |
| intent | Intent | — |
| kind | Kind | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| access | Access | input.access | — |
| target | Target | input.target | — |
| phase | Phase | input.phase | — |
| intent | Intent | input.intent | — |
| kind | Kind | input.kind | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| access != Access.Allowed |  | EndBlock |
| target != Target.Same |  | EndRefresh |
| phase == Phase.Pending && intent == Intent.Open |  | EndOpen |
| phase == Phase.Running && intent == Intent.Pause |  | EndPause |
| phase == Phase.Paused && intent == Intent.Resume |  | EndResume |
| phase == Phase.Running && intent == Intent.Complete |  | EndComplete |
| phase == Phase.Pending && intent == Intent.Skip && kind == Kind.Optional |  | EndSkip |
| phase == Phase.Done && intent == Intent.Reset |  | EndReset |
| else |  | EndReject |

### EndBlock — end

### EndRefresh — end

### EndReject — end

### EndOpen — end

### EndPause — end

### EndResume — end

### EndComplete — end

### EndSkip — end

### EndReset — end

## Output

- Result: RouteAction

| end | when | response |
|---|---|---|
| EndBlock | true | Response(RouteAction.Block) |
| EndRefresh | true | Response(RouteAction.Refresh) |
| EndReject | true | Response(RouteAction.Reject) |
| EndOpen | true | Response(RouteAction.Open) |
| EndPause | true | Response(RouteAction.Pause) |
| EndResume | true | Response(RouteAction.Resume) |
| EndComplete | true | Response(RouteAction.Complete) |
| EndSkip | true | Response(RouteAction.Skip) |
| EndReset | true | Response(RouteAction.Reset) |
