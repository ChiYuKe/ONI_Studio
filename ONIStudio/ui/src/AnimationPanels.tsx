import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Film, FolderOpen, Plus, Images, X } from 'lucide-react'
import { Thumbnail } from './PreviewCanvas'
import { type ClipSnapshot, type Session } from './useAnimationHistory'
import { spriteId, type Clip, type Project } from './keyframes'
import { SearchField } from './SearchField'

function useRowMenu(menu:{x:number;y:number}|undefined, show:(value:undefined)=>void, popup:React.RefObject<HTMLDivElement|null>) {
  useLayoutEffect(()=>{
    if (!menu || !popup.current) return
    const panel = popup.current
    panel.style.left = Math.max(4,Math.min(menu.x,innerWidth-panel.offsetWidth-6))+'px'
    panel.style.top = Math.max(4,Math.min(menu.y,innerHeight-panel.offsetHeight-6))+'px'
    panel.querySelector('button')?.focus({preventScroll:true})
    const events = new AbortController()
    const close = ()=>show(undefined)
    const outside = (e:Event)=>{if(!panel.contains(e.target as Node)) close()}
    for (const type of ['pointerdown','focusin','scroll']) document.addEventListener(type,outside,{capture:true,signal:events.signal})
    for (const type of ['resize','blur']) window.addEventListener(type,close,{signal:events.signal})
    return ()=>events.abort()
  },[menu,show,popup])
}

