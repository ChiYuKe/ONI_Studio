import { useLayoutEffect, useRef, useState } from 'react'
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react'
import type { Bank } from './animation'
import './timing.css'

const hints = {
  locked: '修改帧率或帧间隔，另一项会自动换算。取消勾选后可分别设置。',
  snap: '拖动播放头时，按设定的帧间隔对齐。例如每 100 毫秒停靠一次。',
  all: '勾选后，当前资源的所有动画将共用这组预览设置。否则只修改当前动画。'
}

export type Timing = { fps:number; ms:number; locked:boolean; snap:boolean; milliseconds:boolean }
export function originalTiming(fps:number): Timing {
  return {fps, ms:1000/fps, locked:true, snap:false, milliseconds:false}
}
export type TimingProps = {
  timing:Timing
  applyTiming:(value:Timing, all:boolean) => void
}

const display = (value:number) => String(+value.toFixed(3))

export function TimingDialog({bank, timing, applyTiming, close}:TimingProps & {bank:Bank; close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, set] = useState(timing)
  const [all, setAll] = useState(false)
  const [editing, edit] = useState<{key:'ms'|'fps'; text:string}>()
  useLayoutEffect(() => {
    dialog.current?.showModal()
    dialog.current?.querySelector('input')?.focus()
  }, [])

  // Retain the exact reciprocal until the user edits the other field.
  function update(key:'fps'|'ms', text:string) {
    edit({key,text})
    const value = Number(text)
    if (!(value > 0 && Number.isFinite(value))) return
    const other = key === 'ms' ? 'fps' : 'ms'
    set({...draft, [key]:value, ...(draft.locked ? {[other]:1000/value} : {})})
  }
  function field(key:'fps'|'ms', title:string, unit:string) {
    return <label className="timing-row">{title}
      <span className="input-field"><input type="number" aria-label={title} min={key==='ms' ? 1 : .01} max={key==='ms' ? 100000 : 1000}
        step="any" required value={editing?.key===key ? editing.text : display(draft[key])}
        onFocus={event => event.target.select()} onChange={event => update(key,event.target.value)}/>{unit}</span>
    </label>
  }
  const valid = (!editing || Number(editing.text)>0) && draft.ms>=1 && draft.ms<=100000 && draft.fps>=.01 && draft.fps<=1000
  return <dialog ref={dialog} className="timing-dialog" aria-labelledby="timing-title" onClose={close}
    onKeyDown={event => event.stopPropagation()}>
    <form onSubmit={event => {
      event.preventDefault()
      if (!valid) return
      applyTiming(draft,all)
      dialog.current?.close()
    }}>
      <div className="timing-heading"><SlidersHorizontal/><h2 id="timing-title">时间轴设置</h2>
        <button type="button" aria-label="关闭" onClick={() => dialog.current?.close()}><X/></button>
      </div>
      <div className="timing-fields">
        {field('ms','帧间隔','ms')}
        {field('fps','播放帧率','FPS')}
      </div>
      {!valid && <p role="alert">帧间隔限 1–100000 ms，帧率限 0.01–1000 FPS。</p>}
      <div className="convert-flags timing-options">
        <label data-tip={hints.locked}><input type="checkbox" aria-description={hints.locked} checked={draft.locked} onChange={() => {
          if (draft.locked) set({...draft,locked:false})
          else {
            set({...draft,locked:true,fps:1000/draft.ms})
            edit(undefined)
          }
        }}/>播放帧率与帧间隔联动</label>
        <label data-tip={hints.snap}><input type="checkbox" aria-description={hints.snap} checked={draft.snap} onChange={() => set({...draft,snap:!draft.snap})}/>拖动时间轴时按间隔吸附</label>
        <label data-tip={hints.all}><input type="checkbox" aria-description={hints.all} checked={all} onChange={() => setAll(!all)}/>应用到当前资源的全部动画</label>
      </div>
      <div className="timing-row">标尺单位
        <div role="group" aria-label="标尺单位">
          {['帧','毫秒'].map((name,index) => <button key={name} type="button" aria-pressed={draft.milliseconds===!!index}
            onClick={() => set({...draft,milliseconds:!!index})}>{name}</button>)}
        </div>
      </div>
      <div className="timing-actions">
        <button type="button" onClick={() => {set(originalTiming(bank.fps)); edit(undefined); setAll(false)}}><RotateCcw/>恢复原值</button>
        <button type="button" onClick={() => dialog.current?.close()}>取消</button>
        <button className="accent" disabled={!valid} type="submit">应用</button>
      </div>
    </form>
  </dialog>
}
