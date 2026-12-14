import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { bounds, drawFrame, layerBounds, type Bank } from './animation'
import { pivotPoint } from './keyframes'
import { PreviewRulers } from './PreviewRulers'

export const origin = {zoom:1, left:0, top:0}

export function zoomAt(view:typeof origin, factor:number, x=0, y=0, minimum=.25) {
  const zoom = Math.min(8, Math.max(minimum, view.zoom*factor))
  const ratio = zoom/view.zoom
  return {zoom, left:x+(view.left-x)*ratio, top:y+(view.top-y)*ratio}
}

// The canvas transform includes device scaling, fit, pan and zoom. Undo it
// before testing each sprite in front-to-back order, including flipped sprites.
export function pickLayer(canvas:HTMLCanvasElement, texture:HTMLImageElement,
  sprites:Bank['frames'][number], hidden:Set<string>, clientX:number, clientY:number, after?:string) {
  const rect = canvas.getBoundingClientRect()
  const world = canvas.getContext('2d')!.getTransform().inverse().transformPoint({
    x:(clientX-rect.left)*canvas.width/rect.width, y:(clientY-rect.top)*canvas.height/rect.height
  })
  const hits = new Set<string>()
  const pixel = new OffscreenCanvas(1,1).getContext('2d',{willReadFrequently:true})!
  for (const sprite of sprites) {
    if (hidden.has(sprite.layer) || sprite.alpha<=0 || hits.has(sprite.layer)) continue
    const p = new DOMMatrix(sprite.transform).inverse().transformPoint(world)
    const [x,y,w,h] = sprite.rect
    const u = (p.x-Math.min(x,x+w))/Math.abs(w), v = (p.y-Math.min(y,y+h))/Math.abs(h)
    if (!(u>=0 && u<1 && v>=0 && v<1)) continue
    const [sx,sy,sw,sh] = sprite.source
    pixel.clearRect(0,0,1,1)
    pixel.drawImage(texture,Math.floor(sx+u*sw),Math.floor(sy+v*sh),1,1,0,0,1,1)
    if (!pixel.getImageData(0,0,1,1).data[3]) continue
    if (after === undefined) return sprite.layer
    hits.add(sprite.layer)
  }
  const names = [...hits]
  return names[names.indexOf(after ?? '')+1] ?? names[0]
}

export function Canvas({ bank, fitBank = bank, frame, texture, hidden, hoveredLayer, selectedLayer, view, rulers, editable = false }: {
  fitBank?: Bank; editable?: boolean
  bank?: Bank; frame: number; texture?: HTMLImageElement; hidden: Set<string>; hoveredLayer?: string
  selectedLayer?: string; view: typeof origin; rulers: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, resize] = useState({width:0, height:0})
  const [pointer, point] = useState<{x:number; y:number} | null>(null)
  const box = useMemo(() => fitBank ? bounds(fitBank) : undefined, [fitBank])
  const drawable = !box || (box.width > 0 && box.height > 0)
  useLayoutEffect(() => {
    const surface = canvas.current
    if (!surface) return
    const measure = () => resize({width:surface.clientWidth, height:surface.clientHeight})
    const observer = new ResizeObserver(measure)
    observer.observe(surface)
    measure()
    return () => observer.disconnect()
  }, [drawable])

  // Use the same world-to-screen transform for artwork and guides, in CSS pixels.
  const {width, height} = size
  const scale = view.zoom * (box ? .75 * Math.min(width / box.width, height / box.height) : 1)
  const x = width / 2 + view.left - (box?.centerX ?? 0) * scale
  const y = height / 2 + view.top - (box?.centerY ?? 0) * scale
  // KAnim positions are twice the Spriter ruler units. Screen Y increases downward.
  const kanimUnitsPerPx = 2
  const pixelsPerUnit = kanimUnitsPerPx * scale
  const rulerSize = (length: number) => Math.round(length / kanimUnitsPerPx * 10) / 10
  const dpr = window.devicePixelRatio
  const highlightedLayer = !editable ? selectedLayer ?? hoveredLayer : undefined
  useLayoutEffect(() => {
    const surface = canvas.current
    if (!surface || !width || !height) return
    const context = surface.getContext('2d')!
    context.resetTransform()
    context.clearRect(0, 0, surface.width, surface.height)
    if (!bank || !texture) return
    context.scale(surface.width / width, surface.height / height)
    context.translate(x, y)
    context.scale(scale, scale)
    drawFrame(context, bank.frames[frame], texture, hidden, highlightedLayer)
  }, [bank, frame, texture, hidden, highlightedLayer, width, height, dpr, scale, x, y])
  if (!drawable) return <span>没有可绘制的图层</span>
  const selection = !editable && bank && texture && selectedLayer !== undefined && !hidden.has(selectedLayer)
    ? layerBounds(bank.frames[frame], selectedLayer) : undefined
  return <>
    {pixelsPerUnit > 0 && <PreviewRulers {...{width, height, x, y, pixelsPerUnit, rulers}}/>}
    <canvas ref={canvas} data-frame={frame+1} width={Math.round(width*dpr)} height={Math.round(height*dpr)}
      onPointerMove={event => {
        const rect = event.currentTarget.getBoundingClientRect()
        point({x:event.clientX - rect.left, y:event.clientY - rect.top})
      }} onPointerLeave={() => point(null)}/>
    {editable && bank && selectedLayer && !hidden.has(selectedLayer) &&
      <TransformBox sprites={bank.frames[frame]} layer={selectedLayer} {...{x,y,scale}}/>}
    {selection && <div className="layer-overlay" aria-hidden="true">
      <div style={{
        left: x + (selection.centerX - selection.width / 2) * scale,
        top: y + (selection.centerY - selection.height / 2) * scale,
        width: selection.width * scale, height: selection.height * scale
      }}>
        <span className="layer-size">
          {rulerSize(selection.width)} × {rulerSize(selection.height)} px
        </span>
      </div>
    </div>}
    {pointer && pixelsPerUnit > 0 && <span className="preview-coordinates">
      X {Math.round((pointer.x-x)/pixelsPerUnit)}　Y {Math.round((pointer.y-y)/pixelsPerUnit)}
    </span>}
  </>
}

