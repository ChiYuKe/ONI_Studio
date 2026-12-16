import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ChevronDown, ChevronRight, Diamond, Download, Eye, EyeOff, Film, FolderOpen, Layers, Minus, PencilRuler, Plus, RotateCcw, Save, Scan, SlidersHorizontal, Trash2, Undo2, Redo2 } from 'lucide-react'
import { FilePlus2, ImagePlus, Images, TriangleAlert, X } from 'lucide-react'
import { addPng, openDraft, scmlDraft, type Atlas, type ScmlDraft } from './NewScml'
import { MotionPreview } from './MotionPreview'
import { ActorControls, AnchorDialog } from './ActorControls'
import { Titlebar, native, type Menus } from './Shell'
import { Canvas, origin, pickLayer, Thumbnail, zoomAt } from './PreviewCanvas'
import { Timeline } from './Timeline'
import { originalTiming, type Timing } from './TimingDialog'
import { preset, useWindowPalette, type Scheme, type Palette } from './appearance'
import { useTooltips } from './useTooltips'
import { save, usePreviewExport } from './usePreviewExport'
import { withPivots, type Pivots, animate, editKey, fromAsset, neutral, readProject, sample, spriteId, writeProject, type Clip, type Pose, type Project } from './keyframes'
import { SearchField } from './SearchField'
import { allLayers, dragAxes, moveLayer } from './keyframes'
import './editor.css'

type DocumentData = {fromMcp?:boolean; liveRename?:boolean; workspaceId?:string; project:Project; texture:HTMLImageElement; frame:number; selectedLayer?:string; atlas?:Atlas; fresh?:boolean}
type LiveDocument = {snapshot:()=>ScmlDraft; apply:(next:Awaited<ReturnType<typeof openDraft>>)=>void; blocked:()=>boolean}

async function decode(project:Project, frame=0, selectedLayer?:string):Promise<DocumentData> {
  const texture = new Image()
  texture.src = project.texture
  await texture.decode()
  // A sampled KAnim can draw one symbol several times in the same frame.
  for (const clip of project.clips) {
    const used = new Set(allLayers(clip.bank).map(s=>s.layer))
    const aliases = new Map<string,string[]>()
    for (const parts of clip.bank.frames) {
      const counts = new Map<string,number>()
      parts.forEach((s,i)=>{
        const n = counts.get(s.layer) ?? 0
        counts.set(s.layer,n+1)
        if (!n) return
        const ids = aliases.get(s.layer) ?? []
        if (!ids[n]) {
          let k=n, id=s.layer+'_'+k
          while (used.has(id)) id=s.layer+'_'+(++k)
          used.add(id)
          ids[n]=id
          aliases.set(s.layer,ids)
          if (clip.hidden.includes(s.layer)) clip.hidden.push(id)
          const track = clip.tracks.find(t=>t.layer===s.layer)
          if (track) clip.tracks.push({...track,layer:id})
        }
        parts[i]={...s,layer:ids[n],asset:s.layer}
      })
    }
  }
  return {project, texture, frame, selectedLayer}
}

