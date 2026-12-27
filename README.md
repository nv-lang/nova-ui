# NovaUI

The [installation guide](docs/install-ui.md) covers the Nova library and the
private browser package. Build and verify the library kit with
`python -B tests/package_ui.py target/NovaUI-Library-RC.zip` after installing
the [test dependencies](docs/kanban-donors.ru.md). The kit is independent
of the standalone Kanban demo.

[Канон задач](docs/tasks/README.md) · [Единая модель данных](docs/tasks/001-model/input/message.md) · [Дочерние задачи](docs/tasks/001-model/input/children.md)

## Declarative components

Use Oracle with D511, D512 and D525–D527. The released 0.1.19 compiler cannot build this tree. See the [candidate build and test instructions](docs/kanban-donors.ru.md).
Components return a single public `View` type. A block collects its results
in order without adding a wrapper. `Text` escapes plain content. The older
`text(attrs(), label)` constructor also supplies a styled span.

```nova
fn Counter(initial int) -> View {
    Tag("section", attrs().component("counter").state("count", initial)) {
        Text(initial.to_str()).bindText("count")
        Button("+").onClick(js! {
            state.count++
        })
    }
}
```

Call `renderInteractive(App())` once. Serve its `html` as the contents of a
dedicated container and its `client` as an external ES module. Keep the two
outputs versioned together. Handler indices are local to one render.
Only supply trusted source to `onClick`. It accepts executable code, never
user data. The handler receives `state`, `data`, `el`, `event`, `root` and `refs`.

```js
import {bindReactive} from 'nova-ui-client/reactive'
import * as signals from '@preact/signals-core'
import handlers from './actions.js'

const app = document.querySelector('#app')
const live = bindReactive(app, handlers, signals)
```

Resolve imports with a bundler or an import map. Signals Core is supplied
by the application. This optional entry point supports strings, booleans,
safe integers and synchronous event handlers. Each component has its own
state. Call `bindReactive` again after changing the DOM to refresh bindings
and dispose removed instances. A new key or root element resets the state.
Use `render` for static views. See the [two-counter test](tests/kanban-reactivity/counter.nv).

## Typed record fields

```nova
type Task {
    #ui(label: "Title", maxLength: 160)
    title str
    #serde(rename: "isDone")
    done bool
}
```

Import `Ui`, `Fields`, `FieldSettings`, `FieldAttributes`, `textField` and `flagField` from `ui`.
Construct `ro fields Fields[Task] = Fields {}` and pass `textField(fields.title)` or
`flagField(fields.done)` to bindings. The compiler checks the field type. The wire key
of `done` is `isDone`. Skipped and inaccessible fields are excluded.
`FieldSettings[Task]` supplies Ui defaults. `FieldAttributes[Task]` preserves absence.
See the [working board](examples/kanban/reactive/board.nv) and the
[JS record codec](client/model.mjs).

## Typed signals

```nova
fn Editor() -> View {
    mut editor = component("editor")
    ro title = signal(editor, "New task")
    ro saving = signal(editor, false, name: "saving")
    Tag("section", editor) {
        Text(title)
        Field(title)
        Button("Save", disabled: saving)
        Button("Toggle").onClick(js! {
            state.saving = !state.saving
        })
    }
}
```

Use `attrs()` for local state. The first `signal` or `rows` declaration adds
a local component boundary. `Mount` and `ForEach` also mark their single
root element automatically, preserving an explicit name. A static
`Article { Text("Hello") }` renders just `<article>Hello</article>`.
Use `component("editor")` when attaching a named controller. The internal
name `@local` is reserved and never resolves a controller.

Declare each signal on the attributes of its nearest component root before
building the block. The initial value selects TextSignal, BoolSignal or
IntSignal. Separate declarations get separate keys even for identical values.
Supply a unique lowercase name for JS access. Unnamed keys follow declaration
order. Keep that order stable across refreshes or change the component key.
Keep handles in their own scope. The compiler checks types, not ownership.

`Text` reads a string or integer. `Field` binds a single-line string in both
directions through bindField. `Button` accepts a boolean disabled signal.
`Visible(flag) { ... }` sets hidden on one element and keeps it mounted.
Signal values travel in HTML attributes and are visible to the browser.
See the [two-editor test](tests/kanban-reactivity/editor.nv).

## Conditional components and keyed lists

```nova
type Task { title ItemField }

fn taskFields() -> Task => { title: itemField("title") }

fn Board() -> View {
    mut board = attrs()
    ro editing = signal(board, false, name: "editing")
    ro tasks = collection(board, "tasks", taskFields())
    Tag("main", board) {
        Button("Toggle").onClick(js! {
            state.editing = !state.editing
        })
        Mount(editing) { Editor() }
        Button("Load").onClick(js! {
            state.tasks = [{key: "a", title: "First"}, {key: "b", title: "Second"}]
        })
        ForEach(tasks) { |task| Card(task) }
    }
}

fn Card(task Task) -> View {
    Article {
        Text(task.title)
    }
}
```

