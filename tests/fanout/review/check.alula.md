# Machine: Check

- machine: Check
- revision: 1
- alula_version: 0.34
- language: en

One preliminary check of a Kanban card, made by a nested machine: the
host asks an agent whether the card is ready for the lane. The word of
the agent is read strictly: only `yes` approves; `no` is a vote against,
and a text that is neither is not a consent. A lost connection is
returned as `ConnectionLost`; any other failure of the agent is returned
as `NoResult`, the code is not guessed. The machine writes nothing on the
board: it only returns the word of the agent.

## Types

```
type CheckWord enum
  | Yes
  | No
```

## Input

| name | type | note |
|---|---|---|
| card | str | the card under review |
| reviewer | str | the name of the check |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| card | str | input.card | — |
| reviewer | str | input.reviewer | — |
| agent_text | str | "" | — |
| stop_reason | "" \| "voted_no" \| "unclear" \| "lost" \| "other" | "" | — |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|
| inspector | inspector | agent(result str) | — | — | — | — | inspector_attempt |

- Request limit: 1

## States

- Initial state: Inspect

### Inspect — appeal
- Party: inspector
- Idle term: 5000

- Request:

| request_field | expression |
|---|---|
| prompt | "${reviewer}: ${card}" |

| Event | Condition | Actions | To |
|---|---|---|---|
| response(word) |  | agent_text = word | Classify |
| failure(reason in [FailCode.FormNotFixed]) |  | stop_reason = "unclear"<br>journal("check_unclear", reviewer: reviewer, word: text(reason)) | Halted |
| failure(reason in [FailCode.ConnectionLost]) |  | stop_reason = "lost"<br>journal("check_inspector_failed", reviewer: reviewer, code: "connection_lost") | Halted |
| failure(reason) |  | stop_reason = "other"<br>journal("check_inspector_failed", reviewer: reviewer, code: text(reason)) | Halted |

### Classify — fork

| Condition | Actions | To |
|---|---|---|
| agent_text == "yes" |  | Done |
| agent_text == "no" | stop_reason = "voted_no"<br>journal("check_voted_no", reviewer: reviewer) | Halted |
| else | stop_reason = "unclear"<br>journal("check_unclear", reviewer: reviewer, word: agent_text) | Halted |

### Done — end

### Halted — end
- Except: stop_reason in [""]

### Errored — end
- On entry:
  - journal(transition_note);
  - journal(all_data)

## Output

- Result: str

| end | when | response |
|---|---|---|
| Done | true | Response(require(agent_text)) |
| Halted | stop_reason == "voted_no" | Refusal(FailCode.ModelRefused, "voted_no") |
| Halted | stop_reason == "unclear" | Refusal(FailCode.FormNotFixed, "unclear") |
| Halted | stop_reason == "lost" | Refusal(FailCode.ConnectionLost, "connection_lost") |
| Halted | true | Refusal(FailCode.NoResult, "failed") |
| Errored | true | Refusal(FailCode.NoResult, "defect of the check") |
