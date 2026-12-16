import {useWorldView,exportTerrain} from './worldView'
import {House, Bubbles, Zap, Wheat, Droplets, Fan, Factory, HeartPulse, Armchair,
  Wrench, Thermometer, CircuitBoard, Package, Rocket, Radiation} from 'lucide-react'
import {Atlas,planetTitle} from './Atlas'
import {native,Titlebar,windowBridge,type Menus} from './Shell'
import {ColonySummary} from './ColonySummary'
import {EntityEditor} from './EntityEditor'
import {openSave,writeSaveCopy} from './oniSave'
import type {GeyserChanges} from './geyserEdit'
import palette from './oniPalette.json'
import {ElementIcon} from './ElementIcon'
import {indexCellObjects} from './terrainInspection'
import {TemplateBoard} from './TemplateBoard'
import {buildTemplate,type Template} from './template'
import { useMemo, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Pencil, Eraser, PaintBucket, Pipette, Undo2, Redo2, Grid2x2, Minus, Plus, FolderOpen, Save, ImageDown, ChevronDown, Check, TriangleAlert, Play, Pause } from 'lucide-react'
import { changeParameters, resetPainted, fill, stroke, type Terrain } from './terrain'
import { usePopup } from './usePopup'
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

// Generated from ONI Save Lab's element and substance tables.
const ids = palette.map(row=>Number(row[2]))
const paletteRows = palette.map(([name,color,id,phase])=>({name:String(name),color:String(color),id:Number(id),phase:String(phase)}))
const saveMaterials = [...palette.map(row=>[String(row[0]),String(row[1])]),['未知元素','#745778']]
type Save = Awaited<ReturnType<typeof openSave>> & {name:string, generation:number,handle?:FileSystemFileHandle}
const openPicker = (window as Window & {showOpenFilePicker?:(opts:object)=>Promise<FileSystemFileHandle[]>}).showOpenFilePicker
async function pickSave() {
  if (!openPicker) throw Error('当前环境不支持覆盖，请保存副本')
  const [handle] = await openPicker.call(window,{types:[{description:'缺氧存档',accept:{'application/octet-stream':['.sav']}}]})
  return handle
}
async function pickFile() {
  if (!openPicker) return undefined
  const [handle] = await openPicker.call(window,{types:[{description:'缺氧存档或模板',accept:{'application/octet-stream':['.sav','.yaml','.yml']}}]})
  return handle
}
function defaults(i:number) {
  if (!i) return [0,0]
  const k = ids[i]===-1075911705 ? 1973.15 : saveMaterials[i][0].includes('冰') ? 253.15 : 293.15
  return [k,palette[i][3]==='gas'?1:1000]
}

const mapTabs = ['概要','地图数据','实体','星球','星图'] as const
type MapTab = typeof mapTabs[number]

