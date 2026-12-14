import { createContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Copy, Minus, Pin, Square, X } from 'lucide-react'

type Tool = '资源'
const defaults = { left: 238, right: 228, inspector: true, tool: '资源' as Tool | null }
type Layout = typeof defaults

export function useLayout() {
  const [layout, update] = useState<Layout>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('studio.layout') ?? 'null')
      if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.right)
        && (saved.tool === null || saved.tool === '资源')) return saved
    } catch {}
    return defaults
  })
  const container = useRef<HTMLElement>(null)
  const [width, resize] = useState(window.innerWidth)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) resize(Math.floor(entry.contentRect.width))
    })
    observer.observe(container.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const timer = setTimeout(() => localStorage.setItem('studio.layout', JSON.stringify(layout)), 120)
    return () => clearTimeout(timer)
  }, [layout])

  const min = width < 820 ? 158 : 184
  const count = Number(!!layout.tool) + Number(layout.inspector)
  const available = Math.max(count * min, width - Math.min(520, Math.round(width * .55)))
  const requestedLeft = layout.tool ? Math.max(0, layout.left - min) : 0
  const requestedRight = layout.inspector ? Math.max(0, layout.right - min) : 0
  const scale = Math.min(1, (available - count * min) / Math.max(1, requestedLeft + requestedRight))
  const left = layout.tool ? min + Math.round(requestedLeft * scale) : 0
  const right = layout.inspector ? Math.min(available - left, min + Math.round(requestedRight * scale)) : 0
  const limit = (side: 'left' | 'right') => Math.min(520, available - (side === 'left' ? right : left))
  function adjust(side: 'left' | 'right', size: number) {
    update(previous => ({...previous, [side]: Math.max(min, Math.min(size, limit(side))),
      ...(side === 'left' && right ? {right} : side === 'right' && left ? {left} : {})}))
  }
  return {container, left, right, min, limit, tool: layout.tool, adjust,
    reset: () => update(defaults),
    open: (tool: Tool | null) => update(previous => ({...previous, tool})),
    toggleInspector: () => update(previous => ({...previous, inspector: !previous.inspector}))}
}

type Panels = ReturnType<typeof useLayout>

export function Divider({side, panels}: {side: 'left' | 'right'; panels: Panels}) {
  return <ResizeHandle side={side} label={side === 'left' ? '左侧面板宽度' : '右侧面板宽度'}
    width={panels[side]} min={panels.min} max={panels.limit(side)} reset={() => panels.adjust(side, defaults[side])}
    resize={width => panels.adjust(side, width)}/>
}

export function ResizeHandle({side, label, width, min, max, reset, resize}: {
  side: 'left' | 'right'; label: string; width: number; min: number; max: number
  reset: () => void; resize: (width: number) => void
}) {
  const start = useRef(0)
  const direction = side === 'left' ? 1 : -1
  const hint = '拖动调整宽度，双击重置'
  return <div role="separator" aria-label={label} aria-description={hint} data-tip={hint}
    aria-orientation="vertical" aria-valuenow={width} aria-valuemin={min} aria-valuemax={max}
    tabIndex={0} className={'divider ' + side}
    onDoubleClick={reset}
    onKeyDown={event => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.stopPropagation()
        event.preventDefault()
        resize(width + direction * (event.key === 'ArrowRight' ? 10 : -10))
      }
    }}
    onPointerDown={event => {
      if (event.button !== 0) return
      start.current = width - event.clientX * direction
      event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        resize(start.current + event.clientX * direction)
      } else {
        event.currentTarget.style.setProperty('--grip-y', event.nativeEvent.offsetY + 'px')
      }
    }}>
  </div>
}

type Bridge = EventTarget & {
  postMessage: (value: string | object) => void
  postMessageWithAdditionalObjects: (value: object, files: File[]) => void
}
export const windowBridge = (host:Window) => (host as Window & { chrome?: { webview?: Bridge } }).chrome?.webview
export const native = windowBridge(window)
export type Menus = Record<string, ({text: string; action?: () => void; shortcut?: string; alternate?: string} | null)[]>
export const PreviewMenu = createContext<(items: Menus[string]) => void>(() => {})