async function importFile(file:File) {
  if (file.name.toLowerCase().endsWith('.json')) return decode(readProject(await file.text()))
  const data = await new Promise<string>((resolve,reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
  if (!data.startsWith('data:image/png;base64,')) throw new Error()
  const texture = new Image()
  texture.src = data
  await texture.decode()
  const {width:w,height:h} = texture
  const name = file.name.replace(/\.png$/i,'')
  const project = fromAsset({name,texture:data,banks:[{
    name:'动画',fps:24,frames:Array.from({length:48},()=>[{
      layer:name,source:[0,0,w,h],rect:[-w,-h,2*w,2*h],transform:[1,0,0,1,0,0],alpha:1
    }])
  }]})
  return {project,texture,frame:0}
}

type NewProject = {name:string; template?:string; motions?:string[]}
type MotionDetail = {frames:number; fps:number}
const motionNames:Record<string,string> = {
  idle:'待机', walk:'行走', run:'奔跑', work:'工作', eat:'进食', sleep:'休眠', off:'关闭', on:'开启',
  working_loop:'持续工作', working_pre:'开始工作', working_pst:'结束工作', hatching_pre:'开始孵化', hatching_pst:'孵化结束',
  object:'物品展示', ui:'界面图标', place:'放置', meter:'仪表', fall_loop:'下落', idle_angry:'生气', ladder_idle:'梯上待机'
}
type DiscardRequest = 'confirmClose' | 'confirmExit' | File | ScmlDraft | NewProject

function DiscardDialog({request, resolve}:{request:DiscardRequest; resolve:(discard:boolean)=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.querySelector<HTMLButtonElement>('.accent')?.focus()
    return () => element.close()
  }, [request])
  const action = request === 'confirmExit' ? '退出 ONI Studio' :
    request === 'confirmClose' ? '关闭编辑器' : request instanceof File ? '打开新文件' : '新建工程'
  return <dialog ref={dialog} className="discard-dialog" aria-labelledby="discard-title"
    aria-describedby="discard-description" onCancel={event => { event.preventDefault(); resolve(false) }}>
    <div className="discard-heading">
      <TriangleAlert size={20}/><h2 id="discard-title">动画工程有未保存的修改</h2>
      <button aria-label="关闭提示" onClick={() => resolve(false)}><X size={16}/></button>
    </div>
    <p id="discard-description">{action}后，未保存的修改将丢失。</p>
    <div className="discard-actions">
      <button onClick={() => resolve(true)}>放弃修改并{request instanceof File ? '打开' : typeof request !== 'string' ? '新建' : request === 'confirmExit' ? '退出' : '关闭'}</button>
      <button className="accent" onClick={() => resolve(false)}>继续编辑</button>
    </div>
  </dialog>
}

type HandleDrag = {kind:string; vx:number; vy:number; angle:number; previous:number}

function handleDrag(handle:HTMLElement):HandleDrag {
  const box = handle.parentElement!.querySelector('.transform-pivot')!.getBoundingClientRect()
  const point = handle.getBoundingClientRect()
  const cx = box.left+box.width/2, cy = box.top+box.height/2
  const vx = point.left+point.width/2-cx, vy = point.top+point.height/2-cy
  return {kind:handle.dataset.handle!,vx,vy,angle:0,previous:Math.atan2(vy,vx)}
}

function transformPose(pose:Pose, handle:HandleDrag, dx:number, dy:number, direction:number):Pose {
  const {vx,vy} = handle
  if (handle.kind==='scale') {
    const ratio = 1+(dx*vx+dy*vy)/Math.max(1,vx*vx+vy*vy)
    return {...pose,scale:Math.max(1,Math.min(2000,pose.scale*ratio))}
  }
  const angle = Math.atan2(vy+dy,vx+dx)
  const delta = angle-handle.previous
  handle.angle += Math.atan2(Math.sin(delta),Math.cos(delta))*180/Math.PI
  handle.previous = angle
  return {...pose,angle:pose.angle+direction*handle.angle}
}

type EditorCommands = {
  save:()=>void; addPng?:()=>void; exportGif?:()=>void; exporting:boolean
  undo?:()=>void; redo?:()=>void; zoom:(factor:number)=>void; reset:()=>void
  addAnimation?:()=>void; keyframe?:()=>void; keyed:boolean; play:boolean
}

export function AnimationEditor() {
  const [{scheme,palette},setAppearance] = useState<{scheme:Scheme; palette:Palette}>(() =>
    ({scheme:'dark',palette:preset('dark')}))
  const [doc,setDoc] = useState<DocumentData>()
  const [revision,reload] = useState(0)
  const [message,setMessage] = useState('')
  const [savedPath,setSavedPath] = useState<string>()
  const report = useCallback((next: string) => {
    setMessage(next)
    setSavedPath(undefined)
  }, [])
  const [dirty,mark] = useState(false)
  const dirtyRef = useRef(false)
  useLayoutEffect(()=>{ dirtyRef.current = dirty },[dirty])
  const [pending,setPending] = useState<DiscardRequest>()
  const [naming,setNaming] = useState(false)
  const [templates,setTemplates] = useState<Record<string,string[]>>({})
  const [motions,setMotions] = useState<Record<string,string[]>>({})
  const [motionLabels,setMotionLabels] = useState<Record<string,string>>({})
  const [motionDetails,setMotionDetails] = useState<Record<string,Record<string,MotionDetail>>>({})
  const [chosen,choose] = useState<string[]>([])
  const [motionQuery,filterMotions] = useState('')
  const [template,setTemplate] = useState<string>()
  const available = template ? motions[template] ?? [] : []
  const matches = available.filter(id=>`${id} ${motionNames[id] ?? motionLabels[id] ?? ''}`.toLowerCase().includes(motionQuery.trim().toLowerCase()))
  const [name,rename] = useState('未命名工程')
  const [opening,setOpening] = useState(false)
  const [adding,setAdding] = useState(false)
  const [savingScml,setSavingScml] = useState(false)
  const addFiles = useRef<((files:File[])=>void) | null>(null)
  const [attached,setAttached] = useState(false)
  const live = useRef<LiveDocument | null>(null)
  const checked = useRef<{id:string; doc:LiveDocument | null} | null>(null)
  const allowLive = () => native?.postMessage({Action:attached ? 'liveDetach' : 'liveAttach'})
  const busy = opening || adding || savingScml
  const [dragging,drag] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [maximized,setMaximized] = useState(false)
  const help = useRef<HTMLDialogElement>(null)
  const [pinned,setPinned] = useState(false)
  const studioFrame = useWindowPalette(scheme,palette)
  useTooltips()
  useEffect(() => {
    function shortcut(event:KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.metaKey) return
      if (document.querySelector('dialog[open], .editor-content[inert], .speed-list')) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable ||
        target.closest('input:not([type=range]), textarea, select'))) return

      if (event.key==='F1') {
        event.preventDefault()
        help.current?.showModal()
        return
      }
      const key = event.key.toUpperCase()
      let command = ''
      if (event.ctrlKey) {
        if (key === '+' || key === '=') command = 'Ctrl++'
        else if (event.shiftKey && key === 'Z') command = 'Ctrl+Y'
        else if (!event.shiftKey && ['N','O','S','Z','Y','0','-'].includes(key)) command = 'Ctrl+' + key
      } else if (!event.shiftKey && (key === 'K' || key === 'DELETE')) {
        if (key==='DELETE' && !(target instanceof Element && target.closest('.editor-keybar,.clip-timeline'))) return
        command = key === 'K' ? 'K' : 'Delete'
      }
      if (!command) return
      // Use the toolbar action and its disabled state for keyboard input too.
      const button = document.querySelector<HTMLButtonElement>('.animation-editor button[data-shortcut="' + command + '"]')
      if (!button) return
      event.preventDefault()
      if (event.repeat && !['Ctrl++','Ctrl+-','Ctrl+Z','Ctrl+Y'].includes(command)) return
      button.click()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  useLayoutEffect(() => {
    native?.postMessage(scheme === 'light' ? 'light' : studioFrame ? 'studio-dark' : 'dark')
  }, [scheme,studioFrame])
  useEffect(() => { native?.postMessage(dirty ? 'dirty' : 'clean') }, [dirty])
  useLayoutEffect(() => {
    async function handle(event:Event) {
      const data = (event as MessageEvent).data
      if (typeof data.liveAttached === 'boolean') {
        setAttached(data.liveAttached)
        checked.current = null
      }
      if (data.liveCancel === checked.current?.id) checked.current = null
      const id = data.liveRequest
      if (!id) return
      const reply = (draft?:ScmlDraft, error?:string) => native?.postMessage({Action:'liveReply',Field:id,draft,error})
      try {
        const current = live.current
        if (!attached || busy || pending || naming || dragging || document.querySelector('dialog[open],input:focus,textarea:focus') || current?.blocked())
          throw new Error('编辑器忙或有未保存的手动修改，请先完成操作并保存。')
        if (doc && !current) throw new Error('实时编辑仅支持 Studio SCML 工程。')
        if (!data.next) {
          checked.current = {id,doc:current}
          return reply(current?.snapshot())
        }
        const guard = checked.current
        if (!guard || guard.id !== id || guard.doc !== current) throw new Error('编辑器内容已变化，请重新读取。')
        flushSync(()=>setOpening(true))
        try {
          const next = await openDraft(data.next,true)
          if (checked.current !== guard || live.current !== current || current?.blocked() || document.querySelector('dialog[open]'))
            throw new Error('编辑已取消或工程内容已变化。')
          flushSync(()=>{
            if (current) current.apply(next)
            else { setDoc({...next,fromMcp:true}); mark(true) }
            report('MCP 已更新动画，按 Ctrl+S 保存。')
          })
          reply(live.current!.snapshot())
        } finally { checked.current = null; setOpening(false) }
      } catch (error) { reply(undefined,error instanceof Error ? error.message : '无法读取实时动画。') }
    }
    native?.addEventListener('message',handle)
    return ()=>native?.removeEventListener('message',handle)
  })
  async function show(result:Promise<DocumentData>, error:string, status="") {
    checked.current = null
    native?.postMessage({Action:'liveDetachIfAttached'})
    setOpening(true)
    try {
      const next = await result
      if (next.workspaceId) native?.postMessage({Action:'scmlReady',Field:next.workspaceId})
      reload(n => n+1)
      setDoc(next)
      mark(!!next.fresh)
      report(status)
    } catch { report(error) }
    finally { setOpening(false) }
  }
  useEffect(() => {
    function receive(e:Event) {
      const data = (e as MessageEvent).data
      if (data === 'confirmClose' || data === 'confirmExit') setPending(data)
      if (data.message) {
        setMessage(data.message)
        setSavedPath(typeof data.savedPath === 'string' ? data.savedPath : undefined)
      }
      if (typeof data.maximized === 'boolean') setMaximized(data.maximized)
      if (typeof data.pinned === 'boolean') setPinned(data.pinned)
      if (data.Action === 'appearance') setAppearance({scheme:data.scheme, palette:data.palette})
      if (data.templates) setTemplates(data.templates)
      if (data.motions) setMotions(data.motions)
      if (data.motionLabels) setMotionLabels(data.motionLabels)
      if (data.motionDetails) setMotionDetails(data.motionDetails)
      if (data.cancelNew) setOpening(false)
      if (data.newDraft) {
        setOpening(false)
        if (dirtyRef.current) setPending(data.newDraft)
        else create(data.newDraft)
      }
      if (data.scmlError) {
        setOpening(false)
        report('无法打开 SCML。' + data.scmlError)
      }
      if (typeof data.scmlSaved === 'boolean') setSavingScml(false)
      if (data.scmlDraft) show(openDraft(data.scmlDraft),
        '无法读取工程图层，请检查 PNG 图片和图集大小。', data.createdPath ? '已创建 ' + data.createdPath : '')
      if (data.banks) show(decode(fromAsset(data)), '无法读取 SCML 贴图，请检查工程图片。')
      if (data.Action === 'advanced' && data.project)
        show(decode(data.project, data.frame, data.selectedLayer), '无法读取当前贴图，请重新打开。')
    }
    native?.addEventListener('message', receive)
    native?.postMessage('ready')
    return () => native?.removeEventListener('message', receive)
  }, [])
  function load(files:File[]) {
    if (pending || opening || !files.length) return
    if (files.length !== 1) return report('请一次打开一个文件。SCML 引用的 PNG 会自动加载。')
    const file = files[0]
    if (!/\.(scml|png|json)$/i.test(file.name)) return report('请打开 SCML 工程、PNG 图片或高级模式保存的 JSON 工程。')
    if (dirty) return setPending(file)
    openFile(file)
  }
  function openFile(file:File) {
    if (!/\.scml$/i.test(file.name)) {
      show(importFile(file), '无法打开文件，请检查 PNG 图片或 JSON 工程。')
      return
    }
    if (!native) return report('请在 ONI Studio 桌面版中打开 SCML 工程。')
    setOpening(true)
    try {
      native.postMessageWithAdditionalObjects({Action:'openScml'}, [file])
    } catch {
      setOpening(false)
      report('无法读取 SCML 文件路径，请从资源管理器拖入或点击「打开」。')
    }
  }
  const open = () => input.current?.click()
  function create(draft:ScmlDraft | NewProject) {
    if ('layers' in draft) return show(openDraft(draft,true), '无法创建工程，请检查 PNG 文件和图集大小。')
    setOpening(true)
    native!.postMessage({Action:'newScml',Field:draft.name,template:draft.template,motions:draft.motions})
  }
  function newProject() {
    startProject()
  }
  function startProject(preset?:string) {
    if (!native) return report('请在桌面版创建工作空间工程。')
    setTemplate(preset)
    choose(preset ? templates[preset] : [])
    filterMotions('')
    rename(preset ? preset.replace(/模板$/, '工程') : '未命名工程')
    setNaming(true)
  }
  const newButton = <button className={doc ? undefined : 'accent'} onClick={newProject}
    data-tip="新建 SCML 工程" data-shortcut="Ctrl+N" aria-haspopup="dialog">
    <FilePlus2/>{doc ? '新建' : '新建 SCML 工程'}
  </button>
  function titlebar(commands?:EditorCommands) {
    const menus:Menus = {
      文件:[
        {text:'新建 SCML 工程…',shortcut:'Ctrl+N',action:newProject},
        {text:'打开图片或工程…',shortcut:'Ctrl+O',action:open},
        {text:'添加 PNG…',action:commands?.addPng},null,
        {text:doc?.atlas?'保存 SCML':'保存工程',shortcut:'Ctrl+S',action:commands?.save},
        {text:commands?.exporting?'取消 GIF 导出':'导出 GIF…',action:commands?.exportGif},null,
        {text:attached?'断开 MCP 实时编辑':'允许 MCP 实时编辑',action:native && (!doc || doc.atlas) ? allowLive : undefined},null,
        {text:'关闭高级模式',action:native ? ()=>native?.postMessage('close') : undefined}
      ],
      编辑:[
        {text:'撤销',shortcut:'Ctrl+Z',action:commands?.undo},
        {text:'重做',shortcut:'Ctrl+Y',action:commands?.redo}
      ],
      视图:[
        {text:'放大',shortcut:'Ctrl++',action:commands && (()=>commands.zoom(1.25))},
        {text:'缩小',shortcut:'Ctrl+-',action:commands && (()=>commands.zoom(1/1.25))},
        {text:'重置视图',shortcut:'Ctrl+0',action:commands?.reset},null,
        {text:pinned?'取消置顶':'窗口置顶',action:native ? ()=>native?.postMessage('pin') : undefined}
      ],
      操作:[
        {text:'新建动画',action:commands?.addAnimation},
        {text:commands?.keyed?'删除关键帧':'添加关键帧',shortcut:commands?.keyed?undefined:'K',action:commands?.keyframe},null,
        {text:'播放 / 暂停',shortcut:'空格',action:commands?.play ? ()=>document.querySelector<HTMLButtonElement>('.editor-content .transport')?.click() : undefined},
        {text:'时间轴设置…',action:commands && (()=>document.querySelector<HTMLButtonElement>('.editor-content .fps-field')?.click())}
      ],
      ...(Object.keys(templates).length ? {模板:Object.keys(templates).map(text=>({text:text+'…',action:()=>startProject(text)}))} : {}),
      帮助:[{text:'操作与快捷键',shortcut:'F1',action:()=>help.current?.showModal()}]
    }
    return <Titlebar {...{menus,maximized,pinned}} onPin={()=>native?.postMessage('pin')} bindShortcuts={false} menuDisabled={busy}
      afterMenus={<span className="editor-caption">高级模式 · 动画制作{attached && ' · MCP 已连接'}{dirty && ' *'}</span>}/>
  }
  return <div className="animation-editor" onDragOver={event => {
    event.preventDefault()
    const ready = !busy && !pending && event.dataTransfer.types.includes('Files')
    event.dataTransfer.dropEffect = ready ? 'copy' : 'none'
    drag(ready)
  }} onDragLeave={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) drag(false)
  }} onDrop={event => {
    event.preventDefault()
    drag(false)
    if (busy || pending) return
    const files = Array.from(event.dataTransfer.files)
    if (addFiles.current && files.length && files.every(file=>/\.png$/i.test(file.name))) addFiles.current(files)
    else load(files)
  }}>
    {dragging && <div className="preview-drop"><span><FolderOpen/>{doc?.atlas ? '松开以添加 PNG 图层或打开工程' : '松开以打开 SCML、PNG 或 JSON'}</span></div>}
    <input ref={input} hidden type="file" accept=".scml,.png,.json" onChange={event => {
      const files = Array.from(event.target.files ?? [])
      event.target.value = ''
      load(files)
    }}/>
    {doc ? <Workbench key={revision} {...{titlebar,busy,live}}
        initial={doc} open={open} mark={mark} report={report} {...{newButton,addFiles,setAdding,setSavingScml}}/> :
      <>{titlebar()}
      <div className="editor-content" inert={busy}>
        <div className="editor-empty grid">
          <PencilRuler size={38}/><h2>制作动画</h2>
          <p>{native ? '将 .scml 文件拖到这里即可打开工程。' : '打开 PNG 图片或 JSON 工程。'}</p>
          <div className="editor-start-actions">
            {newButton}
            <button data-tip="打开图片或工程" data-shortcut="Ctrl+O" onClick={open}><FolderOpen/>打开图片或工程</button>
            {native && <button onClick={allowLive}>{attached?'断开 MCP 实时编辑':'允许 MCP 实时编辑'}</button>}
          </div>
        </div>
      </div></>}
    <dialog className="discard-dialog editor-help" ref={help} aria-labelledby="editor-help-title">
      <div className="discard-heading"><h2 id="editor-help-title">操作与快捷键</h2>
        <button aria-label="关闭帮助" onClick={()=>help.current?.close()}><X/></button>
      </div>
      <dl>{[
        ['新建 / 打开 / 保存','Ctrl+N / O / S'],['撤销 / 重做','Ctrl+Z / Y'],
        ['缩放 / 重置视图','滚轮 / Ctrl+0'],['平移画布','中键或右键拖动'],
        ['切换重叠图层','Alt + 单击'],['缩放 / 旋转元素','拖动方点 / 圆点'],
        ['重命名工程或动画','F2 或双击名称'],['复制 / 粘贴动画','Ctrl+C / V'],
        ['删除选中的动画、图层或关键帧','Delete'],['添加关键帧','K'],['播放 / 暂停','空格']
      ].map(([label,keys])=><div key={label}><dt>{label}</dt><dd>{keys}</dd></div>)}</dl>
    </dialog>
    <button type="button" className="editor-status" disabled={!savedPath || savingScml || adding || opening} aria-live="polite"
      aria-label={savedPath ? '在资源管理器中显示已保存文件' : undefined}
      data-tip={savedPath ? '点击在资源管理器中显示已保存文件' : message}
      onClick={() => native?.postMessage({Action:'revealSavedPath'})}>
      {savingScml ? '正在保存 SCML…' : adding ? '正在添加图层…' : opening ? '正在打开…' : message || (dirty ? '有未保存的修改' : '就绪')}
    </button>
    {naming && <dialog className={'discard-dialog project-name'+(template?' template-project':'')} aria-labelledby="project-title"
      ref={el=>{if(el && !el.open){el.showModal();el.querySelector('input')?.select()}}}
      onCancel={()=>setNaming(false)}>
      <form onSubmit={e=>{
        e.preventDefault()
        const draft = {name:name.trim(),template,motions:template ? chosen : undefined}
        if (!draft.name) return
        setNaming(false)
        if (dirty) setPending(draft)
        else create(draft)
      }}>
        <div className="discard-heading"><FilePlus2/><h2 id="project-title">{template ?? '新建 SCML 工程'}</h2>
          <button type="button" aria-label="取消" onClick={()=>setNaming(false)}><X/></button></div>
        <label>工程名称<input required maxLength={80} value={name} onChange={e=>rename(e.target.value)}/></label>
        <p>Workspace / Output / SCML / {name.trim()} </p>
        {template && (available.length ? <>
          <div className="motion-actions"><strong>添加动作 · {chosen.length} / {available.length}</strong>
            <button type="button" onClick={()=>choose(available)}>全选</button>
            <button type="button" onClick={()=>choose(templates[template])}>恢复默认</button>
            <button type="button" onClick={()=>choose([])}>不添加动作</button>
          </div>
          {chosen.length>100 && <p className="motion-warning">所选动作较多，创建工程可能需要更长时间、占用更多内存。建议先选常用动作。</p>}
          <input type="search" aria-label="搜索动作" placeholder="搜索动作名称或 ID" value={motionQuery}
            onChange={e=>filterMotions(e.target.value)} onKeyDown={e=>{if(e.key==='Enter') e.preventDefault()}}/>
          <div className="motion-list" role="group" aria-label="可添加的动作">
            {matches.map(id=>{const detail=motionDetails[template]?.[id]; return <label className="motion-card" key={id}><input type="checkbox" checked={chosen.includes(id)}
              onChange={e=>choose(e.target.checked ? [...chosen,id] : chosen.filter(x=>x!==id))}/>
              <MotionPreview template={template} motion={id}/>
              <span className="motion-card-info"><strong>{motionNames[id] ?? motionLabels[id] ?? id}</strong><small>{id}</small>
                {detail && <em>{detail.frames} 帧 · {(detail.frames/detail.fps).toFixed(2)} 秒</em>}</span>
              {chosen.includes(id) && chosen.indexOf(id)<4 && <b>当前</b>}</label>})}
            {!matches.length && <p>没有匹配的动作</p>}
          </div>
          <p role="status">{chosen.length ? `将导入 ${chosen.length} 个动作及对应纹理。` : '仅导入纹理素材，保留一条空白时间轴。'}</p>
         </> : <p>{template ? '正在读取动作目录，请稍候…' : '请选择工程模板。'}</p>)}
        <div className="discard-actions">
          {template ? <button type="button" onClick={()=>setNaming(false)}>取消</button> : <button type="button" onClick={()=>{
            setNaming(false)
            setOpening(true)
            native!.postMessage({Action:'importScmlFolder'})
          }}><FolderOpen/>从素材文件夹导入</button>}
          <button className="accent" disabled={!name.trim() || (!!template && !available.length)}>创建工程</button>
        </div>
      </form>
    </dialog>}
    {pending && <DiscardDialog request={pending} resolve={discard => {
      setPending(undefined)
      if (pending instanceof File) {
        if (discard) openFile(pending)
      } else if (typeof pending !== 'string') {
        if (discard) create(pending)
      } else native?.postMessage(discard ? 'discardClose' : 'cancelClose')
    }}/>}
  </div>
}

