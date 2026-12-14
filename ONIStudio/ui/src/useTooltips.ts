import { useEffect } from 'react'

function target(node: EventTarget | null) {
  return node instanceof Element ? node.closest<HTMLElement>('[data-tip], button[aria-label]') : null
}

export function useTooltips() {
  useEffect(() => {
    const bubble = document.createElement('div')
    bubble.className = 'bubble'
    bubble.setAttribute('role', 'tooltip')
    let timer = 0
    let active: HTMLElement | null = null

    function hide() {
      window.clearTimeout(timer)
      bubble.remove()
      active = null
    }

    function enter(event: PointerEvent) {
      const el = target(event.target)
      if (!el || el === active) return
      if (event.buttons || event.pointerType === 'touch') return
      hide()
      active = el
      const y = event.clientY
      timer = window.setTimeout(() => {
        const text = el.dataset.tip || el.getAttribute('aria-label')
        if (!text || !el.getClientRects().length) return hide()
        bubble.textContent = text
        bubble.classList.toggle('multiline', text.includes('\n'))
        if (el.dataset.shortcut) {
          const key = document.createElement('kbd')
          key.textContent = el.dataset.shortcut
          bubble.append(key)
        }
        const rect = el.getBoundingClientRect()
        bubble.style.left = bubble.style.top = '0px'
        ;(el.closest('dialog') ?? document.body).append(bubble)
        const {width, height} = bubble.getBoundingClientRect()
        let left = rect.left + (rect.width - width) / 2
        let top = rect.bottom + 6
        if (top + height > innerHeight - 8) top = rect.top - height - 6
        if (el.closest('.timing-options') && rect.right + width + 20 <= innerWidth) {
          left = rect.right + 12
          top = rect.top + (rect.height - height) / 2
        } else if (el.matches('.divider')) {
          left = el.matches('.left') ? rect.right + 10 : rect.left - width - 10
          top = y - height / 2
        }
        bubble.style.left = Math.round(Math.max(8, Math.min(left, innerWidth - width - 8))) + 'px'
        bubble.style.top = Math.round(Math.max(8, Math.min(top, innerHeight - height - 8))) + 'px'
      }, 350)
    }

    function leave(event: PointerEvent) {
      if (active && target(event.target) === active && target(event.relatedTarget) !== active) hide()
    }

    const controller = new AbortController()
    const options = {capture:true, signal:controller.signal}
    document.addEventListener('pointerover', enter, options)
    document.addEventListener('pointerout', leave, options)
    for (const type of ['scroll', 'pointerdown', 'keydown', 'close']) document.addEventListener(type, hide, options)
    window.addEventListener('resize', hide, options)
    window.addEventListener('blur', hide, options)
    return () => {
      controller.abort()
      hide()
    }
  }, [])
}
