import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Pause, Play, Repeat, SkipBack, SkipForward, StepBack, StepForward } from 'lucide-react'
import { usePopup } from './usePopup'
import type { Bank } from './animation'
import { TimingDialog, type TimingProps } from './TimingDialog'

type Props = TimingProps & {
  markers?: {frame:number}[]
  bank?: Bank; frame: number; seek: (position: number) => void
  playRequested?:boolean; play?:(requested:boolean)=>void
  speed: number; changeSpeed: (speed: number) => void; loop: boolean; repeat: (loop: boolean) => void
  cellScale: number; setCellScale: (scale: number) => void
}

function SpeedSelect({speed, change, disabled}: {speed:number; change:(rate:number) => void; disabled:boolean}) {
  const {panel, show, trigger, popup, dismiss, navigate} = usePopup()
  return <>
    <button ref={trigger} className="speed-select" disabled={disabled} aria-label={`播放速度 ${speed}×`}
      aria-haspopup="menu" aria-expanded={!!panel} onClick={() => show(panel ? null : 'list')}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          show('list')
        }
      }}>
      {speed}×<ChevronDown/>
    </button>
    {panel && createPortal(<div ref={popup} className="color-popover color-list speed-list" role="menu"
      aria-label="播放速度" onKeyDown={navigate}>
      {[.25,.5,1,1.5,2].map(rate => <button key={rate} role="menuitemradio" aria-checked={rate === speed}
        onClick={() => { change(rate); dismiss() }}>
        {rate}×{rate === speed && <Check/>}
      </button>)}
    </div>, document.body)}
  </>
}

