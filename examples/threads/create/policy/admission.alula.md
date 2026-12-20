# Machine: FirstAdmission

- machine: FirstAdmission
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Eligibility enum Current | Stale | Denied
type Registry enum Loading | Known | Unavailable
type Checkout enum Working | Ready
type Daemon enum Available | Incompatible | Unavailable
type Source enum Present | Connect | Missing
type Selection enum Ready | Blocked
type Admission enum
  | Stop
  | Load
  | Wait
  | Incompatible
  | Unavailable
  | Connect
  | Missing
  | Blocked
  | Reserve
```

## Input

| name | type | note |
|---|---|---|
| eligibility | Eligibility | — |
| registry | Registry | — |
| checkout | Checkout | — |
| daemon | Daemon | — |
| source | Source | — |
| selection | Selection | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| eligibility | Eligibility | input.eligibility | — |
| registry | Registry | input.registry | — |
| checkout | Checkout | input.checkout | — |
| daemon | Daemon | input.daemon | — |
| source | Source | input.source | — |
| selection | Selection | input.selection | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| eligibility != Eligibility.Current |  | EndStop |
| registry == Registry.Loading |  | EndLoad |
| registry != Registry.Known |  | EndStop |
| checkout == Checkout.Working |  | EndWait |
| daemon == Daemon.Incompatible |  | EndIncompatible |
| daemon == Daemon.Unavailable |  | EndUnavailable |
| source == Source.Connect |  | EndConnect |
| source == Source.Missing |  | EndMissing |
| selection != Selection.Ready |  | EndBlocked |
| else |  | EndReserve |

### EndStop — end

### EndLoad — end

### EndWait — end

### EndIncompatible — end

### EndUnavailable — end

### EndConnect — end

### EndMissing — end

### EndBlocked — end

### EndReserve — end

## Output

- Result: Admission

| end | when | response |
|---|---|---|
| EndStop | true | Response(Admission.Stop) |
| EndLoad | true | Response(Admission.Load) |
| EndWait | true | Response(Admission.Wait) |
| EndIncompatible | true | Response(Admission.Incompatible) |
| EndUnavailable | true | Response(Admission.Unavailable) |
| EndConnect | true | Response(Admission.Connect) |
| EndMissing | true | Response(Admission.Missing) |
| EndBlocked | true | Response(Admission.Blocked) |
| EndReserve | true | Response(Admission.Reserve) |
