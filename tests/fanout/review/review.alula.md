# Machine: Review

- machine: Review
- revision: 1
- alula_version: 0.34
- language: en

A preliminary agreement on one Kanban card. Three independent checks
are nested machines `Check`; not more than two of them are active at
once (the request limit). Every answered or failed check is collected,
the fork `Collect` returns to the appeal until all the checks are over,
and the fork `Verdict` separates the full approval from the partial
failure: all three approved, or at least one rejected. The machine
writes nothing on the board and does not read it: the board is the
business of the host.

## Types

```
type CheckItem { name str, attempt int>=0 }
type ReviewOutcome { verdict str, card str, approved []str, rejected []str }
```

## Input

| name | type | note |
|---|---|---|
| card | str | the card under review |
| checks | []str | the names of the checks, three |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| card | str | input.card | — |
| checks | []str | input.checks | — |
| to_send | []str | [] | — |
| items | map[str, CheckItem] | input.checks.dict(\|x\| x, \|x\| CheckItem { name: x, attempt: 0 }) | — |
| approved | []str | [] | — |
| rejected | []str | [] | — |
| verdict | str | "" | — |

## Parties

| name | id | kind | setting | parse | profile | signals | counter |
|---|---|---|---|---|---|---|---|
| checker | — | machine Check | — | — | — | — | items[*].attempt |

- Request limit: 2

## States

- Initial state: Prepare

### Prepare — operation

| Actions | To |
|---|---|---|
| to_send = checks<br>journal("review_started", card: card, count: text(length(checks))) | Checks |

### Checks — appeal
- Party: checker
- Set: checks

- Request:

| request_field | expression |
|---|---|
| card |  |
| reviewer | party |

| Event | Condition | Actions | To |
|---|---|---|---|
| response(word) |  | approved += [party]<br>journal("check_approved", check: party) | Collect |
| failure(reason in [FailCode.ModelRefused]) |  | rejected += [party]<br>journal("check_rejected", check: party, code: "voted_no") | Collect |
| failure(reason in [FailCode.FormNotFixed]) |  | rejected += [party]<br>journal("check_rejected", check: party, code: "unclear") | Collect |
| failure(reason) |  | rejected += [party]<br>journal("check_failed", check: party, code: text(reason)) | Collect |

### Collect — fork

| Condition | Actions | To |
|---|---|---|
| length(approved) + length(rejected) >= length(checks) |  | Verdict |
| else |  | Checks |

### Verdict — fork

| Condition | Actions | To |
|---|---|---|
| length(rejected) == 0 | verdict = "approved" | Approved |
| length(approved) == 0 | verdict = "rejected" | Rejected |
| else | verdict = "partial" | Partial |

### Approved — end
- On entry:
  - journal("verdict", verdict: verdict, approved: text(length(approved)), rejected: text(length(rejected)));

### Rejected — end
- On entry:
  - journal("verdict", verdict: verdict, approved: text(length(approved)), rejected: text(length(rejected)));

### Partial — end
- On entry:
  - journal("verdict", verdict: verdict, approved: text(length(approved)), rejected: text(length(rejected)));

### Errored — end
- On entry:
  - journal(transition_note);
  - journal(all_data)

## Output

- Result: ReviewOutcome

| end | when | response |
|---|---|---|
| Approved | true | Response(ReviewOutcome { verdict: verdict, card: card, approved: approved, rejected: rejected }) |
| Rejected | true | Response(ReviewOutcome { verdict: verdict, card: card, approved: approved, rejected: rejected }) |
| Partial | true | Response(ReviewOutcome { verdict: verdict, card: card, approved: approved, rejected: rejected }) |
| Errored | true | Refusal(FailCode.NoResult, "defect of the review") |
