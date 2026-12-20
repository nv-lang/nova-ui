# Machine: EnvironmentRoute

- machine: EnvironmentRoute
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Owner enum Current | Replaced | Closed
type Access enum Allowed | Denied | Unknown
type Target enum Same | Changed | Unproved
type Selection enum Valid | Missing | Stale
type Channel enum Draft | Session | Remote
type Request enum Free | Pending | Unknown
type EnvironmentAction enum
  | Drop
  | Block
  | Refresh
  | Invalid
  | Wait
  | Check
  | Preference
  | Signal
  | Branch
```

## Input

| name | type | note |
|---|---|---|
| owner | Owner | — |
| access | Access | — |
| target | Target | — |
| selection | Selection | — |
| channel | Channel | — |
| request | Request | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| owner | Owner | input.owner | — |
| access | Access | input.access | — |
| target | Target | input.target | — |
| selection | Selection | input.selection | — |
| channel | Channel | input.channel | — |
| request | Request | input.request | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| owner != Owner.Current |  | EndDrop |
| access != Access.Allowed |  | EndBlock |
| target != Target.Same |  | EndRefresh |
| selection == Selection.Stale |  | EndRefresh |
| selection != Selection.Valid |  | EndInvalid |
| request == Request.Pending |  | EndWait |
| request == Request.Unknown |  | EndCheck |
| channel == Channel.Draft |  | EndPreference |
| channel == Channel.Session |  | EndSignal |
| else |  | EndBranch |

### EndDrop — end

### EndBlock — end

### EndRefresh — end

### EndInvalid — end

### EndWait — end

### EndCheck — end

### EndPreference — end

### EndSignal — end

### EndBranch — end

## Output

- Result: EnvironmentAction

| end | when | response |
|---|---|---|
| EndDrop | true | Response(EnvironmentAction.Drop) |
| EndBlock | true | Response(EnvironmentAction.Block) |
| EndRefresh | true | Response(EnvironmentAction.Refresh) |
| EndInvalid | true | Response(EnvironmentAction.Invalid) |
| EndWait | true | Response(EnvironmentAction.Wait) |
| EndCheck | true | Response(EnvironmentAction.Check) |
| EndPreference | true | Response(EnvironmentAction.Preference) |
| EndSignal | true | Response(EnvironmentAction.Signal) |
| EndBranch | true | Response(EnvironmentAction.Branch) |