export function MapEditor({active,report,publishMenu,externalSave,onExternalSaveOpened}:{
  active:boolean,report:(message:string)=>void,publishMenu?:(items:Menus[string])=>void
  externalSave?:{file:File,id:number}, onExternalSaveOpened?:()=>void
}) {
  const [tab,show] = useState<MapTab>('地图数据')
  const [save,load] = useState<Save>()
  const [template,setTemplate] = useState<{data:Template,name:string,size:number}>()
  const [busy,wait] = useState(false)
  const [dragging,drag] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const openedSave = useRef(0)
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
    if (isSave && save && !confirm('打开其他存档会关闭当前存档，未导出的修改将丢失。继续吗？')) return
    if (isTemplate && save && !confirm('打开模板会关闭当前存档，未导出的修改将丢失。继续吗？')) return
    wait(true)
    try {
      if (isTemplate) {
        report('正在解析模板 '+file.name+'…')
        if (file.size>32*1024*1024) throw Error('模板文件超过 32 MB')
        const data = buildTemplate(await file.text(),paletteRows)
        load(undefined)
        setTemplate({data,name:file.name,size:file.size})
        report('已打开模板 '+file.name+' · '+data.width+' × '+data.height+' · '+data.materials.reduce((total,row)=>total+row.count,0)+' 格')
        return
      }
      report('正在解析存档…')
      const parsed = await openSave(file,ids)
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
    if (save && !confirm('重置会关闭当前存档，未导出的修改将丢失。继续吗？')) return
    drag(false)
    load(undefined)
    setTemplate(undefined)
    report('已重置，可重新打开 .sav 存档或 .yaml 模板')
  }
  useEffect(() => {
    if (!active || !externalSave || openedSave.current === externalSave.id) return
    openedSave.current = externalSave.id
    onExternalSaveOpened?.()
    void open(externalSave.file)
  }, [active, externalSave, onExternalSaveOpened])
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
      event.preventDefault()
      drag(false)
      if (busy) return
      const files = event.dataTransfer.files
      if (files.length !== 1) return report('请一次拖入一个 .sav 或 .yaml 文件')
      const file = files[0]
      const item = event.dataTransfer.items[0] as DataTransferItem & {getAsFileSystemHandle?:()=>Promise<FileSystemHandle|null>}
      const pending = item?.getAsFileSystemHandle?.()
      if (pending) void pending.catch(()=>null).then(handle=>open(file,handle?.kind==='file'?handle as FileSystemFileHandle:undefined))
      else void open(file)
    }}>
    {dragging && <div className="terrain-drop"><FolderOpen/>松开以打开 .sav 存档或 .yaml 模板</div>}
    <div className="terrain-row">
      <h1>{template ? '模板预览' : save ? '存档地图' : '地图编辑'}</h1>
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
    {save && <Board key={save.generation} save={save} tab={tab} openButton={openButton} log={report}/>}
    {template && <TemplateBoard key={template.name+'|'+template.size} template={template.data} palette={paletteRows} visible={active && !busy}
      file={{name:template.name,size:template.size}} report={report}/>}
  </div>
}

