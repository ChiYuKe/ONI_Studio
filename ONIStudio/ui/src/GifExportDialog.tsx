import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Download, Film, Folder, RotateCcw, SlidersHorizontal, X } from 'lucide-react'
import { bounds, drawFrame, type Asset, type Bank } from './animation'
import { SearchField } from './SearchField'
import type { Timing } from './TimingDialog'
import type { GifRequest } from './gif.worker'
import './gifExport.css'

export type GifClip = Omit<GifRequest, 'texture'>
const allLayers = new Set<string>()

const Thumbnail = memo(function Thumbnail({clip, texture}: {clip: GifClip; texture: HTMLImageElement}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [hover, animate] = useState(false)
  const {bank, hidden, fps} = clip
  const box = useMemo(() => bounds(bank, hidden), [bank, hidden])
  useEffect(() => {
    const surface = canvas.current!
    const ctx = surface.getContext('2d')!
    const scale = .85 * Math.min(surface.width / box.width, surface.height / box.height)
    const start = performance.now()
    let request = 0, last = -1
    function render(now: number) {
      const index = hover ? Math.floor(Math.max(0, now-start) * fps / 1000) % bank.frames.length
        : bank.frames.findIndex(frame => frame.some(sprite => !hidden.has(sprite.layer) && sprite.alpha > 0))
      if (index !== last) {
        ctx.resetTransform()
        ctx.clearRect(0, 0, surface.width, surface.height)
        ctx.translate(surface.width/2, surface.height/2)
        ctx.scale(scale, scale)
        ctx.translate(-box.centerX, -box.centerY)
        drawFrame(ctx, bank.frames[index], texture, hidden)
        last = index
      }
      if (hover && bank.frames.length > 1) request = requestAnimationFrame(render)
    }
    render(start)
    return () => cancelAnimationFrame(request)
  }, [bank, hidden, texture, fps, hover, box])
  return <canvas ref={canvas} width={336} height={176} onPointerEnter={() => animate(true)} onPointerLeave={() => animate(false)}/>
})