export function Thumbnail({texture, source}: {texture: HTMLImageElement; source: number[]}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const [left, top, width, height] = source
    const scale = 60 / Math.max(width, height)
    const context = ref.current!.getContext('2d')!
    context.clearRect(0,0,64,64)
    context.drawImage(texture, left, top, width, height,
      32-width*scale/2, 32-height*scale/2, width*scale, height*scale)
  }, [texture, source])
  return <canvas ref={ref} width={64} height={64}/>
}

function TransformBox({sprites,layer,x,y,scale}:{
  sprites:Bank['frames'][number]; layer:string; x:number; y:number; scale:number
}) {
  const parts = sprites.filter(s=>s.layer===layer && s.alpha>0 && s.rect[2] && s.rect[3])
  if (!parts.length) return null
  // Measure in the sprite's local axes so the outline turns with the artwork.
  const [a,b] = parts[0].transform
  const angle = Math.atan2(b,a)*180/Math.PI
  const axes = new DOMMatrix().rotate(-angle)
  const local = parts.map(part=>{
    const m = axes.multiply(new DOMMatrix(part.transform))
    return {...part,transform:[m.a,m.b,m.c,m.d,m.e,m.f] as typeof part.transform}
  })
  const box = bounds({frames:[local]})
  const center = axes.inverse().transformPoint({x:box.centerX,y:box.centerY})
  const width = box.width*scale, height = box.height*scale
  const pivot = parts[0].pivot
  const marker = pivot && new DOMMatrix(local[0].transform).transformPoint(pivotPoint(parts[0],pivot))
  const cursors = ['ew','nwse','ns','nesw']
  return <div className="layer-overlay" aria-hidden="true">
    <div className="transform-box" style={{
      left:x+center.x*scale-width/2, top:y+center.y*scale-height/2,
      width,height,transform:`rotate(${angle}deg)`
    }}>
      <svg width="100%" height="100%">
        <rect width="100%" height="100%"/>
        <rect width="100%" height="100%" strokeDasharray="3 3" stroke="white"/>
      </svg>
      {[[0,0],[50,0],[100,0],[100,50],[100,100],[50,100],[0,100],[0,50]].map(([left,top],i)=>{
        const direction = Math.round((angle+Math.atan2(top-50,left-50)*180/Math.PI)/45)
        return <i key={i} data-handle="scale" style={{left:left+'%',top:top+'%',
          cursor:cursors[(direction%4+4)%4]+'-resize'}}/>
      })}
      <span className="transform-pivot" style={marker ? {
        left:width/2+(marker.x-box.centerX)*scale, top:height/2+(marker.y-box.centerY)*scale
      } : undefined}/>
      <i data-handle="rotate"/>
    </div>
  </div>
}

