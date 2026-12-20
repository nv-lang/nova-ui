# Machine: WorkspaceRead

- machine: WorkspaceRead
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Stage enum Start | Reply | Reuse
type Address enum Current | Replaced | Closed
type Access enum Allowed | Denied | Unknown
type Version enum Same | Changed
type Outcome enum Missing | Complete | Empty | Truncated | Error | Invalid
type ReadAction enum Drop | Purge | Block | Refresh | Fetch | Show | Blank | Partial | Failure
```

## Input

| name | type | note |
|---|---|---|
| stage | Stage | — |
| address | Address | — |
| access | Access | — |
| version | Version | — |
| outcome | Outcome | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| stage | Stage | input.stage | — |
| address | Address | input.address | — |
| access | Access | input.access | — |
| version | Version | input.version | — |
| outcome | Outcome | input.outcome | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| address != Address.Current |  | EndDrop |
| access == Access.Denied |  | EndPurge |
| access == Access.Unknown |  | EndBlock |
| version == Version.Changed |  | EndRefresh |
| stage == Stage.Start |  | EndFetch |
| stage == Stage.Reuse && outcome == Outcome.Missing |  | EndFetch |
| outcome == Outcome.Complete |  | EndShow |
| outcome == Outcome.Empty |  | EndBlank |
| outcome == Outcome.Truncated |  | EndPartial |
| else |  | EndFailure |

### EndDrop — end

### EndPurge — end

### EndBlock — end

### EndRefresh — end

### EndFetch — end

### EndShow — end

### EndBlank — end

### EndPartial — end

### EndFailure — end

## Output

- Result: ReadAction

| end | when | response |
|---|---|---|
| EndDrop | true | Response(ReadAction.Drop) |
| EndPurge | true | Response(ReadAction.Purge) |
| EndBlock | true | Response(ReadAction.Block) |
| EndRefresh | true | Response(ReadAction.Refresh) |
| EndFetch | true | Response(ReadAction.Fetch) |
| EndShow | true | Response(ReadAction.Show) |
| EndBlank | true | Response(ReadAction.Blank) |
| EndPartial | true | Response(ReadAction.Partial) |
| EndFailure | true | Response(ReadAction.Failure) |
