// Shared keyboard pan and fling maths for the terrain viewports. The save
// editor runs in its own window while template previews live in the main
// window, so the helpers stay independent of either document.
export type TerrainPanVector = { x: -1 | 0 | 1; y: -1 | 0 | 1 }
export type TerrainVelocity = { x: number; y: number }
export type PanSample = { x: number; y: number; time: number }

// Keyboard panning is a continuous scroll (CSS pixels per second).
export const TERRAIN_PAN_SPEED = 640
export const TERRAIN_PAN_FAST_SPEED = 1440

// Pointer samples within this window define the release velocity of a fling.
// Letting go after a longer pause carries no momentum.
export const TERRAIN_FLING_WINDOW = 100
export const TERRAIN_FLING_IDLE = 60
export const TERRAIN_FLING_FRICTION = 4.2
export const TERRAIN_FLING_MIN_SPEED = 180
export const TERRAIN_FLING_MAX_SPEED = 4000
export const TERRAIN_FLING_STOP_SPEED = 24

// Chromium rounds scroll offsets to device pixels. Carry the remainder into
// the next frame so slow motion doesn't stall on high-refresh displays.
export function panStep(box:HTMLElement, remainder:TerrainVelocity, dx:number, dy:number) {
  const x=box.scrollLeft+dx+remainder.x
  const y=box.scrollTop+dy+remainder.y
  box.scrollTo(x,y)
  remainder.x=Math.abs(x-box.scrollLeft)<1 ? x-box.scrollLeft : 0
  remainder.y=Math.abs(y-box.scrollTop)<1 ? y-box.scrollTop : 0
}

const directions: Record<string, TerrainPanVector> = {
  w: { x: 0, y: -1 }, arrowup: { x: 0, y: -1 },
  s: { x: 0, y: 1 }, arrowdown: { x: 0, y: 1 },
  a: { x: -1, y: 0 }, arrowleft: { x: -1, y: 0 },
  d: { x: 1, y: 0 }, arrowright: { x: 1, y: 0 },
}
const physical: Record<string, string> = { KeyW: 'w', KeyS: 's', KeyA: 'a', KeyD: 'd' }

/** Map WASD (by physical key) and arrow keys to the viewport scroll offset direction. */
export function terrainPanVector(key: string, code = ''): TerrainPanVector | null {
  // The physical code keeps WASD working under non-Latin input methods and layouts.
  const name = (physical[code] ?? key).toLowerCase()
  return directions[name] ?? null
}

export function terrainPanSpeed(fast: boolean) {
  return fast ? TERRAIN_PAN_FAST_SPEED : TERRAIN_PAN_SPEED
}

/** Keep only recent pointer positions, so a long drag is flung by its ending. */
export function addPanSample(samples: PanSample[], x: number, y: number, time: number) {
  samples.push({ x, y, time })
  while (samples.length > 2 && time - samples[0].time > TERRAIN_FLING_WINDOW) samples.shift()
}

/**
 * Pointer velocity (px/s) when a drag is released. Average the recent samples
 * so a single jittery event cannot dominate; a pause before release gives zero.
 */
export function panFlingVelocity(samples: readonly PanSample[], releaseTime: number): TerrainVelocity {
  if (samples.length < 2) return { x: 0, y: 0 }
  const last = samples[samples.length - 1]
  if (releaseTime - last.time > TERRAIN_FLING_IDLE) return { x: 0, y: 0 }
  let first = last
  for (let i = samples.length - 2; i >= 0; i--) {
    if (last.time - samples[i].time > TERRAIN_FLING_WINDOW) break
    first = samples[i]
  }
  const elapsed = last.time - first.time
  if (elapsed <= 0) return { x: 0, y: 0 }
  return { x: (last.x - first.x) * 1000 / elapsed, y: (last.y - first.y) * 1000 / elapsed }
}
