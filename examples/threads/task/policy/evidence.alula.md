# Machine: TaskEvidence

- machine: TaskEvidence
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Owner enum Current | Replaced | Closed
type Access enum Allowed | Denied | Unknown
type Target enum Same | Changed | Unproved
type Intent enum Save | Start | Leave | Close
type Proof enum Absent | Delivery | Committed | Rejected | Queued | Conflict
type Observation enum Matches | Other | Unknown
type TaskFinding enum
  | Drop
  | Purge
  | Block
  | Check
  | Wait
  | Observe
  | Queue
  | Refuse
  | Complete
  | Started
```

## Input

| name | type | note |
|---|---|---|
| owner | Owner | — |
| access | Access | — |
| target | Target | — |
| intent | Intent | — |
| proof | Proof | — |
| observation | Observation | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| owner | Owner | input.owner | — |
| access | Access | input.access | — |
| target | Target | input.target | — |
| intent | Intent | input.intent | — |
| proof | Proof | input.proof | — |
| observation | Observation | input.observation | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| owner != Owner.Current |  | EndDrop |
| access == Access.Denied |  | EndPurge |
| access != Access.Allowed |  | EndBlock |
| target != Target.Same |  | EndCheck |
| proof == Proof.Conflict |  | EndCheck |
| proof == Proof.Rejected |  | EndRefuse |
| intent == Intent.Start && proof == Proof.Delivery |  | EndStarted |
| intent != Intent.Start && proof == Proof.Committed |  | EndComplete |
| intent == Intent.Start && proof == Proof.Queued |  | EndQueue |
| proof != Proof.Absent |  | EndCheck |
| observation == Observation.Matches |  | EndObserve |
| observation == Observation.Other |  | EndCheck |
| else |  | EndWait |

### EndDrop — end

### EndPurge — end

### EndBlock — end

### EndCheck — end

### EndWait — end

### EndObserve — end

### EndQueue — end

### EndRefuse — end

### EndComplete — end

### EndStarted — end

## Output

- Result: TaskFinding

| end | when | response |
|---|---|---|
| EndDrop | true | Response(TaskFinding.Drop) |
| EndPurge | true | Response(TaskFinding.Purge) |
| EndBlock | true | Response(TaskFinding.Block) |
| EndCheck | true | Response(TaskFinding.Check) |
| EndWait | true | Response(TaskFinding.Wait) |
| EndObserve | true | Response(TaskFinding.Observe) |
| EndQueue | true | Response(TaskFinding.Queue) |
| EndRefuse | true | Response(TaskFinding.Refuse) |
| EndComplete | true | Response(TaskFinding.Complete) |
| EndStarted | true | Response(TaskFinding.Started) |
