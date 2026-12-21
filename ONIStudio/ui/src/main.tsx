import { createRoot } from 'react-dom/client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Box, ChevronRight, Clapperboard, Eye, EyeOff, Film, FolderOpen, Grid2x2, Layers, Maximize, Minimize, Minus, PanelLeft, PanelRight, Plus, Ruler, Scan, PencilRuler, UserRound, X } from 'lucide-react'
import { SearchField } from './SearchField'
import { Canvas, Thumbnail, origin, zoomAt } from './PreviewCanvas'
import { AnimationEditor } from './AnimationEditor'
import { fromAsset } from './keyframes'
import { Timeline } from './Timeline'
import { originalTiming, type Timing } from './TimingDialog'
import { type Asset, type Bank } from './animation'
import { usePreviewExport } from './usePreviewExport'
import { GifExportDialog } from './GifExportDialog'
import { ScmlExportDialog, type ScmlExportPrompt } from './ScmlExportDialog'
import { initMotion } from './motion'
import './studio.css'
import './animations.css'

import { Divider, native, useLayout } from './Shell'

import { Studio } from './Studio'

function Workspace({asset: original, texture, busy, openFile, report, clear, scml}: {
  asset?: Asset; texture?: HTMLImageElement; busy: boolean; openFile: (files?: File[]) => void
  report: (message: string) => void; clear: () => void; scml: () => void
}) {
  const panels = useLayout()
  const [dragging, drag] = useState(false)
  const [focused, focus] = useState(false)
  const showList = !focused && !!panels.left
  const showInspector = !focused && !!panels.right
  const stage = useRef<HTMLDivElement>(null)
  const [withDupe, showDupe] = useState(true)
  const [clipIndex, select] = useState(0)
  const asset = useMemo(() => {
    if (withDupe || !original?.sourceSize) return original
    const height = original.sourceSize[1]
    // The original atlas occupies the top section. Keep native sprites even
    // when a shared symbol has the same name in another frame.
    return {...original, banks:original.banks.map(bank => ({...bank,
      frames:bank.frames.map(frame => frame.filter(sprite => sprite.source[1] < height))
    }))}
  },[original,withDupe])
  // Visibility changes only affect drawing. Keep camera bounds and playback tied to the full clip.
  const fullClip = original?.banks[clipIndex]
  const bank = asset?.banks[clipIndex]
  const [timings, setTimings] = useState(new Map<number, Timing>())
  const rates = useMemo(() => {
    const result = new Map<Bank, Timing>()
    asset?.banks.forEach((clip,i) => {
      const timing = timings.get(i)
      if (timing) result.set(clip,timing)
    })
    return result
  },[asset,timings])
  const timing = (bank && rates.get(bank)) ?? originalTiming(bank?.fps ?? 30)
  function applyTiming(value: Timing, all: boolean) {
    if (!bank || !asset) return
    const next = new Map(timings)
    if (all) asset.banks.forEach((_,i) => next.set(i,value))
    else next.set(clipIndex,value)
    setTimings(next)
  }
  const [query, search] = useState('')
  const [frame, seek] = useState(0)
  const [timelineScale, setTimelineScale] = useState(1)
  const [view, move] = useState(origin)
  const [grid, toggleGrid] = useState(true)
  const [rulers, toggleRulers] = useState(() => (localStorage.getItem('studio.rulers') ?? localStorage.getItem('studio.axes')) !== 'off')
  const [hidden, hide] = useState(new Set<string>())
  const [hoveredLayer, setHoveredLayer] = useState<string>()
  const [selectedLayer, setSelectedLayer] = useState<string>()
  const layers = useMemo(() => {
    const sprites = new Map<string, number[]>()
    for (const parts of bank?.frames ?? []) for (const sprite of parts) {
      if (!sprites.has(sprite.layer)) sprites.set(sprite.layer, sprite.source)
    }
    return [...sprites]
  }, [bank])
  const matches = useMemo(() => (asset?.banks ?? []).filter(item =>
    item.name.toLowerCase().includes(query.trim().toLowerCase())), [asset, query])

  function zoom(factor: number, horizontal = 0, vertical = 0) {
    move(previous => zoomAt(previous,factor,horizontal,vertical))
  }

  const [speed, changeSpeed] = useState(1)
  const [loop, repeat] = useState(true)
  const enabled = !busy && !!bank?.frames.length && layers.length > hidden.size
  const {progress, cancel, choosing, close, start} = usePreviewExport({name:asset?.name, bank, texture,
    canBrowse:!busy && !!asset?.banks.length, stage, hidden, enabled, report, clear, scml})

  return <main className="preview-editor" ref={panels.container}
    onDragOver={event => {
      event.preventDefault()
      const ready = !busy && event.dataTransfer.types.includes('Files')
      event.dataTransfer.dropEffect = ready ? 'copy' : 'none'
      drag(ready)
    }}
    onDragLeave={event => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) drag(false)
    }}
    onDrop={event => {
      drag(false)
      if (event.defaultPrevented) return
      event.preventDefault()
      const files = Array.from(event.dataTransfer.files)
      if (files.length && !busy) openFile(files)
    }}>
    {dragging && <div className="preview-drop"><span><FolderOpen/>松开以打开 KAnim 动画</span></div>}
    {choosing && asset && texture && <GifExportDialog {...{asset, bank, texture, hidden, rates, speed, loop, close, start}}/>}
    <nav className="preview-tools-bar" aria-label="预览工具">
      <button aria-label="动画列表" aria-expanded={showList} onClick={() => {
        focus(false); panels.open(showList ? null : '资源')
      }}><PanelLeft/></button>
      <button aria-label="打开动画" data-shortcut="Ctrl+O" disabled={busy} onClick={() => openFile()}>
        <FolderOpen/>{!asset && (busy ? '正在打开…' : '打开动画')}
      </button>
      <div className="clip-path">
        {asset && bank && <><span data-tip={asset.name}>{asset.name}</span><ChevronRight/>
        <strong data-tip={bank.name}>{bank.name}</strong></>}
      </div>
      {!!asset?.dupeLayers?.length && <button aria-label="复制人联合预览" aria-pressed={withDupe}
        data-tip={withDupe ? '隐藏复制人，仅看原动画' : '显示复制人联合预览'}
        onClick={() => {
          showDupe(!withDupe)
          hide(new Set([...hidden].filter(layer => !asset.dupeLayers?.includes(layer))))
          setSelectedLayer(undefined); setHoveredLayer(undefined)
        }}><UserRound/>复制人</button>}
      <div className="preview-group" role="group" aria-label="画布辅助线">
        <button aria-label="显示网格" aria-pressed={grid} onClick={() => toggleGrid(!grid)}><Grid2x2/></button>
        <button aria-label="显示标尺" data-tip={rulers ? '隐藏标尺' : '显示标尺'} aria-pressed={rulers} onClick={() => {
          localStorage.setItem('studio.rulers', rulers ? 'off' : 'on')
          toggleRulers(!rulers)
        }}><Ruler/></button>
      </div>
      <div className="preview-group" role="group" aria-label="缩放视图">
        <button aria-label="缩小" disabled={view.zoom <= .25} onClick={() => zoom(.8)}><Minus/></button>
        <button className="percent" aria-label="重置视图" onClick={() => move(origin)}>{Math.round(view.zoom*100)}%</button>
        <button aria-label="放大" disabled={view.zoom >= 8} onClick={() => zoom(1.25)}><Plus/></button>
        <button aria-label="适应窗口" onClick={() => move(origin)}><Scan/></button>
        <button aria-label={focused ? '退出专注模式' : '专注模式'} aria-pressed={focused}
          onClick={() => focus(!focused)}>{focused ? <Minimize/> : <Maximize/>}</button>
      </div>
      <div className="preview-group">
        {progress !== null && <button onClick={cancel} aria-label="取消导出 GIF">GIF {progress}% <X/></button>}
        <button className="advanced-mode" disabled={busy} aria-label="高级模式" onClick={() => {
          if (!native) return report('请在 ONI Studio 桌面版中打开高级模式。')
          const project = asset && bank ? fromAsset(asset, asset.banks.indexOf(bank)) : null
          if (project) {
            for (const clip of project.clips) {
              const rate = rates.get(clip.bank)
              if (rate) clip.bank = {...clip.bank, fps:rate.fps}
            }
            project.clips[project.active].hidden = [...hidden]
          }
          native.postMessage({Action:'advanced', frame, selectedLayer, project})
        }}><PencilRuler/><span>高级模式</span></button>
        <button aria-label="属性与图层" aria-expanded={showInspector} onClick={() => {
          if (!focused || !panels.right) panels.toggleInspector()
          focus(false)
        }}><PanelRight/></button>
      </div>
    </nav>
    <div className="preview-body">
    <aside hidden={!showList} className="clip-browser" style={{width: panels.left}}>
      <Divider side="left" panels={panels}/>
      <h3><Film/>动画列表<small>{query.trim() ? `${matches.length} / ` : ''}{asset?.banks.length ?? 0}</small></h3>
      <SearchField placeholder="搜索动画" disabled={!asset} value={query} onChange={search}/>
      <section className="stagger">
        {asset && !matches.length && <p>未找到匹配的动画</p>}
        {matches.map((item,index) =>
          <button key={index} data-tip={item.name} aria-current={item === bank} onClick={() => {
            if (item === bank) return
            setSelectedLayer(undefined); setHoveredLayer(undefined)
            select(asset!.banks.indexOf(item)); seek(0); hide(new Set()); move(origin)
          }}><Clapperboard/><span>{item.name}</span><small>{item.frames.length} 帧</small></button>)}
      </section>
    </aside>
    <article aria-label="动画画布">
      <div ref={stage} className={grid ? 'stage grid' : 'stage'} data-rulers={rulers}
        onDoubleClick={() => move(origin)}
        onWheel={event => {
          const area = event.currentTarget.getBoundingClientRect()
          zoom(Math.exp(-event.deltaY * .0015), event.clientX - area.left - area.width/2,
            event.clientY - area.top - area.height/2)
        }}
        onPointerDown={event => {
          if (event.button === 0 || event.button === 1) (event.target as Element).setPointerCapture(event.pointerId)
        }}
        onPointerMove={event => {
          if (!(event.target as Element).hasPointerCapture(event.pointerId)) return
          const {movementX, movementY} = event
          move(previous => ({...previous, left: previous.left + movementX, top: previous.top + movementY}))
        }}>
        <Canvas fitBank={fullClip} {...{bank,frame,texture,hidden,selectedLayer,view,rulers}} hoveredLayer={showInspector ? hoveredLayer : undefined}/>
      </div>
    </article>
    <aside hidden={!showInspector} className="layer-browser" style={{width: panels.right}}>
      <Divider side="right" panels={panels}/>
      <h3><Layers/>图层<small>{layers.length-hidden.size} / {layers.length}</small>
        <button disabled={!layers.length} aria-label={hidden.size?'显示全部':'隐藏全部'} onClick={() => hide(hidden.size ? new Set() : new Set(layers.map(([name]) => name)))}>
          {hidden.size?<EyeOff/>:<Eye/>}
        </button>
      </h3>
      <section>{texture && layers.map(([layer,source]) => <div key={layer} className="layer-row" data-hidden={hidden.has(layer)}
        onMouseEnter={() => setHoveredLayer(layer)} onMouseLeave={() => setHoveredLayer(undefined)}>
        <button className="layer-target" data-tip={layer} aria-pressed={selectedLayer === layer}
          onClick={() => setSelectedLayer(selectedLayer === layer ? undefined : layer)}>
          <Thumbnail {...{texture,source}}/><span>{layer}</span>
        </button>
        <button className="layer-visibility" aria-label={`${hidden.has(layer) ? '显示' : '隐藏'} ${layer}`} onClick={() => {
          const next = new Set(hidden)
          if (!next.delete(layer)) next.add(layer)
          hide(next)
        }}>{hidden.has(layer)?<EyeOff/>:<Eye/>}</button>
      </div>)}</section>
      <details className="resource-info" open>
        <summary><Box/>资源属性<ChevronRight/></summary>
        <dl>
          <dt>资源名称</dt><dd data-tip={asset?.name}>{asset?.name ?? '—'}</dd>
          {withDupe && bank && asset?.dupeBody && layers.some(([name]) => asset.dupeLayers?.includes(name)) && <>
            <dt>复制人动作</dt><dd data-tip={bank.name}>{bank.name}</dd>
            <dt>身体资源</dt><dd data-tip={asset.dupeBody}>{asset.dupeBody}</dd>
          </>}
          <dt>贴图尺寸</dt><dd>{asset?.sourceSize?.join(' × ') ?? (texture ? `${texture.width} × ${texture.height}` : '—')}</dd>
          <dt>动画时长</dt><dd>{bank ? (bank.frames.length/timing.fps).toFixed(2) + ' s' : '—'}</dd>
        </dl>
      </details>
    </aside>
    </div>
    <Timeline bank={fullClip} {...{timing, applyTiming, frame, seek, speed, changeSpeed, loop, repeat}}
      cellScale={timelineScale} setCellScale={setTimelineScale}/>
  </main>
}