export function AnimationList({name,sessions,saved,active,switchClip,add,rename,paste,removeAnimation,report}:{
  removeAnimation:(index:number)=>void
  name:string; sessions:Session[]; saved:Clip[]; active:number; switchClip:(index:number)=>void; add?:()=>void
  rename:(index:number,value:string)=>boolean; paste:(clips:ClipSnapshot[])=>void; report:(text:string)=>void
}) {
  const [expanded,expand] = useState(true)
  const [editing,edit] = useState<number>()
  const [menu,show] = useState<{x:number;y:number;index:number}>()
  const [clipboard,copy] = useState<ClipSnapshot[]>([])
  const list = useRef<HTMLDivElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const selected = useRef<HTMLButtonElement>(null)
  const projectRow = -1
  useLayoutEffect(() => { selected.current?.scrollIntoView({block:'nearest'}) }, [active,expanded,editing])
  useRowMenu(menu,show,popup)
  function focusRow(index:number) {
    list.current?.querySelector<HTMLButtonElement>('[data-row="'+index+'"]')?.focus({preventScroll:true})
  }
  function action(command:string,index:number) {
    show(undefined)
    if (command==='delete') {
      if (index===projectRow) return
      removeAnimation(index)
      requestAnimationFrame(()=>focusRow(Math.max(0,Math.min(index,sessions.length-2))))
      return
    }
    if (command==='rename') { edit(index); return }
    if (command==='copy') {
      copy((index===projectRow ? sessions : [sessions[index]]).map(({current,timing})=>({current,timing})))
      report(index===projectRow ? '已复制全部动画' : '已复制动画 '+sessions[index].current.bank.name)
    }
    if (command==='paste' && clipboard.length) {
      expand(true)
      paste(clipboard)
      requestAnimationFrame(()=>focusRow(sessions.length))
      return
    }
    if (command==='new' && add) {
      expand(true)
      add()
      requestAnimationFrame(()=>focusRow(sessions.length))
      return
    }
    focusRow(index)
  }
  function input(index:number,value:string) {
    return <input className="animation-rename" aria-label={index===projectRow?'工程名称':'动画名称'}
      maxLength={80} defaultValue={value} ref={el=>{if(el && document.activeElement!==el){el.focus();el.select()}}}
      onBlur={e=>{
        if (!e.currentTarget.dataset.done) rename(index,e.currentTarget.value)
        edit(undefined)
      }}
      onKeyDown={e=>{
        e.stopPropagation()
        if (e.nativeEvent.isComposing || !['Enter','Escape'].includes(e.key)) return
        e.preventDefault()
        if (e.key==='Enter' && !rename(index,e.currentTarget.value)) return e.currentTarget.select()
        e.currentTarget.dataset.done='true'
        edit(undefined)
        requestAnimationFrame(()=>focusRow(index))
      }}/>
  }
  return <div className="editor-animations" ref={list}
    onContextMenu={e=>{
      if ((e.target as Element).closest('input')) return
      e.preventDefault()
      const row = (e.target as Element).closest<HTMLElement>('[data-row]')
      const index = Number(row?.dataset.row ?? projectRow)
      if (index!==projectRow) switchClip(index)
      show({x:e.clientX,y:e.clientY,index})
    }}
    onKeyDown={e=>{
      if (e.defaultPrevented || e.nativeEvent.isComposing || e.altKey || e.shiftKey || e.metaKey) return
      const row = (e.target as Element).closest<HTMLElement>('[data-row]')
      const index = menu?.index ?? Number(row?.dataset.row ?? active)
      if (e.key==='Delete' && !e.ctrlKey) {
        e.preventDefault()
        if (!e.repeat && (row || menu)) action('delete',index)
        return
      }
      if (menu && (e.key==='ArrowUp' || e.key==='ArrowDown')) {
        e.preventDefault()
        const buttons = Array.from(popup.current!.querySelectorAll<HTMLButtonElement>('button:enabled'))
        buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement)+(e.key==='ArrowUp'?-1:1)+buttons.length)%buttons.length].focus()
        return
      }
      const command = e.ctrlKey ? ({c:'copy',v:'paste'} as Record<string,string>)[e.key.toLowerCase()]
        : e.key==='F2' ? 'rename' : menu && e.key==='Escape' ? 'cancel' : undefined
      if (!command) return
      e.preventDefault()
      if (!e.repeat) action(command,index)
    }}>
    <h3><Film/>动画列表<small>{sessions.length}</small>
      {add && <button aria-label="新建动画" onClick={()=>action('new',projectRow)}><Plus/></button>}</h3>
    <div className="entity-row">
      <button aria-label={expanded?'折叠工程':'展开工程'} aria-expanded={expanded} onClick={()=>expand(!expanded)}>
        {expanded ? <ChevronDown/> : <ChevronRight/>}
      </button>
      {editing===projectRow ? input(projectRow,name) :
        <button className="editor-entity" data-row={projectRow} onDoubleClick={()=>action('rename',projectRow)}>
          <FolderOpen/><strong data-tip={name}>{name}</strong>
        </button>}
    </div>
    {expanded && <section className="stagger" aria-label="动画列表">{sessions.map(({current},index) => editing===index
      ? <div key={index}>{input(index,current.bank.name)}</div>
      : <button key={index} ref={index === active ? selected : null} aria-current={index === active}
        data-row={index} onClick={()=>switchClip(index)} onDoubleClick={()=>action('rename',index)}>
        <span data-tip={current.bank.name}>{current.bank.name}</span>
        {!saved.includes(current) && <i aria-label="未保存"/>}
        <small>{current.bank.frames.length} 帧</small>
      </button>
    )}</section>}
    {menu && <div role="menu" className="popup animation-menu" ref={popup}>
      <button role="menuitem" onClick={()=>action('rename',menu.index)}>重命名<kbd>F2</kbd></button>
      <button role="menuitem" onClick={()=>action('copy',menu.index)}>{menu.index===projectRow?'复制全部动画':'复制动画'}<kbd>Ctrl+C</kbd></button>
      <button role="menuitem" disabled={!clipboard.length} onClick={()=>action('paste',menu.index)}>粘贴动画<kbd>Ctrl+V</kbd></button>
      {menu.index!==projectRow && <button role="menuitem" disabled={sessions.length===1}
        onClick={()=>action('delete',menu.index)}>删除动画<kbd>Delete</kbd></button>}
      {add && <><hr/><button role="menuitem" onClick={()=>action('new',menu.index)}>新建动画</button></>}
    </div>}
  </div>
}

export type PivotItem = {id:string; layer:string; label:string; source:number[]}