function Board({save,tab,openButton,log}:{save:Save,tab:MapTab,openButton:React.ReactNode,log:(message:string)=>void}) {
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
  const [maps,setMaps] = useState<Terrain[]>(() => [save.map])
  const [index,select] = useState(0)
  const map = maps[index]
  const [material,choose] = useState(ids.indexOf(493438017))
  const [tool,setTool] = useState<Tool>('画笔')
  const [grid,toggle] = useState(false)
  const [zoom,scale] = useState(1)
  const [fit,setFit] = useState(1)
  const [hover,point] = useState(-1)
  const cursor=useRef<{clientX:number,clientY:number}|null>(null)
  const cellObjects=useMemo(()=>target
    ? indexCellObjects(save.readWorld().objects,save.map.width,save.map.height,save.getEntities().items)
    : null,[save,target])
  const [status,setTerrainStatus] = useState('')
  function report(message:string) {
    setTerrainStatus(message)
    log(message)
  }
  const [exporting,setExporting] = useState(false)
  const [entities,setEntities] = useState(new Map<number,string>())
  const [geysers,setGeysers] = useState<GeyserChanges>(()=>new Map())
  const [cycle,setCycle] = useState<number|undefined>(() => save.info.cycles ?? undefined)
  const currentMap = useRef(map)
  const originalFile = useRef(save.handle)
  const drag = useRef<{map:Terrain,last:number,id:number,value:number}|null>(null)
  const size = Math.max(1,Math.min(48,Math.round(fit*zoom)))

  const {canvas,viewport,active,textures,setTextures,loading,message,scene,error,playing,setPlaying,speed,setSpeed} =
    useWorldView(target,save,map,defaults,materials,size,grid)
  const previousSize = useRef(size)
  const focused = useRef<HTMLElement|null>(null)
  const anchor = useRef<{x:number,y:number,left:number,top:number}|null>(null)
  const pan = useRef<{id:number,x:number,y:number}|null>(null)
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
      const next=Math.min(48,Math.max(1,size-Math.sign(e.deltaY)*Math.ceil(size/6)))
      if (size===next) return
      const rect=canvas.current!.parentElement!.getBoundingClientRect()
      const bounds=box.getBoundingClientRect()
      anchor.current={x:(e.clientX-rect.left)/size,y:(e.clientY-rect.top)/size,left:e.clientX-bounds.left,top:e.clientY-bounds.top}
      scale(next/fit)
    }
    box.addEventListener('wheel',wheel,{passive:false})
    return ()=>box.removeEventListener('wheel',wheel)
  },[target,size,fit])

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
    currentMap.current = map
    setTerrainStatus('')
  },[map])

  function commit(next:Terrain) {
    const previous = maps.slice(0,index+1).slice(-20)
    setMaps([...previous,resetPainted(map,next)])
    select(previous.length)
  }

  // Empty input means "leave the header alone"; the save writer validates the range again.
  function editCycle(value:string) {
    const parsed = Number(value)
    setCycle(value.trim()==='' || !Number.isFinite(parsed) ? undefined :
      Math.max(0,Math.min(0x7fffffff,Math.trunc(parsed))))
  }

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
    box.addEventListener('scroll',refresh)
    win.addEventListener('resize',refresh)
    win.addEventListener('blur',clearHover)
    return ()=>{
      box.removeEventListener('scroll',refresh)
      win.removeEventListener('resize',refresh)
      win.removeEventListener('blur',clearHover)
    }
  },[target,size,map.width,map.height])

  function start(e:PointerEvent<HTMLCanvasElement>) {
    if (loading) return
    if (e.button===1) {
      clearHover()
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      pan.current={id:e.pointerId,x:e.clientX,y:e.clientY}
      return
    }
    const i = position(e)
    if (i<0 || drag.current || ![0,2].includes(e.button)) return
    if (map.cells[i]===ids.length) return
    if (tool==='取样' && !e.button) {
      search('')
      choose(map.cells[i])
      setTool('画笔')
      return
    }
    const value = e.button || tool==='橡皮' ? 0 : material
    const next = {...map,cells:map.cells.slice()}
    if (tool==='填充' && !e.button) {
      if (next.cells[i]===value) return
      fill(next,i,value)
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
      viewport.current?.scrollBy(origin.x-e.clientX,origin.y-e.clientY)
      origin.x=e.clientX
      origin.y=e.clientY
      return
    }
    const i = position(e)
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
    if (pan.current?.id===e.pointerId) pan.current=null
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

  async function exportSave(source:Save,overwrite=false) {
    if (exporting) return
    setExporting(true)
    try {
      if (overwrite) {
        const handle = originalFile.current ?? await pickSave()
        if (handle.name!==source.name) throw Error('请选择打开时的原文件 '+source.name)
        const writable = handle as FileSystemFileHandle & {requestPermission?:(opts:object)=>Promise<PermissionState>}
        if (writable.requestPermission && await writable.requestPermission({mode:'readwrite'})!=='granted') throw Error('未获得写入权限')
        report('正在覆盖并校验存档…')
        await source.overwrite(handle,await source.encode(map.cells,defaults,map.parameters,{cycle,entities,geysers}))
        originalFile.current = handle
        report('已覆盖并校验 '+handle.name+(currentMap.current!==map?'（后续修改尚未保存）':''))
        return
      }
      const picker = (window as Window & {showDirectoryPicker?:(opts:object)=>Promise<FileSystemDirectoryHandle>}).showDirectoryPicker
      if (!picker) throw Error('当前环境不支持选择保存目录')
      const directory = await picker.call(window,{mode:'readwrite',id:'oni-save'})
      report('正在保存并校验副本…')
      const blob = await source.encode(map.cells,defaults,map.parameters,{cycle,entities,geysers})
      const name = await writeSaveCopy(directory,source.name,blob)
      report('已校验，请在游戏中加载 '+directory.name+'/'+name+(currentMap.current!==map?'（后续修改尚未保存）':''))
    } catch(error) {
      report((error as Error).name==='AbortError'?'保存已取消，未确认写入':'导出失败 · '+(error as Error).message)
    } finally { setExporting(false) }
  }

  const saveActions = {exporting,name:save.name,needsFile:!originalFile.current,write:(overwrite:boolean)=>void exportSave(save,overwrite)}
  const saveButtons = <SaveActions {...saveActions}/>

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
      editor={{changes:geysers,busy:exporting,actions:saveButtons,update:next=>{
        setGeysers(next)
        log(`喷发数据：相对原档修改了 ${next.size} 处，请保存后在游戏中加载`)
      }}}/> : <Overview save={save} map={map} commit={commit}
      cycle={cycle} changeCycle={editCycle} log={log} actions={<>
    {maps.length>1 && <>
      <button aria-label="撤销" data-tip="撤销" disabled={!index} onClick={()=>select(index-1)}><Undo2/></button>
      <button aria-label="重做" data-tip="重做" disabled={index===maps.length-1} onClick={()=>select(index+1)}><Redo2/></button>
    </>}
    {openButton}
    <button onClick={openTerrain}><Pencil/>编辑地形</button>
    {saveButtons}
  </>}/>}
  </>

  const host = target?.ownerDocument.defaultView
  useEffect(()=>{
    if(!host || !active)return
    function shortcut(e:KeyboardEvent){
      if(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing || e.defaultPrevented)return
      if((e.target as Element)?.closest?.('input,textarea,select,[contenteditable],dialog,header,.map-choices'))return
      if(e.code==='Space'){
        if((e.target as Element)?.closest?.('button:not(.terrain-playback button)'))return
        e.preventDefault()
        if(!e.repeat)setPlaying(p=>!p)
      }else if(['1','2','3'].includes(e.key)){
        setSpeed(Number(e.key));setPlaying(true)
      }
    }
    host.addEventListener('keydown',shortcut)
    return ()=>host.removeEventListener('keydown',shortcut)
  },[host,active])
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
      {text:'撤销',shortcut:'Ctrl+Z',action:index?()=>select(index-1):undefined},
      {text:'重做',shortcut:'Ctrl+Y',action:index<maps.length-1?()=>select(index+1):undefined}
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
            return <button key={name} aria-pressed={tool===name} onClick={() => setTool(name)}><Icon/>{name}</button>
          })}
          <button aria-label="撤销" disabled={!index} onClick={() => select(index-1)}><Undo2/></button>
          <button aria-label="重做" disabled={index===maps.length-1} onClick={() => select(index+1)}><Redo2/></button>
          <span/>
          <div className="terrain-playback" role="group" aria-label="动效预览" data-tip={active?'空格播放或暂停 · 1 / 2 / 3 切换速度':'纹理视图加载后可播放动效'}>
            <button disabled={!active} aria-label={active && playing?'暂停动效':'播放动效'} onClick={()=>setPlaying(!playing)}>
              {active && playing?<><Pause/>暂停</>:<><Play/>播放</>}
            </button>
            {[1,2,3].map(rate=><button key={rate} disabled={!active} aria-pressed={speed===rate && !!active}
              onClick={()=>{setSpeed(rate);setPlaying(true)}}>{rate}×</button>)}
          </div>
          <span/>
          <button disabled={loading} onClick={exportImage}><ImageDown/>导出 PNG</button>
          <SaveActions {...saveActions} separate/>
      </div>
      <div className="terrain-body">
        <div className="terrain-board">
        <div className="terrain-stage">
        <div className="terrain-view" ref={viewport}>
          <div className="terrain-world" style={{width:map.width*size,height:map.height*size}}>
          <canvas key={error} ref={canvas} aria-label="地形画布" onContextMenu={e => e.preventDefault()}
            onPointerDown={start} onPointerMove={move} onPointerLeave={clearHover}
            onPointerUp={e=>{if(e.currentTarget.matches(':hover'))cursor.current={clientX:e.clientX,clientY:e.clientY}}}
            onLostPointerCapture={finish}/>
          {!loading && cellObjects && hover>=0 && hover<map.cells.length &&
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
        <BuildCategories/>
        </div>
        <div className="terrain-row">
          {map.width} × {map.height}
          <span>{hover>=0 && hover<map.cells.length && `X ${hover%map.width}  Y ${map.height-1-Math.floor(hover/map.width)} · ${materials[map.cells[hover]][0]}${details(save,hover)}`}</span>
          <button disabled={!!error} aria-pressed={textures && !error} onClick={()=>setTextures(!textures)}>纹理</button>
          <button aria-label="显示网格" aria-pressed={grid} onClick={() => toggle(!grid)}><Grid2x2/></button>
          <button aria-label="缩小" disabled={size<=1} onClick={() => scale((size-1)/fit)}><Minus/></button>
          <button onClick={() => scale(1)}>适应窗口</button>
          <button aria-label="放大" disabled={size>=48} onClick={() => scale((size+1)/fit)}><Plus/></button>
        </div>
      </div>
      <div className="terrain-palette">
        <strong>地形材料</strong>
        <input placeholder="搜索材料" value={filter} onChange={e=>search(e.target.value)}/>
        {materials.map(([name,color],i) => (i<ids.length && name.includes(filter.trim())) && <button key={i} data-tip={name} aria-pressed={material===i}
          onClick={() => {choose(i); if(tool!=='填充') setTool('画笔')}}>
          <ElementIcon id={ids[i]} color={color}/><span>{name}</span>
        </button>)}
      </div>
    </div>
    </div>
      <div className="terrain-row statusbar"><span role="status">{message || status}</span>滚轮缩放 · 中键平移 · 左键绘制 · 右键擦除</div>
    <dialog className="map-overwrite" ref={help} aria-label="地形编辑说明">
      <h2>地形编辑说明</h2>
      <p>在右侧选择材料，按住左键绘制，按住右键擦除。填充会替换相连的同种材料，取样可吸取画布上的材料。</p>
      <p>纹理视图中按空格播放或暂停，按 1、2、3 切换倍速。预览液面、气体和可用的生物待机动作，不推进存档时间或改变物质分布。导出 PNG 使用画面当前帧。</p>
      <p>修改与主窗口同步。关闭地形窗口不会自动写入存档，请用「保存副本」或「覆盖保存」写入文件。</p>
      <div className="map-overwrite-actions"><button className="accent" onClick={()=>help.current?.close()}>知道了</button></div>
    </dialog>

  </div>,target)}</>
}


