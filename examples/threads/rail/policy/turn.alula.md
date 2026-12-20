# Machine: TurnRange

- machine: TurnRange
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Owner enum Current | Replaced | Closed
type Access enum Allowed | Denied | Unknown
type Target enum Same | Changed | Unproved
type Prior enum Missing | Open | Closed | Evicted
type Incoming enum Open | Closed | Invalid
type Body enum Same | Different
type Edge enum Same | Different
type TurnAction enum Drop | Purge | Block | Refresh | Check | Store | Seal | Keep
```

## Input

| name | type | note |
|---|---|---|
| owner | Owner | — |
| access | Access | — |
| target | Target | — |
| prior | Prior | — |
| incoming | Incoming | — |
| body | Body | — |
| edge | Edge | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| owner | Owner | input.owner | — |
| access | Access | input.access | — |
| target | Target | input.target | — |
| prior | Prior | input.prior | — |
| incoming | Incoming | input.incoming | — |
| body | Body | input.body | — |
| edge | Edge | input.edge | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| owner != Owner.Current |  | EndDrop |
| access == Access.Denied |  | EndPurge |
| access != Access.Allowed |  | EndBlock |
| target != Target.Same |  | EndRefresh |
| prior == Prior.Evicted |  | EndDrop |
| incoming == Incoming.Invalid |  | EndCheck |
| prior == Prior.Missing |  | EndStore |
| body != Body.Same |  | EndCheck |
| prior == Prior.Open && incoming == Incoming.Closed |  | EndSeal |
| prior == Prior.Closed && incoming == Incoming.Open |  | EndKeep |
| edge != Edge.Same |  | EndCheck |
| else |  | EndKeep |

### EndDrop — end

### EndPurge — end

### EndBlock — end

### EndRefresh — end

### EndCheck — end

### EndStore — end

### EndSeal — end

### EndKeep — end

## Output

- Result: TurnAction

| end | when | response |
|---|---|---|
| EndDrop | true | Response(TurnAction.Drop) |
| EndPurge | true | Response(TurnAction.Purge) |
| EndBlock | true | Response(TurnAction.Block) |
| EndRefresh | true | Response(TurnAction.Refresh) |
| EndCheck | true | Response(TurnAction.Check) |
| EndStore | true | Response(TurnAction.Store) |
| EndSeal | true | Response(TurnAction.Seal) |
| EndKeep | true | Response(TurnAction.Keep) |
