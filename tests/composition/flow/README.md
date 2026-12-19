# Composition flow

A working pair on Alula 0.34.1 with a real nested call through the party
of the kind `machine`: the parent [Approver](approver.alula.md) receives
an operation, waits for the human, and starts the child
[commit](commit.alula.md) only on `confirm`; the child asks the executor,
checks the typed `Receipt` (ID and status, as in
`tests/concurrent-commit/machine`) and returns the result to the parent.

The pair is two Alula files and tests of the CLI. Nothing imitates the
machine in JS: the caller is the CLI itself (`src/machine_run/nested.nv`
of 0.34.1).

## Roles

| Role | File | Input | Result |
|---|---|---|---|
| Parent | `approver.alula.md`, machine `Approver` | `operation` (`str`): the ID of the operation, the field of the event `start` | `APPROVED` → `answer:approved:<ID>`; `CONFLICT` → `answer:conflict:<ID>:<board revision>`; `CANCELLED` → `refusal:Cancelled`; `CHILD_FAILED` → `refusal:NoResult` |
| Child | `commit.alula.md`, machine `commit` (the name the party of the parent calls) | the input of the call: `operation` (`str`) | `Outcome { operation, status: "approved" \| "conflict", revision }`; a refusal on `Mismatch`, `InvalidReceipt`, `ExecutorFailed` |
| Human | the party `human` of the parent, `human(result GateOutcome)`, signals `confirm`, `cancel` | a signal of the host | — |
| Executor | the party `executor` of the child, `agent(result Receipt)` | request `operation`, `expected_revision`; idle term 5000 | JSON `{"operation": str, "status": "approved" \| "conflict", "revision": int>=0}` |
| Host | `registry.md`, `journal.md` | feeds `start`, the signals of the human and the answers of the executor | reads the result of the parent |

## What goes on

1. `start` with `{"operation": "T-1"}`: the parent is in `WAITING` at the
   party `human`, nothing is sent.
2. `cancel`: the parent ends in `CANCELLED`, `refusal:Cancelled`. No
   request was sent (`sent: []`), so there is no child to observe.
3. `confirm`: the parent goes to `CALLING` and sends the request
   `commit-1`; the child starts in `WRITING` with its input
   `{operation: "T-1"}` and sends `executor-1`.
4. The receipt of the executor is read by the type `Receipt`, its fields
   are copied into the data of the child, the fork `CHECK` compares the
   operation and the revision (`got_revision == revision + 1`), then the
   status: `APPLIED` (`revision += 1`) or `CONFLICT`. A receipt of
   another operation or revision is `MISMATCH`: a refusal, no data changed.
5. The end of the child becomes `response(outcome)` or `failure(reason)`
   of the parent. The fork `VERDICT` reads the outcome from the data.

| Receipt of `executor-1` | Child | Parent |
|---|---|---|
| this operation, `approved`, revision 1 | `APPLIED`, `Outcome{approved, 1}` | `answer:approved:T-1` |
| this operation, `conflict`, revision 1 | `CONFLICT`, `Outcome{conflict, 1}`; the local `revision` stays 0, the outcome carries `got_revision` | `answer:conflict:T-1:1` |
| another operation (`T-2`) | `MISMATCH`, `refusal:NoResult` | `CHILD_FAILED`, `refusal:NoResult` |

Success and conflict are two different answers of the parent; the conflict
carries the revision of the board from the receipt.

## Commands

From the repository root, with an Alula 0.34.1 CLI (`alula 0.34.1 (Алула
0.34)`):

```sh
alula check tests/composition/flow/commit.alula.md
alula check tests/composition/flow/approver.alula.md
alula test tests/composition/flow -v
```