const biomes='冰原 水晶洞穴 泥沼 砂岩 腐蚀丛林 岩浆核心 原油区 太空 海洋 铁锈 森林 放射区 沼泽 荒地 火箭内部 金属区 荒芜区 哞星 冰洞 胡萝卜矿区 糖木林 史前花园 猛禽区 史前湿地 海带林 珊瑚礁 深渊 海滩'.split(' ')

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

const phases:Record<string,string> = {solid:'固体',liquid:'液体',gas:'气体',vacuum:'真空',unknown:'未识别'}
const colors:Record<string,string> = {solid:'#b79877',liquid:'#50b5ec',gas:'#77c7a0',vacuum:'#80899d',unknown:'#bb8acf'}
const bands = ['< −50','−50 ~ 0','0 ~ 25','25 ~ 50','50 ~ 100','100 ~ 500','≥ 500']
const heat = ['#7798eb','#53bcec','#54c8b1','#95c975','#e4bb53','#ef904d','#ee6e67']
const number = new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2})
const fmt = (n:number)=>Number.isFinite(n)?number.format(n):'—'
const pct = (n:number)=>n>0 && n<0.0001?'<0.01%':fmt(n*100)+'%'

function values(save:Save,map:Terrain,i:number,cell:ReturnType<Save['inspect']>) {
  const [t,m] = map.cells[i]===save.map.cells[i] ? [cell.temperature,cell.mass] : defaults(map.cells[i])
  const temp = map.parameters?.temperature?.[i] ?? NaN
  const mass = map.parameters?.mass?.[i] ?? NaN
  return [Number.isNaN(temp)?t:temp,Number.isNaN(mass)?m:mass]
}