const fields = [
  ['x','水平偏移','px',-100000,100000],['y','垂直偏移','px',-100000,100000],
  ['angle','旋转','°',-36000,36000],['scale','缩放','%',1,2000],['opacity','不透明度','%',0,100]
] as const

type ClipSnapshot = {current:Clip; timing:Timing}
type Session = ClipSnapshot & {undo:Clip[]; redo:Clip[]}

function changed(session:Session, current:Clip):Session {
  return {...session, current, undo:[...session.undo.slice(-79),session.current], redo:[]}
}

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

function AnimationList({name,sessions,saved,active,switchClip,add,rename,paste,removeAnimation,report}:{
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

type PivotItem = {id:string; layer:string; label:string; source:number[]}

function PivotDialog({item,texture,initial,apply,cancel}:{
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

function SpriteList({project,texture,canDrag,names,onRename,report,onPivot}:{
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

function Workbench({initial, open, mark, report, newButton, addFiles, setAdding, setSavingScml, titlebar, busy, live}:{
  live:React.RefObject<LiveDocument | null>
  titlebar:(commands:EditorCommands)=>React.ReactNode; busy:boolean
  initial:DocumentData; open:()=>void; mark:(dirty:boolean)=>void; report:(text:string)=>void
  newButton:React.ReactNode; addFiles:React.RefObject<((files:File[])=>void) | null>
  setAdding:(busy:boolean)=>void; setSavingScml:(busy:boolean)=>void
}) {
  const [projectName,setProjectName] = useState(initial.project.name)
  const [savedName,setSavedName] = useState(initial.project.name)
  const project = useMemo(()=>({...initial.project,name:projectName}),[initial.project,projectName])
  const [spriteNames,setSpriteNames] = useState(initial.project.spriteNames ?? {})
  const [pivots,setPivots] = useState<Pivots>(initial.project.pivots ?? {})
  const [savedPivots,setSavedPivots] = useState(pivots)
  const [pivotItem,setPivotItem] = useState<PivotItem>()
  const [calibrating,calibrate] = useState(false)
  const [savedSprites,setSavedSprites] = useState(spriteNames)
  const [atlas,setAtlas] = useState(initial.atlas)
  const persistedCount = useRef(initial.liveRename ? initial.atlas?.sprites.length ?? 0 : 0)
  const renaming = useRef<{names:Record<string,string>; saved:Record<string,string>} | null>(null)
  function renameSprite(id:string,name:string,names:Record<string,string>) {
    const index = atlas?.sprites.findIndex(s=>spriteId(s.layer,s.source)===id) ?? -1
    if (!atlas || index<0 || index>=persistedCount.current) {
      setSpriteNames(names)
      report('素材名称将在保存工程时写入。')
      return
    }
    if (!native || renaming.current || saving.current) return
    const {layer,source:[x,y]} = atlas.sprites[index]
    const saved = {...savedSprites}
    if (name===layer) delete saved[id]
    else saved[id] = name
    renaming.current = {names,saved:spriteNames===savedSprites ? names : saved}
    try {
      native.postMessage({Action:'renameSprite',workspaceId:initial.workspaceId,oldName:spriteNames[id] ?? layer,
        newName:name,png:atlas.images.get(x+','+y)})
      setSavingScml(true)
    } catch {
      renaming.current = null
      report('发送重命名请求失败。')
    }
  }
  const texture = atlas?.texture ?? initial.texture
  const pngInput = useRef<HTMLInputElement>(null)
  const [active,activate] = useState(project.active)
  const [sessions,setSessions] = useState<Session[]>(() => project.clips.map(current => ({
    current, undo:[], redo:[], timing:originalTiming(current.bank.fps)
  })))
  const session = sessions[active]
  const {current,undo,redo,timing} = session
  const {bank,tracks} = current
  // Frame the initial rig, not a pile of images at the origin. Keep the camera fixed during edits.
  const actorView = useMemo(()=>sessions.some(s=>s.current.actors?.length) ? {
    ...bank,frames:sessions.flatMap(({current:c})=>c.actors?.length
      ? animate(c.bank,c.tracks,c.rig,undefined,c.actors).frames : c.bank.frames)
  } : undefined,[atlas])
  const viewportBank = useMemo(()=>actorView ?? ({
    ...sessions[0].current.bank,frames:sessions.flatMap(s=>s.current.bank.frames)
  }),[sessions,actorView])
  const spriteProject = useMemo(() => ({...project,clips:atlas
    ? [{bank:{...bank,frames:[atlas.sprites]},tracks:[],hidden:[]}]
    : sessions.map(s=>s.current)}), [project,atlas,bank,sessions])
  const [saved,setSaved] = useState(initial.fresh ? [] : project.clips)
  const saving = useRef<{name:string;clips:Clip[];count:number;pivots:Pivots;spriteNames:Record<string,string>} | undefined>(undefined)
  const dirty = pivots!==savedPivots || spriteNames!==savedSprites || projectName!==savedName || sessions.length!==saved.length || sessions.some((s,i) => s.current !== saved[i])
  useLayoutEffect(() => mark(dirty), [dirty,mark])
  const [frame,seek] = useState(initial.frame)
  const [playRequested,setPlayRequested] = useState(false)
  const loop = current.looping ?? true
  const repeat = (looping:boolean) => commit({...current,looping})
  const [speed,changeSpeed] = useState(1)
  const [cellScale,setCellScale] = useState(1)
  const [view,setView] = useState(origin)
  const zoom = (factor:number,x=0,y=0) => setView(old=>zoomAt(old,factor,x,y,.125))
  const stage = useRef<HTMLDivElement>(null)
  const hidden = useMemo(() => {
    const result = new Set(current.hidden)
    const actors = new Set(current.actors?.filter(a=>a.hidden).map(a=>a.id))
    for (const b of current.rig ?? []) if (b.actorId && actors.has(b.actorId)) result.add(b.layer)
    return result
  },[current.hidden,current.actors,current.rig])
  const parts = bank.frames[frame]
  const layers = useMemo(()=>parts.map(s=>[s.layer,s.source] as const),[parts])
  const [dropSlot,setDropSlot] = useState<number>()
  const sorting = useRef<{name:string; frame:number; clip:Clip} | null>(null)
  function endSort() { sorting.current=null; setDropSlot(undefined) }
  function layerDrop(e:React.DragEvent<HTMLElement>,finish:boolean) {
    const source = sorting.current
    if (!source || source.clip!==current || source.frame!==frame) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect='move'
    const rows = Array.from(e.currentTarget.querySelectorAll('.layer-row'))
    const index = rows.findIndex(row=>{
      const box = row.getBoundingClientRect()
      return e.clientY<box.top+box.height/2
    })
    const slot = index<0 ? rows.length : index
    if (!finish) return setDropSlot(slot)
    endSort()
    const next = moveLayer(bank,frame,source.name,slot)
    if (next!==bank) commit({...current,bank:next})
    select(source.name)
  }
  function layerLabel(name:string) {
    const source = atlas && layers.find(([id])=>id===name)?.[1]
    return source ? spriteNames[spriteId(name,source)] ?? name : name
  }
  // Remember the user's selection across gaps, including an explicit deselection.
  const [preferredLayer,select] = useState(initial.selectedLayer ?? layers[0]?.[0])
  const preferredIndex = layers.findIndex(([id])=>id===preferredLayer)
  const layer = preferredLayer==='' || preferredIndex>=0
    ? preferredLayer : layers.find(([id])=>!hidden.has(id))?.[0] ?? layers[0]?.[0] ?? ''
  const binding = current.rig?.find(b=>b.layer===layer)
  const parent = binding?.parent ? current.rig?.find(b=>b.layer===binding.parent && (b.actorId ?? null)===(binding.actorId ?? null)) : undefined
  const source = layers.find(([name])=>name===layer)?.[1]
  const layerList = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    layerList.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'})
  }, [active,layer,preferredIndex])
  const keys = tracks.find(t => t.layer === layer)?.keys ?? []
  const keyed = keys.some(k => k.frame === frame)
  const pose = sample(keys,frame)
  const clip = useMemo(() => atlas
    ? animate(bank,tracks,withPivots(current,pivots).rig,undefined,current.actors)
    : animate(bank,tracks,current.rig,Object.keys(pivots).length ? pivots : undefined),[current,atlas,pivots])
  const visible = clip.frames[frame].some(s => s.layer === layer && !hidden.has(layer))
  // GIF export covers the whole animation, even when the current frame is empty.
  const enabled = useMemo(()=>bank.frames.some(parts=>parts.some(s=>!hidden.has(s.layer))),[bank.frames,hidden])
  const {start,progress,cancel} = usePreviewExport({name:project.name,bank:clip,stage,hidden,texture,enabled,canBrowse:false,report})
  const [pausedVersion,pause] = useState(0)
  const stop = (preservePlayback=false) => {
    pause(n => n+1)
    if (!preservePlayback) setPlayRequested(false)
  }

  useEffect(() => {
    function receive(e:Event) {
      const data = (e as MessageEvent).data
      if (typeof data.spriteRenamed==='boolean' && renaming.current) {
        if (data.spriteRenamed) {
          setSpriteNames(renaming.current.names)
          setSavedSprites(renaming.current.saved)
          report('已重命名 PNG 并更新 SCML。')
        }
        renaming.current = null
        setSavingScml(false)
      }
      if (data.scmlSaved===false) saving.current = undefined
      if ((initial.atlas ? data.scmlSaved : data.saved) && saving.current) {
        if (data.liveRename) persistedCount.current = saving.current.count
        setSaved(saving.current.clips)
        setSavedPivots(saving.current.pivots)
        setSavedName(saving.current.name)
        setSavedSprites(saving.current.spriteNames)
        saving.current = undefined
      }
    }
    native?.addEventListener('message', receive)
    return () => native?.removeEventListener('message', receive)
  },[])

  function switchClip(index:number, source=sessions) {
    if (index === active && source===sessions) return
    stop(true)
    activate(index)
    seek(0)
    select(source[index].current.bank.frames.find(f => f.length)?.[0].layer ?? '')
  }
  function rename(index:number,raw:string) {
    const name = raw.trim()
    if (index===-1) {
      if (!name || /[<>:"/\\|?*\x00-\x1f]|\.$|^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])($|\.)/i.test(name)) {
        report('请输入有效的工程名称。')
        return false
      }
      setProjectName(name)
      report(atlas && name!==savedName ? '已修改工程名称，保存路径不变。' : '')
      return true
    }
    if (name===sessions[index].current.bank.name) return true
    if (!name || sessions.some(s=>s.current.bank.name===name)) {
      report('动画名称不能为空或重复。')
      return false
    }
    setSessions(previous=>previous.map((s,i)=>i===index
      ? changed(s,{...s.current,bank:{...s.current.bank,name}}) : s))
    report('')
    return true
  }
  function paste(copied:ClipSnapshot[]) {
    const names = new Set(sessions.map(s=>s.current.bank.name))
    const additions = copied.map(({current,timing}):Session=>{
      const base = current.bank.name
      let name = base.slice(0,80)
      for (let n=1; names.has(name); n++) {
        const suffix = n===1 ? ' 副本' : ' 副本 '+n
        name = base.slice(0,80-suffix.length).trimEnd()+suffix
      }
      names.add(name)
      // Clips are immutable. Keep atlas coordinates shared and start a fresh history.
      return {current:{...current,bank:{...current.bank,name}},timing,undo:[],redo:[]}
    })
    stop()
    setSessions([...sessions,...additions])
    activate(sessions.length)
    select(additions[0].current.bank.frames.find(f=>f.length)?.[0].layer ?? '')
    seek(0)
    setView(origin)
    setCellScale(1)
    report('已粘贴 '+additions.length+' 个动画')
  }
  function addAnimation() {
    let n = sessions.length+1
    while (sessions.some(s=>s.current.bank.name==='动画 '+n)) n++
    const next = {name:'动画 '+n,fps:bank.fps,frames:bank.frames.map(()=>[])}
    stop()
    activate(sessions.length)
    setSessions([...sessions,{current:{bank:next,tracks:[],hidden:[]},undo:[],redo:[],timing}])
    select('')
    seek(0)
    setView(origin)
    setCellScale(1)
  }
  function insertSprite(name:string) {
    const sprite = atlas?.sprites.find(s=>s.layer===name)
    if (!sprite) return
    stop()
    const used = new Set(allLayers(bank,current.catalog).map(s=>s.layer))
    if (used.size>=256 || (used.size+1)*bank.frames.length>500000) return report('图层过多，请减少图层或缩短动画。')
    let id = name
    for (let n=1;used.has(id) || (id!==name && atlas?.sprites.some(s=>s.layer===id));n++) id=name+'_'+n
    const added = id===name ? sprite : {...sprite,layer:id,asset:name}
    const assetId = spriteId(name,sprite.source)
    const anchors = current.unusedAnchors?.get(assetId) ?? atlas?.palette?.get(name)?.anchors
    const rig = anchors ? [...current.rig ?? [],{layer:id,anchors}] : current.rig
    commit({...current,rig,bank:{...bank,frames:bank.frames.map((parts,i)=>i<frame ? parts : [added,...parts])}})
    select(id)
  }
  function apply(next:Session) {
    setSessions(sessions.map((s,i) => i === active ? next : s))
    report('')
  }
  function commit(next:Clip) {
    apply(changed(session, next))
  }
  useLayoutEffect(() => {
    if (!atlas) return
    addFiles.current = async files => {
      if (!files.length) return
      stop()
      setAdding(true)
      try {
        const next = await addPng(atlas,bank,files,[...Object.values(spriteNames),...allLayers(bank,current.catalog).map(s=>s.layer)])
        setAtlas(next.atlas)
        commit({...current,bank:{...next.bank,frames:next.bank.frames.map((parts,i)=>i<frame ? bank.frames[i] : parts)}})
        select(next.bank.frames[frame][0].layer)
      } catch (error) {
        report(error instanceof Error && !(error instanceof DOMException) ? error.message : '无法读取图片，请检查 PNG 文件。')
      } finally { setAdding(false) }
    }
    return () => { addFiles.current = null }
  }, [atlas,session,spriteNames,frame])
  // A deletion spans clips. Restore it only at the matching edit boundary,
  // so undoing a later layer edit never discards work in another animation.
  type Removal = {index:number; removed:Session; remaining:Clip[]}
  const [removed,setRemoved] = useState<Removal[]>([])
  const [restored,setRestored] = useState<Removal[]>([])
  const lastRemoval = removed.at(-1)
  const lastRestore = restored.at(-1)
  function matches(clips:Clip[]) {
    return sessions.length===clips.length && sessions.every((s,i)=>s.current===clips[i])
  }
  const canRestore = lastRemoval && matches(lastRemoval.remaining)
  const canRemoveAgain = lastRestore && matches([
    ...lastRestore.remaining.slice(0,lastRestore.index),lastRestore.removed.current,...lastRestore.remaining.slice(lastRestore.index)
  ])
  function removeAnimation(index:number,redoing=false) {
    if (sessions.length===1) return report('工程至少需要保留一个动画。')
    const next = sessions.filter((_,i)=>i!==index)
    const entry = {index,removed:sessions[index],remaining:next.map(s=>s.current)}
    setRemoved([...removed.slice(-79),entry])
    setRestored(redoing ? restored.slice(0,-1) : [])
    setSessions(next)
    switchClip(Math.min(index,next.length-1),next)
    report('已删除动画「'+entry.removed.current.bank.name+'」，Ctrl+Z 可撤销。')
  }
  function deleteLayer(e:React.KeyboardEvent,name:string) {
    if (e.key!=='Delete' || e.defaultPrevented || e.nativeEvent.isComposing ||
        e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    if (e.repeat || !name || !layers.some(([id])=>id===name)) return
    stop()
    const unusedAnchors = atlas ? new Map(current.unusedAnchors) : undefined
    const anchors = current.rig?.find(b=>b.layer===name)?.anchors
    const sprite = parts.find(s=>s.layer===name)!
    if (anchors) unusedAnchors?.set(spriteId(sprite.asset ?? name,sprite.source),anchors)
    commit({
      ...current,unusedAnchors,
      bank:{...bank,frames:bank.frames.map(parts=>parts.filter(sprite=>sprite.layer!==name))},
      catalog:current.catalog?.filter(s=>s.layer!==name),
      tracks:tracks.filter(t=>t.layer!==name),
      rig:current.rig?.filter(b=>b.layer!==name).map(b=>b.parent===name ? {...b,parent:null,parentAnchor:null,mountAnchor:null} : b),
      hidden:current.hidden.filter(id=>id!==name)
    })
    select('')
    report('已从当前动画删除图层「'+layerLabel(name)+'」，Ctrl+Z 可撤销。')
  }
  function history(back:boolean) {
    if (back && canUndoLive && lastLive) {
      setLiveUndo(liveUndo.slice(0,-1))
      setLiveRedo([...liveRedo,lastLive])
      restoreLive(lastLive.before)
      return
    }
    if (!back && canRedoLive && lastUndone) {
      setLiveRedo(liveRedo.slice(0,-1))
      setLiveUndo([...liveUndo,lastUndone])
      restoreLive(lastUndone.after)
      return
    }
    if (back && canRestore) {
      const {index,removed:session} = lastRemoval
      const next = [...sessions.slice(0,index),session,...sessions.slice(index)]
      setRemoved(removed.slice(0,-1))
      setRestored([...restored,lastRemoval])
      setSessions(next)
      switchClip(index,next)
      report('已恢复动画「'+session.current.bank.name+'」。')
      return
    }
    if (!back && canRemoveAgain) return removeAnimation(lastRestore.index,true)
    const next = (back ? undo : redo).at(-1)
    if (!next) return
    if (next.bank.name!==bank.name && sessions.some((s,i)=>i!==active && s.current.bank.name===next.bank.name))
      return report('动画名称已被占用，请先重命名同名动画。')
    seek(Math.min(frame,next.bank.frames.length-1))
    const nextParts = next.bank.frames[Math.min(frame,next.bank.frames.length-1)]
    if (atlas && !nextParts.some(sprite=>sprite.layer === layer)) select(nextParts[0]?.layer ?? '')
    stop()
    apply({current:next, undo:back ? undo.slice(0,-1) : [...undo,current],
      redo:back ? [...redo,current] : redo.slice(0,-1),
      timing:next.bank.fps === bank.fps ? timing : originalTiming(next.bank.fps)})
  }
  function put(value?:ReturnType<typeof sample>) {
    stop()
    commit({...current,tracks:editKey(tracks,layer,frame,value)})
  }
  const drag = useRef<({
    x:number; y:number; moved:boolean; pointer:number
  } & ({view:typeof origin; clear:boolean} | {layer:string; pose:Pose; axes:ReturnType<typeof dragAxes>; before:Clip; handle?:HandleDrag})) | null>(null)
  const space = useRef(false)
  // MCP can change several clips and the texture atlas together. Retain both
  // sides of a transaction, and only cross it at the matching edit boundary.
  const documentState = {sessions,atlas,projectName,spriteNames,pivots,active,removed,restored}
  type State = typeof documentState
  type Edit = {before:State; after:State}
  const [liveUndo,setLiveUndo] = useState<Edit[]>([])
  const [liveRedo,setLiveRedo] = useState<Edit[]>([])
  const lastLive = liveUndo.at(-1), lastUndone = liveRedo.at(-1)
  function sameDocument(state?:State) {
    return state && state.pivots===pivots && state.projectName===projectName && state.atlas===atlas && state.spriteNames===spriteNames &&
      matches(state.sessions.map(s=>s.current))
  }
  const canUndoLive = sameDocument(lastLive?.after)
  const canRedoLive = sameDocument(lastUndone?.before)
  const firstLive = useRef(initial.fromMcp ? documentState : undefined)
  function restoreLive(state:State) {
    if (state.projectName===projectName && state.atlas===atlas && state.spriteNames===spriteNames && matches(state.sessions.map(s=>s.current))) {
      setPivots(state.pivots)
      stop()
      return
    }
    setSessions(state.sessions)
    setAtlas(state.atlas)
    setProjectName(state.projectName)
    setPivots(state.pivots)
    setSpriteNames(state.spriteNames)
    setRemoved(state.removed)
    setRestored(state.restored)
    persistedCount.current = 0 // Repacked images must be saved before disk renames.
    switchClip(state.active,state.sessions)
    report('已更新动画工程。')
  }
  useLayoutEffect(()=>{
    if (!atlas || !initial.workspaceId) return
    live.current = {
      blocked:()=>!!(drag.current || renaming.current || saving.current || progress!==null ||
        (dirty && !canUndoLive && !sameDocument(firstLive.current))),
      snapshot:()=>({...scmlDraft(projectName,atlas,sessions.map(s=>s.current),spriteNames,pivots),workspaceId:initial.workspaceId}),
      apply:next=>{
        const clips = next.project.clips
        const after:State = {
          sessions:clips.map(current=>({current,undo:[],redo:[],timing:originalTiming(current.bank.fps)})),
          atlas:next.atlas,projectName:next.project.name,spriteNames:{},pivots:next.project.pivots ?? {},removed:[],restored:[],
          active:Math.max(0,clips.findIndex(c=>c.bank.name===bank.name))
        }
        setLiveUndo([...liveUndo.slice(-4),{before:documentState,after}])
        setLiveRedo([])
        restoreLive(after)
      }
    }
    return ()=>{live.current=null}
  },[live,atlas,sessions,projectName,spriteNames,pivots,active,dirty,progress,liveUndo,liveRedo,removed,restored])
  useEffect(() => {
    function blockDuringDrag(event:KeyboardEvent) {
      if (event.code==='Space' && stage.current?.matches(':hover') &&
          !(event.target as HTMLElement)?.closest('input,textarea,select,[contenteditable],dialog')) {
        space.current = true
        event.preventDefault()
      }
      if (drag.current) event.preventDefault()
    }
    window.addEventListener('keydown', blockDuringDrag, true)
    function release(event:KeyboardEvent) { if (event.code==='Space') space.current = false }
    function blur() { space.current = false }
    window.addEventListener('keyup',release)
    window.addEventListener('blur',blur)
    return () => {
      window.removeEventListener('keydown', blockDuringDrag, true)
      window.removeEventListener('keyup',release)
      window.removeEventListener('blur',blur)
    }
  }, [])
  function initialPivot(item:PivotItem):[number,number] {
    const binding = [current,...sessions.map(s=>s.current)].find(c=>
      allLayers(c.bank).some(s=>spriteId(s.asset ?? s.layer,s.source)===item.id))?.rig?.find(b=>b.layer===item.layer)
    return pivots[item.id] ?? [binding?.pivotX ?? 0,binding?.pivotY ?? 0]
  }
  function changePivot(item:PivotItem,point:[number,number]) {
    setPivotItem(undefined)
    if (initialPivot(item).every((n,i)=>n===point[i])) return
    const next = {...pivots,[item.id]:point}
    setLiveUndo([...liveUndo.slice(-19),{before:documentState,after:{...documentState,pivots:next}}])
    setLiveRedo([])
    setPivots(next)
    report('已更新「'+item.label+'」的锚点。')
  }
  function saveProject() {
    if (renaming.current || (atlas && saving.current)) return
    const clips = sessions.map(s => s.current)
    saving.current = {name:projectName,clips,spriteNames,pivots,count:atlas?.sprites.length ?? 0}
    if (atlas) {
      if (!native) return report('请在桌面版保存 SCML 工程。')
      try {
        native.postMessage({Action:'saveScml',workspaceId:initial.workspaceId,...scmlDraft(project.name,atlas,clips,spriteNames,pivots)})
        setSavingScml(true)
      } catch { saving.current = undefined; report('发送 SCML 工程失败，请检查素材大小。') }
      return
    }
    const filename = clips.length > 1 ? project.name : project.name+'_'+bank.name
    save(new Blob([writeProject({...project,clips,active,spriteNames,pivots})],{type:'application/json'}),filename+'.json')
  }
  const exportGif = ()=>progress !== null ? cancel() : start([{bank:clip,hidden,loop,fps:bank.fps}])
  const toggleKey = ()=>put(keyed ? undefined : pose)
  return <>
    {titlebar({
      save:saveProject,addPng:atlas ? ()=>pngInput.current?.click() : undefined,
      exportGif:enabled || progress!==null ? exportGif : undefined,exporting:progress!==null,
      undo:undo.length || canRestore || canUndoLive ? ()=>history(true) : undefined,
      redo:redo.length || canRemoveAgain || canRedoLive ? ()=>history(false) : undefined,
      zoom,reset:()=>setView(origin),addAnimation:atlas ? ()=>document.querySelector<HTMLButtonElement>('.editor-animations h3 button')?.click() : undefined,
      keyed,keyframe:layer && (visible || keyed) ? toggleKey : undefined,play:bank.frames.length>1
    })}
    {pivotItem && <PivotDialog item={pivotItem} texture={texture} initial={initialPivot(pivotItem)}
      cancel={()=>setPivotItem(undefined)} apply={point=>changePivot(pivotItem,point)}/>}
    {calibrating && source && <AnchorDialog binding={binding ?? {layer}} {...{source,parent,texture}}
      pivot={pivots[spriteId(parts.find(s=>s.layer===layer)?.asset ?? layer,source)]}
      cancel={()=>calibrate(false)} apply={next=>{
        commit({...current,rig:[...current.rig?.filter(b=>b.layer!==layer) ?? [],next]})
        calibrate(false)
        report('已更新「'+layerLabel(layer)+'」的挂点。')
      }}/>}
    <div className="editor-content" inert={busy}>
    <nav className="editor-tools">
      <PencilRuler/><strong>{project.name} / {bank.name}</strong>
      {newButton}
      {atlas && <>
        <input ref={pngInput} type="file" hidden multiple accept=".png" onChange={e=>{
          addFiles.current?.(Array.from(e.currentTarget.files ?? []))
          e.currentTarget.value = ''
        }}/>
        <button onClick={()=>pngInput.current?.click()}><ImagePlus/>添加 PNG</button>
      </>}
      <button data-tip="打开图片或工程" data-shortcut="Ctrl+O" onClick={open}><FolderOpen/>打开</button>
      <button disabled={!undo.length && !canRestore && !canUndoLive} aria-label="撤销" data-shortcut="Ctrl+Z" onClick={() => history(true)}><Undo2/></button>
      <button disabled={!redo.length && !canRemoveAgain && !canRedoLive} aria-label="重做" data-tip="重做（Ctrl+Shift+Z）" data-shortcut="Ctrl+Y" onClick={() => history(false)}><Redo2/></button>
      <button data-tip={atlas ? '保存 SCML 工程及 PNG 素材' : '保存工程'} data-shortcut="Ctrl+S" onClick={saveProject}><Save/>{atlas ? '保存 SCML' : '保存工程'}</button>
      <button className="accent" disabled={!enabled} onClick={exportGif}><Download/>{progress === null ? '导出 GIF' : '取消 '+progress+'%'}</button>
    </nav>
    <div className="preview-body">
      <aside className="layer-browser">
        <h3 data-tip="上方图层显示在前 · 拖动从当前帧起调整层级"><Layers/>图层顺序<small>第 {frame+1} 帧 · {layers.length} 层</small></h3>
        <section ref={layerList} onDragOver={e=>layerDrop(e,false)} onDrop={e=>layerDrop(e,true)}
          onDragLeave={e=>{if (!e.currentTarget.contains(e.relatedTarget as Node|null)) setDropSlot(undefined)}}>
          {layers.map(([name,source],i) => <div className="layer-row" key={name} data-hidden={hidden.has(name)}
            data-insert={dropSlot===i ? 'before' : i===layers.length-1 && dropSlot===layers.length ? 'after' : undefined}>
          <button className="layer-target" draggable={!busy} onDragStart={e=>{
            stop()
            sorting.current={name,frame,clip:current}
            e.dataTransfer.effectAllowed='move'
            e.dataTransfer.setData('application/x-studio-layer',name)
          }} onDragEnd={endSort} onKeyDown={e=>deleteLayer(e,name)} aria-pressed={name === layer} onClick={() => select(name)}>
            <Thumbnail {...{texture,source}}/><span>{layerLabel(name)}</span>
            {tracks.some(t => t.layer === name) && <Diamond size={12} fill="currentColor"/>}
          </button>
          <button className="layer-visibility" aria-label={(hidden.has(name)?'显示 ':'隐藏 ')+layerLabel(name)}
            disabled={!!current.actors?.some(a=>a.hidden && a.id===current.rig?.find(b=>b.layer===name)?.actorId)} onClick={() =>
            commit({...current,hidden:hidden.has(name)?current.hidden.filter(n=>n!==name):[...current.hidden,name]})}>
            {hidden.has(name)?<EyeOff/>:<Eye/>}
          </button>
        </div>)}
          {!layers.length && <p className="empty-frame">当前帧没有图层</p>}
        </section>
        <div className="editor-properties">
        <h3><SlidersHorizontal/>图层变换<strong data-tip={layerLabel(layer)}>{layerLabel(layer) || '没有图层'}</strong></h3>
        {atlas && <button disabled={!source} onClick={()=>{stop();calibrate(true)}}>
          <PencilRuler/>校准挂点{binding?.anchors?.length ? ` · ${binding.anchors.length}` : ''}</button>}
        {fields.map(([id,label,unit,min,max]) => <label key={id}>{label}
          <input className="input-field" type="number" aria-label={label} disabled={!visible}
            min={min} max={max} step="any" key={layer+':'+frame+':'+pose[id]} defaultValue={+pose[id].toFixed(2)}
            onFocus={e=>{stop();e.target.select()}}
            onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur()}}
            onBlur={e=>{
              const value=e.currentTarget.valueAsNumber
              if (e.currentTarget.validity.valid && Number.isFinite(value) && value!==+pose[id].toFixed(2)) put({...pose,[id]:value})
              else e.currentTarget.value=String(+pose[id].toFixed(2))
            }}/>
          <small>{unit}</small>
        </label>)}
        <button disabled={!visible} onClick={()=>put(neutral)}><RotateCcw/>重置当前帧</button>
        </div>
      </aside>
      <article>
        {!!current.actors?.length && <ActorControls key={active+':'+binding?.actorId} actors={current.actors}
          selected={binding?.actorId} stop={stop} change={next=>commit({...current,actors:current.actors!.map(a=>a.id===next.id ? next : a)})}/>}
        <div className="editor-zoom" data-tip="滚轮缩放 · 中键或空格 + 左键平移 · Alt + 单击切换重叠图层">
          <button aria-label="缩小" data-shortcut="Ctrl+-" onClick={()=>zoom(1/1.25)}><Minus/></button>
          {Math.round(view.zoom*100)}%
          <button aria-label="放大" data-shortcut="Ctrl++" onClick={()=>zoom(1.25)}><Plus/></button>
          <button aria-label="重置视图" data-shortcut="Ctrl+0" onClick={()=>setView(origin)}><Scan/></button>
        </div>
        <div className="stage grid" data-rulers="true" ref={stage} tabIndex={-1}
          onKeyDown={e=>{if(e.target===e.currentTarget) deleteLayer(e,layer)}}
          onDragOver={e=>{
            if (!e.dataTransfer.types.includes('application/x-studio-sprite')) return
            e.preventDefault()
            e.stopPropagation()
            e.dataTransfer.dropEffect='copy'
          }}
          onDrop={e=>{
            const name = e.dataTransfer.getData('application/x-studio-sprite')
            if (!name) return
            e.preventDefault()
            e.stopPropagation()
            insertSprite(name)
          }}
          onWheel={e=>{
            if (drag.current) return
            const rect = e.currentTarget.getBoundingClientRect()
            zoom(Math.exp(-e.deltaY*.0015),e.clientX-rect.left-rect.width/2,e.clientY-rect.top-rect.height/2)
          }}
          onPointerDown={e=>{
            if (drag.current || (e.button!==0 && e.button!==1 && e.button!==2)) return
            const canvas = e.currentTarget.querySelector('canvas')
            if (!canvas) return
            e.currentTarget.focus({preventScroll:true})
            const pan = e.button!==0 || space.current
            const handle = !pan && e.target instanceof HTMLElement && e.target.dataset.handle ? handleDrag(e.target) : undefined
            const hit = pan ? undefined : handle ? layer : pickLayer(canvas,texture,clip.frames[frame],hidden,e.clientX,e.clientY,e.altKey ? layer : undefined)
            const start = {x:e.clientX,y:e.clientY,pointer:e.pointerId,moved:false}
            if (hit === undefined) {
              drag.current = {...start,view,clear:!pan}
            } else {
              stop()
              select(hit)
              const factor = canvas.width / canvas.getBoundingClientRect().width / (2*canvas.getContext('2d')!.getTransform().a)
              const pose = sample(tracks.find(t=>t.layer===hit)?.keys ?? [],frame)
              drag.current = {...start,layer:hit,pose,axes:dragAxes(current,hit,frame,factor),before:current,handle}
            }
            canvas.setPointerCapture(e.pointerId)
          }}
          onPointerMove={e=>{
            const d = drag.current
            if (!d || d.pointer!==e.pointerId) return
            const dx=e.clientX-d.x, dy=e.clientY-d.y
            if (!d.moved && Math.hypot(dx,dy)<3) return
            d.moved = true
            if ('view' in d) {
              setView({...d.view,left:d.view.left+dx,top:d.view.top+dy})
              return
            }
            const delta = d.axes.delta(dx,dy)
            const value = d.handle ? transformPose(d.pose,d.handle,dx,dy,d.axes.direction)
              : {...d.pose,x:d.pose.x+delta.x,y:d.pose.y+delta.y}
            const next = {...d.before,tracks:editKey(d.before.tracks,d.layer,frame,value)}
            if (d.before === current) commit(next)
            else apply({...session,current:next})
          }}
          onPointerUp={e=>{
            const d = drag.current
            if (d && d.pointer===e.pointerId && 'view' in d && d.clear && !d.moved) select('')
          }}
          onLostPointerCapture={e=>{if (drag.current?.pointer===e.pointerId) drag.current=null}}>
          {atlas && !layers.length ? <button className="scml-add-first" onClick={()=>pngInput.current?.click()}>
            <ImagePlus/>{atlas.sprites.length ? '从右侧拖入素材，或点击添加 PNG' : '拖入 PNG 或点击添加图层'}
          </button> : <Canvas bank={clip} fitBank={viewportBank} frame={frame} texture={texture} hidden={hidden}
            view={view} rulers selectedLayer={layer} editable/>}
        </div>
      </article>
      <aside className="editor-inspector">
        <SpriteList onPivot={item=>{stop();setPivotItem(item)}} names={spriteNames} onRename={renameSprite} report={report} canDrag={!!atlas} project={spriteProject} texture={texture}/>
        <AnimationList add={atlas ? addAnimation : undefined} name={project.name} {...{sessions,saved,active,switchClip,rename,paste,removeAnimation,report}}/>
      </aside>
    </div>
    <div className="editor-keybar">
        {atlas && <>
          <label>动画<input key={active+':'+bank.name} maxLength={80} defaultValue={bank.name}
            onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur()}}
            onBlur={e=>{
              const name = e.currentTarget.value.trim()
              e.currentTarget.value = bank.name
              rename(active,name)
            }}/></label>
          <label>时长<input type="number" min={1} key={active+':'+bank.frames.length+':'+bank.fps}
            defaultValue={Math.round(bank.frames.length*1000/bank.fps)} onFocus={()=>stop()}
            onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur()}}
            onBlur={e=>{
              const count = Math.round(e.currentTarget.valueAsNumber*bank.fps/1000)
              e.currentTarget.value = e.currentTarget.defaultValue
              if (count===bank.frames.length) return
              if (!Number.isInteger(count) || count<1 || count>10000 || count*allLayers(bank,current.catalog).length>500000)
                return report('时长超出范围，请调整到 1–10000 帧以内并检查图层数量。')
              if (tracks.some(t=>t.keys.some(k=>k.frame>=count))) return report('请先移动或删除超出新时长的关键帧。')
              const frames = Array.from({length:count},(_,i)=>bank.frames[i] ?? bank.frames.at(-1)!)
              if (allLayers({...bank,frames}).length!==allLayers(bank).length) return report('缩短时长会移除尚未出场的图层，请先调整图层。')
              seek(Math.min(frame,count-1))
              commit({...current,bank:{...bank,frames}})
            }}/>ms</label>
        </>}
        <h3><Diamond/>关键帧<small>第 {frame+1} 帧</small></h3>
        <button data-tip={keyed?'删除关键帧':'添加关键帧'} data-shortcut={keyed?'Delete':'K'}
          disabled={!layer || (!visible && !keyed)} onClick={toggleKey}>
          {keyed ? <Trash2/> : <Plus/>}{keyed?'删除关键帧':'添加关键帧'}</button>
        {keys.length > 0 && <label data-tip="选择关键帧，设置到下一关键帧的过渡方式">插值
          <select disabled={!keyed} value={pose.interpolation ?? 'linear'} onFocus={()=>stop()}
            onChange={e=>put({...pose,interpolation:e.currentTarget.value as typeof pose.interpolation})}>
            <option value="linear">线性</option><option value="instant">保持</option><option value="smooth">平滑</option>
          </select>
        </label>}
        <div className="editor-keys">{keys.map(k=><button key={k.frame} aria-current={frame===k.frame}
          onClick={()=>{stop();seek(k.frame)}}><Diamond size={12}/>{k.frame+1}</button>)}</div>
        {!keys.length && <span>{visible?'拖动图层或修改数值即可添加关键帧':'当前帧未显示所选图层'}</span>}
    </div>
    <Timeline key={pausedVersion} {...{bank,frame,seek,speed,changeSpeed,loop,repeat,cellScale,setCellScale,timing,
      playRequested,play:setPlayRequested}}
      markers={keys} applyTiming={(value, all)=>{
        setSessions(sessions.map((s,i) => {
          if (!all && i !== active) return s
          const {bank} = s.current
          const next = bank.fps === value.fps ? s : changed(s,{...s.current,bank:{...bank,fps:value.fps}})
          return {...next,timing:value}
        }))
        report('')
      }}/>
    </div>
  </>
}
