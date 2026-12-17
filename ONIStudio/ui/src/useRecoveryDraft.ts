import {useEffect, useLayoutEffect, useRef} from 'react'
import {forgetDraft, storeRecovery, type Recovery} from './recoveryStore'

type Draft = Pick<Recovery,'name'|'kind'|'data'>

// Sample the most recent committed edit. Continuous typing must not postpone recovery forever.
export function useRecoveryDraft(version:object | null, encode:()=>Promise<Draft>, report:(text:string)=>void) {
  const latest = useRef({version,encode,report})
  useLayoutEffect(()=>{ latest.current = {version,encode,report} })
  const dirty = version!==null
  const id = useRef<string>(undefined)
  const queue = useRef(Promise.resolve())
  useEffect(()=>{
    if (!dirty) {
      const previous = id.current
      if (previous) {
        id.current = undefined
        queue.current = queue.current.then(()=>forgetDraft(previous)).catch(()=>{
          latest.current.report('保存已完成，但旧恢复草稿未清理')
        })
      }
      return
    }
    let written:object | null = null
    let lastFailure = ''
    let busy = false
    let stopped = false
    const timer = window.setInterval(()=>{
      const current = latest.current
      if (busy || !current.version || current.version===written) return
      busy = true
      queue.current = queue.current.then(async()=>{
        if (stopped) return
        const data = await current.encode()
        if (stopped) return
        id.current ??= crypto.randomUUID()
        await storeRecovery({...data,id:id.current,time:Date.now()})
        lastFailure = ''
        written = current.version
      }).catch(error=>{
        const reason = error instanceof Error ? error.message : String(error)
        if (!stopped && reason!==lastFailure) latest.current.report('自动保存草稿失败 · '+reason)
        lastFailure = reason
      }).finally(()=>{busy=false})
    },4000)
    return ()=>{ stopped=true; window.clearInterval(timer) }
  },[dirty])
}
