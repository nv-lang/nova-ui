# Journal of the composition flow: codes of the machines `Approver` and `Commit`

Host data of the tests, not codes of the language. Form: `Machine | Code | English template | Parameters`.

| Machine | Code | English template | Parameters |
|---|---|---|---|
| Approver | `operation_received` | the board gave the operation: {operation} | `operation` |
| Approver | `child_conflict` | the child met a conflict of the board, revision {revision}: {operation} | `operation`, `revision` |
| Approver | `human_confirmed` | the human confirmed the operation: {operation} | `operation` |
| Approver | `human_cancelled` | the human cancelled the operation: {operation} | `operation` |
| Approver | `child_failed` | the child did not answer with an outcome, {operation}: {code} | `operation`, `code` |
| Approver | `outcome_foreign` | the outcome of the child answers another operation: {operation} | `operation` |
| Approver | `child_applied` | the child applied the operation, revision {revision}: {operation} | `operation`, `revision` |
| Commit | `written_once` | the executor applied the operation: {operation} | `operation` |
| Commit | `asked_again` | the executor was silent, asked again: {operation} | `operation` |
| Commit | `revision_conflict` | the executor refused the operation, the board is ahead: {operation} | `operation` |
| Commit | `receipt_mismatch` | the receipt does not answer the request, {reason}: {operation} | `reason`, `operation` |
| Commit | `receipt_invalid` | the host refused the receipt of the executor as invalid: {operation} | `operation` |
| Commit | `executor_failed` | the executor failed, the receipt did not arrive: {operation}, {reason} | `operation`, `reason` |
