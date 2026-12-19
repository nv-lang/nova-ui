# NovaUI Kanban

A native Nova process renders eight tasks with ui and validates moves using
nova-alula. The browser loads the same compiled machine with alula-js.
Drag a card or activate it with a click or Enter to choose a destination.
Search is local. Cards are sorted by stable numeric ID within each column.

## Build on Linux

Use Nova Oracle (tested with 0.1.18), Clang, the matching Nova environment
and the Alula CLI and source tree (review scenario tested with 0.34.1). Set absolute paths.
The default alula-js checkout is a sibling of nova-ui (tested at 6936ff3).

```sh
export ALULA=/path/to/alula
export ALULA_SRC=/path/to/nova-alula
export LAB=/path/to/alula-cluster-lab
export ALULA_JS=/path/to/alula-js
export STAGE=/absolute/scratch/path/to/a-new-directory
bash build.sh
(cd "$STAGE" && ./board)
```

Open http://127.0.0.1:18972/ in two browser windows. The build copies the
Alula package and host documents to STAGE, aliases ui as alula.ui in that
copy, compiles task.alula.md and checks exact JSON equality with the fixture.
The source checkouts remain unchanged. Keep the working directory on restart.
A new stage starts a new board. Never share a stage between writers.

## Optional move confirmation

Use alula-js with both the Move fixtures and src/session.mjs. The build
recompiles the third machine, compares its bytes with the reference and
runs its native Alula scenario. Toggle “Подтверждать перенос” to review
a drag or a dialog choice. Cancel, Escape or the close button returns
the machine to Ready. The browser also cancels a pending choice when
a newer board revision arrives. Approval is local to this tab. Nova
still checks the actual write against Task and the current revision.

For the browser test use a separate fresh stage and the same BOARD_PORT
in both shells. The test commits two moves. Run verify.py and race.py
on their own fresh boards.

```sh
BOARD_PORT=18976 python verify_review.py
```

## Two decision tables

Task decides the destination of a card. BoardInteraction decides whether
the browser may begin, cancel or submit a move, open a dialog, poll or
filter. It also selects the response to a server reply or loss of contact.
The host retains the current phase, performs I/O and controls DOM nodes.
See the [capability table](../../docs/alula-capabilities.ru.md) and
[interaction source](interaction.alula.md). The tables require enum inequality and disjunction. The two
tables were tested together with Alula 0.34.1.

Set BOARD_PORT in both shells before building to select an isolated port.
With the build variables still set, use a writable scratch directory and
the same STAGE as the running test server. Run from examples/kanban.

```sh
TMPDIR=/absolute/scratch/path node verify_interaction.mjs "$STAGE"
BOARD_PORT=18975 python verify_policy.py
```

The first test compares all 33 UI decisions against both Node and the
native CLI. The second uses Playwright, intercepts writes in the browser,
simulates a failed write and changes one downloaded rule without changing
the client module. Set BOARD_PORT to the test server port for that test.

## Experimental board with D511, D512 and D513

Use an Oracle build with all three features on PATH and the same Alula
inputs as above. This build uses a separate loopback port (18974).
It does not read or modify the board on 18972.

```sh
export STAGE=/absolute/scratch/path/to/another-new-directory
NOVA_PLAN300=1 bash build.sh
(cd "$STAGE" && ./board)
```

The optional stage replaces only the rendering function and the client
module loader in the staged source. See [the Nova implementation](plan300.nv.in).
A Children value collects Views with push. App passes a trailing block to
Board. LaneContent applies a loop and a conditional to the current snapshot.
Using a named function here also keeps loop variables out of a nested closure.

The source of app.mjs is embedded at build time in a js! literal. Each line
gets four leading spaces, which are part of the literal value. The server
still serves the ES module at /app.mjs. The experimental stage needs no
external app.mjs at runtime. Do not use this indentation transformation
on arbitrary scripts containing whitespace-sensitive multiline strings.

From a second shell, with a fresh, isolated stage:

```sh
python verify.py --plan300
# Restart the same executable in the same stage.
python verify.py --plan300 --restarted
# On a separate fresh stage with revision zero, run the three-client test.
python race.py --plan300
```

The two-page test checks the original server HTML and the JavaScript bytes
before moving any cards. The three-client test expects one winner and two
conflicts. Both tests change data. Never point them at a shared demo.

## Browser regression

Install Playwright for Python and its Chromium browser. Use a fresh, isolated
board without other clients. The first run changes two cards. Stop the server
and restart it in the same stage before the second command.

```sh
python verify.py
# Restart ./board in STAGE
python verify.py --restarted
```

The browser computes drag targets locally. A drop sends one POST with the
board revision, card ID and event. Nova runs the transition again and
atomically replaces board.state before acknowledging it. A stale revision
or denied move returns 409 with the current snapshot. A write failure
returns 503 with the previous state. A lost reply reverts the optimistic
move until polling confirms the actual state. Idle clients poll every 1.2 s.
The client moves existing keyed nodes and preserves the search field.

## Scope

Local demo only. The loopback HTTP/1.1 listener serves one request at a time,
has no authentication or read deadline, and is unsuitable for public hosting.
One revision covers the entire board. Titles and event names are fixed.
Only phases and revision persist. The browser runs the Kanban subset of
Alula. The default build uses explicit child arrays and an ES module. It requires
none of the proposed plan 300 language extensions.

## Three simultaneous clients

Use an isolated, freshly built stage without board.state. The race test
uses loopback port 18973 so the interactive board on 18972 can stay open.
Run from the nova-ui repository with the Linux build environment loaded.

```sh
(
    cd "$STAGE"
    sed -i 's/18972/18973/g' src/board.nv
    nova build --toolchain clang src/board.nv -o race
    ./race
)
# From another shell in the repository:
python examples/kanban/race.py
```

The test holds three independent browser requests until all three have
read revision zero. It expects one accepted command, two conflicts, a
single revision increment and identical card locations on all clients.
The winning command may differ across runs.
