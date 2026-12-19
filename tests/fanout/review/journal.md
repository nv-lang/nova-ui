# Journal of the preliminary Kanban review: codes of the machines `Review` and `Check`

Host data of the tests, not codes of the language. Form: `Machine | Code | English template | Parameters`.

| Machine | Code | English template | Parameters |
|---|---|---|---|
| Review | `review_started` | the review of the card {card} started, checks: {count} | `card`, `count` |
| Review | `check_approved` | the check {check} approved the card | `check` |
| Review | `check_rejected` | the check {check} did not approve: {code} | `check`, `code` |
| Review | `check_failed` | the check {check} failed by transport: {code} | `check`, `code` |
| Review | `verdict` | the review is over: {verdict}, approved {approved}, rejected {rejected} (counts) | `verdict`, `approved`, `rejected` |
| Check | `check_voted_no` | the inspector {reviewer} voted against | `reviewer` |
| Check | `check_unclear` | the inspector {reviewer} wrote neither yes nor no: {word} | `reviewer`, `word` |
| Check | `check_inspector_failed` | the inspector {reviewer} failed by transport: {code} | `reviewer`, `code` |
