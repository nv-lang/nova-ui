# Machine: HistoryProjection

- machine: HistoryProjection
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Scope enum Current | Stale | Denied
type Kind enum Message | Command
type Receipt enum Open | Received | Accepted | Budget | Rejected
type Match enum Absent | Direct | Mapped | Conflict
type Projection enum Hidden | Check | Keep | Link | Dismiss
```

## Input

| name | type | note |
|---|---|---|
| scope | Scope | — |
| kind | Kind | — |
| receipt | Receipt | — |
| link | Match | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| scope | Scope | input.scope | — |
| kind | Kind | input.kind | — |
| receipt | Receipt | input.receipt | — |
| link | Match | input.link | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| scope != Scope.Current |  | EndHidden |
| link == Match.Conflict |  | EndCheck |
| kind == Kind.Command && receipt == Receipt.Accepted |  | EndDismiss |
| kind == Kind.Command |  | EndKeep |
| link == Match.Absent |  | EndKeep |
| receipt == Receipt.Rejected |  | EndCheck |
| receipt == Receipt.Budget |  | EndCheck |
| link == Match.Mapped && receipt != Receipt.Accepted |  | EndCheck |
| link == Match.Direct |  | EndCheck |
| else |  | EndLink |

### EndHidden — end

### EndCheck — end

### EndKeep — end

### EndLink — end

### EndDismiss — end

## Output

- Result: Projection

| end | when | response |
|---|---|---|
| EndHidden | true | Response(Projection.Hidden) |
| EndCheck | true | Response(Projection.Check) |
| EndKeep | true | Response(Projection.Keep) |
| EndLink | true | Response(Projection.Link) |
| EndDismiss | true | Response(Projection.Dismiss) |
