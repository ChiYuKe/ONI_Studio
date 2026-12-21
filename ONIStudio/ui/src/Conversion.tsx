import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowRight, Box, Check, FileCode2, Film, Folder, Grid2x2,
  Image, Images, Layers, Maximize2, Trash2, UploadCloud, X } from 'lucide-react'
import { native } from './Shell'
import './conversion.css'

export const conversionFields: Record<string, {label: string; icon: typeof Image; hint: string}> = {
  png: {label:'纹理贴图', icon:Image, hint:'.png'},
  anim: {label:'动画数据', icon:Film, hint:'_anim.bytes / .txt'},
  build: {label:'构建数据', icon:Box, hint:'_build.bytes / .txt'},
  scml: {label:'Spriter 工程', icon:FileCode2, hint:'.scml'}
}

export type Sprite = { name: string; url: string | null }

export const forwardFlags = [['StrictMode', '严格模式', '发现结构警告或错误时停止该项导出'],
  ['StrictOrder', '按帧号排序', '按符号名和帧号分配 SCML 文件编号']] as const
export const reverseFlags = [['Interpolate', '启用插值', '按动画帧间隔对时间轴进行采样'],
  ['Debone', '去骨骼', '将父骨骼变换合并到图片帧']] as const
type Flag = (typeof forwardFlags | typeof reverseFlags)[number][0]
export type ConversionOptions = Partial<Record<Flag, boolean>>

type Props = {
  sprites?: Sprite[]; spriteMessage?: string
  paths: Record<string,string>; running: boolean; preview: string; dimensions?: string
  reverse: boolean; setReverse: (reverse: boolean) => void
  options: ConversionOptions; change: (options: ConversionOptions) => void
  output: string; inputs: string[]; count: number
  send: (action: string, field?: string) => void
}

function basename(path: string) {
  return path.split(/[\\/]/).pop() || path
}

const fit = { scale: 1, left: 0, top: 0 }

function SpriteTile({sprite, open}: {sprite: Sprite; open: () => void}) {
  const [failed, setFailed] = useState(false)
  const error = !sprite.url ? '文件缺失或路径不可用' : failed ? '图片加载失败' : ''
  return <button disabled={!!error} data-tip={error ? sprite.name + ' · ' + error : sprite.name} onClick={open}>
    {sprite.url && !failed
      ? <img src={sprite.url} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)}/>
      : <small>{failed ? '加载失败' : '不可用'}</small>}
    <span>{basename(sprite.name)}</span>
  </button>
}

function SpriteGrid({sprites, open}: {sprites: Sprite[]; open: (sprite: Sprite) => void}) {
  return <div className="sprite-grid stagger">
    {sprites.map(sprite => <SpriteTile key={sprite.url ?? sprite.name} sprite={sprite} open={() => open(sprite)}/>)}
  </div>
}

function SheetImage({sprite}: {sprite: Sprite}) {
  const [failed, setFailed] = useState(false)
  const [size, setSize] = useState<{width:number; height:number}>()
  const dimensions = size && `${size.width} × ${size.height} px`
  return <div data-tip={sprite.name}>
    {sprite.url && !failed ? <>
      <img src={sprite.url} alt={sprite.name} onError={() => setFailed(true)}
        onLoad={({currentTarget}) => setSize({width:currentTarget.naturalWidth, height:currentTarget.naturalHeight})}/>
      {size && <div className="sprite-frame" aria-hidden="true"
        style={{aspectRatio:size.width / size.height, width:`min(92cqw, ${92 * size.width / size.height}cqh)`}}>
        <span>{dimensions}</span>
      </div>}
    </> : <small>{basename(sprite.name)} 不可用</small>}
  </div>
}

