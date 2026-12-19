# Move executor

Faraday (Selectel), Alula 0.34.1 CLI, from the repository root:

```sh
alula --version
alula check tests/move-executor/move.alula.md
alula test tests/move-executor -v
```

Result on 0.34.1: `ok`, `4 of 4 tests passed`.

The machine is the pattern of `tests/move-expiry/move.alula.md` (a card is
dropped, a human confirms) followed by the bounded retry of the example
`Retry`: the agent state `Working` with an idle term of 5000 ms and the fork
`RetryDecision`. The expiry of the human wait is left to the host: `Waiting`
has no idle term, the host delivers the signal `expiry`.

Card `7` is dropped, the clock advances 5000 ms and is pumped: nothing is
sent. Only `confirm` opens the agent request `agent-1`. A native timeout adds
`retries += 1` and goes to the fork: one rerun (`agent-2`) or `Exhausted`.

| Test | Path | End state | Outcome |
|---|---|---|---|
| `confirm-then-answer` | `confirm` → `agent-1` answers | `Applied` | `answer:moved:7` |
| `timeout-on-boundary-late-answer-ignored` | 4999 ms: still `agent-1`; 1 ms more: `agent-2`; the answer of `agent-1` is ignored; `agent-2` answers | `Applied` | `answer:moved:7` |
| `timeout-twice-exhausted` | two timeouts, then a late answer of `agent-2` | `Exhausted` | `refusal:NoResult` |
| `host-expiry-before-confirm` | an answer of `agent-1` is ignored in `Waiting`, the host sends `expiry` | `Expired` | `refusal:StoppedByHuman` |

Checked request IDs: before `confirm` `sent: []` and `open: []`; after it
`sent: ["agent-1"]`, `open: ["agent-1"]`; on the boundary 4999 ms `open:
["agent-1"]`, at 5000 ms `sent: ["agent-1", "agent-2"]`, `open: ["agent-2"]`;
the late answer of `agent-1` leaves `open: ["agent-2"]` and `reply` unset.

Both outcomes differ by state and outcome: `Applied` with `answer:moved:7`
against `Exhausted` with `refusal:NoResult` (the human expiry gives `Expired`
with `refusal:StoppedByHuman`).

Limits of the CLI test host: it checks the request IDs and the open set, but
not the content of the request, so the field `card = require(pending)` is
checked by `alula check` only. The timer of the agent is driven by `advance`
and `pump`; no real clock is used.