export const GifExportDialog = memo(function GifExportDialog({asset, bank, texture, hidden, rates, speed, loop, close, start}: {
  asset: Asset; bank?: Bank; texture: HTMLImageElement; hidden: Set<string>; rates: Map<Bank, Timing>
  speed: number; loop: boolean; close: () => void; start: (clips: GifClip[], folder?: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, search] = useState('')
  const defaults = {fixed:false, width:'512', height:'512', customRate:false, rate:'30',
    repeat:loop, group:false, folder:asset.name.slice(0,80)}
  const [options, setOptions] = useState(defaults)
  const change = (patch: Partial<typeof defaults>) => setOptions(previous => ({...previous, ...patch}))
  const {fixed, customRate, repeat, group} = options
  const width = Number(options.width), height = Number(options.height), rate = Number(options.rate)
  const folder = options.folder.trim()
  const sizeValid = !fixed || [width,height].every(n => Number.isInteger(n) && n >= 1 && n <= 2048)
  const fpsValid = !customRate || (rate >= 1 && rate <= 100)
  const folderValid = !group || (folder.length > 0 && !/[<>:"/\\|?*\x00-\x1f]|\.$/.test(folder)
    && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])($|\.)/i.test(folder))
  const valid = sizeValid && fpsValid && folderValid
  const override = customRate && fpsValid ? rate : undefined
  const clips = useMemo(() => asset.banks.map((item, index) => ({
    index, bank:item, hidden:item === bank ? hidden : allLayers,
    fps:override ?? Math.min(100, (rates.get(item)?.fps ?? item.fps) * speed), loop:repeat
  })).filter(clip => clip.bank.frames.some(frame => frame.some(sprite =>
    !clip.hidden.has(sprite.layer) && sprite.alpha > 0 && sprite.rect[2] && sprite.rect[3]))),
  [asset, bank, hidden, rates, speed, repeat, override])
  const [selected, select] = useState(() => new Set(clips.filter(c => c.bank === bank).map(c => c.index)))
  const term = query.trim().toLowerCase()
  const matches = clips.filter(c => c.bank.name.toLowerCase().includes(term))
  const all = matches.length > 0 && matches.every(c => selected.has(c.index))
  useLayoutEffect(() => {
    dialog.current!.showModal()
    dialog.current!.querySelector('input')?.focus()
    dialog.current!.querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'})
  }, [])
  function toggle(indices: number[], checked: boolean) {
    const next = new Set(selected)
    for (const i of indices) checked ? next.add(i) : next.delete(i)
    select(next)
  }
  return <dialog ref={dialog} className="gif-dialog" aria-labelledby="gif-title" onClose={close}
    onKeyDown={event => event.stopPropagation()}>
    <div className="gif-heading"><Film/><h2 id="gif-title">导出动画 GIF</h2><span>{asset.name}</span>
      <button aria-label="关闭" onClick={close}><X/></button></div>
    <div className="gif-tools">
      <SearchField placeholder="搜索动画" value={query} onChange={search}/>
      <span>{term ? `${matches.length} / ` : ''}{clips.length} 个动画</span>
      <button disabled={!matches.length} onClick={() => toggle(matches.map(c => c.index), !all)}>
        {all ? '取消全选' : '全选'}{term && '匹配项'}</button>
      <button disabled={!selected.size} onClick={() => select(new Set())}>清空选择</button>
    </div>
    <div className="gif-body">
    <div className="gif-grid">
      {matches.map(clip => <label key={clip.index} aria-current={clip.bank === bank}>
        <Thumbnail clip={clip} texture={texture}/>
        <input type="checkbox" aria-label={clip.bank.name} checked={selected.has(clip.index)}
          onChange={event => toggle([clip.index],event.target.checked)}/>
        {clip.bank === bank && <small>当前</small>}
        <strong data-tip={clip.bank.name}>{clip.bank.name}</strong>
        <span>{clip.bank.frames.length} 帧 · {(clip.bank.frames.length/clip.fps).toFixed(2)} 秒</span>
      </label>)}
      {!matches.length && <p>{clips.length ? '未找到匹配的动画' : '没有可导出的动画，请检查图层是否可见。'}</p>}
    </div>
    <div className="gif-settings" role="group" aria-label="导出设置">
      <div className="gif-settings-title"><SlidersHorizontal/>导出设置
        <button onClick={() => setOptions(defaults)}><RotateCcw/>重置</button>
      </div>
      <div className="gif-setting">
        <strong>画布尺寸</strong>
        <div className="gif-switch" role="group" aria-label="画布尺寸">
          <button aria-pressed={!fixed} onClick={() => change({fixed:false})}>原始尺寸</button>
          <button aria-pressed={fixed} onClick={() => change({fixed:true})}>自定义</button>
        </div>
        {fixed && <div className="gif-size">
          <input className="input-field" aria-label="宽度" type="number" min="1" max="2048" value={options.width}
            onChange={e => change({width:e.target.value})}/>×
          <input className="input-field" aria-label="高度" type="number" min="1" max="2048" value={options.height}
            onChange={e => change({height:e.target.value})}/>px
        </div>}
        {!sizeValid ? <small role="alert">宽高请输入 1–2048 的整数。</small>
          : <small>{fixed ? '等比缩放并居中，留白透明。' : '按动画范围裁切，最长边 2048 px。'}</small>}
      </div>
      <div className="gif-setting">
        <strong>播放帧率</strong>
        <div className="gif-switch" role="group" aria-label="播放帧率">
          <button aria-pressed={!customRate} onClick={() => change({customRate:false})}>跟随预览</button>
          <button aria-pressed={customRate} onClick={() => change({customRate:true})}>统一帧率</button>
        </div>
        {customRate && <div className="gif-size">
          <input className="input-field" aria-label="导出帧率" type="number" min="1" max="100" step="any" value={options.rate}
            onChange={e => change({rate:e.target.value})}/>FPS
        </div>}
        {!fpsValid ? <small role="alert">请输入 1–100 之间的帧率。</small>
          : <small>{customRate ? '保留所有帧，时长随帧率变化。' : `各动画帧率 × ${speed}，最高 100 FPS。`}</small>}
        <label data-tip="勾选后，导出的 GIF 会无限循环播放。取消勾选则只播放一次。">
          <input type="checkbox" checked={repeat} onChange={e => change({repeat:e.target.checked})}/>循环播放
        </label>
      </div>
      <div className="gif-setting">
        <strong>保存位置</strong>
        <label data-tip="将本次导出的 GIF 保存到子文件夹中。文件夹默认使用资源名，也可以自定义。">
          <input type="checkbox" checked={group} onChange={e => change({group:e.target.checked})}/>创建子文件夹
        </label>
        {group && <input className="input-field" aria-label="文件夹名称" placeholder="文件夹名称" maxLength={80}
          value={options.folder} onChange={e => change({folder:e.target.value})}/>}
        {!folderValid ? <small role="alert">请输入有效的单层文件夹名称。</small>
          : <small className="gif-path"><Folder/>Output/Exports/{group && folder + '/'}</small>}
      </div>
    </div>
    </div>
    <div className="gif-actions">
      <span aria-live="polite">已选 {selected.size} 项</span>
      <span>{valid ? `${fixed ? `${width} × ${height} px` : '原始尺寸'} · ${customRate ? `${rate} FPS` : '跟随预览'} · ${repeat ? '循环播放' : '播放一次'}` : '请检查导出设置'}</span>
      <button onClick={close}>取消</button>
      <button className="accent" disabled={!selected.size || !valid} onClick={() => {
        const size = fixed ? {width,height} : undefined
        start(clips.filter(c => selected.has(c.index)).map(c => ({...c, size})), group ? folder : undefined)
        close()
      }}><Download/>导出所选</button>
    </div>
  </dialog>
})
