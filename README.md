# NovaUI

The [Canopus preview](examples/threads/PREVIEW.md) combines an existing
sidebar and a streaming conversation in one view. It uses the
[portable browser package](client/README.md), Alula.js decision tables and
restartable sessions. The test host runs on synthetic data and supports a
read-only projection. Try the isolated [workspace](examples/threads/workspace/README.md),
[right panel](examples/threads/rail/README.md) and [task draft](examples/threads/task/README.md)
examples to exercise stale replies, confirmation, persistence and recovery.

NovaUI is a Nova package for server-rendered interactive screens. The
[daemon list](examples/daemons/README.md) shows how to hydrate existing rows
with [keyedList](client/keyed-list.js), preserve keyboard focus and discard
stale snapshots. [Disclosure](examples/daemons/policy/README.md) runs a
decision table in Alula.js. The read-only preview uses fixture data.

The [Kanban quorum example](examples/kanban/quorum/README.md) connects a
[reusable voting panel](client/vote-panel.js) to a single-writer host.
Run `node examples/kanban/verify_quorum.mjs /path/to/alula-js` to check HTTP
retries, conflicts and recovery. Demo roles have no authentication.
Use alula-js for local decisions and nova-alula for server decisions.
Keep browser effects outside the interpreter. Plan 300 is optional for the MVP.

[Run the eight-card Kanban demo and browser checks](examples/kanban/README.md).