function TextureDialog({filename, preview, grid, close, original, sprites}: {
  filename: string; grid: boolean; close: () => void
} & ({sprites: Sprite[]; preview?: never; original?: never} | {preview: string; original?: string; sprites?: never})
) {
  const dialog = useRef<HTMLDialogElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const anchor = useRef({left: 0, top: 0})
  const [view, move] = useState(fit)
  const [fallback, useFallback] = useState(false)
  const [columns, setColumns] = useState(1)
  const [frames, setFrames] = useState(false)
  const transform = `translate(${view.left}px, ${view.top}px) scale(${view.scale})`

  useEffect(() => {
    if (!sprites) return
    const observer = new ResizeObserver(([entry]) => {
      const {width, height} = entry.contentRect
      if (!width || !height) return
      setColumns(Math.min(sprites.length, Math.max(1, Math.round(Math.sqrt(sprites.length * width / height)))))
      move(fit)
    })
    observer.observe(viewport.current!)
    return () => observer.disconnect()
  }, [sprites])

  useEffect(() => {
    dialog.current!.showModal()
    const surface = viewport.current!
    function zoom(event: WheelEvent) {
      event.preventDefault()
      const rect = surface.getBoundingClientRect()
      const horizontal = event.clientX - rect.left - rect.width / 2
      const vertical = event.clientY - rect.top - rect.height / 2
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1)
      move(previous => {
        const scale = Math.max(.25, Math.min(16, previous.scale * Math.exp(-delta * .0018)))
        const ratio = scale / previous.scale
        return {scale, left: horizontal + (previous.left - horizontal) * ratio,
          top: vertical + (previous.top - vertical) * ratio}
      })
    }
    surface.addEventListener('wheel', zoom, {passive:false})
    return () => surface.removeEventListener('wheel', zoom)
  }, [])

  return <dialog ref={dialog} className="texture-dialog" aria-label={sprites ? '全部图片资源' : '贴图预览'} onClose={close}>
    <div className="convert-label">
      <span data-tip={filename}>{filename}</span>
      {sprites && <small>{sprites.length} 张</small>}
      {sprites && <button className="frame-toggle" role="switch" aria-checked={frames}
        data-tip={frames ? '隐藏尺寸框' : '显示尺寸框'} onClick={() => setFrames(!frames)}>
        尺寸框<span aria-hidden="true"/>
      </button>}
      {fallback && <small>缩略图</small>}
      <button aria-label="重置视图" onClick={() => move(fit)}>{Math.round(view.scale * 100)}%</button>
      <button aria-label="关闭" onClick={() => dialog.current?.close()}><X/></button>
    </div>
    <div ref={viewport} className="texture-view" data-grid={grid}
      onDoubleClick={() => move(fit)}
      onPointerDown={event => {
        if (event.button !== 0 && event.button !== 1) return
        event.preventDefault()
        anchor.current = {left:event.clientX - view.left, top:event.clientY - view.top}
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
        const left = event.clientX - anchor.current.left
        const top = event.clientY - anchor.current.top
        move(previous => ({...previous, left, top}))
      }}>
      {sprites ? <div className="sprite-sheet" data-frames={frames}
        style={{transform, '--inverse-zoom':1 / view.scale, gridTemplateColumns:`repeat(${columns}, minmax(0, 1fr))`} as CSSProperties}>
        {sprites.map(sprite => <SheetImage key={sprite.url ?? sprite.name} sprite={sprite}/>)}
      </div> : <img src={original && !fallback ? original : preview} alt={filename}
        onError={() => original ? useFallback(true) : close()} draggable={false}
        style={{transform}}/>}
    </div>
  </dialog>
}

