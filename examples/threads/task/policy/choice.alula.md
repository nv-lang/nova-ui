# Machine: FinishChoice

- machine: FinishChoice
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Owner enum Current | Replaced | Closed
type Access enum Allowed | Denied | Unknown
type Target enum Same | Changed | Unproved
type Stage enum Offer | Answer
type Gate enum Ready | Early | Unavailable
type Choice enum None | Skip | Keep | Merge | Close | Fast | Full | Invalid
type FinishAction enum
  | Drop
  | Purge
  | Block
  | Refresh
  | Reject
  | Ask
  | Dismiss
  | MergeTask
  | CloseTask
  | FastRoute
  | FullRoute
```

## Input

| name | type | note |
|---|---|---|
| owner | Owner | — |
| access | Access | — |
| target | Target | — |
| stage | Stage | — |
| gate | Gate | — |
| choice | Choice | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| owner | Owner | input.owner | — |
| access | Access | input.access | — |
| target | Target | input.target | — |
| stage | Stage | input.stage | — |
| gate | Gate | input.gate | — |
| choice | Choice | input.choice | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| owner != Owner.Current |  | EndDrop |
| access == Access.Denied |  | EndPurge |
| access != Access.Allowed |  | EndBlock |
| target != Target.Same |  | EndRefresh |
| gate == Gate.Unavailable |  | EndReject |
| stage == Stage.Offer && choice == Choice.None |  | EndAsk |
| stage != Stage.Answer |  | EndReject |
| choice == Choice.Skip |  | EndDismiss |
| choice == Choice.Keep |  | EndDismiss |
| choice == Choice.Merge |  | EndMergeTask |
| gate == Gate.Ready && choice == Choice.Close |  | EndCloseTask |
| gate == Gate.Early && choice == Choice.Fast |  | EndFastRoute |
| gate == Gate.Early && choice == Choice.Full |  | EndFullRoute |
| else |  | EndReject |

### EndDrop — end

### EndPurge — end

### EndBlock — end

### EndRefresh — end

### EndReject — end

### EndAsk — end

### EndDismiss — end

### EndMergeTask — end

### EndCloseTask — end

### EndFastRoute — end

### EndFullRoute — end

## Output

- Result: FinishAction

| end | when | response |
|---|---|---|
| EndDrop | true | Response(FinishAction.Drop) |
| EndPurge | true | Response(FinishAction.Purge) |
| EndBlock | true | Response(FinishAction.Block) |
| EndRefresh | true | Response(FinishAction.Refresh) |
| EndReject | true | Response(FinishAction.Reject) |
| EndAsk | true | Response(FinishAction.Ask) |
| EndDismiss | true | Response(FinishAction.Dismiss) |
| EndMergeTask | true | Response(FinishAction.MergeTask) |
| EndCloseTask | true | Response(FinishAction.CloseTask) |
| EndFastRoute | true | Response(FinishAction.FastRoute) |
| EndFullRoute | true | Response(FinishAction.FullRoute) |
