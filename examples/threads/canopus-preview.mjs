import {threadActions} from './canopus-actions.mjs'
import {chatBlocks} from './canopus-chat.mjs'
import {updateTextStream} from './stream-text.js'
export {canopusLists,indicatorStatus,pickGlyph} from './canopus-list.mjs'
export {editorPolicy,bindComposer,fitTextarea,bindAttachments,attachmentPreviews} from './canopus-composer.mjs'
export {bindField} from './field.js'
export {bindCombobox} from './combobox.js'
export {bindDialog} from './dialog.js'
export {openTurn} from './turn/canopus-turn.mjs'
export {openTask,openFinish} from './task/canopus-task.mjs'
export {openRail} from './rail/canopus-rail.mjs'
export {openWorkspaceReads,openProjectSetup,openEnvironment} from './canopus-workspace.mjs'
export {openSearch,openSplitHistory} from './canopus-search.mjs'
export {bindReadingPosition} from './reading-position.js'
export {openHistory,openHistoryEvidence,openHistoryCards,openEarlierPages} from './canopus-history.mjs'
export {openQueue,queuePolicy} from './canopus-queue.mjs'
export {bindPanel} from './canopus-panel.mjs'
export {openAnswers,answerPolicy} from './canopus-answer.mjs'
export {projectAnswer,answerProof} from './answer-proof.mjs'
export {openSwitch} from './source-switch.mjs'
export {sourcePolicy} from './canopus-source.mjs'
export {firstPolicy} from './canopus-first.mjs'
export {mountThreads} from './threads-readonly.mjs'
export {placementCheck} from './placement-check.mjs'
export {layoutRepair} from './layout-repair.mjs'

// Keep the original host parser and restrict reuse to passive text markup.
// Interactive components and links always get their freshly bound nodes.
const textTags = new Set(['p','em','strong','pre','code','span','ol','ul','li','h1','h2','h3','h4'])
const passive = el => textTags.has(el.localName)
export function updateAgentText(root,next) {
  return updateTextStream(root,next,{passive})
}

// One adapter per view. The caller publishes a fresh authorized snapshot and
// schedules the ordinary host render after a scope change or accepted update.
export function createCanopusUI(doc,{generation,threadId,read,denied=()=>{}}) {
  let disposed = false
  let epoch = 0
  const revisions = new Map()
  let chat = chatBlocks(doc,{generation,threadId})
  const key = () => JSON.stringify([generation,threadId])

  const actions = threadActions(()=>{
    const snapshot = disposed ? null : read?.()
    if (!snapshot || snapshot.generation !== generation)
      return {generation:'closed',revision:0,facts:()=>null}
    return {...snapshot,generation:JSON.stringify([generation,threadId,epoch])}
  },id=>{if(!disposed) denied(id)})

  const timeline = session => {
    const next = chat?.timeline(session)
    const captured = epoch
    return item => {
      if (disposed || captured !== epoch) return null
      const block = next?.(item)
      return block ? {revision:[captured,block.revision],render:block.render} : null
    }
  }

  return {
    actions,chatBlocks:{timeline,epoch:()=>epoch},
    select(scope,{reset=false}={}) {
      if (disposed) return false
      const {generation:nextGeneration,threadId:nextId} = scope
      if (!reset && generation === nextGeneration && threadId === nextId) return false
      const next = chatBlocks(doc,scope)
      chat.destroy()
      chat = next
      epoch++
      generation = nextGeneration
      threadId = nextId
      return true
    },
    publish(snapshot) {
      if (disposed || snapshot?.generation !== generation || snapshot.threadId !== threadId ||
          snapshot.revision <= (revisions.get(key()) ?? -1)) return false
      if (!chat.publish(snapshot)) return false
      revisions.set(key(),snapshot.revision)
      return true
    },
    destroy() {
      if (disposed) return
      disposed = true
      epoch++
      chat.destroy()
      chat = null
      revisions.clear()
    }
  }
}
