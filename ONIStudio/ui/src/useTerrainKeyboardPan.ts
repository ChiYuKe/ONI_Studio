import { useEffect, type RefObject } from 'react'
import { panStep, terrainPanSpeed, terrainPanVector, type TerrainPanVector } from './terrainPan'

// Typing in a form control or navigating a dialog keeps its own arrow-key behavior.
const handlesKeys = 'input,textarea,select,[contenteditable],dialog'
// A hidden or throttled window may hand us a huge frame gap; never jump by it.
const longestFrame = 50

/** Pan a terrain scroller smoothly with WASD / arrow keys while `host` has focus. */
export function useTerrainKeyboardPan(
  viewport: RefObject<HTMLDivElement | null>,
  host: Window | null | undefined,
  enabled = true,
  onStart?: () => void,
) {
  useEffect(() => {
    if (!host || !enabled) return
    const pressed = new Map<string, TerrainPanVector>()
    let frame = 0
    let last = 0
    let fast = false
    const remainder = {x:0,y:0}

    function tick(now: number) {
      frame = 0
      const box = viewport.current
      if (!box || !pressed.size) {
        pressed.clear()
        return
      }
      let x = 0, y = 0
      for (const direction of pressed.values()) {
        // Two keys aiming the same way still move at a single-key speed.
        x = Math.sign(x + direction.x)
        y = Math.sign(y + direction.y)
      }
      frame = host!.requestAnimationFrame(tick)
      // Keep diagonal movement the same speed as a single axis.
      const diagonal = x && y ? Math.SQRT1_2 : 1
      const elapsed = Math.min(longestFrame, Math.max(0, now - last))
      if (now <= last) return
      last = now
      const distance = terrainPanSpeed(fast) * elapsed / 1000
      if (x || y) panStep(box,remainder,x * diagonal * distance,y * diagonal * distance)
    }

    function cancelFrame() {
      if (frame) host!.cancelAnimationFrame(frame)
      frame = 0
      last = 0
    }

    function keydown(event: KeyboardEvent) {
      if (event.key === 'Shift') {
        fast = true
        return
      }
      if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.defaultPrevented) return
      const direction = terrainPanVector(event.key, event.code)
      if (!direction) return
      if ((event.target as Element | null)?.closest?.(handlesKeys)) return
      if (!viewport.current) return
      event.preventDefault()
      const id = event.code || event.key
      fast = event.shiftKey
      if (pressed.has(id)) return
      pressed.set(id, direction)
      onStart?.()
      if (!frame) {
        remainder.x = remainder.y = 0
        last = host!.performance.now()
        frame = host!.requestAnimationFrame(tick)
      }
    }

    function keyup(event: KeyboardEvent) {
      if (event.key === 'Shift') {
        fast = false
        return
      }
      pressed.delete(event.code || event.key)
      if (!pressed.size) cancelFrame()
    }

    function release() {
      pressed.clear()
      fast = false
      cancelFrame()
    }

    function visibility() {
      if (host!.document.hidden) release()
    }

    host.addEventListener('keydown', keydown)
    host.addEventListener('keyup', keyup)
    host.addEventListener('blur', release)
    host.document.addEventListener('visibilitychange', visibility)
    return () => {
      host.removeEventListener('keydown', keydown)
      host.removeEventListener('keyup', keyup)
      host.removeEventListener('blur', release)
      host.document.removeEventListener('visibilitychange', visibility)
      cancelFrame()
    }
  }, [host, enabled, viewport, onStart])
}
