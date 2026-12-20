# Machine: TurnEvidence

- machine: TurnEvidence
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
type Proof enum
  | Pending
  | Absent
  | Ended
  | Stopped
  | Accepted
  | Refused
  | Conflict
type Editor enum
  | Same
  | Changed
  | Inactive
type TurnFinding enum
  | Drop
  | Purge
  | Block
  | Check
  | Wait
  | Observe
  | Reject
  | Stopped
  | AcceptClear
  | AcceptKeep
```

## Input

| name | type | note |
|---|---|---|
| owner | Owner | — |
| access | Access | — |
| target | Target | — |
| intent | Intent | — |
| proof | Proof | — |
| editor | Editor | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| owner | Owner | input.owner | — |
| access | Access | input.access | — |
| target | Target | input.target | — |
| intent | Intent | input.intent | — |
| proof | Proof | input.proof | — |
| editor | Editor | input.editor | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| owner != Owner.Current |  | EndDrop |
| access == Access.Denied |  | EndPurge |
| access != Access.Allowed |  | EndBlock |
| target == Target.Changed |  | EndDrop |
| target != Target.Same |  | EndCheck |
| proof == Proof.Pending |  | EndWait |
| proof == Proof.Ended |  | EndObserve |
| proof == Proof.Refused |  | EndReject |
| intent == Intent.Cancel && proof == Proof.Stopped |  | EndStopped |
| intent == Intent.Steer && proof == Proof.Accepted && editor == Editor.Same |  | EndAcceptClear |
| intent == Intent.Steer && proof == Proof.Accepted |  | EndAcceptKeep |
| else |  | EndCheck |

### EndDrop — end

### EndPurge — end

### EndBlock — end

### EndCheck — end

### EndWait — end

### EndObserve — end

### EndReject — end

### EndStopped — end

### EndAcceptClear — end

### EndAcceptKeep — end

## Output

- Result: TurnFinding

| end | when | response |
|---|---|---|
| EndDrop | true | Response(TurnFinding.Drop) |
| EndPurge | true | Response(TurnFinding.Purge) |
| EndBlock | true | Response(TurnFinding.Block) |
| EndCheck | true | Response(TurnFinding.Check) |
| EndWait | true | Response(TurnFinding.Wait) |
| EndObserve | true | Response(TurnFinding.Observe) |
| EndReject | true | Response(TurnFinding.Reject) |
| EndStopped | true | Response(TurnFinding.Stopped) |
| EndAcceptClear | true | Response(TurnFinding.AcceptClear) |
| EndAcceptKeep | true | Response(TurnFinding.AcceptKeep) |