A machine that calls machines is run by the CLI from a folder only
(`alula run` refuses it: "they are found in a folder, use `alula test
<folder>`"); the tests of the child alone run with `alula run`:

```sh
alula run tests/composition/flow/commit.alula.md tests/composition/flow/commit-approved.alula.test.json
```

The compiled trees for a host that runs the pair natively, without
writing into the repository:

```sh
sh tests/composition/flow/compile.sh <path to alula> <out folder>
```

`<out>` gets `commit.alula.json`, `approver.alula.json`, `registry.md`,
`journal.md` and the tests. The script copies the host data first (the
check of a compiled tree reads the journal codes from the journal beside
the file or from `--journal`), compiles with `--force`, so a second run on
the same `<out>` is fine, checks both trees with `--registry` and
`--journal` (no `--no-check`), and runs the tests of `<out>` on the
compiled trees.

From a clean copy of the repository, with a CLI outside of it:

```sh
git archive HEAD tests/composition/flow | tar -x -C <empty folder>
cd <empty folder>
sh tests/composition/flow/compile.sh <path to alula> <out folder>
alula test tests/composition/flow -v
```

## Tests

Checked on the Alula 0.34.1 CLI, Faraday (Selectel): `7 of 7 tests
passed` on five consecutive runs from the folder and on two consecutive
runs of `compile.sh` on the same `<out>`. The clock is the clock of the
test host.

| Test | Machine | Steps | End | Outcome |
|---|---|---|---|---|
| `approver-approved` | `Approver` | `start`, `confirm`, an approved receipt on `commit-1`, `pump`, `restart` | `APPROVED` | `answer:approved:T-1` |
| `approver-conflict` | `Approver` | the same with a conflict receipt | `CONFLICT` | `answer:conflict:T-1:1` |
| `approver-cancel` | `Approver` | `start`, `cancel`, `restart` | `CANCELLED` | `refusal:Cancelled` |
| `approver-foreign-operation` | `Approver` | `start`, `confirm`, a receipt of `T-2` on `commit-1`, `pump`, `restart` | `CHILD_FAILED` | `refusal:NoResult` |
| `commit-approved` | `commit` | `start`, an approved receipt | `APPLIED` | the outcome `Outcome` |
| `commit-conflict` | `commit` | `start`, a conflict receipt | `CONFLICT` | the outcome `Outcome` |
| `commit-foreign-operation` | `commit` | `start`, a receipt of `T-2` | `MISMATCH` | `refusal:NoResult` |

The tests of the parent observe the child by `also` under the ID of the
request (`commit-1`: the state, `sent`, `open`, the data) and, from
inside the child, the parent by `"parent"`. The child is started with
`{operation: "T-1"}`, the request of the call; the counter `writer_attempt`
is 1. In `approver-cancel` there is no `also`: the child does not exist.

## Limitations of 0.34.1

- The binding of a row does not reach a fork: the receipt and the outcome
  are copied into the data on acceptance, and the forks read the data (the
  same as `tests/concurrent-commit`).
- The name of the child machine in the registry is the value of `machine:`
  of the file: it is `commit`, in lower case, and the party of the parent
  says `machine commit`. The file keeps its name `commit.alula.md`.
- The kind `human` has one fixed result type, `GateOutcome`; the parent
  declares `human(result GateOutcome)` and uses only its signals.
- The report of a test shows the code of a refusal, not its text:
  `refusal:Cancelled`, `refusal:NoResult`. The text (`cancelled:T-1`,
  `child failed: T-1`) is not checked by a test; the code of the refusal
  of the child is in the journal of the parent (`child_failed`,
  `code: no_result`).
- A line of the journal of the first transition (`operation_received`)
  is not in the journal of the test after `start`; the same code after a
  transition inside the run is seen (`human_confirmed`). The datum
  `operation_id` is checked instead.
- The outcome of a record is printed with the fields sorted by name
  (`operation`, `revision`, `status`); an optional datum is printed as
  `{"$some": …}` in the data and `null` when empty.
- `expected_revision` is read from `revision` of the child (0) and is not
  checked by a test: the CLI does not show the body of the request.
- A receipt off the type (`event_malformed`) and the `Timeout` retry of the
  child are not tested in this folder; they are the same machine as in
  `tests/concurrent-commit/machine`.
