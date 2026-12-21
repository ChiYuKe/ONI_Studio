import rotations from './buildingRotations.json'
import { useWorldView, exportTerrain } from './worldView'
import { Atlas, planetTitle } from './Atlas'
import { native, Titlebar, windowBridge, type Menus } from './Shell'
import { ColonySummary } from './ColonySummary'
import { EntityEditor } from './EntityEditor'
import { openSave } from './oniSave'
import { useMapEdits } from './useMapEdits'
import { useMapSave, type SaveSource } from './useMapSave'
import { ElementIcon } from './ElementIcon'
import { indexCellObjects,selectionTargets } from './terrainInspection'
import {objectOverlay,overlays,type Overlay} from './terrainOverlay'
import { TemplateBoard } from './TemplateBoard'
import { buildTemplate, type Template } from './template'
import { useMemo, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Pencil, Eraser, PaintBucket, Pipette, Undo2, Redo2, Grid2x2, Minus, Plus, FolderOpen, Save, ImageDown,
  ChevronDown, Play, Pause, X, Search, Layers, Droplet, Wind, Zap, CircuitBoard, Package, PanelsTopLeft, Factory, BrickWall } from 'lucide-react'
import { fill, stroke, buildPath, type Terrain } from './terrain'
import { defaults,ids,paletteRows,saveMaterials,phases,fmt,values } from './mapMaterials'
import { Overview } from './MapOverview'
import { type Construction,footprint,spec,materialsFor,Blueprint,BuildCategories } from './MapConstruction'
import { SaveActions } from './MapSaveActions'
import { useTerrainKeyboardPan } from './useTerrainKeyboardPan'
import { useTerrainMomentum } from './useTerrainMomentum'
import { addPanSample, panFlingVelocity, type PanSample } from './terrainPan'
import { plannedPlacements,tileFoundationCells } from './terrainFoundations'
import palette from './oniPalette.json'
import './mapEditor.css'

const tools = {画笔:Pencil, 橡皮:Eraser, 填充:PaintBucket, 取样:Pipette}
type Tool = keyof typeof tools
// Asteroid titles sit in the empty sky near the top of each world.
const planetLabelOffset = 10

function download(blob:Blob, extension:string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = '地形图.'+extension
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

type MapState = 'mapClean' | 'mapDirty' | 'mapWriting'
type Save = SaveSource & {generation:number}
const openPicker = (window as Window & {showOpenFilePicker?:(opts:object)=>Promise<FileSystemFileHandle[]>}).showOpenFilePicker
async function pickFile() {
  if (!openPicker) return undefined
  const [handle] = await openPicker.call(window,{types:[{description:'缺氧存档或模板',accept:{'application/octet-stream':['.sav','.yaml','.yml']}}]})
  return handle
}
const mapTabs = ['概要','地图数据','实体','星球','星图'] as const
type MapTab = typeof mapTabs[number]

export function MapEditor({active,report,publishMenu,activate}:{
  active:boolean,report:(message:string)=>void,publishMenu?:(items:Menus[string])=>void
  activate:()=>void
}) {
  const [tab,show] = useState<MapTab>('地图数据')
  const [save,load] = useState<Save>()
  const [state,setState] = useState<MapState>('mapClean')
  const current = useRef<MapState>('mapClean')
  useLayoutEffect(()=>{
    current.current = state
    native?.postMessage(state)
  },[state])
  function mayReplace() {
    if (current.current==='mapWriting') {
      report('存档正在写入，请稍后再试')
      return false
    }
    return current.current!=='mapDirty' || confirm('当前存档有未保存的修改，继续将丢失这些修改。继续吗？')
  }
  const [template,setTemplate] = useState<{data:Template,name:string,size:number}>()
  const [busy,wait] = useState(false)
  const [dragging,drag] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  async function chooseFile() {
    if (!openPicker) return input.current!.click()
    try {
      const handle = await pickFile()
      if (!handle) return
      await open(await handle.getFile(),handle)
    } catch (error) {
      if ((error as Error).name!=='AbortError') report('打开失败 · '+(error as Error).message)
    }
  }
  async function open(file:File,handle?:FileSystemFileHandle) {
    if (busy) return
    const isSave = /\.sav$/i.test(file.name)
    const isTemplate = /\.ya?ml$/i.test(file.name)
    if (!isSave && !isTemplate) return report('请选择 .sav 存档或 .yaml 模板文件')
    if (current.current==='mapWriting') return report('存档正在写入，请稍后再试')
    wait(true)
    try {
      if (isTemplate) {
        report('正在解析模板 '+file.name+'…')
        if (file.size>32*1024*1024) throw Error('模板文件超过 32 MB')
        const data = buildTemplate(await file.text(),paletteRows)
        if (!mayReplace()) return report('已取消打开模板')
        setState('mapClean')
        load(undefined)
        setTemplate({data,name:file.name,size:file.size})
        report('已打开模板 '+file.name+' · '+data.width+' × '+data.height+' · '+data.materials.reduce((total,row)=>total+row.count,0)+' 格')
        return
      }
      report('正在解析存档…')
      const parsed = await openSave(file,ids)
      if (!mayReplace()) return report('已取消打开存档')
      show('地图数据')
      setTemplate(undefined)
      load({...parsed,name:file.name,handle,generation:(save?.generation??0)+1})
      report('已打开存档 '+file.name)
    } catch(error) { report('打开失败 · '+(error as Error).message+(save?'。仍显示之前的地图':'') ) }
    finally { wait(false) }
  }
  // 重置只关闭当前存档，回到「地图编辑」起始页；窗口与菜单保持打开。
  function reset() {
    if ((!save && !template) || busy) return
    if (!mayReplace()) return
    setState('mapClean')
    drag(false)
    load(undefined)
    setTemplate(undefined)
    report('已重置，可重新打开 .sav 存档或 .yaml 模板')
  }
  function openDrop(data:DataTransfer) {
    drag(false)
    if (busy) return report('正在打开地图，请稍后再试')
    const files = data.files
    if (files.length !== 1) return report('请一次拖入一个 .sav 或 .yaml 文件')
    const file = files[0]
    const item = data.items[0] as DataTransferItem & {getAsFileSystemHandle?:()=>Promise<FileSystemHandle|null>}
    const pending = item?.getAsFileSystemHandle?.()
    if (pending) void pending.catch(()=>null).then(handle=>open(file,handle?.kind==='file'?handle as FileSystemFileHandle:undefined))
    else void open(file)
  }
  const routeDrop = useEffectEvent((event:DragEvent) => {
    const data = event.dataTransfer
    if (!data || !Array.from(data.files).some(file=>/\.(sav|ya?ml)$/i.test(file.name))) return
    // 让原页面清除拖放高亮，同时用 defaultPrevented 标记文件已接管。
    event.preventDefault()
    activate()
    openDrop(data)
  })
  useEffect(()=>{
    function allowFiles(event:DragEvent) {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
    }
    function drop(event:DragEvent) { routeDrop(event) }
    window.addEventListener('dragover',allowFiles)
    window.addEventListener('drop',drop,true)
    window.addEventListener('drop',allowFiles)
    return ()=>{
      window.removeEventListener('dragover',allowFiles)
      window.removeEventListener('drop',drop,true)
      window.removeEventListener('drop',allowFiles)
    }
  },[])
  useEffect(()=>{
    publishMenu?.([
      {text:'打开存档或模板…', shortcut:'Ctrl+O', action:busy ? undefined : () => void chooseFile()},
      {text:'重置', action:(save || template) && !busy ? reset : undefined}
    ])
  },[save,template,busy,publishMenu])
  const openButton = <button disabled={busy} aria-label="打开存档或模板" data-tip="打开存档 (.sav) 或模板 (.yaml)" onClick={()=>void chooseFile()}>
    <FolderOpen/>{!save && !template && '打开存档 / 模板'}
  </button>
  return <div className="workpage terrain-host" data-empty={!save && !template} hidden={!active}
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
      if (event.defaultPrevented) return
      event.preventDefault()
      openDrop(event.dataTransfer)
    }}>
    {dragging && <div className="terrain-drop"><FolderOpen/>松开以打开 .sav 存档或 .yaml 模板</div>}
    <div className="terrain-row">
      <h1>{template ? '模板预览' : save ? '存档地图' : '地图编辑'}{state==='mapDirty' && ' *'}</h1>
      {save && <>
        <div className="atlas-tabs" role="group" aria-label="存档地图视图">
          {mapTabs.map(label=><button key={label} aria-pressed={tab===label} onClick={()=>show(label)}>{label}</button>)}
        </div>
        {(tab==='星球'||tab==='星图') && <span className="atlas-count">{save.cluster.planets.length} 颗星球 · {save.cluster.points.length} 处星图地点</span>}
      </>}
      {template && <span className="atlas-count">{template.data.width} × {template.data.height} · {template.data.materials.length} 种材料 · {template.data.buildings.length} 建筑 · {template.data.entities.length} 实体</span>}
      <input type="file" hidden ref={input} accept=".sav,.yaml,.yml" onChange={e=>{
        const source = e.target.files?.[0]
        e.target.value = ''
        if (source) void open(source)
      }}/>
      {(!save || tab!=='地图数据' || template) && openButton}
      {!save && !template && !busy && <span>或将 .sav 存档 / .yaml 模板拖到此处</span>}
    </div>
    {save && <Board key={save.generation} save={save} tab={tab} visible={active} notify={setState} openButton={openButton} log={report}/>}
    {template && <TemplateBoard key={template.name+'|'+template.size} template={template.data} palette={paletteRows} visible={active && !busy}
      file={{name:template.name,size:template.size}} report={report}/>}
  </div>
}