The parameterized block after `ForEach(tasks)` requires the experimental
Oracle D43 extension. With the same NovaUI API you can also write
`tasks.each { |task| Card(task) }` or `ForEach(tasks, |task| Card(task))`.

Use ordinary Nova `if` and `for` for server-side control flow. Use
`Visible(flag) { Editor() }` to hide an element while retaining its state.
`Mount(flag) { Editor() }` removes the component and its subscriptions on
false and creates a fresh instance on true. Its initial HTML contains
either the live component or an inert template. The browser clones markup
without calling Nova again. Hidden and unmounted content is still shipped
to the client. Keep access control on the server.

Mount and keyed lists require one component root per block. A row has
its own signals, refs and handlers. The list starts empty. Replace the
whole array to update it. Rows are frozen copies of plain records with
string, boolean or safe integer fields, declared child lists and a unique
nonempty string key. The default key field is `key`. Reordering reuses components by key. Removing a key disposes its
instance. Nova calls the block once to build a template. Its parameter
contains field descriptors, so Nova checks `task.title` against `Task`.
The browser reads the property named by `itemField("title")` on each
record. A missing property renders as empty text. Handlers can read the
current record as `item`. For dynamic field names use `rows(board, "tasks")`
with `ForEach(tasks) { Card() }` and `ItemText("title")` inside the card.
To use a different key, pass the field descriptor from the same template.
For example, define `id: itemField("id")`, `completed: itemField("completed")`
and `steps: itemRows("steps", stepFields())` in `taskFields()`.

```nova
ro fields = taskFields()
ro tasks = collection(board, "tasks", fields)
ForEach(tasks, fields.id) { |task|
    Article {
        Text(task.title)
        Visible(task.completed) { Text("Done") }
        ForEach(task.steps) { |step|
            Tag("section", attrs()) { Text(step.title) }
        }
    }
}
```

Each parent owns a separate list of steps. Reusing a step key under another
parent creates a separate component. An absent list is empty. An absent
visibility flag hides its content, and a present flag must be boolean.
The browser validates all levels before replacing the signal. Use one
component root per row and keep its field bindings in that component.
See the [complete example](tests/kanban-reactivity/list.nv).

## Component inputs and events

```nova
fn Editor(id int) -> View {
    mut editor = component("editor").data("id", id)
    ro title = signal(editor, "", name: "title")
    ro form = Tag("form", editor) {
        Field(title).onInput(js! {
            console.log(data.id, state.title)
        })
        Button("Save")
    }
    form.onSubmit(js! {
        event.preventDefault()
        console.log("Submit", data.id, state.title)
    })
}
```

`component(name)` creates fresh attributes. Use `.data(name, value)` on
these attributes for public strings, booleans and safe integers. Use
lowercase names. A handler sees a frozen snapshot in `data`. Attributes
on the event element override inputs of the same name on its component
root. Rebind after changing attributes. Keep secrets out of HTML.

Chain one handler per event per element. The available methods are
`onClick`, `onInput`, `onChange`, `onKeyDown` and `onSubmit`.
For text and search fields, `onInput` runs after the bound signal is
updated and IME composition finishes. The final event can be
`compositionend`. Other input controls receive the native input event.
Use `event.preventDefault()` explicitly for a client-handled submit.
The renderer reserves `data-on-*` for handler indices.
See the [complete form example](tests/kanban-reactivity/events.nv).

### Typed form controls

Use [FormFields and AutoField](examples/kanban/reactive/form.nv) to render
explicitly annotated fields. Hidden and skipped fields are excluded. The
client adapter `bindForm` in `nova-ui-client/form` sends changed values under
their serialized names. Always check permissions and revisions on the server.

An ordinary `Form` follows the order of its children. Inside `OrderedFields`,
wrap each component in `Field(control, view)`. Lower `#ui(order: ...)` values
come first, with zero as the default. Ties keep insertion order. Ordering
happens before HTML rendering, so keyboard navigation follows the same order.
The [custom estimate example](examples/kanban/reactive/form_ordered.nv)
uses the experimental D531 compiler to enumerate controls automatically.
Without D531, list the same rows explicitly.

For `str`, `bool` and `int`, the adapter reads text, a checkbox and a decimal
integer respectively. Integer input accepts an optional minus and ASCII
digits. It rejects fractions, exponents, empty input and values outside
JavaScript's safe integer range. Keep identifiers requiring more precision
as strings.

The [record example](examples/kanban/reactive/form_record.nv) also covers
three choices made by the application. This example requires both D531 and D532
from the Nova 0.1.20 candidate.

