# Explicit Move expiry

From the repository root, use the Alula 0.34.1 CLI.

```sh
alula --version
alula check tests/move-expiry/move.alula.md
alula test tests/move-expiry -v
```

Both scenarios start with card `7` pending. They advance the test clock
by the 5000 ms idle term and pump the engine. The human appeal remains
in `Waiting` and survives a restart. Then the scenarios deliver the
signals in opposite orders.

| First signal | End state | Outcome | Pending |
|---|---|---|---|
| `expiry` | `Expired` | `answer:expired` | Empty |
| `confirm` | `Applied` | `answer:7` | `7` |

Each scenario restarts again in the end state and verifies that the
other signal leaves the restored result intact. The CLI's `restart`
resumes the engine from a snapshot in its in-memory test store.
