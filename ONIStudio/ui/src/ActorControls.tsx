import { useLayoutEffect, useRef, useState } from 'react'
import { Eye, EyeOff, FlipHorizontal2, X } from 'lucide-react'
import type { Actor, Anchor, Binding } from './keyframes'

export function ActorControls({actors,selected,change,stop}:{
  actors:Actor[]; selected?:string|null; change:(next:Actor)=>void; stop:()=>void
}) {
  const [id,choose] = useState(selected)
  const actor = actors.find(a=>a.id===id) ?? actors[0]
  const edit = (update:Partial<Actor>)=>{stop();change({...actor,...update})}
  return <div className="actor-controls" role="group" aria-label="整体角色变换">
    <label>角色<select aria-label="整体角色" value={actor.id} data-tip={`${actor.template} · ${actor.motion}`}
      onChange={e=>choose(e.target.value)}>
      {actors.map(a=><option key={a.id} value={a.id}>{a.id} · {a.motion}</option>)}
    </select></label>
    {(['x','y','scale'] as const).map(field=>{
      const label = field==='scale' ? '缩放' : field.toUpperCase()
      const value = actor[field] ?? (field==='scale' ? 100 : 0)
      return <label key={field}>{label}<input aria-label={'角色'+label} type="number" step="any"
        key={actor.id+':'+value} defaultValue={value} onFocus={e=>{stop();e.target.select()}}
        onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur()}}
        onBlur={e=>{
          const n = e.currentTarget.valueAsNumber
          if (Number.isFinite(n) && (field!=='scale' || n>0) && n!==value) edit({[field]:n})
          else e.currentTarget.value=String(value)
        }}/>{field==='scale' && '%'}</label>
    })}
    <button aria-pressed={!!actor.mirrored} onClick={()=>edit({mirrored:!actor.mirrored})}><FlipHorizontal2/>镜像</button>
    <button aria-pressed={!!actor.hidden} onClick={()=>edit({hidden:!actor.hidden})}>
      {actor.hidden ? <><EyeOff/>显示</> : <><Eye/>隐藏</>}
    </button>
  </div>
}

// Trace the alpha silhouette at preview resolution so a large atlas never needs a full pixel readback.
function drawAnchorImage(canvas:HTMLCanvasElement,texture:HTMLImageElement,sx:number,sy:number,w:number,h:number) {
  const factor = 800/Math.max(w,h)
  const width = canvas.width = Math.max(1,Math.round(w*factor))
  const height = canvas.height = Math.max(1,Math.round(h*factor))
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = factor<1
  ctx.drawImage(texture,sx,sy,w,h,0,0,width,height)
  const image = ctx.getImageData(0,0,width,height)
  const pixels = image.data
  const edge = Math.min(2,Math.ceil(Math.min(width,height)/2))
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const i = (y*width+x)*4
    if (!pixels[i+3]) continue
    if (x>=edge && y>=edge && x<width-edge && y<height-edge && pixels[i+3-4*edge] && pixels[i+3+4*edge] &&
        pixels[i+3-4*width*edge] && pixels[i+3+4*width*edge]) continue
    pixels[i]=71; pixels[i+1]=218; pixels[i+2]=218; pixels[i+3]=255
  }
  ctx.putImageData(image,0,0)
}

