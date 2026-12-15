import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Menus } from './Shell'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Download, Film, FolderOpen, Grid2x2, HardDrive,
  Image, Images, LoaderCircle, PackageOpen, Plug, RefreshCw, SearchX, X, CirclePlay } from 'lucide-react'
import { SearchField } from './SearchField'
import { Wardrobe } from './Wardrobe'
import { usePopup } from './usePopup'
import './resourceLibrary.css'

type Mode = 'local' | 'mod'
type Resource = { name:string; type:'KAnim' | 'Sprite' | 'Texture'; source:string; bundle:string }
type Catalog = { version:number; path:string; items:Resource[] }
type Preview = { version:number; index:number; image?:string; width?:number; height?:number; error?:string }
export type ResourceState = {
  bridgeStatus?:'missing' | 'installed' | 'enabled'; installingBridge?:boolean
  localCatalog?:Catalog; modCatalog?:Catalog
  resourceBusy?:string; localError?:string; modError?:string; resourcePreview?:Preview
}
type Send = (action:string, field?:string, index?:number) => void
const types = {
  KAnim: {label:'KAnim', icon:Film}, Texture: {label:'贴图', icon:Image}, Sprite: {label:'精灵', icon:Images}
}
const pageSize = 80

function LibraryFilter<T extends string>({label, all, options, value, change, format = key => key}: {
  label:string; all:string; options:T[]; value:string; change:(value:string) => void; format?:(key:T) => string
}) {
  const {panel, show, trigger, popup, dismiss, navigate} = usePopup()
  const choices = [{key:'', text:all}, ...options.map(key => ({key, text:format(key)}))]
  const current = choices.find(item => item.key === value)?.text ?? all
  return <>
    <button className="input-field library-filter" ref={trigger} aria-label={`${label}：${current}`}
      aria-haspopup="menu" aria-expanded={!!panel} onClick={() => show(panel ? null : 'list')}
      onKeyDown={event => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault()
          show('list')
        }
      }}>
      <span>{current}</span><ChevronDown/>
    </button>
    {panel && createPortal(<div ref={popup} className="color-popover color-list library-options" role="menu"
      aria-label={label} onKeyDown={navigate}>
      {choices.map(({key, text}) => <button key={key} role="menuitemradio" aria-checked={key === value}
        onClick={() => { if (key !== value) change(key); dismiss() }}>
        <div>{text}</div>{key === value && <Check/>}
      </button>)}
    </div>, document.body)}
  </>
}

type LibraryState = ResourceState & {running:boolean}

export function useResourceActions(state:LibraryState, send:Send) {
  const [mode, setMode] = useState<Mode>('local')
  const [index, setIndex] = useState(-1)
  const [showWardrobe, setShowWardrobe] = useState(false)
  const local = mode === 'local'
  const catalog = local ? state.localCatalog : state.modCatalog
  const blocked = state.running || !!state.resourceBusy
  const current = catalog?.items[index]
  const menu: Menus[string] = [
    {text:'本地游戏', action:local ? undefined : () => setMode('local')},
    {text:'游戏连接', action:local ? () => setMode('mod') : undefined},
    null
  ]
  if (state.resourceBusy) {
    menu.push({text:'取消当前操作', action:() => send('cancel')})
  } else if (local) {
    menu.push({text:'选择目录…', action:blocked ? undefined : () => send('pickGame')},
      {text:'自动识别', action:blocked ? undefined : () => send('scan')})
  } else {
    if (!catalog && state.bridgeStatus !== 'enabled' && (state.bridgeStatus || state.modError)) {
      menu.push({text:state.bridgeStatus === 'installed' ? '启用资源桥' : '安装并启用资源桥',
        action:blocked || state.installingBridge ? undefined : () => send('installBridge')})
    }
    menu.push({text:catalog ? '刷新资源' : '连接游戏', action:blocked ? undefined : () => send('refresh')})
  }
  const anim = current?.type === 'KAnim'
  menu.push(null, {text:current && !anim ? '导出 PNG…' : '导出所选资源…',
    action:blocked || !current ? undefined : () => send('export', String(catalog.version), index)},
    {text:'预览动画', action:blocked || !catalog || !anim ? undefined : () => send('previewAnimation', String(catalog.version), index)})
  menu.push(null, {text:'套装显示', action:() => setShowWardrobe(true)})
  return {menu, library:{mode, setMode, setIndex, catalog, blocked, showWardrobe, setShowWardrobe}}
}

