# NovaUI Kanban

A native Nova process renders eight tasks with ui and validates moves using
nova-alula. The browser loads the same compiled machine with alula-js.
Drag a card or activate it with a click or Enter to choose a destination.
Search is local. Cards are sorted by stable numeric ID within each column.

## Build on Linux

Use Nova Oracle (tested with 0.1.18), Clang, the matching Nova environment
and the Alula CLI and source tree (tested with 0.34.2). Set absolute paths.
The default alula-js checkout is a sibling of nova-ui (tested at 6ffe4c5).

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
Alula. This example uses explicit child arrays and an ES module. It requires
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
