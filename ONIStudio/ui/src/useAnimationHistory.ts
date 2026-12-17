import { useRef, useState } from 'react'
import type { Clip, Pivots } from './keyframes'
import type { Atlas } from './NewScml'
import { originalTiming, type Timing } from './TimingDialog'

export type ClipSnapshot = {current:Clip; timing:Timing}
export type Session = ClipSnapshot & {undo:Clip[]; redo:Clip[]}
type DocumentState = {
  sessions:Session[]; active:number; atlas?:Atlas
  projectName:string; spriteNames:Record<string,string>; pivots:Pivots
}
type Removal = {index:number; removed:Session; remaining:Clip[]}
type Deletions = {removed:Removal[]; restored:Removal[]}
type Snapshot = DocumentState & Deletions
type Transaction = {before:Snapshot; after:Snapshot}
type Commands = {
  restoreDocument:(state:DocumentState)=>void
  restorePivots:(pivots:Pivots)=>void
  restoreList:(sessions:Session[], active:number)=>void
  restoreClip:(session:Session)=>void
  report:(message:string)=>void
}

const clipLimit = 80
const atlasLimit = 5
const pivotLimit = 20

export function changed(session:Session, current:Clip):Session {
  return {...session, current, undo:[...session.undo.slice(1-clipLimit),session.current], redo:[]}
}

export function matchesClips(sessions:Session[], clips:Clip[]) {
  return sessions.length===clips.length && sessions.every((s,i)=>s.current===clips[i])
}

// Selection and playback can change without changing the document.
function sameContent(a:DocumentState,b:DocumentState) {
  return a.projectName===b.projectName && a.atlas===b.atlas && a.spriteNames===b.spriteNames &&
    a.sessions.length===b.sessions.length && a.sessions.every((s,i)=>s.current===b.sessions[i].current)
}

function sameDocument(a:DocumentState,b?:DocumentState) {
  return !!b && a.pivots===b.pivots && sameContent(a,b)
}

export function useAnimationHistory(doc:DocumentState, fromMcp:boolean, commands:Commands) {
  const {sessions,active} = doc
  const {report,restoreDocument,restorePivots,restoreList,restoreClip} = commands
  const initialLive = useRef(fromMcp ? doc : undefined)
  const [deletions,setDeletions] = useState<Deletions>({removed:[],restored:[]})
  const [transactions,setTransactions] = useState<{undo:Transaction[]; redo:Transaction[]}>({undo:[],redo:[]})
  const {removed,restored} = deletions
  const snapshot = {...doc,...deletions}

  function record(after:Snapshot, limit:number) {
    const edit = {before:snapshot,after}
    setTransactions({undo:[...transactions.undo.slice(1-limit),edit],redo:[]})
  }

  function replaceDocument(next:DocumentState) {
    const empty = {removed:[],restored:[]}
    record({...next,...empty},atlasLimit)
    setDeletions(empty)
    restoreDocument(next)
  }

  function recordPivots(pivots:Pivots) {
    record({...snapshot,pivots},pivotLimit)
  }

  function crossTransaction(edit:Transaction, back:boolean) {
    const {undo,redo} = transactions
    // Local undos after the MCP edit can add redo entries to individual clips
    // and to the animation list. Carry those entries back across the boundary.
    setTransactions(back
      ? {undo:undo.slice(0,-1),redo:[...redo,{...edit,after:snapshot}]}
      : {undo:[...undo,edit],redo:redo.slice(0,-1)})
    const next = back ? edit.before : edit.after
    if (sameContent(doc,next)) {
      restorePivots(next.pivots)
      return
    }
    setDeletions({removed:next.removed,restored:next.restored})
    restoreDocument(next)
  }

  function removeAnimation(index:number, redoing=false) {
    if (sessions.length===1) return report('工程至少需要保留一个动画。')
    const next = sessions.filter((_,i)=>i!==index)
    const entry = {index,removed:sessions[index],remaining:next.map(s=>s.current)}
    setDeletions({removed:[...removed.slice(1-clipLimit),entry],restored:redoing ? restored.slice(0,-1) : []})
    restoreList(next,Math.min(index,next.length-1))
    report('已删除动画「'+entry.removed.current.bank.name+'」，Ctrl+Z 可撤销。')
  }

  function restoreAnimation(entry:Removal) {
    const {index,removed:session} = entry
    setDeletions({removed:removed.slice(0,-1),restored:[...restored,entry]})
    restoreList([...sessions.slice(0,index),session,...sessions.slice(index)],index)
    report('已恢复动画「'+session.current.bank.name+'」。')
  }

  function stepClip(next:Clip, back:boolean) {
    const {current,undo,redo,timing} = sessions[active]
    if (next.bank.name!==current.bank.name && sessions.some((s,i)=>i!==active && s.current.bank.name===next.bank.name))
      return report('动画名称已被占用，请先重命名同名动画。')
    restoreClip({
      current:next, undo:back ? undo.slice(0,-1) : [...undo,current],
      redo:back ? [...redo,current] : redo.slice(0,-1),
      timing:next.bank.fps===current.bank.fps ? timing : originalTiming(next.bank.fps)
    })
  }

  // Only cross a document or deletion boundary when all affected clips match.
  // The menu, toolbar and keyboard shortcuts consume the same optional commands.
  const previous = transactions.undo.at(-1)
  const canUndoDocument = sameDocument(doc,previous?.after)
  function undoCommand() {
    if (previous && canUndoDocument) return () => crossTransaction(previous,true)
    const entry = removed.at(-1)
    if (entry && matchesClips(sessions,entry.remaining)) return () => restoreAnimation(entry)
    const clip = sessions[active].undo.at(-1)
    if (clip) return () => stepClip(clip,true)
  }
  function redoCommand() {
    const edit = transactions.redo.at(-1)
    if (edit && sameDocument(doc,edit.before)) return () => crossTransaction(edit,false)
    const entry = restored.at(-1)
    if (entry) {
      const {remaining,index,removed} = entry
      if (matchesClips(sessions,[...remaining.slice(0,index),removed.current,...remaining.slice(index)]))
        return () => removeAnimation(index,true)
    }
    const clip = sessions[active].redo.at(-1)
    if (clip) return () => stepClip(clip,false)
  }
  return {
    undo:undoCommand(), redo:redoCommand(), removeAnimation, replaceDocument, recordPivots,
    atLiveBoundary:canUndoDocument || sameDocument(doc,initialLive.current)
  }
}