function Board({save,tab,openButton,log,visible,notify}:{save:Save,tab:MapTab,visible:boolean,notify:(state:MapState)=>void,openButton:React.ReactNode,log:(message:string)=>void}) {
  const popup = useRef<Window|null>(null)
  const [target,setTarget] = useState<HTMLElement|null>(null)
  function openTerrain() {
    if (popup.current && !popup.current.closed) {
      popup.current.focus()
      native?.postMessage('focusTerrain')
      return
    }
    popup.current = window.open('./terrain.html','_blank','popup,width=1280,height=820')
    if (!popup.current) report('无法打开地形窗口，请允许弹窗或重启 Studio')
  }

  useEffect(()=>{
    const theme = document.documentElement
    const observer = new MutationObserver(syncTheme)
    let timer:number|undefined
    function syncTheme() {
      if (!popup.current || popup.current.closed) return
      const root = popup.current.document.documentElement
      windowBridge(popup.current)?.postMessage(theme.dataset.theme==='light'?'light':theme.hasAttribute('data-studio-frame')?'studio-dark':'dark')
      for (const name of ['style','data-theme','data-studio-frame','data-custom-accent','data-custom-paper']) {
        const value = theme.getAttribute(name)
        if (value===null) root.removeAttribute(name)
        else root.setAttribute(name,value)
      }
    }
    function ready(event:MessageEvent) {
      const child = popup.current
      if (!child || event.source!==child || event.origin!==location.origin || event.data!=='terrain-ready') return
      const doc = child.document
      for (const sheet of document.querySelectorAll('link[rel=stylesheet],style')) {
        doc.head.append(sheet.cloneNode(true))
      }
      syncTheme()
      observer.observe(theme,{attributes:true})
      setTarget(doc.getElementById('root'))
      window.clearInterval(timer)
      timer = window.setInterval(()=>{
        if (!child.closed) return
        window.clearInterval(timer)
        observer.disconnect()
        drag.current = null
        pan.current = null
        focused.current = null
        point(-1)
        selectCell(null)
        setTarget(null)
      },300)
    }
    window.addEventListener('message',ready)
    return ()=>{
      window.removeEventListener('message',ready)
      window.clearInterval(timer)
      observer.disconnect()
      popup.current?.close()
    }
  },[])
  const [planet,choosePlanet] = useState(0)
  const materials = saveMaterials
  const [filter,search] = useState('')
  const [paletteOpen,showPalette]=useState(false)
  const materialDock=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const dock=materialDock.current
    if(!paletteOpen || !dock)return
    const doc=dock.ownerDocument
    function outside(e:Event){
      if(!e.composedPath().includes(dock!))showPalette(false)
    }
    function dismiss(e:KeyboardEvent){
      if(e.key!=='Escape')return
      e.preventDefault()
      showPalette(false)
      dock?.querySelector('button')?.focus()
    }
    doc.addEventListener('pointerdown',outside,true)
    doc.addEventListener('keydown',dismiss,true)
    return ()=>{
      doc.removeEventListener('pointerdown',outside,true)
      doc.removeEventListener('keydown',dismiss,true)
    }
  },[paletteOpen,target])
  const {snapshot,commit,undo,redo,editCycle,setEntities,setGeysers,setClimate} = useMapEdits(save.map,save.info.cycles)
  const {map,entities,geysers,climate,cycle} = snapshot
  const [material,choose] = useState(ids.indexOf(493438017))
  const [tool,chooseTool] = useState<Tool|null>(null)
  const [category,setCategory]=useState('')
  const [building,build]=useState('')
  const [orientation,rotate]=useState(0)
  const rotation=Object.entries(rotations).find(([,tags])=>tags.includes(building))?.[0]
  const [menuOpen,openMenu]=useState(false)
  const [element,setElement]=useState(493438017)
  const trail=useRef<number[]>([])
  const [straight,setStraight]=useState(false)
  const [selection,selectCell]=useState<{i:number,slot:number}|null>(null)
  const [overlay,setOverlay]=useState<Overlay>('all')
  const availableLayers=useMemo(()=>{
    const layers=new Set<Overlay>()
    if(!target)return layers
    const {objects,walls}=save.readWorld()
    if(walls.some(Boolean))layers.add('wall')
    for(const item of [...objects,...plannedPlacements(map.buildings??[],map.width)]){
      const layer=objectOverlay(item)
      if(layer)layers.add(layer)
    }
    return layers
  },[target,save,map.buildings,map.width])
  function setTool(next:Tool|null){selectCell(null);build('');setCategory('');openMenu(false);chooseTool(next)}
  function cancelTool(){setTool(null);trail.current=[];showPalette(false)}
  function chooseCategory(name:string){
    selectCell(null)
    if(!name){build('');setCategory('');openMenu(false);return}
    if(name!==category){build('');setCategory(name);openMenu(true);return}
    if(!menuOpen){openMenu(true);return}
    openMenu(false)
    if(!building)setCategory('')
  }
  function placeBuilding(tag:string){
    if(!tag){build('');return}
    chooseTool(null)
    rotate(0)
    build(tag)
    setElement(materialsFor(tag)[0])
    setTerrainStatus('')
    openMenu(false)
  }
  const [grid,toggle] = useState(false)
  const [zoom,scale] = useState(1)
  const [fit,setFit] = useState(1)
  const [hover,point] = useState(-1)
  const cursor=useRef<{clientX:number,clientY:number}|null>(null)
  const cellObjects=useMemo(()=>target
    ? indexCellObjects(save.readWorld().objects,save.map.width,save.map.height,save.getEntities().items)
    : null,[save,target])
  const plannedObjects=useMemo(()=>{
    const buildings=map.buildings??[]
    const objects=plannedPlacements(buildings,map.width)
    objects.forEach((o,j)=>{o.element=buildings[j].element})
    return indexCellObjects(objects,map.width,map.height)
  },[map.buildings,map.width,map.height])
  const selectedCell=selection?.i
  const targets=useMemo(()=>selectedCell===undefined?[]:selectionTargets([
    ...cellObjects?.get(selectedCell)??[],...plannedObjects.get(selectedCell)??[]
  ],map.width,map.height).sort((a,b)=>Number(objectOverlay(b.object)===overlay)-Number(objectOverlay(a.object)===overlay)),
  [cellObjects,plannedObjects,selectedCell,map.width,map.height,overlay])
  const selected=selection && targets[selection.slot]
  const occupied=useMemo(()=>{
    const cells=new Set<number>()
    for(const item of map.buildings??[]) footprint(item,map.width).cells.forEach(i=>cells.add(i))
    return cells
  },[map.buildings,map.width])
  const fillBlocked=useMemo(()=>tileFoundationCells(save.readWorld().objects,map.buildings??[],map.width,map.height),
    [save,map.buildings,map.width,map.height])
  function allowed(item:Construction,checkNew=true){
    const {left,top,w,cells}=footprint(item,map.width)
    return left>=0 && left+w<=map.width && top>=0 && cells.every(i=>
      i<map.cells.length && (!checkNew || !occupied.has(i)) && ['gas','vacuum','liquid'].includes(String(palette[map.cells[i]]?.[3])) &&
      !cellObjects?.get(i)?.some(o=>!['物品','动物','复制人'].includes(o.layer)))
  }
  function plan(end:number,locked=straight){
    if(!building)return []
    const {w,h}=footprint({tag:building,i:end,orientation},map.width)
    return buildPath(map.width,trail.current,end,w,h,locked).map(i=>({tag:building,element,i,orientation}))
  }
  const previews=plan(hover)
  const blockedPreviews=new Set(previews.filter(item=>!allowed(item)))
  const [status,setTerrainStatus] = useState('')
  function report(message:string) {
    setTerrainStatus(message)
    log(message)
  }
  const saveActions = useMapSave({
    source:save,snapshot,defaults,report,
    validate() {
      const blocked = map.buildings?.find(item=>!allowed(item,false))
      if (blocked) return spec(blocked.tag).name+' 的位置已被占用，请先清空地形'
    }
  })
  const {exporting,dirty} = saveActions
  useLayoutEffect(()=>notify(exporting?'mapWriting':dirty?'mapDirty':'mapClean'),[exporting,dirty,notify])
  useEffect(()=>{
    if (!visible) return
    function shortcut(event:KeyboardEvent) {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.defaultPrevented) return
      if ((event.target as Element)?.closest?.('input,textarea,select,[contenteditable],dialog')) return
      const key = event.key.toLowerCase()
      const action = key==='z' ? (event.shiftKey ? redo : undo) : key==='y' ? redo : undefined
      if (action) { event.preventDefault(); action() }
    }
    window.addEventListener('keydown',shortcut)
    return ()=>window.removeEventListener('keydown',shortcut)
  },[visible,undo,redo])
  const drag = useRef<{map:Terrain,last:number,id:number,value:number}|null>(null)
  const size = Math.max(1,Math.min(48,Math.round(fit*zoom)))

  const [animated,setAnimated]=useState(()=>{
    try{return localStorage.getItem('studio.terrain.mode')==='animated'}catch{return false}
  })
  const {canvas,viewport,active,textures,setTextures,loading,message,scene,error,playing,setPlaying,speed,setSpeed} =
    useWorldView(target,save,map,defaults,materials,size,grid,animated)
  function chooseMode(enabled:boolean){
    if(animated===enabled)return
    setAnimated(enabled)
    if(enabled)setPlaying(true)
    try{localStorage.setItem('studio.terrain.mode',enabled?'animated':'still')}catch{ /* Session only. */ }
  }
  const host = target?.ownerDocument.defaultView
  useLayoutEffect(()=>{scene?.setOverlay(overlay)},[scene,overlay])
  const selectionBox=selected && (active?.itemBounds(selected.object)??selected)
  const momentum = useTerrainMomentum(viewport, host)
  useTerrainKeyboardPan(viewport, host, true, momentum.stop)
  useEffect(()=>{ momentum.stop() },[size,momentum.stop])
  useLayoutEffect(()=>{
    if(active)active.preview(previews)
  },[active,building,orientation,straight,hover,map.width,element])
  const previousSize = useRef(size)
  const focused = useRef<HTMLElement|null>(null)
  const anchor = useRef<{x:number,y:number,left:number,top:number}|null>(null)
  const pan = useRef<{id:number,x:number,y:number,left:number,top:number,right:boolean,moved:boolean,samples:PanSample[]}|null>(null)
  function focusPod() {
    const box=viewport.current, pod=active?.pod
    if (!box || !pod) return
    const pixels=Math.round(Math.max(12,Math.min(48,box.clientWidth/30,box.clientHeight/19)))
    const left=box.clientWidth/2, top=box.clientHeight*.59
    if (pixels===size) box.scrollTo(pod.x*size-left,pod.row*size-top)
    else {
      anchor.current={x:pod.x,y:pod.row,left,top}
      scale(pixels/fit)
    }
  }
  useLayoutEffect(()=>{
    if (!target || !active || focused.current===target) return
    focused.current=target
    focusPod()
  },[target,active])
  useLayoutEffect(()=>{
    const box=viewport.current
    const old=previousSize.current
    previousSize.current=size
    if (!box || old===size) return
    const center = (offset:number,length:number,cells:number) =>
      Math.max(0,(old*cells<length ? cells/2 : (offset+length/2)/old)*size-length/2)
    const point=anchor.current
    anchor.current=null
    if (point) box.scrollTo(point.x*size-point.left+8,point.y*size-point.top+8)
    else box.scrollTo(center(box.scrollLeft,box.clientWidth,map.width),center(box.scrollTop,box.clientHeight,map.height))
  },[size,map])
  useEffect(()=>{
    const box=viewport.current
    if (!box) return
    function wheel(e:WheelEvent) {
      if (!box || e.shiftKey || !e.deltaY) return
      e.preventDefault()
      if (drag.current || pan.current) return
      momentum.stop()
      const next=Math.min(48,Math.max(1,size-Math.sign(e.deltaY)*Math.ceil(size/6)))
      if (size===next) return
      const rect=canvas.current!.parentElement!.getBoundingClientRect()
      const bounds=box.getBoundingClientRect()
      anchor.current={x:(e.clientX-rect.left)/size,y:(e.clientY-rect.top)/size,left:e.clientX-bounds.left,top:e.clientY-bounds.top}
      scale(next/fit)
    }
    box.addEventListener('wheel',wheel,{passive:false})
    return ()=>box.removeEventListener('wheel',wheel)
  },[target,size,fit,momentum.stop])

  useLayoutEffect(() => {
    if (!target) return
    const box = viewport.current!
    const observer = new ResizeObserver(() => {
      setFit(Math.max(1,Math.floor(Math.min((box.clientWidth-24)/map.width,(box.clientHeight-24)/map.height))))
    })
    observer.observe(box)
    return () => observer.disconnect()
  },[target,map.width,map.height])

  useEffect(() => {
    setTerrainStatus('')
  },[map])

  function position(e:{clientX:number,clientY:number}) {
    const rect = canvas.current?.parentElement?.getBoundingClientRect()
    if(!rect?.width || !rect.height)return -1
    const x = Math.floor((e.clientX-rect.left)*map.width/rect.width)
    const y = Math.floor((e.clientY-rect.top)*map.height/rect.height)
    return x<0 || x>=map.width || y<0 || y>=map.height ? -1 : y*map.width+x
  }

  function clearHover(){
    cursor.current=null
    point(-1)
  }
  useLayoutEffect(()=>{
    const box=viewport.current, win=target?.ownerDocument.defaultView
    if(!box || !win)return
    function refresh(){
      if(cursor.current)point(position(cursor.current))
    }
    refresh()
    let settled=0
    function scrolling(){
      if(!cursor.current)return
      if(!settled)point(-1)
      win!.clearTimeout(settled)
      settled=win!.setTimeout(()=>{settled=0;refresh()},80)
    }
    box.addEventListener('scroll',scrolling)
    win.addEventListener('resize',refresh)
    win.addEventListener('blur',clearHover)
    return ()=>{
      win.clearTimeout(settled)
      box.removeEventListener('scroll',scrolling)
      win.removeEventListener('resize',refresh)
      win.removeEventListener('blur',clearHover)
    }
  },[target,size,map.width,map.height])

  function start(e:PointerEvent<HTMLCanvasElement>) {
    if (loading) return
    momentum.stop()
    if (pan.current || drag.current || trail.current.length) return
    if (e.button===1 || e.button===2) {
      const box=viewport.current
      if(!box)return
      clearHover()
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      pan.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:box.scrollLeft,top:box.scrollTop,
        right:e.button===2,moved:false,samples:[{x:e.clientX,y:e.clientY,time:e.timeStamp}]}
      return
    }
    const i = position(e)
    if (i<0 || e.button!==0) return
    if(!building && !tool){
      openMenu(false)
      const slot=selection?.i===i && targets.length ? (selection.slot+1)%targets.length : 0
      selectCell(cellObjects?.has(i) || plannedObjects.has(i)?{i,slot}:null)
      return
    }
    if(building){
      trail.current=[i]
      setStraight(e.shiftKey)
      point(i)
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    setCategory('')
    openMenu(false)
    if (map.cells[i]===ids.length) return
    if (tool==='取样') {
      search('')
      choose(map.cells[i])
      setTool('画笔')
      return
    }
    const value = tool==='橡皮' ? 0 : material
    const next = {...map,cells:map.cells.slice()}
    if (tool==='填充') {
      if (fillBlocked[i]) { setTerrainStatus('砖块或建筑地基占据该格，不能作为填充起点'); return }
      if (next.cells[i]===value) return
      fill(next,i,value,fillBlocked)
      commit(next)
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = {map:next,last:i,id:e.pointerId,value}
    move(e)
  }

  function move(e:PointerEvent<HTMLCanvasElement>) {
    const origin=pan.current
    if (origin?.id===e.pointerId) {
      const dx=e.clientX-origin.x, dy=e.clientY-origin.y
      if(!origin.moved && Math.hypot(dx,dy)<4)return
      origin.moved=true
      addPanSample(origin.samples,e.clientX,e.clientY,e.timeStamp)
      viewport.current?.scrollTo(origin.left-dx,origin.top-dy)
      return
    }
    const i = position(e)
    if(trail.current.length && i>=0){
      if(trail.current.at(-1)!==i)trail.current.push(i)
      setStraight(e.shiftKey)
    }
    const pen = drag.current
    if(pen)clearHover()
    else {
      cursor.current={clientX:e.clientX,clientY:e.clientY}
      point(i)
    }
    if (!pen || pen.id!==e.pointerId || i<0) return
    const ctx = scene?null:e.currentTarget.getContext('2d')
    const gap = grid && size >= 6 ? 1 : 0
    if(ctx) ctx.fillStyle = materials[pen.value][1]
    stroke(pen.map,pen.last,i,pen.value,cell => {
      if (map.cells[cell]===ids.length) {
        pen.map.cells[cell] = ids.length
        return
      }
      if(scene) scene.paint(pen.map,cell)
      else ctx?.fillRect(cell%map.width*size-e.currentTarget.offsetLeft+gap,Math.floor(cell/map.width)*size-e.currentTarget.offsetTop+gap,size-gap,size-gap)
    })
    if(scene) e.currentTarget.dispatchEvent(new Event("paint"))
    pen.last = i

  }

  function finish(e:PointerEvent<HTMLCanvasElement>) {
    trail.current=[]
    const origin=pan.current
    if (origin?.id===e.pointerId) {
      pan.current=null
      if (origin.moved) {
        const velocity=panFlingVelocity(origin.samples,e.timeStamp)
        momentum.start(-velocity.x,-velocity.y)
      }
    }
    if(cursor.current)point(position(cursor.current))
    const pen = drag.current
    if (!pen || pen.id!==e.pointerId) return
    drag.current = null
    if (pen.map.cells.some((v,i) => v!==map.cells[i])) commit(pen.map)
  }

  function exportImage() {
    if (loading) return
    let output:HTMLCanvasElement
    try { output=exportTerrain(active,map,materials) }
    catch (e) { report('图片导出失败 · '+String(e)); return }
    output.toBlob(blob => blob ? download(blob,'png') : report('图片导出失败'))
  }

  const saveButtons = <>
    {(undo || redo) && <>
      <button aria-label="撤销" data-tip="撤销 (Ctrl+Z)" disabled={!undo} onClick={undo}><Undo2/></button>
      <button aria-label="重做" data-tip="重做 (Ctrl+Y)" disabled={!redo} onClick={redo}><Redo2/></button>
    </>}
    <SaveActions {...saveActions}/>
  </>

  function details(source:Save,i:number) {
    const current = source.inspect(i)
    const [k,kg] = values(source,map,i,current)
    return ' · '+(k-273.15).toFixed(1)+' °C · '+kg.toFixed(2)+' kg'
  }

  const main = tab==='概要' ? <ColonySummary name={save.info.name||save.name} summary={save.getSummary()}/>
    : tab==='实体' ? <EntityEditor data={save.getEntities()} changes={entities} busy={exporting}
    update={next=>{
      setEntities(next)
      if (next.size!==entities.size) log(`实体：相对原档修改了 ${next.size} 项`)
    }} actions={saveButtons}/>
    : <>
    {tab!=='地图数据' ? <Atlas cluster={save.cluster} stars={tab==='星图'} selected={planet} select={choosePlanet}
      editor={{changes:geysers,busy:exporting,actions:saveButtons,climate,update:next=>{
        setGeysers(next)
        log(`喷发数据：相对原档修改了 ${next.size} 处，请保存后在游戏中加载`)
      },updateClimate:next=>{
        setClimate(next)
        log(`星球环境：相对原档修改了 ${next.size} 颗星球，请保存后在游戏中加载`)
      }}}/> : <Overview save={save} map={map} commit={commit}
      cycle={cycle} changeCycle={editCycle} log={log} actions={<>
    {openButton}
    <button onClick={openTerrain}><Pencil/>编辑地形</button>
    {saveButtons}
  </>}/>}
  </>

  useEffect(()=>{
    if(!host)return
    function shift(e:KeyboardEvent){
      if(e.key==='Shift' && trail.current.length)setStraight(e.shiftKey)
    }
    function shortcut(e:KeyboardEvent){
      if(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing || e.defaultPrevented)return
      if((e.target as Element)?.closest?.('input,textarea,select,[contenteditable],dialog,header,.map-choices'))return
      if(e.code==='KeyO' && rotation){
        e.preventDefault()
        if(!e.repeat)rotate(current=>rotation==='R360'?(current+1)%4:
          current?0:rotation==='FlipH'?5:rotation==='FlipV'?6:1)
        return
      }
      if(e.key==='Escape'){cancelTool();return}
      if(!active || !animated)return
      if(e.code==='Space'){
        if((e.target as Element)?.closest?.('button:not(.terrain-playback button)'))return
        e.preventDefault()
        if(!e.repeat)setPlaying(p=>!p)
      }else if(['1','2','3'].includes(e.key)){
        setSpeed(Number(e.key));setPlaying(true)
      }
    }
    host.addEventListener('keydown',shortcut)
    host.addEventListener('keydown',shift)
    host.addEventListener('keyup',shift)
    return ()=>{
      host.removeEventListener('keydown',shortcut)
      host.removeEventListener('keydown',shift)
      host.removeEventListener('keyup',shift)
    }
  },[host,active,rotation,animated])
  const help = useRef<HTMLDialogElement>(null)
  const [frame,setFrame] = useState({maximized:false,pinned:false})
  useEffect(()=>{
    const bridge = host && windowBridge(host)
    if (!bridge) return
    const update = (event:Event)=>{
      const state=(event as MessageEvent).data
      if(typeof state?.maximized==='boolean')setFrame(state)
    }
    bridge.addEventListener('message',update)
    bridge.postMessage('state')
    return ()=>bridge.removeEventListener('message',update)
  },[host])

  const menus:Menus = {
    文件:[
      {text:'保存副本',shortcut:'Ctrl+Shift+S',action:exporting?undefined:()=>saveActions.write(false)},
      {text:'覆盖保存',shortcut:'Ctrl+S',action:exporting?undefined:()=>target?.querySelector<HTMLDialogElement>('.map-overwrite')?.showModal()},
      {text:'导出 PNG',action:loading?undefined:exportImage},null,
      {text:'关闭窗口',action:()=>host?.close()}
    ],
    编辑:[
      {text:'撤销',shortcut:'Ctrl+Z',action:undo},
      {text:'重做',shortcut:'Ctrl+Y',action:redo}
    ],
    视图:[
      {text:'定位打印舱',action:active?.pod?focusPod:undefined},
      {text:grid?'隐藏网格':'显示网格',action:()=>toggle(!grid)},
      {text:'放大',action:size<48?()=>scale((size+1)/fit):undefined},
      {text:'缩小',action:size>1?()=>scale((size-1)/fit):undefined},
      {text:'适应窗口',shortcut:'Ctrl+0',action:()=>scale(1)}
    ],
    操作:(Object.keys(tools) as Tool[]).map(name=>({text:name,action:()=>setTool(name)})),
    帮助:[{text:'地形编辑说明',action:()=>help.current?.showModal()}]
  }
  return <>{main}{target && host && createPortal(<div className="terrain-window">
    <Titlebar host={host} menus={menus} {...frame} onPin={()=>windowBridge(host)?.postMessage('pin')}
      afterMenus={<span className="editor-caption">编辑地形 · {save.name}</span>}/>
    <div className="terrain">
      <div className="terrain-row terrain-tools">
          {(Object.keys(tools) as Tool[]).map(name => {
            const Icon = tools[name]
            return <button key={name} aria-pressed={!building && tool===name} onClick={() => setTool(name)}><Icon/>{name}</button>
          })}
          <button aria-label="撤销" disabled={!undo} onClick={undo}><Undo2/></button>
          <button aria-label="重做" disabled={!redo} onClick={redo}><Redo2/></button>
          <span/>
          <div className="terrain-playback terrain-mode" role="group" aria-label="显示模式">
            <button disabled={!active} aria-pressed={!animated} data-tip="使用原始静态贴图，放大查看细节" onClick={()=>chooseMode(false)}>静帧</button>
            <button disabled={!active} aria-pressed={animated} data-tip="播放对象和环境动画" onClick={()=>chooseMode(true)}>动画</button>
          </div>
          {animated && <div className="terrain-playback" role="group" aria-label="动效预览" data-tip={active?'空格播放或暂停 · 1 / 2 / 3 切换速度':'纹理视图加载后可播放动效'}>
            <button disabled={!active} aria-label={active && playing?'暂停动效':'播放动效'} onClick={()=>setPlaying(!playing)}>
              {active && playing?<><Pause/>暂停</>:<><Play/>播放</>}
            </button>
            {[1,2,3].map(rate=><button key={rate} disabled={!active} aria-pressed={speed===rate && !!active}
              onClick={()=>{setSpeed(rate);setPlaying(true)}}>{rate}×</button>)}
          </div>}
          <div className="terrain-view-controls" role="group" aria-label="画布视图">
            <button disabled={!!error} aria-pressed={textures && !error} onClick={()=>{setOverlay('all');setTextures(!textures)}}>纹理</button>
            <button aria-label="显示网格" aria-pressed={grid} onClick={() => toggle(!grid)}><Grid2x2/></button>
            <button aria-label="缩小" disabled={size<=1} onClick={() => scale((size-1)/fit)}><Minus/></button>
            <button onClick={() => scale(1)}>适应窗口</button>
            <button aria-label="放大" disabled={size>=48} onClick={() => scale((size+1)/fit)}><Plus/></button>
          </div>
          <span/>
          <button disabled={loading} onClick={exportImage}><ImageDown/>导出 PNG</button>
          <SaveActions {...saveActions} separate/>
      </div>
      <div className="terrain-body canvas-wide">
        <div className="terrain-board">
        <div className="terrain-stage">
        <div className="terrain-view" ref={viewport}>
          <div className="terrain-world" style={{width:map.width*size,height:map.height*size}}>
          <canvas key={error} ref={canvas} aria-label="地形画布" onContextMenu={e => e.preventDefault()}
            onPointerDown={start} onPointerMove={move} onPointerLeave={clearHover}
            onPointerUp={e=>{
              const origin=pan.current
              if(origin?.id===e.pointerId && origin.right && !origin.moved && e.button===2 &&
                 Math.hypot(e.clientX-origin.x,e.clientY-origin.y)<4)cancelTool()
              if(building && trail.current.length && e.button===0){
                const batch=plan(position(e),e.shiftKey)
                trail.current=[]
                if(!batch.length)return
                const placeable=batch.filter(item=>allowed(item))
                if(!placeable.length){setTerrainStatus('无法建造，需在空闲区域内放置');return}
                commit({...map,buildings:[...map.buildings??[],...placeable]})
              }
              if(e.currentTarget.matches(':hover'))cursor.current={clientX:e.clientX,clientY:e.clientY}}}
            onLostPointerCapture={finish}/>
          {map.buildings?.map(item=>!active?.hasArtwork(item.tag) && <Blueprint key={item.i} item={item} size={size} width={map.width}/>)}
          {building && size>=5 && <div className="plan-grid" style={{backgroundSize:size+'px '+size+'px'}}/>}
          {tool==='填充' && !building && !loading && hover>=0 && hover<map.cells.length &&
            !fillBlocked[hover] &&
            map.cells[hover]!==ids.length && map.cells[hover]!==material &&
            <FillPreview map={map} start={hover} value={material} blocked={fillBlocked}/>}
          {previews.map(item=><Blueprint key={'ghost'+item.i} item={item} size={size} width={map.width}
            rendered={active?.hasArtwork(item.tag)} preview={blockedPreviews.has(item)?'invalid':'valid'}/>)}
          {selectionBox && <div className="object-selection" style={{left:selectionBox.left*size,top:selectionBox.top*size,
            width:selectionBox.w*size,height:selectionBox.h*size}}/>}
          {!building && !loading && cellObjects && hover!==selectedCell && hover>=0 && hover<map.cells.length &&
            <CellInspector save={save} map={map} i={hover} size={size} objects={cellObjects}/>}
          {save.cluster.planets.map((planet,index)=>{
            if (!planet.width || !planet.height) return null
            const top = map.height - planet.y - planet.height
            if (top+planet.height<=0 || top>=map.height || planet.x+planet.width<=0 || planet.x>=map.width) return null
            const title = planetTitle(planet)
            return <span key={planet.id+'-'+index} className="terrain-planet-label"
              style={{left:(planet.x+planet.width/2)/map.width*100+'%',
                top:(top+planetLabelOffset)/map.height*100+'%',
                maxWidth:Math.max(40,planet.width*size-4)+'px'}}>{title}</span>
          })}
          </div>
        </div>
        {active && <div className="terrain-overlays" role="group" aria-label="图层概览">
          {(Object.keys(overlays) as Overlay[]).map(key=>{
            const Icon=overlayIcons[key]
            const [label,color]=overlays[key]
            return <button key={key} aria-label={label} data-tip={label} aria-pressed={overlay===key} style={{'--layer-color':color} as React.CSSProperties}
              onClick={()=>{selectCell(null);setOverlay(overlay===key?'all':key)}}>
              <Icon size={15}/><span>{label}</span>
            </button>
          })}
        </div>}
        {active && overlay!=='all' && !availableLayers.has(overlay) &&
          <div className="terrain-overlay-empty" role="status">当前地图没有{overlays[overlay][0]}</div>}
        {selection && selected && <ObjectDetails save={save} map={map} i={selection.i} targets={targets}
          slot={selection.slot} change={slot=>selectCell({...selection,slot})} close={()=>selectCell(null)}/>}
        <BuildCategories selected={category} open={menuOpen} select={chooseCategory}
          building={building} element={element} change={id=>{setElement(id);openMenu(false)}}
          place={placeBuilding}/>
        {building && hover>=0 && cursor.current && <div className="plan-tip" style={{
          left:Math.max(4,Math.min(cursor.current.clientX-(viewport.current?.getBoundingClientRect().left??0)+16,(viewport.current?.clientWidth??0)-190)),
          top:Math.max(4,Math.min(cursor.current.clientY-(viewport.current?.getBoundingClientRect().top??0)+18,(viewport.current?.clientHeight??0)-(rotation?115:96)))}}>
          <b>建造{spec(building).name} × {previews.length-blockedPreviews.size}</b>
          {rotation && <div>O {rotation==='FlipH'?'水平翻转':rotation==='FlipV'?'垂直翻转':'旋转'}　{['默认','90°','180°','270°','','已翻转','已翻转'][orientation]}</div>}
          <div>拖动建造　Shift 锁直线</div>
          {blockedPreviews.size>0 && <div style={{color:'#ff918a'}}>将跳过 {blockedPreviews.size} 个红色位置</div>}
          <div style={{color:'#efca73'}}>材料 · {saveMaterials[ids.indexOf(element)][0]}</div>
        </div>}
        <div className="material-dock" ref={materialDock}>
          <button className="material-trigger" aria-expanded={paletteOpen} aria-label="地形材料"
            onClick={()=>{selectCell(null);search('');showPalette(!paletteOpen)}}>
            <ElementIcon id={ids[material]} color={materials[material][1]}/>
            <span>地形材料<small>{materials[material][0]}</small></span><ChevronDown size={15}/>
          </button>
          {paletteOpen && <div className="material-popup">
            <div className="plan-heading">地形材料<button aria-label="关闭地形材料" onClick={()=>showPalette(false)}><X size={15}/></button></div>
            <div className="plan-find"><Search size={15}/><input autoFocus type="search" placeholder="搜索材料" aria-label="搜索地形材料"
              value={filter} onChange={e=>search(e.target.value)}/></div>
            <div className="terrain-palette" key={filter}>
              {materials.map(([name,color],i) => i<ids.length && name.includes(filter.trim()) && <button key={i} data-tip={name} aria-pressed={material===i}
                onClick={()=>{choose(i);setTool(tool==='填充'?'填充':'画笔');showPalette(false)}}>
                <ElementIcon id={ids[i]} color={color}/><span>{name}</span>
              </button>)}
            </div>
          </div>}
        </div>
        </div>
      </div>
    </div>
    </div>
      <div className="terrain-row statusbar">
        <span className="terrain-cell-readout">{map.width} × {map.height}{hover>=0 && hover<map.cells.length &&
          ` · X ${hover%map.width}  Y ${map.height-1-Math.floor(hover/map.width)} · ${materials[map.cells[hover]][0]}${details(save,hover)}`}</span>
        <span className="terrain-status-message" role="status">{message || status}</span>
        <span className="terrain-help">{building?'左键建造 · Shift 锁直线 · 右拖/WASD 平移 · 右击取消':'滚轮缩放 · 右键或中键拖动 · WASD/方向键平移 · 右击取消'}</span>
      </div>
    <dialog className="map-overwrite" ref={help} aria-label="地形编辑说明">
      <h2>地形编辑说明</h2>
      <p>在右侧选择材料，按住左键绘制，按住右键擦除。填充会替换相连的同种材料，并停在砖块、门和种植砖等建筑地基处，不会覆盖这些格子；取样可吸取画布上的材料。</p>
      <p>纹理视图中按空格播放或暂停，按 1、2、3 切换倍速。预览液面、气体和可用的生物待机动作，不推进存档时间或改变物质分布。导出 PNG 使用画面当前帧。</p>
      <p>WASD 或方向键平滑移动视口，按住 Shift 可加快平移。滚轮缩放，右键或中键拖动也可平移，松开后按甩动速度继续滑行。</p>
      <p>修改与主窗口同步。关闭地形窗口不会自动写入存档，请用「保存副本」或「覆盖保存」写入文件。</p>
<div className="map-overwrite-actions"><button className="accent" onClick={()=>{
  help.current?.close()
  // The trigger was a transient menu item, so don't leave focus on this button
  // inside the closed dialog: terrain arrow/WASD panning ignores dialog targets.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}}>知道了</button></div>
    </dialog>

  </div>,target)}</>
}


const biomes='冰原 水晶洞穴 泥沼 砂岩 腐蚀丛林 岩浆核心 原油区 太空 海洋 铁锈 森林 放射区 沼泽 荒地 火箭内部 金属区 荒芜区 哞星 冰洞 胡萝卜矿区 糖木林 史前花园 猛禽区 史前湿地 海带林 珊瑚礁 深渊 海滩'.split(' ')

function FillPreview({map,start,value,blocked}:{map:Terrain,start:number,value:number,blocked:Uint8Array}){
  const layer=useRef<HTMLCanvasElement>(null)
  const outline=useRef<SVGPathElement>(null)
  const cache=useRef<{source:number[],width:number,result:number[],blocked:Uint8Array}|null>(null)
  useLayoutEffect(()=>{
    const {cells,width,height}=map
    const previous=cache.current
    // Hovering another cell in the same connected region needs no repaint.
    if(previous?.source===cells && previous.width===width && previous.blocked===blocked && previous.result[start]!==cells[start])return
    const ctx=layer.current?.getContext('2d')
    if(!ctx)return
    const result=cells.slice()
    fill({...map,cells:result},start,value,blocked)
    const mask=ctx.createImageData(width,height)
    const edges:string[]=[]
    const outside=(i:number)=>result[i]===cells[i]
    for(let i=0;i<cells.length;i++){
      if(result[i]===cells[i])continue
      const x=i%width, y=Math.floor(i/width)
      if(y===0 || outside(i-width))edges.push(`M${x} ${y}h1`)
      if(y===height-1 || outside(i+width))edges.push(`M${x} ${y+1}h1`)
      if(x===0 || outside(i-1))edges.push(`M${x} ${y}v1`)
      if(x===width-1 || outside(i+1))edges.push(`M${x+1} ${y}v1`)
      const offset=i*4
      mask.data[offset]=40
      mask.data[offset+1]=215
      mask.data[offset+2]=255
      mask.data[offset+3]=115
    }
    ctx.putImageData(mask,0,0)
    outline.current?.setAttribute('d',edges.join(''))
    cache.current={source:cells,width,result,blocked}
  },[map,start,value,blocked])
  return <>
    <canvas aria-hidden="true" ref={layer} width={map.width} height={map.height}
      style={{inset:0,width:'100%',height:'100%',pointerEvents:'none',imageRendering:'pixelated'}}/>
    <svg aria-hidden="true" viewBox={`0 0 ${map.width} ${map.height}`} preserveAspectRatio="none"
      style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none'}}>
      <path ref={outline} fill="none" stroke="#79efff" strokeWidth={2} strokeLinecap="square"
        vectorEffect="non-scaling-stroke"/>
    </svg>
  </>
}

function CellInspector({save,map,i,size,objects}:{save:Save,map:Terrain,i:number,size:number,objects:ReturnType<typeof indexCellObjects>}){
  const frame=useRef<HTMLDivElement>(null)
  const card=useRef<HTMLDivElement>(null)
  const x=i%map.width,row=Math.floor(i/map.width)
  const {walls,zones,types}=save.readWorld()
  const material=paletteRows[map.cells[i]]
  const [k,kg]=values(save,map,i,save.inspect(i))
  useLayoutEffect(()=>{
    const cell=frame.current!, panel=card.current!, view=cell.closest<HTMLElement>('.terrain-view')!
    const list=panel.querySelector<HTMLElement>('.cell-layers')!
    list.scrollTop=0
    function place(){
      const b=view.getBoundingClientRect(), r=cell.getBoundingClientRect()
      const right=b.left+view.clientWidth-6, bottom=b.top+view.clientHeight-6
      panel.style.maxWidth=Math.max(0,view.clientWidth-12)+'px'
      panel.style.maxHeight=Math.max(0,view.clientHeight-12)+'px'
      panel.classList.toggle('has-overflow',list.scrollHeight>list.clientHeight)
      const w=panel.offsetWidth,h=panel.offsetHeight
      const left=r.right+6+w<=right?r.right+6:r.left-6-w
      const top=r.bottom+6+h<=bottom?r.bottom+6:r.top-6-h
      panel.style.left=Math.max(b.left+6,Math.min(left,right-w))+'px'
      panel.style.top=Math.max(b.top+6,Math.min(top,bottom-h))+'px'
    }
    function scrollList(e:WheelEvent){
      if(!e.shiftKey || list.scrollHeight<=list.clientHeight)return
      e.preventDefault()
      list.scrollTop+=(e.deltaY||e.deltaX)*(e.deltaMode===1?20:1)
    }
    place()
    const observer=new ResizeObserver(place)
    observer.observe(view)
    observer.observe(panel)
    view.addEventListener('scroll',place)
    view.addEventListener('wheel',scrollList,{passive:false})
    return ()=>{
      observer.disconnect()
      view.removeEventListener('scroll',place)
      view.removeEventListener('wheel',scrollList)
    }
  },[i,size])
  return <>
    <div ref={frame} className="terrain-cell-frame" style={{left:x*size,top:row*size,width:size,height:size}}/>
    <div ref={card} className="terrain-inspector" role="tooltip">
      <div className="cell-coords"><span>X {x}　Y {map.height-1-row}</span>{zones[i]!==255 && biomes[types[i]]}</div>
      <div className="cell-material">
        {material && <ElementIcon {...material}/>}
        <strong>{material?.name??'未知元素'}</strong>
        <span>{phases[material?.phase??'unknown']}</span>
      </div>
      <div className="cell-values">{(k-273.15).toFixed(1)} °C　{fmt(kg)} kg</div>
      <div className="cell-layers">
        {!!walls[i] && <div><span>天然背墙</span>{saveMaterials[walls[i]][0]}</div>}
        {objects.get(i)?.map(({layer,name,count})=>
          <div key={layer+':'+name}><span>{layer}</span>{name}{count>1?' × '+count:''}</div>)}
      </div>
    </div>
  </>
}

const overlayIcons={all:Layers,liquid:Droplet,gas:Wind,power:Zap,logic:CircuitBoard,solid:Package,
  wall:PanelsTopLeft,building:Factory,tile:BrickWall}

function ObjectDetails({save,map,i,targets,slot,change,close}:{
  save:Save,map:Terrain,i:number,targets:ReturnType<typeof selectionTargets>,slot:number,
  change:(slot:number)=>void,close:()=>void
}){
  const {name,layer,object,w,h}=targets[slot]
  const material=paletteRows[map.cells[i]]
  const element=object.element===undefined?undefined:paletteRows[ids.indexOf(object.element)]
  const [k,kg]=values(save,map,i,save.inspect(i))
  const {zones,types}=save.readWorld()
  const biome=zones[i]!==255?biomes[types[i]]:undefined
  return <aside className="object-details" aria-label="对象详情">
    <div className="object-heading">
      <strong>{name}</strong><span>{layer}</span>
      <button aria-label="关闭对象详情" onClick={close}><X size={16}/></button>
    </div>
    {targets.length>1 && <select aria-label="同格对象" value={slot} onChange={e=>change(Number(e.target.value))}>
      {targets.map((item,j)=><option key={j} value={j}>{j+1} / {targets.length}　{item.name} · {item.layer}</option>)}
    </select>}
    <dl>
      <dt>位置</dt><dd>X {Math.floor(object.x)}　Y {map.height-1-Math.floor(object.row)}</dd>
      <dt>占地</dt><dd>{w} × {h} 格</dd>
      {element && <><dt>材质</dt><dd><ElementIcon {...element}/>{element.name}</dd></>}
      {object.temperature!==undefined && <><dt>温度</dt><dd>{(object.temperature-273.15).toFixed(1)} °C</dd></>}
      <dt>预制体</dt><dd>{object.tag}</dd>
    </dl>
    <div className="cell-coords"><span>所点格环境</span>{biome}</div>
    <div className="cell-material">
      {material && <ElementIcon {...material}/>}
      <b>{material?.name??'未知元素'}</b>
      <span>{(k-273.15).toFixed(1)} °C　{fmt(kg)} kg</span>
    </div>
  </aside>
}
