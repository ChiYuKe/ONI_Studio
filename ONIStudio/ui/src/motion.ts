import { useSyncExternalStore } from 'react'

// One switch for every interface animation. The <html data-motion> attribute is
// the single source of truth: studio.css stops transitions and keyframes when it
// is "off", and scripted animations should check motionEnabled() before running.
export const motionKey = 'studio.motion'

const listeners = new Set<() => void>()
let enabled = true

function stored(): boolean | undefined {
  try {
    const value = localStorage.getItem(motionKey)
    return value === 'on' ? true : value === 'off' ? false : undefined
  } catch { return undefined }
}

function system() {
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function publish(next: boolean) {
  enabled = next
  document.documentElement.dataset.motion = next ? 'on' : 'off'
  for (const listener of listeners) listener()
}

export function motionEnabled() {
  return enabled
}

export function setMotion(next: boolean) {
  publish(next)
  try { localStorage.setItem(motionKey, next ? 'on' : 'off') } catch {}
}

export function initMotion() {
  // Until the user picks a value, follow the Windows "reduce motion" preference.
  publish(stored() ?? system())
  // The advanced editor is a second window on the same origin; keep it in sync.
  window.addEventListener('storage', event => {
    if (event.key !== motionKey) return
    const next = event.newValue === 'on' ? true : event.newValue === 'off' ? false : system()
    if (next !== enabled) publish(next)
  })
  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => {
    if (stored() !== undefined) return
    const next = system()
    if (next !== enabled) publish(next)
  })
}

export function useMotion() {
  const state = useSyncExternalStore(
    listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
    () => enabled,
    () => true)
  return [state, setMotion] as const
}
