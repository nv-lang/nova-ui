# Machine: RailReply

- machine: RailReply
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Owner enum Current | Replaced | Closed
type Access enum Allowed | Denied | Unknown
type Target enum Same | Changed | Unproved
type Evidence enum Exact | Ambiguous | Invalid
type Order enum First | Newer | Equal | Older | Unknown
type Content enum Identical | Different
type RailAction enum Drop | Purge | Block | Refresh | Check | Keep | Advance | Publish
```

## Input

| name | type | note |
|---|---|---|
| owner | Owner | — |
| access | Access | — |
| target | Target | — |
| evidence | Evidence | — |
| order | Order | — |
| content | Content | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| owner | Owner | input.owner | — |
| access | Access | input.access | — |
| target | Target | input.target | — |
| evidence | Evidence | input.evidence | — |
| order | Order | input.order | — |
| content | Content | input.content | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| owner != Owner.Current |  | EndDrop |
| access == Access.Denied |  | EndPurge |
| access != Access.Allowed |  | EndBlock |
| target != Target.Same |  | EndRefresh |
| evidence != Evidence.Exact |  | EndCheck |
| order == Order.Unknown |  | EndCheck |
| order == Order.Older |  | EndDrop |
| order == Order.Equal && content == Content.Different |  | EndCheck |
| order == Order.Equal |  | EndKeep |
| order == Order.Newer && content == Content.Identical |  | EndAdvance |
| else |  | EndPublish |

### EndDrop — end

### EndPurge — end

### EndBlock — end

### EndRefresh — end

### EndCheck — end

### EndKeep — end

### EndAdvance — end

### EndPublish — end

## Output

- Result: RailAction

| end | when | response |
|---|---|---|
| EndDrop | true | Response(RailAction.Drop) |
| EndPurge | true | Response(RailAction.Purge) |
| EndBlock | true | Response(RailAction.Block) |
| EndRefresh | true | Response(RailAction.Refresh) |
| EndCheck | true | Response(RailAction.Check) |
| EndKeep | true | Response(RailAction.Keep) |
| EndAdvance | true | Response(RailAction.Advance) |
| EndPublish | true | Response(RailAction.Publish) |