function summarize(save:Save,map:Terrain) {
  const groups = new Map<number,{id:number,name:string,color:string,phase:string,indices:number[],mass:number,
    sum:number,samples:number,low:number,high:number,minMass:number,maxMass:number,bins:number[]}>()
  const bins = bands.map(()=>0)
  let changed = 0
  map.cells.forEach((index,i)=>{
    const cell = save.inspect(i)
    const id = ids[index] ?? cell.id
    let row = groups.get(id)
    if (!row) {
      const [name,color] = saveMaterials[index]
      row = {id,name:palette[index]?name:name+' '+id,color,phase:String(palette[index]?.[3]??'unknown'),
        indices:[],mass:0,sum:0,samples:0,low:Infinity,high:-Infinity,minMass:Infinity,maxMass:-Infinity,bins:bands.map(()=>0)}
      groups.set(id,row)
    }
    const [k,kg] = values(save,map,i,cell)
    if (index!==save.map.cells[i] || !Object.is(k,cell.temperature) || !Object.is(kg,cell.mass)) changed++
    row.indices.push(i)
    if (Number.isFinite(kg)) {
      row.mass+=kg
      row.minMass=Math.min(row.minMass,kg)
      row.maxMass=Math.max(row.maxMass,kg)
    }
    if (kg>0 && Number.isFinite(k)) {
      const c = k-273.15
      row.sum+=c
      row.samples++
      row.low=Math.min(row.low,c)
      row.high=Math.max(row.high,c)
      const bin = c< -50?0:c<0?1:c<25?2:c<50?3:c<100?4:c<500?5:6
      bins[bin]++
      row.bins[bin]++
    }
  })
  const rows = Array.from(groups.values(),row=>({...row,count:row.indices.length,average:row.samples?row.sum/row.samples:-Infinity}))
  return {rows,bins,changed}
}
type Resource = ReturnType<typeof summarize>['rows'][number]

