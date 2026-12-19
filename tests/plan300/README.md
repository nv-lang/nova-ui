# Plan 300 integration probes

These tests build a small native application against the real ui package.
They do not enable experimental syntax in the normal library. Run with a
Linux Nova toolchain on PATH, Clang and a new absolute scratch path per run.

```sh
python3 tests/plan300/verify.py "$SCRATCH/control"
python3 tests/plan300/browser.py "$SCRATCH/control/result.html"
python3 tests/plan300/verify.py "$SCRATCH/full" 511 512 513
python3 tests/plan300/browser.py "$SCRATCH/full/result.html"
```

For the original component names, build with the module-resolution fix
and all three language features. The exact component is in
[app.nv.in](app.nv.in).

```sh
python3 tests/plan300/verify.py "$SCRATCH/named" 511 512 513 names
python3 tests/plan300/browser.py "$SCRATCH/named/result.html"
```

The control uses explicit push calls, parenthesized slots and an external
script. Select a subset of the three numbers to isolate a compiler change.

* 511 enables #from_items, a loop and conditional inside nested slots.
* 512 drops parentheses at the Column and Row call sites.
* 513 embeds the handler as a raw JS literal. Exact output includes the
  indentation, template literal and final newline.
* names also removes the Make prefix. This is a separate regression probe
  for name collisions with imported ui.View variants.

The local View wrapper holds zero or more existing ui.View nodes. Its push
appends the nodes in order. This models a fragment without changing the
public ui enum or adding a wrapper element to the DOM.

The compiler must check and build, the native program must match the
expected bytes and the resulting page must respond to Enter in Chromium.
Use a Python environment with Playwright and Chromium for browser.py.
The names probe and the three new language forms are expected to fail
on unmodified Oracle 0.1.19. A failed probe exits nonzero and keeps the
generated package and build.log under examples/kanban_min in its stage.

For D513 also run the entire Kanban client through the same compiler.

```sh
python3 tests/plan300/kanban_js.py "$SCRATCH/kanban-text"
```

Both LF and CRLF source files must compile and print identical JavaScript
bytes including the literal indentation. The test uses a 20 second check
timeout to catch a stalled scanner. It leaves both output modules in the
stage for inspection.

## Captures in the board slot

Run `python3 tests/plan300/verify.py "$SCRATCH/captures" captures` with the
D511, D512 and D43 capture changes. The fixture renders two snapshots with
a loop inside a trailing slot. The counts must be 3/3/2 and 0/0/8, with
each task ID in its expected column. This is a native regression test
and does not use the single-button browser test.