export function Conversion({paths, running, preview, dimensions, sprites = [], spriteMessage, reverse, setReverse,
  options, change, output, inputs, count, send}: Props) {
  const flags = reverse ? reverseFlags : forwardFlags
  const [dragging, drag] = useState(false)
  const [grid, toggleGrid] = useState(true)
  const [viewing, showViewer] = useState<Sprite | null>(null)
  const [gallery, showGallery] = useState(false)
  const ready = count === inputs.length
  const image = !reverse && preview
  const filename = basename(paths[reverse ? 'scml' : 'png'] || '')
  function expand() {
    if (reverse) showGallery(true)
    else if (image) showViewer({name:filename, url:image})
  }
  const result = reverse ? 'PNG + Anim + Build' : 'SCML + 纹理'
  const status = running ? '处理中…' : ready ? '已选择全部文件' : count ? '还需 ' + (inputs.length-count) + ' 个文件' : '等待输入'

  return <div className="convert-page">
    <div className="convert-title">
      <h1>转换工作台</h1>
    </div>
    <div className="convert-grid">
      <div className="convert-form">
        <div className="format-switch" role="group" aria-label="转换方向">
          {['KAnim','SCML'].map((format,index) => <button key={format} disabled={running}
            aria-pressed={reverse === !!index} onClick={() => setReverse(!!index)}>
            {format}<ArrowRight/>{index ? 'KAnim' : 'SCML'}
          </button>)}
        </div>
        <div className="input-group" data-dragging={dragging}
          onDragOver={event => {event.preventDefault(); drag(!running)}}
          onDragLeave={event => {if (!event.currentTarget.contains(event.relatedTarget as Node | null)) drag(false)}}
          onDrop={event => {
            drag(false)
            if (event.defaultPrevented) return
            event.preventDefault()
            if (running) return
            const files = Array.from(event.dataTransfer.files)
            if (!files.length) return
            setReverse(files[0].name.toLowerCase().endsWith('.scml'))
            native?.postMessageWithAdditionalObjects({Action:'drop'}, files)
          }}>
          <div className="convert-label">输入文件 <small>{count} / {inputs.length}</small>
            <button disabled={running || !count} onClick={() => send('clear')}><Trash2/>清除</button>
          </div>
          <div className="sources">
            <div className="drop-note"><UploadCloud/>
              {dragging ? '松开以添加文件' : reverse ? '拖入 SCML 工程，保留贴图相对路径' : '将 PNG、Anim 和 Build 文件拖到这里'}
            </div>
            {inputs.map(key => {
              const {label, icon: Icon, hint} = conversionFields[key]
              const path = paths[key]
              const name = path && basename(path)
              return <button className="source" key={key} disabled={running} data-tip={path || label}
                onClick={() => send('pick', key)}>
                <Icon/>
                <span className="source-info">
                  <span>{path ? name : label}</span>
                  <small dir={path ? 'rtl' : 'ltr'}><bdi>{path ? path.slice(0,-name.length) : hint}</bdi></small>
                </span>
                {path && <Check className="loaded"/>}
                <span className="browse">{path?'替换':'浏览'}</span>
              </button>
            })}
          </div>
        </div>
        <div className="convert-label">输出目录</div>
        <div className="destination input-field">
          <Folder/><input dir="rtl" readOnly aria-label="输出目录" value={paths[output] || ''} data-tip={paths[output]}/>
          <button className="browse" disabled={running} onClick={() => send('pick',output)}>更改</button>
        </div>
        <div className="convert-label">转换选项</div>
        <div className="convert-flags">
          {flags.map(([key, label, tip]) => <button key={key} type="button" className="frame-toggle convert-flag"
            role="switch" aria-checked={!!options[key]} data-tip={tip} disabled={running}
            onClick={() => change({...options,[key]:!options[key]})}>
            <span aria-hidden="true"/>{label}</button>)}
        </div>
      </div>
      <div className="asset-inspector">
        <div className="convert-label">资源预览
          {reverse && sprites.length > 0 && <small>{sprites.length} 张</small>}
          <div className="preview-tools">
            <button aria-label="透明背景网格" aria-pressed={grid} onClick={() => toggleGrid(!grid)}><Grid2x2/></button>
            <button aria-label={reverse ? '放大查看全部资源' : '放大查看贴图'}
              disabled={reverse ? !sprites.length : !image} onClick={expand}><Maximize2/></button>
          </div>
        </div>
        <div className="texture-view" data-grid={grid}>
          {reverse && sprites.length > 0 ? <SpriteGrid key={paths.scml} sprites={sprites} open={showViewer}/> :
            image ? <img src={image} alt={filename} onDoubleClick={expand}/> :
            <div className="empty-texture">{reverse ? <FileCode2/> : <Images/>}
              {reverse ? spriteMessage || '等待选择 SCML 工程' : paths.png ? '贴图预览不可用' : '添加 PNG 后显示贴图'}</div>}
        </div>
        <div className="texture-details">
          <div><span>{reverse?'工程文件':'纹理文件'}</span><span data-tip={filename}>{filename || '—'}</span></div>
          {!reverse && <div><span>贴图尺寸</span>{dimensions || '—'}</div>}
          <div><span>输出内容</span>{result}</div>
        </div>
      </div>
    </div>
    <div className="convert-bar">
      <span role="status" data-ready={ready && !running}>{status}</span>
      <button disabled={running} onClick={() => send('batch')}><Layers/>批量转换</button>
      {running ? <button onClick={() => send('cancel')}>取消</button> :
        <button className="accent" disabled={!ready} onClick={() => send('run')}>开始转换<ArrowRight/></button>}
    </div>
    {gallery && <TextureDialog {...{filename, sprites, grid}} close={() => showGallery(false)}/>}
    {viewing?.url && <TextureDialog filename={basename(viewing.name)} preview={viewing.url} grid={grid}
      original={!reverse && native ? 'https://sprites.example/selected-texture.png' : undefined} close={() => showViewer(null)}/>}
  </div>
}
