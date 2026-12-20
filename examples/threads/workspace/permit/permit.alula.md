# Machine: ProjectPermit

- machine: ProjectPermit
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Operation enum Create | Bind | Repair | Inspect | Select
type Owner enum Current | Replaced | Closed
type Access enum Allowed | Denied | Unknown
type Target enum Same | Changed | Unproved
type Request enum Free | Pending | Unknown
type Assignment enum
  | Initial
  | Missing
  | Conditional
  | Matching
  | Other
  | Unclear
type ProjectAction enum
  | Drop
  | Block
  | Refresh
  | Wait
  | Read
  | Check
  | Conflict
  | Post
  | Put
  | Use
```

## Input

| name | type | note |
|---|---|---|
| operation | Operation | — |
| owner | Owner | — |
| access | Access | — |
| target | Target | — |
| request | Request | — |
| assignment | Assignment | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| operation | Operation | input.operation | — |
| owner | Owner | input.owner | — |
| access | Access | input.access | — |
| target | Target | input.target | — |
| request | Request | input.request | — |
| assignment | Assignment | input.assignment | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| owner != Owner.Current |  | EndDrop |
| access != Access.Allowed |  | EndBlock |
| target != Target.Same |  | EndRefresh |
| request == Request.Pending |  | EndWait |
| operation == Operation.Inspect |  | EndRead |
| request == Request.Unknown |  | EndCheck |
| assignment == Assignment.Other |  | EndConflict |
| operation == Operation.Create && assignment == Assignment.Initial |  | EndPost |
| operation == Operation.Bind && assignment == Assignment.Missing |  | EndPut |
| operation == Operation.Bind && assignment == Assignment.Conditional |  | EndPut |
| operation == Operation.Repair && assignment == Assignment.Conditional |  | EndPut |
| operation == Operation.Select && assignment == Assignment.Matching |  | EndUse |
| else |  | EndCheck |

### EndDrop — end

### EndBlock — end

### EndRefresh — end

### EndWait — end

### EndRead — end

### EndCheck — end

### EndConflict — end

### EndPost — end

### EndPut — end

### EndUse — end

## Output

- Result: ProjectAction

| end | when | response |
|---|---|---|
| EndDrop | true | Response(ProjectAction.Drop) |
| EndBlock | true | Response(ProjectAction.Block) |
| EndRefresh | true | Response(ProjectAction.Refresh) |
| EndWait | true | Response(ProjectAction.Wait) |
| EndRead | true | Response(ProjectAction.Read) |
| EndCheck | true | Response(ProjectAction.Check) |
| EndConflict | true | Response(ProjectAction.Conflict) |
| EndPost | true | Response(ProjectAction.Post) |
| EndPut | true | Response(ProjectAction.Put) |
| EndUse | true | Response(ProjectAction.Use) |
