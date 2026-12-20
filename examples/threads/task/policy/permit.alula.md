# Machine: TaskPermit

- machine: TaskPermit
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Owner enum Current | Replaced | Closed
type Access enum Allowed | Denied | Unknown
type Target enum Same | Changed | Unproved
type Flow enum Free | Pending | Unknown
type Intent enum Save | Start | Leave | Close
type Basis enum Edited | Conflict | Ready | Legacy | Active | Invalid
type Consent enum Open | Yes | No
type TaskAction enum
  | Drop
  | Purge
  | Block
  | Refresh
  | Check
  | Wait
  | Cancel
  | Invalid
  | Confirm
  | Save
  | Start
  | Leave
  | Close
```

## Input

| name | type | note |
|---|---|---|
| owner | Owner | — |
| access | Access | — |
| target | Target | — |
| flow | Flow | — |
| intent | Intent | — |
| basis | Basis | — |
| consent | Consent | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| owner | Owner | input.owner | — |
| access | Access | input.access | — |
| target | Target | input.target | — |
| flow | Flow | input.flow | — |
| intent | Intent | input.intent | — |
| basis | Basis | input.basis | — |
| consent | Consent | input.consent | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| owner != Owner.Current |  | EndDrop |
| access == Access.Denied |  | EndPurge |
| access != Access.Allowed |  | EndBlock |
| target != Target.Same |  | EndRefresh |
| flow == Flow.Unknown |  | EndCheck |
| flow != Flow.Free |  | EndWait |
| consent == Consent.No |  | EndCancel |
| intent == Intent.Save && basis == Basis.Edited |  | EndSave |
| intent == Intent.Save && basis != Basis.Conflict |  | EndInvalid |
| intent == Intent.Start && basis != Basis.Ready |  | EndInvalid |
| intent == Intent.Leave && basis != Basis.Legacy |  | EndInvalid |
| intent == Intent.Close && basis != Basis.Active |  | EndInvalid |
| consent != Consent.Yes |  | EndConfirm |
| intent == Intent.Save |  | EndSave |
| intent == Intent.Start |  | EndStart |
| intent == Intent.Leave |  | EndLeave |
| else |  | EndClose |

### EndDrop — end

### EndPurge — end

### EndBlock — end

### EndRefresh — end

### EndCheck — end

### EndWait — end

### EndCancel — end

### EndInvalid — end

### EndConfirm — end

### EndSave — end

### EndStart — end

### EndLeave — end

### EndClose — end

## Output

- Result: TaskAction

| end | when | response |
|---|---|---|
| EndDrop | true | Response(TaskAction.Drop) |
| EndPurge | true | Response(TaskAction.Purge) |
| EndBlock | true | Response(TaskAction.Block) |
| EndRefresh | true | Response(TaskAction.Refresh) |
| EndCheck | true | Response(TaskAction.Check) |
| EndWait | true | Response(TaskAction.Wait) |
| EndCancel | true | Response(TaskAction.Cancel) |
| EndInvalid | true | Response(TaskAction.Invalid) |
| EndConfirm | true | Response(TaskAction.Confirm) |
| EndSave | true | Response(TaskAction.Save) |
| EndStart | true | Response(TaskAction.Start) |
| EndLeave | true | Response(TaskAction.Leave) |
| EndClose | true | Response(TaskAction.Close) |
