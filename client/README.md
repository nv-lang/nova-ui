# NovaUI browser components

Build a private local archive with `npm pack` in this directory. Install it in
the consumer or serve the files together as native ES modules. Import
`nova-ui-client` in a package-aware application or use the relative
`./index.js` browser entry. No script runs at import time beyond defining the API.

| Feature | Alula machine role | Host role |
|---|---|---|
| bind, keyedList, tree | Optional decision on a user event | Render SSR markup, supply stable keys and snapshots, release handlers |
| nativeRows, nativeForest, keepViewport | None | Retain host HTML and focus across list updates |
| actionOpening | Return a UI verdict from supplied facts | Recheck identity, permissions and revision before writing |
| directive, blocks, messageBlocks | Select local disclosure transitions | Resolve an authorized message and supply trusted component decoders |
| diagram, validateDiagram | None | Supply a versioned acyclic graph and load diagram.css |
| votePanel | Decide a verdict separately | Provide roles and votes, own the callback and authorization |

Load `message-blocks.css` for the disclosure control. Load `diagram.css` for
the graph. Neither CSS file is loaded implicitly. Keep data distinct from
the trusted rendering functions. The browser components have no transport,
session credentials or persistence by default.
