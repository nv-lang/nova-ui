# Machine: SearchChoice

- machine: SearchChoice
- revision: 1
- alula_version: 0.34
- language: en

## Types

```
type Kind enum Result | More | Dismiss
type Permit enum Allowed | Denied | Unknown
type Freshness enum Current | Stale
type Page enum Ready | Loading | End
type Mode enum Whole | Beside
type Selection enum Ignore | Close | Load | Thread | Pane
```

## Input

| name | type | note |
|---|---|---|
| kind | Kind | — |
| permit | Permit | — |
| freshness | Freshness | — |
| page | Page | — |
| mode | Mode | — |

## Data

| name | type | initial | non_decreasing |
|---|---|---|---|
| kind | Kind | input.kind | — |
| permit | Permit | input.permit | — |
| freshness | Freshness | input.freshness | — |
| page | Page | input.page | — |
| mode | Mode | input.mode | — |

## States

- Initial state: Decide

### Decide — fork

| Condition | Actions | To |
|---|---|---|
| freshness == Freshness.Stale |  | EndIgnore |
| kind == Kind.Dismiss |  | EndClose |
| permit != Permit.Allowed |  | EndIgnore |
| kind == Kind.More && page == Page.Ready |  | EndLoad |
| kind == Kind.More |  | EndIgnore |
| mode == Mode.Beside |  | EndPane |
| else |  | EndThread |

### EndIgnore — end

### EndClose — end

### EndLoad — end

### EndPane — end

### EndThread — end

## Output

- Result: Selection

| end | when | response |
|---|---|---|
| EndIgnore | true | Response(Selection.Ignore) |
| EndClose | true | Response(Selection.Close) |
| EndLoad | true | Response(Selection.Load) |
| EndPane | true | Response(Selection.Pane) |
| EndThread | true | Response(Selection.Thread) |