export function AnchorDialog({binding,parent,source,texture,pivot,apply,cancel}:{
  binding:Binding; parent?:Binding; source:number[]; texture:HTMLImageElement
  pivot?:[number,number]
  apply:(next:Binding)=>void; cancel:()=>void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [sx,sy,w,h] = source
  const [px,py] = pivot ?? [binding.pivotX ?? 0,binding.pivotY ?? 0]
  const anchors = binding.anchors ?? []
  const first = anchors.find(a=>a.name===binding.mountAnchor) ?? anchors[0]
  const [selected,select] = useState(first?.name ?? '')
  const [name,rename] = useState('')
  const [x,setX] = useState(String(first?.x ?? 0))
  const [y,setY] = useState(String(first?.y ?? 0))
  const [target,setTarget] = useState(binding.parentAnchor ?? '')
  const [mount,setMount] = useState(binding.mountAnchor ?? '')
  const label = selected || name.trim()
  const duplicate = !selected && anchors.some(a=>a.name===label)
  const valid = !!label && !duplicate && x!=='' && y!=='' && Number.isFinite(+x) && Number.isFinite(+y)
  const pairChanged = target!==(binding.parentAnchor ?? '') || mount!==(binding.mountAnchor ?? '')
  const pairValid = !pairChanged || (!target && !mount) || (parent?.anchors?.some(a=>a.name===target) &&
    (anchors.some(a=>a.name===mount) || (mount===label && valid)))
  useLayoutEffect(()=>{
    const el = dialog.current!
    el.showModal()
    drawAnchorImage(canvas.current!,texture,sx,sy,w,h)
    return ()=>el.close()
  },[texture,sx,sy,w,h])
  function choose(a?:Anchor) {
    select(a?.name ?? '')
    rename('')
    setX(String(a?.x ?? 0))
    setY(String(a?.y ?? 0))
  }
  function place(e:React.PointerEvent<HTMLDivElement>) {
    const box = canvas.current!.getBoundingClientRect()
    setX(String(+(((e.clientX-box.left)/box.width-.5)*w).toFixed(2)))
    setY(String(+(((e.clientY-box.top)/box.height-.5)*h).toFixed(2)))
  }
  function save() {
    if (!valid || !pairValid) return
    const point = {name:label,x:+x,y:+y,source:'manual'}
    const next = selected ? anchors.map(a=>a.name===selected && (a.x!==point.x || a.y!==point.y || !pairChanged)
      ? {...a,...point} : a) : [...anchors,point]
    apply({...binding,anchors:next,...(pairChanged ? {parentAnchor:target || null,mountAnchor:mount || null} : {})})
  }
  return <dialog ref={dialog} className="discard-dialog pivot-dialog anchor-dialog" aria-label="校准挂点" onCancel={cancel}>
    <form onSubmit={e=>{e.preventDefault();save()}}>
      <div className="discard-heading"><h2>校准挂点</h2><span data-tip={binding.layer}>{binding.layer}</span>
        <button type="button" aria-label="关闭" onClick={cancel}><X/></button>
      </div>
      <div className="anchor-fields">
        <label>挂点<select value={selected} onChange={e=>choose(anchors.find(a=>a.name===e.target.value))}>
          {anchors.map(a=><option key={a.name}>{a.name}</option>)}<option value="">＋ 新增挂点</option>
        </select></label>
        {!selected && <label>名称<input required maxLength={80} placeholder="例如：握把" value={name} onChange={e=>rename(e.target.value)}/></label>}
      </div>
      <div className="pivot-preview" onPointerDown={e=>{
        if (e.button!==0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        place(e)
      }} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)) place(e)}}>
        <div style={{width:100*w/Math.max(w,h)+'%',aspectRatio:`${w}/${h}`}}>
          <canvas ref={canvas} aria-label="原图与非透明轮廓"/>
          <b className="anchor-axis" data-tip={`轴心 (${px}, ${py})`} style={{left:(.5+px/w)*100+'%',top:(.5+py/h)*100+'%'}}/>
          {anchors.filter(a=>a.name!==selected).map(a=><span key={a.name} data-tip={a.name}
            style={{left:(.5+a.x/w)*100+'%',top:(.5+a.y/h)*100+'%'}}/>)}
          <i style={{left:(.5+Number(x)/w)*100+'%',top:(.5+Number(y)/h)*100+'%'}}/>
        </div>
      </div>
      <div className="anchor-legend"><span>＋ 原图中心</span><span>◆ 轴心</span><span>▱ 非透明轮廓</span><span>⊕ 挂点</span></div>
      <p>点击或拖动定位。以原图中心为零点，向右、向下为正（px）。</p>
      <div className="anchor-fields">
        <label>X<input type="number" required step="any" value={x} onChange={e=>setX(e.target.value)}/></label>
        <label>Y<input type="number" required step="any" value={y} onChange={e=>setY(e.target.value)}/></label>
      </div>
      {parent && <>
        <p>父层：{parent.layer}。选择两个挂点配对，或全部留空使用轴心。</p>
        <div className="anchor-fields">
          <label>父挂点<select value={target} onChange={e=>setTarget(e.target.value)}>
            <option value="">无</option>{parent.anchors?.map(a=><option key={a.name}>{a.name}</option>)}
          </select></label>
          <label>本层<select value={mount} onChange={e=>setMount(e.target.value)}>
            <option value="">无</option>{anchors.map(a=><option key={a.name}>{a.name}</option>)}
            {!selected && valid && <option>{label}</option>}
          </select></label>
        </div>
      </>}
      {duplicate && <p role="alert">挂点已存在，请在列表中选择它。</p>}
      {!pairValid && <p role="alert">请配对父层和本层的挂点。</p>}
      <div className="discard-actions">
        <button type="button" onClick={cancel}>取消</button>
        <button className="accent" disabled={!valid || !pairValid}>应用到当前图层</button>
      </div>
    </form>
  </dialog>
}
