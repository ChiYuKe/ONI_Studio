import {useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent} from 'react'
import {Grid2x2,ImageDown,Minus,Plus} from 'lucide-react'
import {ElementIcon} from './ElementIcon'
import {exportTerrain,useWorldView} from './worldView'
import {buildTemplateWorld} from './templateWorld'
import type {PaletteRow,Template} from './template'
import {useTerrainKeyboardPan} from './useTerrainKeyboardPan'
import {useTerrainMomentum} from './useTerrainMomentum'
import {addPanSample,panFlingVelocity,type PanSample} from './terrainPan'

const number = new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2})
const fmt = (value:number) => Number.isFinite(value) ? number.format(value) : '—'
function bytes(value:number) {
  return value<1024 ? value+' B' : value<1024*1024 ? (value/1024).toFixed(1)+' KB' : (value/1024/1024).toFixed(1)+' MB'
}

type Hover = {x:number, y:number, material?:number, mass:number, temperature:number}

export function TemplateBoard({template,palette,file,report,visible=true}:{
  template:Template; palette:PaletteRow[]; file:{name:string,size:number}; report:(message:string)=>void; visible?:boolean
}) {
  const world = useMemo(()=>buildTemplateWorld(template,palette),[template,palette])
  const {width,height,originX,originY} = template
  const [target,setTarget] = useState<HTMLDivElement|null>(null)
  const [grid,toggleGrid] = useState(true)
  const [query,search] = useState('')
  const [hover,setHover] = useState<Hover>()
  const [zoom,scale] = useState(1)
  const [fit,setFit] = useState(1)
  const anchor = useRef<{x:number,y:number,left:number,top:number}|null>(null)
  const pan = useRef<{id:number,x:number,y:number,samples:PanSample[]}|null>(null)
  const size = Math.max(1,Math.min(48,Math.round(fit*zoom)))
  const filled = template.materials.reduce((total,row)=>total+row.count,0)
  // The save window's renderer needs only a source adapter, a terrain and the
  // palette; the template never paints, so no editing state is wired in.
  const {canvas,viewport,textures,setTextures,loading,message,scene,error,setPlaying} =
    useWorldView(target,world.source,world.map,world.defaults,world.colors,size,grid)
  const momentum = useTerrainMomentum(viewport, window)
  useTerrainKeyboardPan(viewport, window, visible, momentum.stop)
  useEffect(()=>{ momentum.stop() },[size,momentum.stop])

  useEffect(()=>{setPlaying(visible)},[visible,setPlaying])

  useLayoutEffect(()=>{
    const box = viewport.current
    if (!box) return
    const measure = ()=>setFit(Math.max(1,Math.floor(Math.min((box.clientWidth-24)/width,(box.clientHeight-24)/height))))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return ()=>observer.disconnect()
  },[viewport,width,height])

  useEffect(()=>{
    const box = viewport.current
    if (!box) return
    function wheel(event:WheelEvent) {
      if (!box || event.shiftKey || !event.deltaY || pan.current) return
      event.preventDefault()
      momentum.stop()
      const next = Math.min(48,Math.max(1,size-Math.sign(event.deltaY)*Math.ceil(size/6)))
      if (next===size) return
      const rect = canvas.current!.parentElement!.getBoundingClientRect()
      const bounds = box.getBoundingClientRect()
      anchor.current = {x:(event.clientX-rect.left)/size,y:(event.clientY-rect.top)/size,
        left:event.clientX-bounds.left,top:event.clientY-bounds.top}
      scale(next/fit)
    }
    box.addEventListener('wheel',wheel,{passive:false})
    return ()=>box.removeEventListener('wheel',wheel)
  },[viewport,canvas,size,fit,momentum.stop])

  const previous = useRef(size)
  useLayoutEffect(()=>{
    const old = previous.current
    previous.current = size
    const box = viewport.current
    if (!box || old===size) return
    const point = anchor.current
    anchor.current = null
    if (point) box.scrollTo(point.x*size-point.left+8,point.y*size-point.top+8)
  },[size,viewport])

  function locate(event:PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.parentElement!.getBoundingClientRect()
    return {column:Math.floor((event.clientX-rect.left)/size),row:Math.floor((event.clientY-rect.top)/size)}
  }

  function move(event:PointerEvent<HTMLCanvasElement>) {
    const origin = pan.current
    if (origin?.id===event.pointerId) {
      addPanSample(origin.samples,event.clientX,event.clientY,event.timeStamp)
      viewport.current?.scrollBy(origin.x-event.clientX,origin.y-event.clientY)
      origin.x = event.clientX
      origin.y = event.clientY
      return
    }
    const {column,row} = locate(event)
    if (column<0 || column>=width || row<0 || row>=height) { setHover(undefined); return }
    const index = (height-1-row)*width+column
    const material = template.cells[index]
    setHover({x:originX+column,y:originY+height-1-row,
      material:material<0?undefined:material,
      mass:template.masses[index],temperature:template.temperatures[index]})
  }

  function start(event:PointerEvent<HTMLCanvasElement>) {
    momentum.stop()
    if (event.button!==1) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    pan.current = {id:event.pointerId,x:event.clientX,y:event.clientY,
      samples:[{x:event.clientX,y:event.clientY,time:event.timeStamp}]}
  }

  function finish(event:PointerEvent<HTMLCanvasElement>) {
    const origin = pan.current
    if (origin?.id!==event.pointerId) return
    pan.current = null
    const velocity = panFlingVelocity(origin.samples,event.timeStamp)
    momentum.start(-velocity.x,-velocity.y)
  }

  function exportImage() {
    if (loading) return
    let output:HTMLCanvasElement
    try { output = exportTerrain(scene,world.map,world.colors) }
    catch (exception) { report('图片导出失败 · '+String(exception)); return }
    output.toBlob(blob=>{
      if (!blob) return report('图片导出失败')
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = file.name.replace(/\.ya?ml$/i,'')+'.png'
      link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href),30000)
    },'image/png')
  }

  const rows = template.materials
    .filter(row=>row.count>0 && (!query.trim() || row.name.toLowerCase().includes(query.trim().toLowerCase()) || row.tag.toLowerCase().includes(query.trim().toLowerCase())))
    .sort((a,b)=>b.count-a.count)
  const current = hover?.material!==undefined ? template.materials[hover.material] : undefined
  const status = current
    ? `X ${hover!.x} Y ${hover!.y} · ${current.name} · ${current.tag} · ${fmt(hover!.temperature)} °C · ${fmt(hover!.mass)} kg`
    : hover
      ? `X ${hover.x} Y ${hover.y} · 空`
      : `${width} × ${height} · ${fmt(filled)} 格 · ${template.buildings.length} 建筑 · ${template.entities.length} 实体`

  return <div className="template">
    <div className="terrain-row template-head">
      <h2>{file.name}</h2>
      <span>{bytes(file.size)} · {fmt(filled)} 格 · 只读预览</span>
      <button disabled={loading} onClick={exportImage}><ImageDown/>导出 PNG</button>
    </div>
    <div className="terrain-body" ref={setTarget}>
      <div className="terrain-board">
        <div className="terrain-view template-view" ref={viewport} role="region"
          aria-label="模板地图：滚轮缩放，中键拖动，WASD 或方向键平移">
          <div className="terrain-world" style={{width:width*size,height:height*size}}>
            <canvas key={error} ref={canvas} aria-label="模板地图" onContextMenu={event=>event.preventDefault()}
              onPointerDown={start} onPointerMove={move} onPointerUp={finish}
              onPointerLeave={()=>setHover(undefined)} onLostPointerCapture={finish}/>
          </div>
        </div>
        <div className="terrain-row template-tools">
          <span role="status">{message || status}</span>
          <button aria-pressed={textures} disabled={!!error} onClick={()=>setTextures(!textures)}>纹理</button>
          <button aria-label="显示网格" aria-pressed={grid} onClick={()=>toggleGrid(!grid)}><Grid2x2/></button>
          <button aria-label="缩小" disabled={size<=1} onClick={()=>scale((size-1)/fit)}><Minus/></button>
          <button onClick={()=>scale(1)}>适应窗口</button>
          <button aria-label="放大" disabled={size>=48} onClick={()=>scale((size+1)/fit)}><Plus/></button>
        </div>
      </div>
      <div className="terrain-palette template-palette">
        <strong>地形材料</strong>
        <input placeholder="搜索材料" value={query} onChange={event=>search(event.target.value)}/>
        {rows.map(row=><div className="template-material" role="listitem" key={row.index}
          data-tip={`${row.tag} · ${fmt(row.mass)} kg`}>
          {row.id===undefined ? <i className="element-fallback" aria-hidden style={{backgroundColor:row.color}}/>
            : <ElementIcon id={row.id} color={row.color}/>}
          <span>{row.name}</span><b>{fmt(row.count)}</b>
        </div>)}
        {!rows.length && <p className="map-empty">没有匹配的材料</p>}
      </div>
    </div>
  </div>
}