function App() {
  const [maximized, setMaximized] = useState(false)
  const [documentData, show] = useState<{asset: Asset; texture: HTMLImageElement}>()
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [scmlPrompt, setScmlPrompt] = useState<ScmlExportPrompt>()
  async function load(asset: Asset) {
    wait(true)
    report('')
    const texture = new Image()
    texture.dataset.id = crypto.randomUUID()
    texture.src = asset.texture
    try {
      await texture.decode()
      native?.postMessage({Action:'previewDecoded', Field:'ok'})
      show({asset, texture})
    } catch {
      native?.postMessage({Action:'previewDecoded', Field:'failed'})
      report('贴图解码失败，请检查图片格式。')
    } finally { wait(false) }
  }
  useEffect(() => {
    function receive(event: Event) {
      const result = (event as MessageEvent).data
      if (result.workspace) {
        if (typeof result.workspace.scmlExporting === 'boolean') setExporting(result.workspace.scmlExporting)
        if (result.workspace.scmlExporting === false) setScmlPrompt(undefined)
        if (result.workspace.scmlExportPrompt) setScmlPrompt(result.workspace.scmlExportPrompt)
        return
      }
      if (typeof result.maximized === 'boolean') return setMaximized(result.maximized)
      if (result.banks) load(result)
      else { report(result.error ?? ''); wait(false) }
    }
    native?.addEventListener('message', receive)
    native?.postMessage('state')
    return () => native?.removeEventListener('message', receive)
  }, [])
  function openFile(files?: File[], resource?: {Field:string; Index:number}) {
    if (busy || exporting) return
    if (!native) return report('请在 ONI Studio 桌面版中打开本地动画。')
    report('')
    wait(true)
    try {
      if (resource) native.postMessage({Action:'previewAnimation', ...resource})
      else if (files) native.postMessageWithAdditionalObjects({Action:'previewDrop'}, files)
      else native.postMessage('open')
    } catch {
      wait(false)
      report('无法打开文件，请重试或使用「打开动画」。')
    }
  }
  function clear() {
    if (busy || exporting) return
    show(undefined)
    report('')
    native?.postMessage({Action:'clearPreview'})
  }
  function scml() {
    if (busy || exporting || !documentData) return
    if (!native) return report('请在 ONI Studio 桌面版中导出 SCML 工程。')
    try {
      native.postMessage({Action:'exportPreviewScml'})
      setExporting(true)
    } catch { report('无法发送 SCML 导出请求，请重试。') }
  }
  function chooseScml(Index:number) {
    if (!scmlPrompt || !native) return
    try {
      native.postMessage({Action:'choosePreviewScml', Field:scmlPrompt.id, Index})
      setScmlPrompt(undefined)
    } catch { report('无法发送导出选择，请重试。') }
  }
  return <Studio {...{maximized,openFile}} openResource={(Field, Index) => openFile(undefined, {Field, Index})}>
    <Workspace key={documentData?.texture.dataset.id} {...documentData} {...{openFile,report,clear,scml}} busy={busy || exporting}/>
    {scmlPrompt && <ScmlExportDialog prompt={scmlPrompt} choose={chooseScml}/>}
    {error && <button role="alert" className="error" onClick={() => report('')}>{error}<X/></button>}
  </Studio>
}

document.addEventListener('contextmenu', event => {
  const target = event.target
  if (target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)) return
  if (target instanceof HTMLInputElement && ['text', 'search', 'number', 'url', 'email', 'tel', 'password'].includes(target.type)) return
  event.preventDefault()
})

initMotion()
createRoot(document.getElementById('root')!).render(location.search === '?advanced' ? <AnimationEditor/> : <App/>)
