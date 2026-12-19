# Journal of the concurrent commit: codes of the machine `Concurrent`

Host data of the tests, not codes of the language. Form: `Machine | Code | English template | Parameters`.

| Machine | Code | English template | Parameters |
|---|---|---|---|
| Concurrent | `written_once` | the executor applied the operation: {operation} | `operation` |
| Concurrent | `asked_again` | the executor was silent, asked again: {operation} | `operation` |
| Concurrent | `revision_conflict` | the executor refused the operation, the board is ahead: {operation} | `operation` |
| Concurrent | `receipt_mismatch` | the receipt does not answer the request, {reason}: {operation} | `reason`, `operation` |
| Concurrent | `receipt_invalid` | the host refused the receipt of the executor as invalid: {operation} | `operation` |
| Concurrent | `executor_failed` | the executor failed, the receipt did not arrive: {operation}, {reason} | `operation`, `reason` |
