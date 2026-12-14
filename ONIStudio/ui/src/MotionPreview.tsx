import { memo, useEffect, useRef, useState } from 'react'
import { bounds, drawFrame } from './animation'
import { animate } from './keyframes'
import { openDraft, type ScmlDraft } from './NewScml'
import { native } from './Shell'

// Share one observer and limit both native conversions and image decodes while scrolling.
const visible = new Map<Element, (shown:boolean)=>void>()
const observer = new IntersectionObserver(entries => {
  for (const entry of entries) visible.get(entry.target)?.(entry.isIntersecting)
})
const pending = new Set<() => Promise<void>>()
let active = 0, sequence = 0
function pump() {
  while (active < 2 && pending.size) {
    const next = pending.values().next().value!
    pending.delete(next)
    active++
    void next().finally(() => { active--; pump() })
  }
}

function requestDraft(template:string, motion:string) {
  return new Promise<ScmlDraft>((resolve,reject) => {
    const request = ++sequence
    function finish(draft?:ScmlDraft) {
      clearTimeout(timeout)
      native?.removeEventListener('message',receive)
      if (draft) resolve(draft)
      else reject(new Error('动作预览不可用'))
    }
    function receive(event:Event) {
      const data = (event as MessageEvent).data
      if (data?.motionPreview === request) finish(data.draft)
    }
    const timeout = window.setTimeout(finish, 15000)
    native?.addEventListener('message',receive)
    native?.postMessage({Action:'motionPreview',template,motion,request})
  })
}

export const MotionPreview = memo(function MotionPreview({template,motion}:{template:string;motion:string}) {
  const host = useRef<HTMLSpanElement>(null)
  const [shown,show] = useState(false)
  useEffect(() => {
    const el = host.current!
    visible.set(el,show)
    observer.observe(el)
    return () => { observer.unobserve(el); visible.delete(el) }
  },[])
  return <span className="motion-card-image" ref={host} aria-hidden="true">
    {shown && <Player template={template} motion={motion}/>}
  </span>
})

function Player({template,motion}:{template:string;motion:string}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status,setStatus] = useState('加载中…')
  useEffect(() => {
    let disposed = false, timer = 0
    async function load() {
      try {
        const draft = await requestDraft(template,motion)
        if (disposed) return
        const {project,texture} = await openDraft(draft)
        if (disposed) return
        const clip = project.clips[0]
        const bank = animate(clip.bank,clip.tracks,clip.rig,undefined,clip.actors)
        const hidden = new Set(clip.hidden)
        const box = bounds(bank,hidden)
        if (!(box.width > 0 && box.height > 0)) throw new Error('动作为空')
        const surface = canvas.current!
        const ctx = surface.getContext('2d')!
        const scale = .92 * Math.min(surface.width/box.width,surface.height/box.height)
        const start = performance.now()
        let last = -1
        function render(now:number) {
          const index = Math.floor(Math.max(0,now-start)*bank.fps/1000) % bank.frames.length
          if (index !== last) {
            ctx.resetTransform()
            ctx.clearRect(0,0,surface.width,surface.height)
            ctx.setTransform(scale,0,0,scale,surface.width/2-box.centerX*scale,surface.height/2-box.centerY*scale)
            drawFrame(ctx,bank.frames[index],texture,hidden)
            last = index
          }
          if (bank.frames.length > 1) timer = requestAnimationFrame(render)
        }
        render(start)
        setStatus('')
      } catch {
        if (!disposed) setStatus('暂无预览')
      }
    }
    pending.add(load)
    pump()
    return () => { disposed = true; pending.delete(load); cancelAnimationFrame(timer) }
  },[template,motion])
  return <><canvas ref={canvas} width={248} height={164}/>{status && <small>{status}</small>}</>
}
