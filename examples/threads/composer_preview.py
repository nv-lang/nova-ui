"""Patch only the temporary copy of the pinned Canopus editor and attachments."""
from pathlib import Path

from chat_preview import chat_preview


def replace(source, before, after, count=1):
    if source.count(before) != count:
        raise ValueError(f'Unexpected editor anchor ({count} expected): {before}')
    return source.replace(before, after)


def section(source, start, end, replacement):
    if source.count(start) != 1 or source.count(end) != 1:
        raise ValueError(f'Unexpected editor section {start} ... {end}')
    left, right = source.index(start), source.index(end)
    if left >= right:
        raise ValueError('Incorrect editor section order')
    return source[:left] + replacement + source[right:]


def attachments(source):
    source = "import {bindAttachments,attachmentPreviews} from './novaui/canopus-preview.mjs';\n"+source
    source = section(source, '  const urls = new Map();', '  const row = h(doc,', """  const previews = attachmentPreviews(URLApi);
""")
    source = section(source, '  function urlOf(item)', '  function draw()', """  const urlOf = item => previews.source(item);
  const forget = ids => ids.forEach(id => previews.release(id));

""")
    source = section(source, '  /** Вставка:', '  return {\n    row,', """  function connect(input, button, drop) {
    return bindAttachments(input, {button,drop,add,accept:pickerAccept(),
      pasteFiles:clipboardImages, containsText:clipboardHasText, isFileDrag:dragHasFiles,
      dropFiles:droppedFiles});
  }

""")
    source = replace(source, '    bindPicker,', '    connect,')
    source = replace(source, '    bindPaste,\n    bindDrop,\n', '')
    return replace(source, '      list = items ?? [];', '      list = items ?? [];\n      previews.retain(list);')


def composer(source):
    source = "import {editorPolicy,bindComposer,fitTextarea} from './novaui/canopus-preview.mjs';\n"+source
    source = replace(source, "from './attach-ui.js'", "from './candidate-attach.js'")
    source = replace(source, 'restoreText, afterSendText', 'restoreText')
    # Fixed local guidance only. Backend error text still passes through safeError.
    source = replace(source, "const visibleReason = item.serverRefused ? reason : canRetry ? '' : explanation;",
                     """const visibleReason = item.localOutcome === 'Missing' ? 'Прикрепите файлы заново перед отправкой' :
        item.localOutcome === 'Rejected' ? 'Отклонено тестовым получателем' :
        item.serverRefused ? reason : canRetry ? '' : explanation;""")
    source = replace(source, """  attach.bindPicker(plusButton);
  attach.bindPaste(input);
  attach.bindDrop(box);""", "  const fileBinding = attach.connect(input, plusButton, box);")
    source = section(source, '  let uploading = false;', '  let commandDismissed =', '')
    implementation = (Path(__file__).parent/'composer'/'submit.inc.js').read_text('utf-8')
    source = section(source, '  function submit(asText = false)', '  function composerSuggestion()', implementation)
    source = replace(source, 'canSend(input.value, attach.items(), uploading)',
                     'canSend(input.value, attach.items(), busyEditor())')
    source = replace(source, '|| uploading || recordingNow', '|| busyEditor() || recordingNow')
    source = section(source, '  function fitInput() {', "  steerButton.addEventListener('click'", """  function fitInput() {
    syncSend();
    fitTextarea(input, !ghost.hidden);
  }
""")
    source = replace(source, "  sendButton.addEventListener('click', () => submit());\n", '')
    source = replace(source, "  input.addEventListener('keydown', (e) => {", """  const textBinding = bindComposer(input, {
    button:sendButton, send:() => submit(), submitKey:keyAction, shortcut(e) {""")
    source = replace(source, "    if (keyAction(e)) { e.preventDefault(); submit(); return; }\n", '')
    source = replace(source, """  });
  input.addEventListener('input', () => {
    commandDismissed = '';""", """    },
    edit() {
    commandDismissed = '';""")
    source = replace(source, """  });
  cancelButton.addEventListener('click'""", """    }
  });
  cancelButton.addEventListener('click'""")
    # Input, command/programmatic completion, voice, history, restore and steering
    # are edits. Saving a field on a plain switch must not advance its version.
    source = replace(source, """        drafts.set(currentTrace, input.value);
        attachDrafts.set(currentTrace, attach.take());""", """        drafts.set(currentTrace,input.value);
        attachDrafts.set(currentTrace, attach.take());""")
    source = replace(source, 'drafts.set(currentTrace, input.value);', 'rememberEditor();', 6)
    source = replace(source, '      drafts.set(trace, text);', '      editor.edit(trace);\n      drafts.set(trace, text);')
    source = replace(source, "      if (accepted && input.value === pendingSteer.text) {",
                     "      if (accepted && input.value === pendingSteer.text) {\n        editor.edit(session.id);")
    source = replace(source, '    showArchived(name, undo) {', """    disposeEditor() {
      sending = null;
      editor.destroy();
      textBinding.destroy();
      fileBinding.destroy();
      attach.clear();
    },
    showArchived(name, undo) {""")
    return source


def composer_preview(tmp):
    web = chat_preview(tmp)
    candidate = web/'candidate.js'
    candidate.write_text(composer(candidate.read_text('utf-8')), encoding='utf-8')
    attach = attachments((web/'attach-ui.js').read_text('utf-8'))
    (web/'candidate-attach.js').write_text(attach, encoding='utf-8')
    return web