export function ResourceLibrary({active, state, send, library}: {
  active:boolean; state:LibraryState; send:Send; library:ReturnType<typeof useResourceActions>['library']
}) {
  const {mode, setMode, setIndex, catalog, blocked} = library
  const entered = useRef(false)
  const {localCatalog, modCatalog, resourceBusy, resourcePreview} = state
  const local = mode === 'local'
  const error = local ? state.localError : state.modError
  const scan = useEffectEvent(() => send('scan'))
  const checkBridge = useEffectEvent(() => { if (!state.installingBridge) send('bridgeStatus') })
  useEffect(() => {
    if (active && !local) checkBridge()
  }, [active, local])
  useEffect(() => {
    if (!active || !local || entered.current || blocked) return
    entered.current = true
    if (!localCatalog && !error) scan()
  }, [active, local, blocked, localCatalog, error])

  const loading = resourceBusy === mode && !catalog?.items.length
  const status = resourceBusy === 'mod' ? '正在处理游戏连接资源…' : '正在处理本地资源…'
  const enabled = state.bridgeStatus === 'enabled'
  const waiting = active && !local && enabled && !catalog?.items.length && !state.installingBridge
  const connect = useEffectEvent(() => { if (!blocked) send('autoConnect') })
  useEffect(() => {
    if (!waiting) return
    connect()
    const timer = window.setInterval(connect, 3000)
    return () => {
      window.clearInterval(timer)
      stopConnecting()
    }
  }, [waiting])
  const stopConnecting = useEffectEvent(() => send('stopConnecting'))
  const hint = local ? '从本地游戏目录读取，无需启动 ONI。' : enabled ? '资源桥已启用 · 本体和眼冒金星' : 'ONI Resource Bridge'
  return <div className="workpage resource-library" hidden={!active}>
    {active && library.showWardrobe && <Wardrobe close={() => library.setShowWardrobe(false)}/>}
    <div className="library-heading">
      <h1>ONI 资源库</h1>
      <div className="library-modes" role="group" aria-label="读取方式">
        <button aria-pressed={local} onClick={() => setMode('local')}><HardDrive/>本地游戏</button>
        <button aria-pressed={!local} onClick={() => setMode('mod')}><Plug/>游戏连接<span>需要 Mod</span></button>
      </div>
      <div className="library-status" role="status">
        {loading ? hint : resourceBusy ? <><LoaderCircle className="library-spinner"/>{status}</> :
          error && !!catalog?.items.length ? <><CircleAlert/><span data-tip={error}>{error}</span></> :
          !local && state.installingBridge ? '正在配置资源桥…' : blocked ? '其他任务正在运行，请稍候…' :
          <span data-tip={catalog?.path}>{catalog?.path || hint}</span>}
      </div>
      <div className="library-actions">
        {resourceBusy ? <button onClick={() => send('cancel')}><X/>取消</button> : local ? <>
          <button disabled={blocked} onClick={() => send('pickGame')}><FolderOpen/>选择目录</button>
          <button disabled={blocked} onClick={() => send('scan')}><RefreshCw/>自动识别</button>
        </> : <button disabled={blocked} onClick={() => send('refresh')}><RefreshCw/>{catalog ? '刷新资源' : '连接游戏'}</button>}
      </div>
    </div>
    {!catalog?.items.length && <div className="library-empty" role="status">
      {loading ? <><LoaderCircle className="library-spinner"/>{local ? '正在读取本地资源…' : '正在连接游戏…'}</>
        : !local && state.installingBridge ? <><LoaderCircle className="library-spinner"/>正在安装并启用资源桥…</>
        : !local && !enabled && !catalog ? <>
          {error ? <><CircleAlert/>{error}</> : <><PackageOpen/>{state.bridgeStatus === 'installed' ? '资源桥尚未在所有模式启用' : state.bridgeStatus ? '尚未安装资源桥 Mod' : '正在检查资源桥…'}</>}
          {(state.bridgeStatus || error) && <button className="accent" disabled={blocked} onClick={() => send('installBridge')}>
            {state.bridgeStatus === 'installed' ? <><Check/>一键启用</> : <><Download/>一键安装并启用</>}
          </button>}
        </> : error ? <><CircleAlert/>{error}</>
        : waiting ? <><Plug/>等待《缺氧》资源就绪，正在自动连接…</>
        : catalog ? <><PackageOpen/>未找到可用资源</>
        : local ? <><FolderOpen/>自动识别或选择 ONI 游戏目录</>
        : <><Plug/>等待《缺氧》连接</>}
    </div>}
    {[localCatalog, modCatalog].map(source => source?.items.length ?
      <CatalogView key={source.version} catalog={source} active={active && source === catalog}
        preview={resourcePreview} blocked={blocked} send={send} setIndex={setIndex}/> : null)}
  </div>
}

