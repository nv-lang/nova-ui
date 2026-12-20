# Machine: AnswerRoute

- machine: AnswerRoute
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Gate enum Open | Denied | Unavailable
type Target enum Current | Replaced | Expired
type Submission enum Idle | Pending | Unknown | Finished
type Intent enum Submit | Skip
type Content enum Next | Ready | Missing
type AnswerAction enum Hide | Disabled | Check | Skip | Next | Focus | Send
```

## Input

| name | type | note |
|---|---|---|
| gate | Gate | — |
| target | Target | — |
| submission | Submission | — |
| intent | Intent | — |
| content | Content | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| gate | Gate | input.gate | — |
| target | Target | input.target | — |
| submission | Submission | input.submission | — |
| intent | Intent | input.intent | — |
| content | Content | input.content | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| target == Target.Replaced \|\| gate == Gate.Denied |  | EndHide |
| target != Target.Current \|\| gate != Gate.Open |  | EndDisabled |
| submission == Submission.Unknown |  | EndCheck |
| submission != Submission.Idle |  | EndDisabled |
| intent == Intent.Skip |  | EndSkip |
| content == Content.Next |  | EndNext |
| content == Content.Missing |  | EndFocus |
| else |  | EndSend |

### EndHide — end

### EndDisabled — end

### EndCheck — end

### EndSkip — end

### EndNext — end

### EndFocus — end

### EndSend — end

## Output

- Result: AnswerAction

| end | when | response |
|---|---|---|
| EndHide | true | Response(AnswerAction.Hide) |
| EndDisabled | true | Response(AnswerAction.Disabled) |
| EndCheck | true | Response(AnswerAction.Check) |
| EndSkip | true | Response(AnswerAction.Skip) |
| EndNext | true | Response(AnswerAction.Next) |
| EndFocus | true | Response(AnswerAction.Focus) |
| EndSend | true | Response(AnswerAction.Send) |