export function Timeline({bank, timing, applyTiming, frame, seek, cellScale, setCellScale, markers,
  speed, changeSpeed, loop, repeat, play, playRequested}: Props) {
  const {fps, ms, snap, milliseconds} = timing
  const [configuring, configure] = useState(false)
  const [localRequested,localPlay] = useState(false)
  const requested=playRequested ?? localRequested
  const setRequested=play ?? localPlay
  const [draft, edit] = useState<string>()
  const length = bank?.frames.length ?? 0
  const playing = requested && length > 1
  const last = Math.max(0, length - 1)
  const progress = last ? frame / last : 0
  const cursor = useRef(frame)
  const controls = useRef<HTMLElement>(null)
  cursor.current = frame

  const step = useCallback((position: number) => {
    setRequested(false)
    seek(loop ? (position + length) % length : Math.min(last, Math.max(0, position)))
  }, [length, last, loop, seek, setRequested])

  useEffect(() => {
    if (!playing || !bank || !length) return
    const start = performance.now()
    const initial = !loop && cursor.current === last ? 0 : cursor.current
    let request: number
    function tick(now: number) {
      if (!controls.current?.offsetWidth) {
        setRequested(false)
        return
      }
      const elapsed = Math.max(0, now - start)
      const position = initial + Math.floor(elapsed * fps * speed / 1000)
      if (!loop && position >= length) {
        seek(last)
        setRequested(false)
        return
      }
      seek(position % length)
      request = requestAnimationFrame(tick)
    }
    request = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(request)
  }, [playing, speed, loop, bank, fps, length, last, seek, setRequested])

  useEffect(() => {
    if (!length) return
    function shortcut(event: KeyboardEvent) {
      if (document.querySelector('dialog[open], .editor-content[inert]')) return
      if (!controls.current?.offsetWidth || event.defaultPrevented || event.isComposing) return
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('summary, textarea, select, .speed-list, .speed-select'))) return
      if (target instanceof HTMLInputElement && target.type !== 'range') return
      if (event.code === 'Home' || event.code === 'End') {
        event.preventDefault()
        step(event.code === 'Home' ? 0 : last)
      }
      if (event.code === 'Space') {
        // Release the active button before Space can leave a keyboard focus ring on it.
        const button = target instanceof HTMLButtonElement ? target : null
        if (button && !button.matches('[aria-current="true"], .transport, .editor-content button')) return
        event.preventDefault()
        if (event.repeat || length < 2) return
        button?.blur()
        setRequested(!requested)
      }
      if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
        event.preventDefault()
        step(cursor.current + (event.code === 'ArrowLeft' ? -1 : 1))
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [length, loop, seek, setRequested, requested])

  const rulerViewport = useRef<HTMLDivElement>(null)
  const [availableWidth, setAvailableWidth] = useState(0)
  const pendingScroll = useRef<number | null>(null)
  const scale = last ? cellScale : 1
  const rulerWidth = availableWidth * scale
  useLayoutEffect(() => {
    const viewport = rulerViewport.current!
    const observer = new ResizeObserver(([entry]) => setAvailableWidth(entry.contentRect.width))
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (pendingScroll.current === null) return
    rulerViewport.current!.scrollLeft = pendingScroll.current
    pendingScroll.current = null
  }, [cellScale])
  useEffect(() => {
    const viewport = rulerViewport.current!
    function handleWheel(event: WheelEvent) {
      if (!event.ctrlKey || last < 1) return
      event.preventDefault()
      // At 1× the first and last frames span the entire visible track.
      const next = Math.min(8, Math.max(1, cellScale * Math.exp(-event.deltaY * .0015)))
      if (next === cellScale) return
      const pointerX = event.clientX - viewport.getBoundingClientRect().left - parseFloat(getComputedStyle(viewport).paddingLeft)
      pendingScroll.current = next === 1 ? 0 : (viewport.scrollLeft + pointerX) * next / cellScale - pointerX
      setCellScale(next)
    }
    viewport.addEventListener('wheel', handleWheel, {passive:false})
    return () => viewport.removeEventListener('wheel', handleWheel)
  }, [cellScale, last, setCellScale])
  useEffect(() => {
    if (rulerViewport.current) rulerViewport.current.scrollLeft = 0
  }, [bank])
  const tickLabel = (index:number) => milliseconds ? Math.round(index * 1000 / fps) + ' ms' : index + 1
  const labelSpacing = Math.max(56, String(tickLabel(last)).length * 7 + 18)
  const divisions = Math.max(1, Math.floor(rulerWidth / labelSpacing))
  const interval = Math.max(1, Math.ceil(last / divisions))
  function scrub(position:number) {
    const spacing = ms * fps / 1000
    const aligned = snap && position < last - .5 ? Math.round(position / spacing) * spacing : position
    step(Math.min(last, Math.round(aligned)))
  }
  return <footer ref={controls} className="clip-timeline">
    <nav aria-label="播放控制">
      <div className="transport-controls">
        <button aria-label="第一帧" data-shortcut="Home" disabled={!frame} onClick={() => step(0)}><SkipBack/></button>
        <button aria-label="上一帧" data-shortcut="←" disabled={!last} onClick={() => step(frame-1)}><StepBack/></button>
        <button className="accent transport" disabled={!last} aria-label={playing?'暂停':'播放'} data-shortcut="空格"
          onClick={() => setRequested(!playing)}>{playing?<Pause/>:<Play/>}</button>
        <button aria-label="下一帧" data-shortcut="→" disabled={!last} onClick={() => step(frame+1)}><StepForward/></button>
        <button aria-label="最后一帧" data-shortcut="End" disabled={frame === last} onClick={() => step(last)}><SkipForward/></button>
      </div>
      <div className="frame-position">
        <input className="input-field" aria-label="跳转到帧" data-tip="输入帧号，回车跳转" disabled={!length} type="number" min={length ? 1 : 0} max={length}
          value={draft ?? (length ? frame+1 : 0)} onFocus={event => {setRequested(false); event.target.select()}}
          onChange={event => edit(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') event.currentTarget.blur()
            if (event.key === 'Escape') {event.currentTarget.value = String(frame+1); event.currentTarget.blur()}
          }}
          onBlur={event => {
            const value = event.currentTarget.valueAsNumber
            if (Number.isInteger(value) && value >= 1 && value <= length) step(value-1)
            edit(undefined)
          }}/>
        <span>/ {length} 帧</span>
        <span className="frame-time">{bank ? `${(frame/fps).toFixed(2)} / ${(length/fps).toFixed(2)} s` : '— / — s'}</span>
      </div>
      <div className="ruler-viewport" ref={rulerViewport} role="group"
        aria-label="时间轴，按住 Ctrl 并滚动滚轮可缩放格子" data-tip="按住 Ctrl 并滚动滚轮，可调整格子长度">
        <div className="ruler" style={{width: scale * 100 + '%'}}>
          {Array.from({length: Math.ceil(last / interval)}, (_, index) => index * interval)
            .filter(position => position === 0 || (last-position) * rulerWidth >= last * labelSpacing).map(position =>
              <span key={position} style={{left: position / last * 100 + '%'}}>{tickLabel(position)}</span>)}
          <span style={{left: last ? '100%' : 0}}>{length ? tickLabel(last) : 0}</span>
          <div className="strip" style={{backgroundSize: 100 / Math.min(Math.max(1,last),120)+'% 100%'}}>
            <div style={{width: progress * 100 + '%'}}/>
            {markers?.map(key => <span className="key-marker" key={key.frame}
              style={{left:(last ? key.frame/last*100 : 0)+'%'}}/>)}
          </div>
          {length > 0 && <i style={{left: progress * 100 + '%'}}/>}
          <input disabled={!length} aria-label="动画帧" type="range" step="any" min={0} max={last} value={frame}
            onPointerDown={() => setRequested(false)} onChange={event => scrub(+event.target.value)}/>
        </div>
      </div>
      <div className="playback-settings">
        <button disabled={!length} aria-pressed={loop} aria-label="循环播放" onClick={() => repeat(!loop)}><Repeat/></button>
        <button className="fps-field" disabled={!length} aria-haspopup="dialog" aria-label="时间轴设置"
          onClick={() => configure(true)}>{bank ? +fps.toFixed(2) : '—'} FPS</button>
        {configuring && bank && <TimingDialog {...{bank,timing,applyTiming}} close={() => configure(false)}/>}
        <SpeedSelect speed={speed} change={changeSpeed} disabled={!length}/>
      </div>
    </nav>
  </footer>
}