function Thumbnail({version, index, type}: {version:number; index:number; type:Resource['type']}) {
  const box = useRef<HTMLSpanElement>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      setStatus('loading')
    })
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  const Icon = types[type].icon
  return <span className="library-thumb" ref={box} aria-hidden="true">
    {status !== 'ready' && <Icon/>}
    {(status === 'loading' || status === 'ready') && <img alt="" draggable={false} hidden={status !== 'ready'}
      src={`https://sprites.example/thumb/${version}/${index}`} onLoad={() => setStatus('ready')} onError={() => setStatus('failed')}/>}
  </span>
}

function CatalogView({catalog, active, blocked, preview, send, setIndex}: {
  catalog:Catalog; active:boolean; blocked:boolean; preview?:Preview; send:Send; setIndex:(index:number) => void
}) {
  const {items, version} = catalog
  const [query, search] = useState('')
  const [source, setSource] = useState('')
  const [bundle, setBundle] = useState('')
  const [type, setType] = useState('')
  const [page, setPage] = useState(1)
  const [selected, select] = useState(0)
  // Rows animate on page and filter changes, but not while the user types: the
  // list remounts on every keystroke, and a cascade per keystroke reads as flicker.
  const [enter, setEnter] = useState(true)
  const {sources, bundles, formats, text} = useMemo(() => ({
    sources: [...new Set(items.map(item => item.source))].filter(Boolean).sort(),
    bundles: [...new Set(items.map(item => item.bundle))].filter(Boolean).sort(),
    formats: [...new Set(items.map(item => item.type))],
    text: items.map(item => `${item.name}\n${item.bundle}`.toLowerCase())
  }), [items])
  const term = query.trim().toLowerCase()
  // 翻页和筛选只改变可见索引，预览和导出始终使用目录原始索引。
  const matches = useMemo(() => {
    const result:number[] = []
    items.forEach((item, index) => {
      if ((!type || type === item.type) && (!source || source === item.source) &&
        (!bundle || bundle === item.bundle) && (!term || text[index].includes(term))) result.push(index)
    })
    return result
  }, [items, text, type, source, bundle, term])
  const pageCount = Math.ceil(matches.length / pageSize)
  const start = (page - 1) * pageSize
  const visible = matches.slice(start, start + pageSize)
  const index = visible[selected]
  const current = items[index]
  useLayoutEffect(() => {
    if (active) setIndex(index ?? -1)
  }, [active, index, setIndex])
  function go(next:number) {
    setEnter(true)
    setPage(next)
    select(0)
  }
  function reset() {
    search('')
    setType('')
    setSource('')
    setBundle('')
    go(1)
  }
  return <div className="library-grid" hidden={!active}>
    <div className="library-browser">
      <div className="library-filters">
        <SearchField placeholder="搜索名称或资源包" value={query} onChange={value => {search(value); go(1); setEnter(false)}}/>
        {sources.length > 1 && <LibraryFilter label="资源来源" all="全部来源" options={sources} value={source}
          change={key => {setSource(key); go(1)}}/>}
        {bundles.length > 0 && <LibraryFilter label="资源包" all="全部资源包" options={bundles} value={bundle}
          change={key => {setBundle(key); go(1)}}/>}
        <LibraryFilter label="资源类型" all="全部类型" options={formats} value={type} format={key => types[key].label}
          change={key => {setType(key); go(1)}}/>
      </div>
      {current ? <div className={'library-list' + (enter ? ' stagger' : '')} key={JSON.stringify([active, page, source, bundle, type])}
        onKeyDown={event => {
          const next = event.key === 'ArrowDown' ? selected + 1 : event.key === 'ArrowUp' ? selected - 1 : -1
          if (next < 0 || next >= visible.length) return
          event.preventDefault()
          select(next)
          event.currentTarget.querySelectorAll('button')[next].focus()
        }}>
        {visible.map((offset, row) => {
          const item = items[offset]
          return <button key={offset} aria-current={index === offset} tabIndex={index === offset ? 0 : -1}
            data-tip={item.name} onClick={() => select(row)}>
            <Thumbnail version={version} index={offset} type={item.type}/>
            <span className="library-item">{item.name}<small>{[item.source, item.bundle].filter(Boolean).join(' · ')}</small></span>
            <span className="library-kind">{types[item.type].label}</span>
          </button>
        })}
      </div> : <div className="library-empty"><SearchX/>没有匹配的资源<button onClick={reset}>清除筛选</button></div>}
      <div className="library-pages">
        <span role="status">{matches.length === items.length ? `共 ${items.length} 项` : `${matches.length} / ${items.length} 项`}</span>
        {pageCount > 0 && <>
          <button aria-label="上一页" disabled={page === 1} onClick={() => go(page - 1)}><ChevronLeft/></button>
          <input key={page} type="number" aria-label="页码" min={1} max={pageCount} defaultValue={page}
            onFocus={event => event.currentTarget.select()}
            onKeyDown={event => {
              if (event.key === 'Escape') event.currentTarget.value = String(page)
              if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
            }}
            onBlur={({currentTarget}) => {
              const next = currentTarget.valueAsNumber
              if (currentTarget.validity.valid && Number.isInteger(next) && next !== page) go(next)
              else currentTarget.value = String(page)
            }}/>
          / {pageCount}
          <button aria-label="下一页" disabled={page === pageCount} onClick={() => go(page + 1)}><ChevronRight/></button>
        </>}
      </div>
    </div>
    <div className="library-detail">
      {current ? <Inspector key={index} item={current} version={version} index={index} active={active}
        preview={preview?.version === version && preview.index === index ? preview : undefined} blocked={blocked} send={send}/>
        : <div className="library-empty"><Image/>暂无可预览的资源</div>}
    </div>
  </div>
}

