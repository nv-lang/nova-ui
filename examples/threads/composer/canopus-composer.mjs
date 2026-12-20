import {loadDecision} from './alula/index.mjs'
import {loadSession} from './alula/session.mjs'
import {trackDrafts} from './drafts.js'
import {compileEditor} from './editor.mjs'
import route from './route.mjs'
import receipt from './receipt.mjs'
import attempt from './attempt.mjs'

// Importing the entry validates and compiles every editor tree once. A failed
// compilation prevents the generated preview from being published.
export const editorPolicy = compileEditor({loadDecision, loadSession, trackDrafts}, {route, receipt, attempt})
export {bindComposer,fitTextarea} from './composer.js'
export {bindAttachments} from './attachments.js'
export {attachmentPreviews} from './attachment-previews.js'
