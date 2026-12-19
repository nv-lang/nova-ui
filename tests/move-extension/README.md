# Experimental Move extension

Faraday (Selectel), Alula 0.34.1 CLI, from the repository root:

```sh
alula --version
alula check tests/move-extension/move.alula.md
alula test tests/move-extension -v
alula test tests/move-expiry
```

The machine is `tests/move-expiry/move.alula.md` plus one row: in
`Waiting` the human party gets an `extend` signal that changes nothing and
stays in `Waiting`. There is no rerun and no new request.

Card `7` is pending, the clock advances 3000 ms, then `extend` arrives.
The scenarios advance the clock past the 5000 ms idle term, past a whole
new 5000 ms term and 100 000 ms further, with a pump after each step.

| Scenario | Restart after `extend` | First signal afterwards | End state | Outcome |
|---|---|---|---|---|
| `human-extend-restart-confirm-first` | yes | `confirm` | `Applied` | `answer:7` |
| `human-extend-restart-expiry-first` | yes | `expiry` | `Expired` | `answer:expired` |
| `human-extend-no-restart-expiry` | no | `expiry` | `Expired` | `answer:expired` |
| `control-no-extend-expiry` | no `extend` at all | `expiry` | `Expired` | `answer:expired` |

In every scenario the appeal is still in `Waiting` after 107 000 ms with
`open: []` and `queue: []`. The control passes the same steps without
`extend`, so the row changes nothing that the CLI test host can observe:
a human wait has no native deadline in the CLI, there is nothing to
extend, and `open` never shows a second expectation.

These tests do not cover an agent request, where the engine does expire
and rerun on its own clock.
