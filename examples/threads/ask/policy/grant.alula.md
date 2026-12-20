# Machine: GrantScope

- machine: GrantScope
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Decision enum Once | Remember | Decline
type Authority enum Granted | Denied | Unknown
type Binding enum Same | Changed
type Expiry enum Active | Expired
type Consent enum Single | Explicit | Missing
type Lifetime enum Bound | Unbounded
type Operation enum Create | Use
type GrantAction enum Block | Reject | AllowOnce | Store | Reuse
```

## Input

| name | type | note |
|---|---|---|
| decision | Decision | — |
| authority | Authority | — |
| binding | Binding | — |
| expiry | Expiry | — |
| consent | Consent | — |
| lifetime | Lifetime | — |
| operation | Operation | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| decision | Decision | input.decision | — |
| authority | Authority | input.authority | — |
| binding | Binding | input.binding | — |
| expiry | Expiry | input.expiry | — |
| consent | Consent | input.consent | — |
| lifetime | Lifetime | input.lifetime | — |
| operation | Operation | input.operation | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| authority != Authority.Granted \|\| binding != Binding.Same \|\| expiry != Expiry.Active |  | EndBlock |
| decision == Decision.Decline && operation == Operation.Create |  | EndReject |
| decision == Decision.Once && operation == Operation.Create && consent == Consent.Single |  | EndAllowOnce |
| decision != Decision.Remember \|\| consent != Consent.Explicit \|\| lifetime != Lifetime.Bound |  | EndBlock |
| operation == Operation.Create |  | EndStore |
| else |  | EndReuse |

### EndBlock — end

### EndReject — end

### EndAllowOnce — end

### EndStore — end

### EndReuse — end

## Output

- Result: GrantAction

| end | when | response |
|---|---|---|
| EndBlock | true | Response(GrantAction.Block) |
| EndReject | true | Response(GrantAction.Reject) |
| EndAllowOnce | true | Response(GrantAction.AllowOnce) |
| EndStore | true | Response(GrantAction.Store) |
| EndReuse | true | Response(GrantAction.Reuse) |
