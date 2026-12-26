# NovaUI browser components

Build a private local archive with `npm pack` in this directory. Install it in
the consumer or serve the files together as native ES modules. Import
`nova-ui-client` in a package-aware application or use the relative
`./index.js` browser entry. No script runs at import time beyond defining the API.

## Record validation

Import `model` and `setFieldLabel` from `nova-ui-client/model` or serve
`model.mjs` directly. The package includes TypeScript declarations.

```js
import {model} from 'nova-ui-client/model'

const edit = model({
  title: {wire: 'task_title', nonblank: true, maxLength: 160},
  note: {nullable: true}
}).partial()
const result = edit.parse('{"note":null}', {title: 'Plan', note: 'Old'})
if (!result.issues) console.log(edit.encode(result.value))
```

Use a previously validated record as the second argument. Omission preserves
the field, while null explicitly clears a nullable field. Use parse on raw JSON
to detect repeated keys. Use decode for an already parsed object.

## Components

| Feature | Alula machine role | Host role |
|---|---|---|
| bind, keyedList, tree | Optional decision on a user event | Render SSR markup, supply stable keys and snapshots, release handlers |
| mergeRowPage | A decision table can admit a page before merging | Supply a trusted collection and revisions, save the next snapshot with its cursor |
| nativeRows, nativeForest, keepViewport | None | Retain host HTML and focus across list updates |
| choiceForm | Decide progression, submission and the outcome of an attempt | Supply counts, labels and access scope, bind controls and serialize answers |
| bindComposer, fitTextarea | Decide the action for the current editor facts | Bind the existing controls and execute one command |
| bindAttachments, attachmentPreviews | None | Validate files and manage draft and preview lifetimes |
| trackDrafts | Decide whether to clear each acknowledged part | Track revisions, scopes and ownership of receipts |
| updateTextStream | None | Reuse the same message only within one thread and generation |
| actionOpening | Return a UI verdict from supplied facts | Recheck identity, permissions and revision before writing |
| directive, blocks, messageBlocks | Select local disclosure transitions | Resolve an authorized message and supply trusted component decoders |
| diagram, validateDiagram | None | Supply a versioned acyclic graph and load diagram.css |
| votePanel | Decide a verdict separately | Provide roles and votes, own the callback and authorization |

Load `message-blocks.css` for the disclosure control. Load `diagram.css` for
the graph. Neither CSS file is loaded implicitly. Keep data distinct from
the trusted rendering functions. The browser components have no transport,
session credentials or persistence by default.

## Hydrating an editor

Use the existing textarea and button. The host can supply its own keyboard
policy, file decoder and resize logic. A second bind for the same controls
returns the **original** binding. Pass `replace: true` to change callbacks
or attach a new, unoccupied button to the same textarea. The new handle
inherits the composition in progress. The old button and handle are
detached. An invalid option or a control owned by another pair raises
`TypeError` before either binding changes.

```js
import {bindComposer, bindAttachments, fitTextarea, attachmentPreviews,
        trackDrafts} from 'nova-ui-client'

const book = trackDrafts()
const previews = attachmentPreviews()
const editor = bindComposer(input, {
  button: sendButton, send: submit, resize: fitTextarea,
  edit() { book.edit(currentId) }
})
const attachments = bindAttachments(input, {
  button: pickerButton, drop: card, accept: 'image/png,image/jpeg', add: validateFiles
})
editor.sync()
// At unmount
function dispose() {
  editor.destroy()
  attachments.destroy()
  previews.clear()
  book.destroy()
}
```

Plain Enter invokes `send(text, event)`. Pass `submitKey(event)` for a
different shortcut and `shortcut(event)` for actions like command completion.
Preventing the key event in either callback consumes it. If either callback
destroys or replaces the binding, that key is left alone. Composition, key
code 229 and already consumed key events bypass both. Gate the requested action again
in the host. A disabled button alone does not disable keyboard commands.
The host controls whether a given press means "send" or "enqueue".

File input, clipboard and drag/drop share one `add(files)` callback. Customize
`pasteFiles(data)`, `containsText(data)`, `isFileDrag(data)` and `dropFiles(data)`
to match the application. The picker hint does not validate file contents.
Mixed paste retains the browser's normal text insertion. Preview URLs are
keyed by a unique string ID and Blob identity. `source({id,blob})` reuses the
same URL until replacement. Call `retain(files)` with the live list after
an update and `clear()` on disposal. This neither persists nor uploads files.

### Asynchronous acknowledgement

Capture the exact submitted text and files before handing them to a host.
Use a fresh book per generation, `discard(id)` on access loss or replacement,
and `edit(id)` on every text edit, including undo and programmatic edits.
Switching the active field alone is not an edit. File versions default to
immutable object identity. Supply `versionOf(file)` if the host makes copies.
Versions must change on every replacement even if the name is unchanged.

```js
const ticket = book.capture(id, {text, files})
// After a terminal outcome for this ticket
const commit = ticket.plan(read(id), ({part, id: fileId, same}) =>
  decideRemoval(part, fileId, same))
if (commit) {
  const result = commit(read(id))
  if (result) applyImmediately(id, result)
}
```