// Native <select> popups follow the OS theme in WebView2, so the page uses the app's own menu.
function Choice<T extends string>({label,value,options,change}:{
  label:string; value:T; options:{value:T,label:string}[]; change:(value:T)=>void
}) {
  const {panel,show,trigger,popup,dismiss,navigate} = usePopup()
  const current = options.find(item=>item.value===value)?.label ?? ''
  return <>
    <button ref={trigger} className="map-choice" aria-label={label+'：'+current} aria-haspopup="menu" aria-expanded={!!panel}
      onClick={()=>show(panel?null:'list')}
      onKeyDown={event=>{
        if(event.key==='ArrowDown'||event.key==='ArrowUp'){
          event.preventDefault()
          show('list')
        }
      }}>
      <span>{current}</span><ChevronDown/>
    </button>
    {panel && createPortal(<div ref={popup} className="color-popover color-list map-choices" role="menu"
      aria-label={label} onKeyDown={navigate}>
      {options.map(option=><button key={option.value} role="menuitemradio" aria-checked={option.value===value}
        onClick={()=>{change(option.value);dismiss()}}>
        {option.label}{option.value===value&&<Check/>}
      </button>)}
    </div>,document.body)}
  </>
}


function Parameters({row,apply}:{row:Resource,apply:(patch:{mass?:number,temperature?:number})=>void}) {
  const [mass,setMass] = useState('')
  const [temp,setTemp] = useState('')
  const valid = (mass!=='' || temp!=='') && (mass==='' || Math.fround(+mass)>0 && Number.isFinite(Math.fround(+mass))) &&
    (temp==='' || Number(temp)>=-273.15 && Number.isFinite(Math.fround(+temp+273.15)))
  return <form className="resource-detail" onSubmit={e=>{
    e.preventDefault()
    if (!valid) return
    apply({mass:mass===''?undefined:+mass,temperature:temp===''?undefined:+temp+273.15})
    setMass('')
    setTemp('')
  }}>
    <h2><ElementIcon id={row.id} color={row.color}/>{row.name}<small>{phases[row.phase]}</small></h2>
    <div>每格平均质量<b>{fmt(row.mass/row.count)} kg</b></div>
    <div>质量范围<b>{fmt(row.minMass)} ~ {fmt(row.maxMass)} kg</b></div>
    <div>温度范围<b>{row.samples?fmt(row.low)+' ~ '+fmt(row.high)+' °C':'—'}</b></div>
    {row.phase==='vacuum'||row.phase==='unknown' ? <p>此元素仅供查看</p> : <>
      <h3>全图批量设置 · {fmt(row.count)} 格</h3>
      <label>每格质量 (kg)<input type="number" step="any" min="0" placeholder="保持原值" value={mass} onChange={e=>setMass(e.target.value)}/></label>
      <label>温度 (°C)<input type="number" step="any" min="-273.15" placeholder="保持原值" value={temp} onChange={e=>setTemp(e.target.value)}/></label>
      <p>{mass && valid?'修改后总质量 '+fmt(+mass*row.count)+' kg':'留空保留原值，质量必须大于 0。'}</p>
      <button className="accent" disabled={!valid}>应用到 {fmt(row.count)} 格</button>
    </>}
  </form>
}