export function Titlebar({host=window,menus, maximized, pinned, onPin, children, afterMenus, menuDisabled=false, bindShortcuts=true}: {
  host?:Window; pinned: boolean; onPin: () => void
  menus: Menus; maximized: boolean; children?: React.ReactNode; afterMenus?: React.ReactNode; menuDisabled?: boolean; bindShortcuts?: boolean
}) {
  const bridge = windowBridge(host)
  const [menu, show] = useState('')
  const group = useRef<HTMLDivElement>(null)
  if (menu && (menuDisabled || !menus[menu])) show('')
  useEffect(() => {
    function dismiss(event: Event) {
      if (event.type==='blur' || !group.current?.contains(event.target as Node)) show('')
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') show('')
      if (!bindShortcuts || event.altKey || event.metaKey || event.isComposing) return
      const key = event.code === 'Slash' ? '/' : event.key.toUpperCase()
      const shortcut = (event.ctrlKey ? 'Ctrl+' : '') + (event.shiftKey ? 'Shift+' : '') + key
      const item = Object.values(menus).flat().find(entry => entry?.shortcut === shortcut || entry?.alternate === shortcut)
      if (!item?.action) return
      event.preventDefault()
      if (event.repeat) return
      show('')
      item.action()
    }
    host.addEventListener('pointerdown', dismiss)
    host.addEventListener('blur', dismiss)
    host.addEventListener('keydown', handleKey)
    return () => {
      host.removeEventListener('pointerdown', dismiss)
      host.removeEventListener('blur', dismiss)
      host.removeEventListener('keydown', handleKey)
    }
  }, [host,menus,bindShortcuts])
  return <header className={bridge && !maximized ? 'resizable' : undefined}>
    {children}
    <div className="menus" inert={menuDisabled} ref={group} role="navigation" aria-label="主菜单"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) show('') }}>
      {Object.keys(menus).map(label => <div key={label}>
        <button aria-expanded={menu === label} onClick={() => show(menu === label ? '' : label)}
          onPointerEnter={() => menu && show(label)}>{label}</button>
        {menu === label && <div className="popup">
          {menus[label].map((item,index) => item
            ? <button key={item.text} disabled={!item.action} onClick={() => {show(''); item.action?.()}}>
                {item.text}{item.shortcut && <kbd>{item.shortcut}</kbd>}
              </button>
            : <hr key={index}/>)}
        </div>}
      </div>)}
    </div>
    {afterMenus}
    <CaptionButtons {...{bridge,maximized,pinned,onPin}}/>
  </header>
}

export function CaptionButtons({bridge,maximized,pinned,onPin}: {
  bridge?:Bridge; maximized:boolean; pinned?:boolean; onPin?:()=>void
}) {
  if (!bridge) return null
  return <div className="caption"
      onPointerLeave={() => bridge.postMessage('caption-clear')}>
      {onPin && <button aria-label={pinned ? '取消置顶' : '窗口置顶'} aria-pressed={pinned}
        onPointerEnter={() => bridge.postMessage('caption-pin')} onClick={onPin}>
        <Pin fill={pinned ? 'currentColor' : 'none'}/>
      </button>}
      <button aria-label="最小化" onPointerEnter={() => bridge.postMessage('caption-min')} onClick={() => bridge.postMessage('minimize')}><Minus/></button>
      <button aria-label={maximized?'还原':'最大化'} onPointerEnter={() => bridge.postMessage('caption-max')} onClick={() => bridge.postMessage('maximize')}>
        {maximized ? <Copy/> : <Square/>}</button>
      <button aria-label="关闭" onPointerEnter={() => bridge.postMessage('caption-close')} onClick={() => bridge.postMessage('close')}><X/></button>
    </div>
}