function Inspector({item, version, index, active, blocked, preview, send}: {
  item:Resource; version:number; index:number; active:boolean; blocked:boolean; preview?:Preview; send:Send
}) {
  const [failed, setFailed] = useState<Preview>()
  const [grid, setGrid] = useState(true)
  const load = useEffectEvent(() => send('resourcePreview', String(version), index))
  useEffect(() => {
    if (!active || blocked || preview) return
    const timer = window.setTimeout(load, 180)
    return () => window.clearTimeout(timer)
  }, [active, blocked, preview, version, index])
  const anim = item.type === 'KAnim'
  return <>
    <div className="library-preview-title">贴图预览
      {preview?.width && preview.height ? <small>{preview.width} × {preview.height} px</small> : null}
      <button aria-label="透明网格" aria-pressed={grid} onClick={() => setGrid(!grid)}><Grid2x2/></button>
    </div>
    <div className="library-stage" data-grid={grid}>
      {!preview ? <div className="library-empty" role="status"><LoaderCircle className="library-spinner"/>正在加载预览…</div>
        : failed === preview || preview.error || !preview.image ? <div className="library-empty" role="status">
          <CircleAlert/>{preview.error || '贴图加载失败'}
          <button disabled={blocked} onClick={() => send('resourcePreview', String(version), index)}>重新加载</button>
        </div> : <img src={preview.image} alt={item.name} onError={() => setFailed(preview)} draggable={false}/>}
    </div>
    <h2 data-tip={item.name}>{item.name}</h2>
    <dl>
      <dt>资源类型</dt><dd>{types[item.type].label}</dd>
      <dt>来源</dt><dd data-tip={item.source}>{item.source || '—'}</dd>
      <dt>资源包</dt><dd data-tip={item.bundle}>{item.bundle || '—'}</dd>
    </dl>
    <div className="library-commands">
      <button className="accent" disabled={blocked} onClick={() => send('export', String(version), index)}
        data-tip={anim ? '导出 PNG + Anim + Build' : undefined}><Download/>{anim ? '导出' : '导出 PNG'}</button>
      {anim && <button className="accent" disabled={blocked} onClick={() => send('previewAnimation', String(version), index)}>
        <CirclePlay/>预览</button>}
    </div>
  </>
}
