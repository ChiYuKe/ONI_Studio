import { useCallback, useEffect, useRef, type RefObject } from 'react'
import {
  panStep,
  TERRAIN_FLING_FRICTION,
  TERRAIN_FLING_MAX_SPEED,
  TERRAIN_FLING_MIN_SPEED,
  TERRAIN_FLING_STOP_SPEED,
} from './terrainPan'

export type TerrainMomentum = {
  /** Coast with a scroll velocity in CSS pixels per second. */
  start: (x: number, y: number) => void
  stop: () => void
}

/** Keep a terrain viewport scrolling after a drag, slowing to a stop. */
export function useTerrainMomentum(
  viewport: RefObject<HTMLDivElement | null>,
  host: Window | null | undefined,
): TerrainMomentum {
  const startRef = useRef<(x: number, y: number) => void>(() => {})
  const stopRef = useRef<() => void>(() => {})

  useEffect(() => {
    if (!host) return
    let frame = 0
    let vx = 0
    let vy = 0
    let last = 0
    const remainder = {x:0,y:0}

    function halt() {
      if (frame) host!.cancelAnimationFrame(frame)
      frame = 0
      vx = 0
      vy = 0
      last = 0
    }

    function visibility() {
      if (host!.document.hidden) halt()
    }

    function tick(now: number) {
      frame = 0
      const box = viewport.current
      if (!box || (!vx && !vy)) return
      if (now <= last) {
        frame = host!.requestAnimationFrame(tick)
        return
      }
      const elapsed = Math.min(0.05, (now - last) / 1000)
      last = now
      const damp = Math.exp(-TERRAIN_FLING_FRICTION * elapsed)
      const travel = (1-damp) / TERRAIN_FLING_FRICTION
      panStep(box,remainder,vx*travel,vy*travel)
      if (vx<0 ? box.scrollLeft<=0 : box.scrollLeft>=box.scrollWidth-box.clientWidth) vx = 0
      if (vy<0 ? box.scrollTop<=0 : box.scrollTop>=box.scrollHeight-box.clientHeight) vy = 0
      vx *= damp
      vy *= damp
      if (!vx && !vy || Math.hypot(vx, vy) < TERRAIN_FLING_STOP_SPEED) {
        vx = 0
        vy = 0
        last = 0
        return
      }
      frame = host!.requestAnimationFrame(tick)
    }

    startRef.current = (x, y) => {
      halt()
      if (!Number.isFinite(x) || !Number.isFinite(y)) return
      const speed = Math.hypot(x, y)
      if (speed < TERRAIN_FLING_MIN_SPEED) return
      const limit = speed > TERRAIN_FLING_MAX_SPEED ? TERRAIN_FLING_MAX_SPEED / speed : 1
      vx = x * limit
      vy = y * limit
      remainder.x = remainder.y = 0
      last = host!.performance.now()
      frame = host!.requestAnimationFrame(tick)
    }
    stopRef.current = halt
    host.document.addEventListener('visibilitychange', visibility)
    return () => {
      host.document.removeEventListener('visibilitychange', visibility)
      halt()
      startRef.current = () => {}
      stopRef.current = () => {}
    }
  }, [host, viewport])

  const start = useCallback((x: number, y: number) => startRef.current(x, y), [])
  const stop = useCallback(() => stopRef.current(), [])
  return { start, stop }
}
