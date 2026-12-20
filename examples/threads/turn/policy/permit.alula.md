# Machine: TurnPermit

- machine: TurnPermit
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Owner enum
  | Current
  | Replaced
  | Closed
type Access enum
  | Allowed
  | Denied
  | Unknown
type Target enum
  | Same
  | Changed
  | Unproved
type Intent enum Cancel | Steer
type Stop enum
  | Free
  | Pending
  | Unknown
type Correction enum
  | Free
  | Pending
  | Unknown
type Gate enum
  | Both
  | StopOnly
  | Unavailable
type TurnAction enum
  | Drop
  | Purge
  | Block
  | Refresh
  | Wait
  | Check
  | Invalid
  | Cancel
  | Steer
```

## Input

| name | type | note |
|---|---|---|
| owner | Owner | — |
| access | Access | — |
| target | Target | — |
| intent | Intent | — |
| stop | Stop | — |
| correction | Correction | — |
| gate | Gate | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| owner | Owner | input.owner | — |
| access | Access | input.access | — |
| target | Target | input.target | — |
| intent | Intent | input.intent | — |
| stop | Stop | input.stop | — |
| correction | Correction | input.correction | — |
| gate | Gate | input.gate | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| owner != Owner.Current |  | EndDrop |
| access == Access.Denied |  | EndPurge |
| access != Access.Allowed |  | EndBlock |
| target != Target.Same |  | EndRefresh |
| stop == Stop.Pending |  | EndWait |
| stop == Stop.Unknown |  | EndCheck |
| gate == Gate.Unavailable |  | EndInvalid |
| intent == Intent.Cancel |  | EndCancel |
| correction == Correction.Pending |  | EndWait |
| correction == Correction.Unknown |  | EndCheck |
| gate == Gate.Both |  | EndSteer |
| else |  | EndInvalid |

### EndDrop — end

### EndPurge — end

### EndBlock — end

### EndRefresh — end

### EndWait — end

### EndCheck — end

### EndInvalid — end

### EndCancel — end

### EndSteer — end

## Output

- Result: TurnAction

| end | when | response |
|---|---|---|
| EndDrop | true | Response(TurnAction.Drop) |
| EndPurge | true | Response(TurnAction.Purge) |
| EndBlock | true | Response(TurnAction.Block) |
| EndRefresh | true | Response(TurnAction.Refresh) |
| EndWait | true | Response(TurnAction.Wait) |
| EndCheck | true | Response(TurnAction.Check) |
| EndInvalid | true | Response(TurnAction.Invalid) |
| EndCancel | true | Response(TurnAction.Cancel) |
| EndSteer | true | Response(TurnAction.Steer) |