The policy returns a boolean for text and each submitted file still present.
The commit consumes the ticket once and rechecks scope, ownership and each
part against the version seen by the plan. A superseded or discarded ticket
cannot commit. Resolve uncertain outcomes before committing or retrying.
The host authenticates callbacks and applies the patch synchronously,
including any draft kept for an inactive field. Never transfer a ticket
between generations. See `examples/threads/composer` for the Alula policies
and a separate delivery queue.

## Updating a streaming answer

Call `updateTextStream(mounted, replacement, {passive})` with two matching
elements in one document. The replacement must be a detached container
created by the trusted host renderer. Treat it as consumed. By default
only text nodes can be reused. The optional predicate may opt passive
elements into recursive matching. Never classify controls or nodes with
changing event bindings as passive.

The function reads the current browser range on every synchronous update.
It preserves direction and uses UTF-16 offsets when an endpoint moves to
a new text node with the same preceding text. It keeps no selection history.
Replace the container normally on a new message, thread, or generation.
Keep editable controls and composition outside the passive subtree.

## Lists with host markup

Use `nativeRows(root, {key, readKey, shell, render, retain})` when an application
already has a list template. `readKey` identifies existing rows. `shell` creates a
detached element for each new key. `render` supplies one detached element or a
fresh DocumentFragment. A fragment places siblings such as a label, an action
and a menu directly under the row. Returning the same element or fragment twice
in an update is an error. The list owns the direct children of the root.

Pass increasing nonnegative safe integers to `update(revision, rows)`.
An equal or older revision is ignored. Only return true from `retain` if both
the content and the captured handlers are still valid. `destroy()` drops the
registry. The host still owns focus recovery, its subscriptions and removal of
the list. See [the daemon settings example](../examples/daemons/README.md).

## Choice fields

```js
import {choiceForm} from 'nova-ui-client'

const form = choiceForm([{count:3, multiple:true}, {count:0, multiple:false}])
form.choose(0, 2)
form.choose(0, 0)
form.edit(1, 'Delivery before Friday')
if (form.ready()) {
  const answers = form.snapshot().answers
  form.sent()
  // Pass answers to the owning host. On a definite refusal call form.sent(false).
}
```

Give each question its number of named options and whether multiple choices
are allowed. By default index `count` stands for the free-text field. Set
`freeText:false` to offer only the named options. Such a question requires at
least one option. Movement wraps within the list, and attempts to edit text
or select the absent field leave the snapshot unchanged. Text is preserved
when a different option is active. Serialize it only if `other` is true.
Indices in `picked` are sorted in option order. The optional second argument
`{preselect:true}` selects the first option of a single radio question.
Use the default empty selection for any permission prompt.

`visit(index)` changes the displayed question. `move(index, from, direction)`
moves one position in either direction and wraps. For checkbox groups the
cursor moves independently of selection. `missing(from)` returns the first
unanswered question in circular order, or −1. Snapshots are immutable.
The host supplies accessible labels, rechecks the request and owns the effect.
Keep late acknowledgements and user drafts scoped to a particular opening.

## Reusing a native form for different drafts

```js
import {bindDraftForm} from 'nova-ui-client'

const drafts = new Map()
const binding = bindDraftForm(form, {
  input: form.querySelector('textarea'),
  button: form.querySelector('button[type=submit]'),
  edit: (key, text) => drafts.set(key, text),
  submit: (key, text) => requestHandoff(key, text)
})
binding.show('left-1', drafts.get('left-1') ?? '')
// After removing the owner
binding.show(null, '')
binding.destroy()
```

Use a key that includes the owner and its generation. Calling `show` reflects
the latest host text while preserving an active composition for the same
owner. A replacement invalidates unfinished composition and button gestures.
Enter in the textarea keeps the native newline behavior. The binding
intercepts the form's submit event and respects disabled controls.

The callback checks current rights and the route just before handing off
the draft. For asynchronous outcomes use `trackDrafts` or another revision
tracker to protect later edits. Keep state per instance. Calling
`bindDraftForm` on the same form and controls returns its existing binding
until `destroy()` removes the original listeners.

## Binding server-rendered components

Call `bind(container, run)` on the parent of the rendered components.
A descendant with `data-nova` owns its nearest `data-ref` and `data-action`
nodes. Nested and sibling instances can reuse the same names. Names within
one instance are case-sensitive and each reference must be unique.

Call `bind` again after changing the DOM. The initial scan rejects duplicate
references with a TypeError before mounting or updating any component.
The conflicting component ignores delegated actions until a successful
refresh. Its previous reference object and subscriptions survive. A newly
inserted or renamed action also requires a refresh. You can add icons inside
a bound button without refreshing. A subscription stores each callback
once per event name. Two different closures are separate callbacks.

## Single-line text and search inputs

```js
import {bindField} from 'nova-ui-client'

const path = bindField(pathInput, {commit: value => readFolder(value)})
const filter = bindField(searchInput, {change: value => filterVisibleRows(value)})
// When removing the controls
filter.destroy()
path.destroy()
```