- `ChoiceField` takes a list of typed variants and a function mapping each
  variant to its wire value and caption. The example uses `Status.variants`
  and a `#menu` attribute on each declaration. In `for v in Status.variants`,
  `v` describes one declaration at compile time. For a unit variant such as
  `Done`, `items.push(v.value)` adds the same `Status` as `items.push(Done)`.
  Add a unit variant with its
  caption and wire value to extend the menu in declaration order. Hidden
  variants are omitted. A variant with data needs an explicit constructor
  and cannot be selected through `v.value`. The client
  accepts only the wire values present at binding time. Validate them on the
  server too.
  With no choices, the select is disabled and the form displays
  “Нет доступных вариантов”. Binding preserves the original value and blocks
  the entire submission, even when another field changes. Render and bind
  a fresh form when choices become available. Removing the options from
  a populated select is rejected.
- `OptionalField` maps an empty `Option[int]` input to JSON `null`. An explicit
  zero stays numeric. Supply the initial key even when its value is null.
- `RecordField` groups nested controls under a legend. The adapter sends a
  partial nested object, e.g. `{"delivery":{"city_name":"Kazan"}}`. Apply
  changed leaves on the server to preserve unchanged siblings. Here null
  means clearing a value. A missing key means no change.

Use source paths such as `{path: ['address', 'city'], message: 'Unknown city'}`
for local and server errors. A dot inside a serialized name is literal.
This is the contract of `bindForm`, independent of native browser form encoding.

## Named actions and Alula.js

For machine events the view can contain only action names. No executable
source needs to cross the HTML boundary.

```nova
Button("Start", action: "Start")
Button("Confirm", action: "confirm")
Button("Cancel", action: "cancel")
```

```js
import {cardController} from './move.mjs'

const card = cardController(taskTree, moveTree)
bindReactive(app, handlers, signals, {card})
```

The optional fourth argument maps component names to synchronous factories.
Each factory receives `{key, data, root, onCleanup}` once per instance and
returns `{actions, snapshot}`. Actions receive `{el, event, data}`.
The client validates the snapshot's signal names and primitive types before
publishing it in one Signals batch on mount and after each named action.
Use plain objects for snapshots. Keep the same factory and inputs on refresh.
Change the component key to start a new session. Names matching `click-N`
are reserved for inline source handlers.

The [Kanban controller](tests/kanban-reactivity/move.mjs) validates both
Alula contracts, shares one Task decision and creates a Move session per
card. The [Nova view](tests/kanban-reactivity/move.nv) contains no JS.
## Typed source blocks (D526, candidate compiler)

This branch requires the matching Oracle compiler and standard library.
The 0.1.19 string form of `js!` cannot supply a typed handler.
Use `.source()` when an API explicitly needs the original text.

```nova
Column {
    Style(css! {
        h1 { color: navy }
    })
    Html(html! {
        <h1>Kanban</h1>
    })
    Button("Add").onClick(js! {
        state.count++
    })
}
```

`Html` inserts trusted HtmlCode verbatim. `Style` wraps trusted CssCode in an
inline style element. Provide a matching CSP hash if required. Neither
literal validates or sanitizes the contents. Use `Text` for dynamic text.
Handlers take JsCode and run only in the external module. Their return
values do not publish state. See the [browser example](tests/kanban-reactivity/blocks.nv).

## HTML and custom elements

```nova
ro card = tag("user-card", attrs().attr("data-id", "42"), [
    text(attrs(), "Anna"),
    tag("br", attrs(), []),
])
```

`tag(str, Attributes, []View)` preserves child order and has no implicit CSS
class. Use `Tag(name, attrs()) { ... }` for a block. Use trusted names
matching `[a-z][a-z0-9_-]*`. Void elements such as br and input have no end
tag. Invalid names, void elements with children, and unsupported contexts
such as script, style, textarea, title, svg and math render as div with the
same attributes and children. Use the dedicated textarea component for text.
The tag constructor does not sanitize untrusted HTML or check nesting rules.

## Extra HTML attributes

```nova
ro m = attrs().id("save").attr("aria-label", "Save changes").attr("data-kind", "primary")
ro html = render(button(m, "Save"))
```

Use `attrs()` to create an `Attributes` record. Its only field,
`values IndexMap[str, str]`, stores both built-in and extra attributes.
Use setters such as `.title("Hint")` and `.disabled(true)` instead of
assigning fields. Replacing a value keeps its position. Rendering escapes
values and emits built-in attributes in a fixed order followed by extra
attributes in insertion order.

Use trusted attribute names matching `[a-z][a-z0-9_-]*`. The renderer skips
invalid names, names beginning with `on`, and the managed names `class`,
`id`, `title`, `disabled`, `data-key`, `data-nova`, `data-ref` and `data-action`.
Use the dedicated setters for those. Use `field(attrs().attr("value", "Ada"))`
or `search(attrs())` for single-line inputs. Both control `type`,
`autocomplete` and `spellcheck`. Pass multiline text as the second argument
to `textarea(attrs(), "Hello")`. Its `rows` is fixed and it ignores the
`value` attribute. All three read `aria-label` and `placeholder` from the map.
Create separate `attrs()` records for independent controls.

Attribute escaping does not validate URLs or CSS. Use `disabled(false)`
to omit the boolean attribute.

## Examples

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