function SaveActions({exporting,name,needsFile,write,separate=false}:{
  exporting:boolean,name:string,needsFile:boolean,write:(overwrite:boolean)=>void,separate?:boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const {panel,show,trigger,popup,dismiss,navigate} = usePopup()
  return <>
    {separate ? <>
      <button disabled={exporting} onClick={()=>write(false)}><Save/>保存副本</button>
      <button className="accent" disabled={exporting} onClick={()=>dialog.current?.showModal()}><Save/>覆盖保存</button>
    </> : <>
      <button ref={trigger} className="accent" disabled={exporting} aria-haspopup="menu" aria-expanded={!!panel}
        onClick={()=>show(panel?null:'list')}><Save/>保存<ChevronDown/></button>
      {panel && createPortal(<div ref={popup} className="color-popover color-list map-choices" role="menu" aria-label="保存存档" onKeyDown={navigate}>
        <button role="menuitem" onClick={()=>{dismiss();write(false)}}>保存副本</button>
        <button role="menuitem" onClick={()=>{dismiss();dialog.current?.showModal()}}>覆盖保存</button>
      </div>,document.body)}
    </>}
    <dialog ref={dialog} className="map-overwrite" aria-labelledby="overwrite-title" aria-describedby="overwrite-detail" onKeyDown={e=>e.stopPropagation()}>
      <h2 id="overwrite-title"><TriangleAlert aria-hidden="true"/>确认覆盖存档？</h2>
      <div id="overwrite-detail">
        <strong>{name}</strong>
        原文件将被替换，系统不会自动备份。{needsFile && '请在下一步选择原文件。'}
      </div>
      <div className="map-overwrite-actions">
        <button onClick={()=>dialog.current?.close()}>取消</button>
        <button className="accent" disabled={exporting} onClick={()=>{dialog.current?.close();write(true)}}>确认覆盖</button>
      </div>
    </dialog>
  </>
}

function Overview({save,map,commit,cycle,changeCycle,actions,log}:{
  save:Save,map:Terrain,commit:(map:Terrain)=>void,cycle?:number,changeCycle:(value:string)=>void,
  actions:React.ReactNode,log:(message:string)=>void}) {
  const [query,search] = useState('')
  const [phase,filter] = useState('')
  const [selected,pick] = useState<number>()
  const [bin,focusBand] = useState<number>()
  const [sort,order] = useState<'mass'|'count'|'average'>('mass')
  const {info} = save
  const {rows,bins,changed} = useMemo(()=>summarize(save,map),[map,save])
  const previousMap = useRef(map)
  const initialCycle = useRef(cycle)
  useEffect(()=>{
    if (previousMap.current===map) return
    previousMap.current = map
    log(changed ? '与打开时相比已修改 '+fmt(changed)+' 格' : '地图已恢复到打开时的状态')
  },[map,changed,log])
  const visible = rows.filter(r=>(!phase || phase===r.phase) && r.name.toLowerCase().includes(query.trim().toLowerCase()) &&
    (bin===undefined || r.bins[bin]>0)).sort((a,b)=>b[sort]-a[sort] || b.count-a.count)
  const current = visible.find(r=>r.id===selected) ?? visible[0]
  let end = 0
  const shares = Object.keys(phases).map(key=>{
    const count = rows.reduce((n,r)=>r.phase===key?n+r.count:n,0)
    const start = end
    end+=count/map.cells.length*100
    return {key,count,stop:colors[key]+' '+start+'% '+end+'%'}
  }).filter(s=>s.count)
  return <div className="map-data">
    <div className="terrain-row">
      <h2>{info.name || save.name}</h2>
      <span data-tip={info.cluster}>{save.name} · {info.cluster || '未知星群'}</span>
      {actions}
    </div>
    <dl>
      <div><dt>周期</dt><dd>
        <input className="cycle" type="number" inputMode="numeric" min="0" step="1" aria-label="周期"
          data-tip="另存或覆盖时写入存档摘要和游戏时钟" placeholder="—"
          value={cycle ?? ''} onChange={e=>changeCycle(e.target.value)}
          onFocus={()=>{initialCycle.current=cycle}}
          onBlur={()=>{
            if (cycle!==initialCycle.current) log(cycle===undefined ? '保留原存档周期' : `周期 ${(initialCycle.current ?? info.cycles) ?? '—'} → ${cycle}`)
          }}/>
      </dd></div>
      {Object.entries({'复制人':info.duplicants??'—','地图尺寸':map.width+' × '+map.height,
        '总格数':fmt(map.cells.length),'元素种类':rows.length}).map(([label,value])=>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <div className="resource-charts">
      <section>
        <h2>全图构成 <small>按格数</small></h2>
        <div className="phase-chart">
          <div className="phase-ring">
            <span className="phase-fill" aria-hidden="true"
              style={{background:'conic-gradient('+shares.map(s=>s.stop).join(',')+')'}}/>
            <span className="phase-cover" aria-hidden="true"/>
            <b>{rows.length} 种</b>
          </div>
          <div>{shares.map(({key,count},index)=><button key={key} aria-pressed={phase===key}
            style={{animationDelay:140+index*60+'ms'}} onClick={()=>filter(phase===key?'':key)}>
            <i style={{background:colors[key]}}/>{phases[key]}<span>{fmt(count)}</span><b>{pct(count/map.cells.length)}</b>
          </button>)}</div>
        </div>
      </section>
      <section>
        <h2>温度分布 <small>有质量的格子 · °C</small>
          {bin!==undefined && <button onClick={()=>focusBand(undefined)}>清除筛选</button>}
        </h2>
        <div className="heat-chart">{bins.map((n,i)=><button key={i} disabled={!n} aria-pressed={bin===i}
          data-tip={bands[i]+' °C · '+fmt(n)+' 格，筛选包含该温区的元素'} onClick={()=>focusBand(bin===i?undefined:i)}>
          <span>{fmt(n)}</span><i style={{background:heat[i],height:n?Math.max(3,n/Math.max(...bins)*75):0,
            animationDelay:i*45+'ms'}}/>{bands[i]}
        </button>)}</div>
      </section>
    </div>
    <div className="terrain-row">
      <h2>地图数据</h2>
      <span>{visible.length} 种 · {bin===undefined?'全图统计':'含 '+bands[bin]+' °C 的元素 · 全图统计'}</span>
      <input type="search" aria-label="搜索元素" placeholder="搜索元素" value={query} onChange={e=>search(e.target.value)}/>
      <Choice label="筛选类型" value={phase} change={filter}
        options={[{value:'',label:'全部类型'},...Object.entries(phases).map(([value,label])=>({value,label}))]}/>
      <Choice label="排序" value={sort} change={order}
        options={[{value:'mass',label:'质量从高到低'},{value:'count',label:'格数从多到少'},{value:'average',label:'温度从高到低'}]}/>
    </div>
    <div className="resource-work">
      <div className="map-table">
        <table>
          <thead><tr><th>元素</th><th>类型</th><th>格数</th><th>全图占比</th><th>总质量 (kg)</th><th>均温 (°C)</th></tr></thead>
          <tbody>{visible.map(row=><tr key={row.id} aria-selected={row===current} onClick={()=>pick(row.id)}>
            <td><button onClick={()=>pick(row.id)}><ElementIcon id={row.id} color={row.color}/>{row.name}</button></td>
            <td>{phases[row.phase]}</td><td>{fmt(row.count)}</td>
            <td>{pct(row.count/map.cells.length)}</td>
            <td>{fmt(row.mass)}</td><td>{row.samples?row.average.toFixed(1):'—'}</td>
          </tr>)}</tbody>
        </table>
        {!visible.length && <div className="map-empty">没有匹配的元素</div>}
      </div>
      {current && <Parameters key={current.id} row={current} apply={patch=>{
        pick(current.id)
        focusBand(undefined)
        commit(changeParameters(map,current.indices,patch))
      }}/>}
    </div>
  </div>
}

const buildCategories = [
  ['基地',House], ['氧气',Bubbles], ['电力',Zap], ['食物',Wheat], ['管道',Droplets],
  ['通风',Fan], ['精炼',Factory], ['医疗',HeartPulse], ['家具',Armchair], ['站台',Wrench],
  ['实用',Thermometer], ['自动化',CircuitBoard], ['运输',Package], ['火箭',Rocket], ['辐射',Radiation],
] as const

function BuildCategories() {
  const [selected, select] = useState('')
  return <div className="build-categories" role="group" aria-label="建造分类">
    {buildCategories.map(([name,Icon]) =>
      <button key={name} aria-pressed={selected===name} data-tip={name}
        onClick={()=>select(selected===name?'':name)}>
        <Icon aria-hidden="true"/>{name}
      </button>)}
  </div>
}
