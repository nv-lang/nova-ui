# Machine: QueueReturn

- machine: QueueReturn
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Owner enum Current | Changed | Denied
type Match enum Same | Changed
type Content enum Empty | Present
type Activity enum Busy | Free
type Status enum Held | Other
type DraftMove enum Keep | Transfer
```

## Input

| name | type | note |
|---|---|---|
| owner | Owner | — |
| stamp | Match | — |
| text | Content | — |
| files | Content | — |
| upload | Activity | — |
| composition | Activity | — |
| reservation | Status | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| owner | Owner | input.owner | — |
| stamp | Match | input.stamp | — |
| text | Content | input.text | — |
| files | Content | input.files | — |
| upload | Activity | input.upload | — |
| composition | Activity | input.composition | — |
| reservation | Status | input.reservation | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| owner != Owner.Current |  | EndKeep |
| reservation != Status.Held |  | EndKeep |
| stamp != Match.Same |  | EndKeep |
| upload == Activity.Busy \|\| composition == Activity.Busy |  | EndKeep |
| text == Content.Present \|\| files == Content.Present |  | EndKeep |
| else |  | EndTransfer |

### EndKeep — end

### EndTransfer — end

## Output

- Result: DraftMove

| end | when | response |
|---|---|---|
| EndKeep | true | Response(DraftMove.Keep) |
| EndTransfer | true | Response(DraftMove.Transfer) |
