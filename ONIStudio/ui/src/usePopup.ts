import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

export function usePopup() {
  const [panel, show] = useState<'list' | 'picker' | 'themes' | 'fonts' | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)

  function dismiss() {
    show(null)
    trigger.current?.focus({preventScroll:true})
  }

  useLayoutEffect(() => {
    const box = popup.current
    const button = trigger.current
    if (!box || !button) return
    const rect = button.getBoundingClientRect()
    const below = rect.bottom + 5
    const aboveSpace = rect.top - 13
    const belowSpace = innerHeight - below - 8
    const above = panel === 'fonts' ? aboveSpace >= 180 || aboveSpace > belowSpace :
      box.offsetHeight > belowSpace && aboveSpace > belowSpace
    box.style.maxHeight = Math.max(100, above ? aboveSpace : belowSpace) + 'px'
    const top = above ? rect.top - box.offsetHeight - 5 : below
    box.style.top = Math.max(8, top) + 'px'
    box.style.left = Math.max(8, rect.right - box.offsetWidth) + 'px'
    const active = box.querySelector<HTMLElement>('[aria-checked=true], [role=slider]') ?? box.querySelector('button')
    active?.focus({preventScroll:true})
    if (active && panel === 'fonts') box.scrollTop = active.offsetTop - box.clientHeight / 2
    const events = new AbortController()
    const options = {signal:events.signal, capture:true}
    function outside(event:Event) {
      if (event.target instanceof Node && !box!.contains(event.target) && !button!.contains(event.target)) show(null)
    }
    document.addEventListener('pointerdown', outside, options)
    document.addEventListener('focusin', outside, options)
    document.addEventListener('scroll', outside, options)
    window.addEventListener('resize', () => show(null), options)
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        dismiss()
      }
    }, options)
    return () => events.abort()
  }, [panel])

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (panel === 'picker' || !['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return
    event.preventDefault()
    const items = Array.from(event.currentTarget.querySelectorAll('button'))
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
      (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
    items[next].focus()
  }
  return {panel, show, trigger, popup, dismiss, navigate}
}
