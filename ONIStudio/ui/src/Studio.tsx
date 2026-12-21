import { MapEditor } from './MapEditor'
import { ProductionWorkspace } from './production/ProductionWorkspace'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Repeat2, Map as MapIcon, Layers, CirclePlay, Logs, Settings, PanelLeft, ChevronLeft, ChevronRight, Calculator } from 'lucide-react'
import { native, PreviewMenu, ResizeHandle, Titlebar, type Menus } from './Shell'
import './workspace.css'
import { ResourceLibrary, useResourceActions, type ResourceState } from './ResourceLibrary'
import { useTooltips } from './useTooltips'
import { useAppearance } from './appearance'
import { useMotion } from './motion'
import { Preferences, type McpState, type ThemeMode } from './Preferences'
import type { StorageState } from './Storage'
import { Conversion, conversionFields, type ConversionOptions, type Sprite } from './Conversion'

const pages = {转换: Repeat2, 预览: CirclePlay, 资源库: Layers, 地图编辑: MapIcon, 生产计算: Calculator, 日志: Logs, 设置: Settings}
type Page = keyof typeof pages

function Navigation({hidden, page, go}: {hidden: boolean; page: Page; go: (page: Page) => void}) {
  const [viewport, measure] = useState(window.innerWidth)
  const [preferred, setPreferred] = useState(() => Number(localStorage.getItem('studio.sidebarWidth')) || 0)
  const max = Math.min(320, Math.max(800, viewport) - 660)
  const min = 72
  const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)))
  const width = clamp(preferred || min)
  const iconsOnly = width < 110
  useEffect(() => {
    const onResize = () => measure(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  useEffect(() => {
    if (!preferred) localStorage.removeItem('studio.sidebarWidth')
    else localStorage.setItem('studio.sidebarWidth', String(preferred))
  }, [preferred])

  return <div className="navigation" id="sidebar" hidden={hidden} style={{width}}>
    <ResizeHandle side="left" label="导航栏宽度" width={width} min={min} max={max}
      resize={value => setPreferred(clamp(value))} reset={() => setPreferred(0)}/>
    {(Object.keys(pages) as Page[]).map(name => {
      const Icon = pages[name]
      return <button key={name} aria-current={page === name} aria-label={iconsOnly ? name : undefined}
        onClick={() => go(name)}><Icon/>{!iconsOnly && <span>{name}</span>}</button>
    })}
  </div>
}
type State = StorageState & ResourceState & {
  mcp?: McpState
  paths: Record<string,string>; pinned: boolean; running: boolean; fonts?: string[]
  preview: string; dimensions?: string
  sprites?: Sprite[]; spriteMessage?: string
}
const initial: State = {paths:{}, pinned:false, running:false, preview:''}
const sidebarShortcut = 'Ctrl+Shift+S'
const backShortcut = 'Ctrl+['
const forwardShortcut = 'Ctrl+]'
const systemDark = window.matchMedia('(prefers-color-scheme: dark)')
function subscribeTheme(update: () => void) {
  systemDark.addEventListener('change', update)
  return () => systemDark.removeEventListener('change', update)
}

export function Studio({children, maximized, openFile, openResource}: {
  children: React.ReactNode; maximized: boolean; openFile: () => void
  openResource: (version:string, index:number) => void
}) {
  const [history, navigate] = useState<{pages: Page[]; index: number}>({pages:['转换'], index:0})
  const page = history.pages[history.index]
  const [previewMenu, setPreviewMenu] = useState<Menus[string]>([])
  const [productionMenu, setProductionMenu] = useState<Menus[string]>([])
  const [mapMenu, setMapMenu] = useState<Menus[string]>([])
  const [sidebar, showSidebar] = useState(true)
  const [motion, setMotion] = useMotion()
  const [state, update] = useState(initial)
  const [logs, setLogs] = useState<{log:string; target?:string}[]>([])
  const [reverse, setReverse] = useState(false)
  const [options, change] = useState<ConversionOptions>({})
  const [mode, theme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('studio.theme')
    return saved === 'system' || saved === 'dark' ? saved : 'light'
  })
  const darkSystem = useSyncExternalStore(subscribeTheme, () => systemDark.matches)
  const light = mode === 'system' ? !darkSystem : mode === 'light'
  const appearance = useAppearance(light ? 'light' : 'dark', state.fonts)
  const [help, explain] = useState<string | false>(false)
  useTooltips()
  const {paths, pinned, running, preview} = state
  const keys = reverse ? ['scml'] : ['png','anim','build']
  const count = keys.filter(key => paths[key]).length
  const output = reverse ? 'reverse' : 'forward'
  const [productionStatus, setProductionStatus] = useState('')
  const {log:status, target} = page === '生产计算'
    ? {log:productionStatus || '就绪', target:undefined}
    : logs.at(-1) ?? {log:'就绪'}

  useEffect(() => {
    native?.postMessage(light ? 'light' : appearance.studioFrame ? 'studio-dark' : 'dark')
    localStorage.setItem('studio.theme', mode)
  }, [light, mode, appearance.studioFrame])
  useEffect(() => {
    native?.postMessage({Action:'appearance', scheme:appearance.scheme, palette:appearance.palette})
  }, [appearance.scheme, appearance.palette])
  useEffect(() => {
    function receive(event: Event) {
      const message = (event as MessageEvent).data.workspace
      if (!message || message.wardrobe) return
      if (message.log) setLogs(previous => [...previous.slice(-999), {log:message.log,target:message.target}])
      else update(previous => ({...previous,...message}))
    }
    native?.addEventListener('message', receive)
    native?.postMessage({Action:'init'})
    return () => native?.removeEventListener('message',receive)
  }, [])
  useEffect(() => {
    function historyShortcut(event: KeyboardEvent) {
      if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || event.isComposing) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT','TEXTAREA','SELECT'].includes(target.tagName))) return
      const delta = event.code === 'BracketLeft' || event.key === '[' ? -1
        : event.code === 'BracketRight' || event.key === ']' ? 1 : 0
      if (!delta) return
      event.preventDefault()
      explain(false)
      navigate(previous => ({...previous,
        index: Math.max(0, Math.min(previous.pages.length - 1, previous.index + delta))}))
    }
    window.addEventListener('keydown', historyShortcut)
    return () => window.removeEventListener('keydown', historyShortcut)
  }, [])

  function send(Action: string, Field = '', Index = -1) {
    if (Action === 'previewAnimation') {
      go('预览')
      openResource(Field, Index)
      return
    }
    if (!native) return setLogs(previous => [...previous,{log:'请使用桌面版执行此操作'}])
    native.postMessage({Action, Field, Index, Reverse: reverse, ...options})
  }
  function go(target: Page) {
    explain(false)
    navigate(previous => {
      if (previous.pages[previous.index] === target) return previous
      const pages = [...previous.pages.slice(0, previous.index + 1), target].slice(-100)
      return {pages, index: pages.length - 1}
    })
  }

  function travel(delta: number) {
    explain(false)
    navigate(previous => ({...previous, index: Math.max(0, Math.min(previous.pages.length - 1, previous.index + delta))}))
  }

  const resources = useResourceActions(state, send)
  const closeSettings = () => history.index ? travel(-1) : go('转换')
  const pageActions: Record<Page, Menus[string]> = {
    转换: [
      ...keys.map(key => ({
        text:(key === 'scml' ? '选择 ' : '选择') + conversionFields[key].label + '…', action:running ? undefined : () => send('pick', key)
      })),
      {text:'清除输入', action:running || !count ? undefined : () => send('clear')},
      null,
      {text:'更改输出目录…', action:running ? undefined : () => send('pick', output)},
      {text:'重置转换选项', action:running ? undefined : () => change({})},
      null,
      running ? {text:'取消转换', action:() => send('cancel')}
        : {text:'开始转换', action:count === keys.length ? () => send('run') : undefined},
      {text:'批量转换…', action:running ? undefined : () => send('batch')}
    ],
    预览: [
      {text:'打开动画…', shortcut:'Ctrl+O', action:() => { explain(false); openFile() }},
      ...(previewMenu.length ? [null, ...previewMenu] : [])
    ],
    资源库: resources.menu,
    地图编辑: mapMenu,
    生产计算: productionMenu,
    日志: [{text:'清空日志', action:running || !logs.length ? undefined : () => setLogs([])}],
    设置: [{text:'返回工作台', action:closeSettings}]
  }
  const menus: Menus = {
    [page]: pageActions[page],
    工作台: [
      ...(Object.keys(pages) as Page[]).filter(name => name !== page && name !== '设置').map(name => ({
        text:name, action:() => go(name)
      })),
      null,
      {text:'设置', shortcut:'Ctrl+,', action:page === '设置' ? undefined : () => go('设置')},
      {text:'退出', action:native ? () => native?.postMessage('close') : undefined}
    ],
    视图: [
      {text:sidebar ? '隐藏侧栏' : '显示侧栏', shortcut:sidebarShortcut, alternate:'Ctrl+B',
        action:page === '设置' ? undefined : () => showSidebar(!sidebar)},
      {text:light ? '切换深色主题' : '切换浅色主题', action:() => theme(light ? 'dark' : 'light')},
      {text:pinned ? '取消置顶' : '窗口置顶', action:() => send('pin')}
    ],
    帮助: [
      {text:'使用帮助', shortcut:'F1', action:() => explain('使用帮助')},
      {text:'显示键盘快捷键', shortcut:'Ctrl+/', action:() => explain('键盘快捷键')},
      null,
      {text:'关于 ONI Studio', action:() => explain('关于 ONI Studio')}
    ]
  }

  return <>
    <Titlebar menus={menus} maximized={maximized} pinned={pinned} onPin={() => send('pin')}>
      <div className="history">
        <button aria-label="显示/隐藏侧边栏" data-shortcut={sidebarShortcut} aria-expanded={sidebar} aria-keyshortcuts="Control+Shift+S Control+B"
          aria-controls="sidebar" onClick={() => showSidebar(!sidebar)}>
          <PanelLeft/>
        </button>
        <button aria-label="返回" data-shortcut={backShortcut} aria-keyshortcuts="Control+[" disabled={history.index === 0} onClick={() => travel(-1)}>
          <ChevronLeft/>
        </button>
        <button aria-label="前进" data-shortcut={forwardShortcut} aria-keyshortcuts="Control+]" disabled={history.index === history.pages.length - 1} onClick={() => travel(1)}>
          <ChevronRight/>
        </button>
      </div>
    </Titlebar>
    <div className="desktop">
      <Navigation hidden={!sidebar || page === '设置'} page={page} go={go}/>
      <div className="preview-page" hidden={page !== '预览'}>
        <PreviewMenu value={setPreviewMenu}>{children}</PreviewMenu>
      </div>
      {page === '转换' && <Conversion {...{paths, running, preview, reverse, setReverse, options, change, output, count, send}}
        inputs={keys} dimensions={state.dimensions} sprites={state.sprites} spriteMessage={state.spriteMessage}/>}
      {page === '日志' && <div className="workpage">
        <h1>操作日志</h1><button disabled={running} onClick={() => setLogs([])}>清空日志</button>
        <pre className="sheet">{logs.map(item => item.log).join('\n') || '暂无操作记录'}</pre>
      </div>}
      <MapEditor active={page === '地图编辑'} publishMenu={setMapMenu} activate={() => go('地图编辑')}
        report={log => setLogs(previous => [...previous.slice(-999), {log}])}/>
      <ProductionWorkspace active={page === '生产计算'} publishMenu={setProductionMenu} onStatus={setProductionStatus}/>
      <ResourceLibrary active={page === '资源库'} state={state} send={send} library={resources.library}/>
      {page === '设置' && <Preferences appearance={appearance} storage={state} mcp={state.mcp}
        {...{mode, theme, sidebar, showSidebar, pinned, paths, running, options, change, menus, send, motion, setMotion}}
        back={closeSettings}/>}
      {help && <div className="sheet help">
        <h2>{help}</h2>
        {help === '键盘快捷键' && <>
          {Object.values(menus).flat().map(item => item?.shortcut &&
            <div className="summary-line" key={item.shortcut}>{item.text}<kbd>{item.shortcut}</kbd></div>)}
          <div className="summary-line">返回<kbd>{backShortcut}</kbd></div>
          <div className="summary-line">前进<kbd>{forwardShortcut}</kbd></div>
          {page === '预览' && <p>空格播放或暂停，左右方向键逐帧查看。</p>}
        </>}
        {help === '关于 ONI Studio' && <p>ONI Studio 2.0 · 缺氧动画资源工作台</p>}
        {help === '使用帮助' && <><p>转换：选择同名三件套，或选择 SCML 及其关联贴图所在的工程。批量转换支持选择文件夹或多个 SCML。</p>
        <button onClick={() => {go('预览'); openFile()}}>打开本地动画</button></>}
        <button onClick={() => explain(false)}>关闭</button>
      </div>}
    </div>
    <button className="statusbar" data-output={!!target}
      onClick={() => target ? send('revealOutput',target) : go('日志')}
      data-tip={target ? '打开所在文件夹 · '+target : status}
      aria-label={target ? '打开所在文件夹 · '+target : '查看操作日志 · '+status}>
      <span role="status" aria-atomic="true">状态：{running?'处理中 · ':''}{status}</span><small>ONI Studio 2.0</small>
    </button>
  </>
}
