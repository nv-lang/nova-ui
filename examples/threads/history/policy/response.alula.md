# Machine: HistoryResponse

- machine: HistoryResponse
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Scope enum Current | Stale | Denied
type Kind enum Preview | Full | Delta | Unchanged | Earlier
type Validity enum Valid | Invalid
type Baseline enum Same | Different | Missing
type Cursor enum Advance | Last | Repeated
type HistoryAction enum
  | Forget
  | Drop
  | Reject
  | Refresh
  | Stage
  | Replay
  | Append
  | Keep
  | Merge
  | Finish
```

## Input

| name | type | note |
|---|---|---|
| scope | Scope | — |
| kind | Kind | — |
| dataStatus | Validity | — |
| base | Baseline | — |
| cursor | Cursor | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| scope | Scope | input.scope | — |
| kind | Kind | input.kind | — |
| dataStatus | Validity | input.dataStatus | — |
| base | Baseline | input.base | — |
| cursor | Cursor | input.cursor | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| scope == Scope.Denied |  | EndForget |
| scope == Scope.Stale |  | EndDrop |
| dataStatus == Validity.Invalid |  | EndReject |
| kind == Kind.Preview |  | EndStage |
| kind == Kind.Full |  | EndReplay |
| base != Baseline.Same |  | EndRefresh |
| kind == Kind.Delta |  | EndAppend |
| kind == Kind.Unchanged |  | EndKeep |
| cursor == Cursor.Advance |  | EndMerge |
| else |  | EndFinish |

### EndForget — end

### EndDrop — end

### EndReject — end

### EndStage — end

### EndReplay — end

### EndRefresh — end

### EndAppend — end

### EndKeep — end

### EndMerge — end

### EndFinish — end

## Output

- Result: HistoryAction

| end | when | response |
|---|---|---|
| EndForget | true | Response(HistoryAction.Forget) |
| EndDrop | true | Response(HistoryAction.Drop) |
| EndReject | true | Response(HistoryAction.Reject) |
| EndStage | true | Response(HistoryAction.Stage) |
| EndReplay | true | Response(HistoryAction.Replay) |
| EndRefresh | true | Response(HistoryAction.Refresh) |
| EndAppend | true | Response(HistoryAction.Append) |
| EndKeep | true | Response(HistoryAction.Keep) |
| EndMerge | true | Response(HistoryAction.Merge) |
| EndFinish | true | Response(HistoryAction.Finish) |