`change(value, event)` reports a completed edit. An ongoing IME composition
keeps its intermediate values inside the input. When a `commit` callback is
provided, a plain Enter calls it once and prevents the native submit on
that key and its repeats. Modified Enter and the form's submit button stay
under host control. Both callbacks are optional. Disabled, read-only and
already cancelled events cannot invoke them.

Rebinding replaces the callbacks while preserving the composition. Destroying
an older binding leaves the new one attached. The binding never sets the
input value, focus or selection. Cancel pending application reads separately.

## Combobox and dialog bindings

```js
import {bindCombobox,bindDialog} from 'nova-ui-client'

const overlay = bindDialog(root, {
  host: document.body, panel, initial: input, dismiss: close
})
const combo = bindCombobox(input, {
  active: () => root.isConnected,
  rows: () => options, index: () => selected,
  move(i) { selected = i; paint() },
  choose(item, event) { openResult(item, event.ctrlKey || event.metaKey) },
  dismiss: close
})
function paint() {
  renderOptions(options, selected)
  combo.sync(options[selected]?.domId ?? '')
}
function close() { overlay.close() }
overlay.open()
paint()
```

The host supplies the markup, IDs, labels, list and current selection. Keep
the input focused and call `sync` after rendering a new list. On `destroy()`
the binding restores the previous active descendant if its own last
attribute value is still present. Arrow keys wrap,
Home and End move to the edges, Escape requests dismissal and Enter selects
the current row once. An unselected or missing row cannot be submitted.
IME composition stays in the input. Recheck the selected object against
current authorization and data before acting on it.

The dialog binding attaches an existing overlay, focuses its initial control,
cycles Tab across visible controls and requests dismissal on a backdrop press.
Native Tab navigation can pass through a keyboard-scrollable list between two
controls. Use `tabindex="-1"` on a list managed with active descendants if
keyboard focus should remain on its input and the subsequent buttons.
Closing removes the overlay. Focus returns to the opener when it remains in
the document and focus has stayed in the overlay or moved to the body.
The caller owns ARIA roles, modality outside the overlay and Escape handling
for controls outside the combobox. Repeated calls to `bindCombobox`
on a bound input return its current binding, even with new callbacks. To
transfer ownership, pass `replace: true` with the new callbacks. This keeps
an ongoing text composition intact. A late `sync` or
`destroy` from the previous owner has no effect. Rebinding a dialog still
returns its existing binding. Call `combo.destroy()` and `overlay.destroy()`
when removing their controls. No policy or network request is built in.

### Keep the same row in view

```js
import {bindReadingPosition} from 'nova-ui-client'

const reading = bindReadingPosition(scrollPort, list, {
  key: row => row.dataset.id
})
const page = await loadEarlier()
reading.update(() => prependRows(page))
// On disposal
reading.destroy()
```

Use an ordinary vertical list with direct children in visual order. Capture
the position as part of the synchronous DOM update, after the request
finishes. At the bottom (within one CSS pixel) the list follows the newest
row. Pass an optional `follow` callback to supply the host's current policy.
Elsewhere the first visible row keeps its offset. If that row disappears,
the next surviving visible row is used. Keys allow shell replacement and
must be stable and unique within this list. Without keys, keep the same
elements. Native scroll anchoring may have compensated for some movement
already. The binding applies only the remaining difference, subject to
browser rounding and scroll limits.

When an update also reorders rows, remove obsolete children in the callback
and call `reading.order(elements)` inside the same callback. Pass all remaining
direct element children and any new detached elements in display order.
It arranges siblings around the row containing the selection anchor, or the
focused row if there is no selection. This keeps an unchanged selection
inside one surviving row. No old range or focus is restored. Editing the
selected nodes or changing the rows spanned by a range can invalidate it.

The binding watches the list and scroll port with ResizeObserver when
available. Call `refresh()` after an external size change on platforms
without it. Use `reset()` after switching content or an intentional jump.
Repeated binding with the same nodes and callbacks reuses one owner.
`destroy()` releases listeners and observer references. A host that
replaces the whole list or changes its callbacks must unbind first.

The position refers to a row's top edge. Reflow inside a tall paragraph
can still move individual characters. The binding never changes focus,
selection or input values. Keep selected text nodes alive in the commit
or preserve that range in the renderer.

### Merge overlapping pages

Call `mergeRowPage(null, initial)` and then `mergeRowPage(snapshot, changes)`. Each
row has a nonempty string `id`, nonnegative safe integers `revision` and
`position`, and a trusted JSON `value`. Replace an earlier identity with an
explicit `previousId` on its successor. Use `deleted:true` for a tombstone.
The result contains detached `rows` sorted by position and then by ID, plus
`aliases`. Render rows without the deletion flag. Retain both arrays, including
the tombstones, for as long as older pages may arrive. Higher revisions win.
Conflicting equal revisions, replacement forks and cycles throw `TypeError`.

The host checks authorization, collection, opening, requested cursor and
response before merging. It persists the result together with the next cursor
before updating the UI. New collections start with a separate snapshot.
The API expects plain JSON data, relies on `structuredClone` and does not
validate arbitrary JavaScript objects. Store binary attachments separately
and use stable keys in the row value.