export function PivotDialog({item,texture,initial,apply,cancel}:{
  item:PivotItem; texture:HTMLImageElement; initial:[number,number]
  apply:(point:[number,number])=>void; cancel:()=>void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [sx,sy,w,h] = item.source
  const startX = (initial[0]/w+.5).toFixed(6)
  const startY = (initial[1]/h+.5).toFixed(6)
  const [x,setX] = useState(startX)
  const [y,setY] = useState(startY)
  function select(px:number,py:number) {
    setX(px.toFixed(6))
    setY(py.toFixed(6))
  }
  useLayoutEffect(()=>{
    const el = dialog.current!
    el.showModal()
    canvas.current!.getContext('2d')!.drawImage(texture,sx,sy,w,h,0,0,w,h)
    return ()=>el.close()
  },[texture,sx,sy,w,h])
  function place(e:React.PointerEvent<HTMLDivElement>) {
    const box = canvas.current!.getBoundingClientRect()
    const clamp = (n:number)=>Math.min(1,Math.max(0,n))
    select(clamp((e.clientX-box.left)/box.width),clamp((e.clientY-box.top)/box.height))
  }
  return <dialog ref={dialog} className="discard-dialog pivot-dialog" aria-label="设置锚点" onCancel={cancel}>
    <form onSubmit={e=>{
      e.preventDefault()
      // Preserve the original pixel precision on untouched axes.
      apply([x===startX ? initial[0] : Number(x)*w-w/2,y===startY ? initial[1] : Number(y)*h-h/2])
    }}>
      <div className="discard-heading"><h2>设置锚点</h2><span>{item.label}</span>
        <button type="button" aria-label="关闭" onClick={cancel}><X size={16}/></button>
      </div>
      <div className="pivot-controls">
        <div className="pivot-fields">
          <label>Pivot X<input required type="number" step="0.000001" value={x} onChange={e=>setX(e.target.value)}/></label>
          <label>Pivot Y<input required type="number" step="0.000001" value={y} onChange={e=>setY(e.target.value)}/></label>
        </div>
        <div className="pivot-presets" role="group" aria-label="锚点预设">
          {['左上','上中','右上','左中','居中','右中','左下','下中','右下'].map((name,index)=>{
            const px = index%3/2, py = Math.floor(index/3)/2
            return <button key={name} type="button" aria-label={name} data-tip={name}
              aria-pressed={x!=='' && y!=='' && Number(x)===px && Number(y)===py}
              onClick={()=>select(px,py)}>
              <span><i style={{left:px*100+'%',top:py*100+'%'}}/></span>
            </button>
          })}
        </div>
      </div>
      <div className="discard-actions">
        <button type="button" onClick={cancel}>取消</button>
        <button className="accent" data-tip="应用到所有引用此素材的动画">应用</button>
      </div>
      <div className="pivot-preview" onPointerDown={e=>{
        if (e.button!==0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        place(e)
      }} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)) place(e)}}>
        <div style={{width:100*w/Math.max(w,h)+'%'}}>
          <canvas ref={canvas} width={w} height={h}/>
          <i style={{left:100*Number(x)+'%',top:100*Number(y)+'%'}}/>
        </div>
      </div>
    </form>
  </dialog>
}

function collectSprites(clips:Clip[],names:Record<string,string>) {
  const sprites = new Map<string, {id:string; layer:string; source:number[]}>()
  for (const {bank} of clips) for (const parts of bank.frames) {
    for (const {layer:instance,asset,source} of parts) {
      const layer = asset ?? instance
      const id = spriteId(layer,source)
      if (!sprites.has(id)) sprites.set(id,{id,layer,source})
    }
  }
  const counts = new Map<string,number>()
  for (const {layer} of sprites.values()) counts.set(layer,(counts.get(layer) ?? 0)+1)
  const variants = new Map<string,number>()
  return [...sprites.values()].map(sprite => {
    const {layer} = sprite
    const number = (variants.get(layer) ?? 0)+1
    variants.set(layer,number)
    const original = counts.get(layer) === 1 ? layer : layer+' · '+number
    return {...sprite,original,label:names[sprite.id] ?? original}
  }).sort((a,b) => a.label.localeCompare(b.label, 'zh', {numeric:true}))
}

export function SpriteList({project,texture,canDrag,names,onRename,report,onPivot}:{
  onPivot:(item:PivotItem)=>void
  names:Record<string,string>; onRename:(id:string,name:string,names:Record<string,string>)=>void; report:(message:string)=>void
  project:Project; texture:HTMLImageElement; canDrag:boolean
}) {
  const [selected,setSelected] = useState('')
  const [query,search] = useState('')
  const sprites = useMemo(() => collectSprites(project.clips,names),[project.clips,names])
  const [editing,edit] = useState('')
  const [menu,show] = useState<{x:number;y:number}>()
  const popup = useRef<HTMLDivElement>(null)
  const row = useRef<HTMLButtonElement>(null)
  useRowMenu(menu,show,popup)
  function start(id:string) {
    show(undefined)
    setSelected(id)
    edit(id)
  }
  function finish(input:HTMLInputElement, cancel=false) {
    if (input.dataset.done) return
    const sprite = sprites.find(s=>s.id===editing)!
    const name = input.value.trim()
    if (!cancel && name!==sprite.label) {
      const error = !name || name.length>100 || /[\\/:*?"<>|\x00-\x1f]|\.$/.test(name) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)
        ? '请输入有效的素材文件名，最多 100 个字符。'
        : sprites.some(s=>s.id!==editing && s.label.toLowerCase()===name.toLowerCase()) ? '素材名称已存在。' : ''
      if (error) {
        report(error)
        if (document.activeElement===input) return input.select()
      } else {
        const next = {...names}
        if (name===sprite.original) delete next[editing]
        else next[editing] = name
        onRename(editing,name,next)
      }
    } else report('')
    input.dataset.done = 'true'
    edit('')
  }
  const filter = query.trim().toLowerCase()
  const results = sprites.filter(sprite => sprite.label.toLowerCase().includes(filter))
  return <div className="editor-sprites">
    <h3><Images/>工程素材<small>{filter ? results.length+' / ' : ''}{sprites.length}</small></h3>
    <SearchField placeholder="搜索素材" value={query} onChange={search}/>
    <section aria-label="工程素材">
      {results.map(({id,layer,label,source}) => {
        if (editing===id) return <input key={id} className="animation-rename" aria-label="素材名称"
          defaultValue={label} autoFocus onFocus={e=>e.currentTarget.select()}
          onBlur={e=>finish(e.currentTarget)} onKeyDown={e=>{
            if (e.nativeEvent.isComposing || !['Enter','Escape'].includes(e.key)) return
            e.preventDefault()
            finish(e.currentTarget,e.key==='Escape')
            if (e.currentTarget.dataset.done) requestAnimationFrame(()=>row.current?.focus())
          }}/>
        return <button key={id} aria-pressed={selected===id} ref={selected===id ? row : null}
          onDoubleClick={e=>e.target instanceof HTMLCanvasElement ? onPivot({id,label,source,layer}) : start(id)}
          onKeyDown={e=>{if(e.key==='F2'){e.preventDefault();start(id)}}}
          onContextMenu={e=>{
            e.preventDefault()
            setSelected(id)
            show({x:e.clientX,y:e.clientY})
          }}
          draggable={canDrag} onDragStart={e=>e.dataTransfer.setData('application/x-studio-sprite',layer)}
          data-tip={label+' · 双击缩略图设置锚点，双击名称重命名'+(canDrag ? ' · 拖入画布从当前帧添加图层' : '')}
          onClick={()=>setSelected(id)}>
          <Thumbnail {...{texture,source}}/><span>{label}</span>
          <small>{source[2]} × {source[3]}</small>
        </button>
      })}
      {!results.length && <p>{filter ? '未找到匹配的素材' : '暂无素材'}</p>}
    </section>
    {menu && <div role="menu" className="popup animation-menu" ref={popup} onKeyDown={e=>{
      if (e.key==='Escape') { show(undefined); row.current?.focus() }
      if (e.key==='F2') start(selected)
    }}>
      <button role="menuitem" onClick={()=>start(selected)}>重命名<kbd>F2</kbd></button>
    </div>}
  </div>
}
