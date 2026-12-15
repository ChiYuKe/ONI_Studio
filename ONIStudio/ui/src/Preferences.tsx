import { useState, type ReactNode } from 'react'
import { ArrowLeft, Copy, ExternalLink, FolderOpen, HardDrive, Info, Keyboard, Repeat2, Server, Settings, Sun } from 'lucide-react'
import { SearchField } from './SearchField'
import { McpHelp } from './McpHelp'
import { Storage, type StorageState } from './Storage'
import { forwardFlags, reverseFlags, type ConversionOptions } from './Conversion'
import { native, type Menus } from './Shell'
import { colorRow, FontSelect, ThemeSelect, type Appearance } from './AppearanceControls'
import { preset } from './appearance'
import './preferences.css'
import './appearance.css'

const repository = 'https://github.com/ChiYuKe/ONI_Studio'
const modes = [['system','跟随系统'], ['light','浅色'], ['dark','深色']] as const
export type ThemeMode = typeof modes[number][0]

export type McpState = {
  running:boolean; autoStart:boolean; status:string
  command:string; argument:string; directory:string
}

type Props = {
  mcp?: McpState
  storage: StorageState
  appearance: Appearance
  mode: ThemeMode; theme: (mode: ThemeMode) => void
  sidebar: boolean; showSidebar: (visible: boolean) => void
  motion: boolean; setMotion: (enabled: boolean) => void
  pinned: boolean; paths: Record<string,string>; running: boolean
  options: ConversionOptions; change: (options: ConversionOptions) => void
  menus: Menus; send: (action: string, field?: string) => void; back: () => void
}

type Row = {name: string; detail?: string; control: ReactNode}
type Category = {
  name: string; section: '应用' | '帮助'; icon: typeof Settings; description: string
  groups: {title: string; rows: Row[]}[]
}

function toggle(name: string, detail: string, checked: boolean, action: () => void, disabled = false): Row {
  return {name, detail, control:
    <button className="frame-toggle" role="switch" aria-label={name} aria-checked={checked}
      disabled={disabled} onClick={action}><span aria-hidden="true"/></button>}
}

export function Preferences({appearance, mode, theme, sidebar, showSidebar, motion, setMotion, pinned, paths, running,
  options, change, menus, send, back, storage, mcp}: Props) {
  const [selected, select] = useState('常规')
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()

  function folder(name: string, field: string): Row {
    return {name, detail:paths[field] || '未设置', control:
      <button className="browse-path" disabled={running} onClick={() => send('pick', field)}>
        <FolderOpen/>更改
      </button>}
  }
  function conversion(flags: typeof forwardFlags | typeof reverseFlags) {
    return flags.map(([key, name, detail]) => toggle(name, detail, !!options[key],
      () => change({...options, [key]:!options[key]}), running))
  }
  const categories: Category[] = [
    {name:'常规', section:'应用', icon:Settings, description:'调整工作台的窗口行为、界面动效和输出目录。', groups:[
      {title:'窗口与导航', rows:[
        toggle('窗口置顶', '让 ONI Studio 保持在其他窗口上方', pinned, () => send('pin')),
        toggle('显示主侧栏', '在工作台左侧显示页面导航', sidebar, () => showSidebar(!sidebar))
      ]},
      {title:'界面效果', rows:[
        toggle('动画效果', '为界面切换、弹层和加载加入过渡动效。关闭后立即呈现，动画预览等画布播放不受影响。',
          motion, () => setMotion(!motion))
      ]},
      {title:'输出目录', rows:[folder('SCML 输出目录','forward'), folder('KAnim 输出目录','reverse')]}
    ]},
    {name:'外观', section:'应用', icon:Sun, description:'选择应用中的颜色和字体。浅色与深色设置分别保存。', groups:[
      {title:'视觉风格', rows:[
        {name:'颜色模式', detail:'使用浅色或深色模式，或跟随系统设置', control:
          <div className="theme-picker" role="group" aria-label="颜色模式">
            {modes.map(([value, label]) => <button key={value} data-mode={value}
              aria-pressed={mode === value} onClick={() => theme(value)}>
              <span className="theme-sample" aria-hidden="true">
                <span className="sample-light"/><span className="sample-dark"/>
              </span>
              {label}
            </button>)}
          </div>},
        {name:'主题', detail:'选择预设后，可以继续调整颜色和字体', control:<ThemeSelect {...appearance}/>},
        colorRow(appearance,'accent','强调色','用于按钮、高亮和选中控件'),
        colorRow(appearance,'background','背景','设置工作台内容区的背景颜色'),
        colorRow(appearance,'foreground','前景','设置主要文字的颜色'),
        {name:'字体', detail:'设置菜单和控件的字体', control:<FontSelect {...appearance}/>}
      ]},
      {title:'高级', rows:[
        colorRow(appearance,'muted','辅助文字','设置说明和次要信息的颜色'),
        colorRow(appearance,'line','分隔线','设置内容区的分隔线颜色'),
        {name:'恢复默认外观', detail:'仅重置当前颜色模式的配色和字体', control:
          <button className="browse-path" onClick={() => appearance.apply(preset(appearance.scheme))}>恢复默认</button>}
      ]}
    ]},
    {name:'转换选项', section:'应用', icon:Repeat2, description:'与转换工作台同步，适用于本次运行期间的后续转换。', groups:[
      {title:'KAnim → SCML', rows:conversion(forwardFlags)},
      {title:'SCML → KAnim', rows:conversion(reverseFlags)}
    ]},
    {name:'存储空间', section:'应用', icon:HardDrive, description:'工作空间位于安装目录下，存放转换结果和运行数据。导入时直接读取源文件。', groups:[]},
    {name:'MCP 服务', section:'应用', icon:Server, description:'用 MCP 客户端制作、预览和转换动画，查询或导出游戏资源。', groups:[
      {title:'本地服务', rows:[
        toggle('随应用启动 MCP 服务', '开启后立即启动内置服务，下次打开 Studio 时自动启动。关闭开关或退出应用时停止。',
          !!mcp?.autoStart, () => send('mcpAutoStart', mcp?.autoStart ? 'off' : 'on'), !mcp),
        {name:'服务状态', detail:mcp?.status || (native ? '仅显示由 Studio 启动的服务。' : '请在桌面版中使用内置服务。'), control:
          <span className="mcp-status" role="status" data-running={mcp?.running}>
            {!mcp ? '不可用' : mcp.running ? '运行中' : '已停止'}
          </span>},
        {name:'客户端配置', detail:mcp?.autoStart
          ? '复制配置，让客户端连接到 Studio 已启动的服务。一次支持一个客户端。'
          : '客户端可通过 stdio 独立启动内置服务。切换启动方式后，请重新复制配置。', control:
          <div className="mcp-client-actions">
            <McpHelp mcp={mcp} copyConfig={() => send('copyMcpConfig')}/>
            <button className="browse-path" disabled={!mcp} onClick={() => send('copyMcpConfig')}>
              <Copy/>复制配置
            </button>
          </div>},
        {name:'允许访问的目录', detail:'生成的配置将文件访问范围限定在工作空间的 Input 和 Output 目录。', control:
          <button className="browse-path" disabled={!native} onClick={() => send('openFolder','root')}>
            <FolderOpen/>打开工作空间
          </button>}
      ]}
    ]},
    {name:'键盘快捷键', section:'帮助', icon:Keyboard, description:'查看工作台和动画预览中的常用操作。', groups:[
      {title:'工作台', rows:Object.values(menus).flat().flatMap(item => item?.shortcut ?
        [{name:item.text, control:<kbd>{item.shortcut}{item.alternate && ' / ' + item.alternate}</kbd>}] : [])},
      {title:'页面导航', rows:[{name:'返回',control:<kbd>Ctrl+[</kbd>},{name:'前进',control:<kbd>Ctrl+]</kbd>}]},
      {title:'动画预览', rows:[{name:'打开动画',control:<kbd>Ctrl+O</kbd>},{name:'播放或暂停',control:<kbd>空格</kbd>},{name:'上一帧 / 下一帧',control:<kbd>← / →</kbd>}]},
      {title:'地图编辑', rows:[{name:'打开存档或模板',control:<kbd>Ctrl+O</kbd>}]}
    ]},
    {name:'关于', section:'帮助', icon:Info, description:'ONI Studio', groups:[
      {title:'应用信息', rows:[
        {name:'ONI Studio', detail:'《缺氧》动画资源转换与预览工作台', control:'版本 2.0'},
        {name:'GitHub 仓库', control:
          <a className="repository-link" href={repository} target="_blank" rel="noopener noreferrer"
            onClick={event => {
              if (!native) return
              event.preventDefault()
              send('openRepository')
            }}>{repository}<ExternalLink aria-hidden="true"/></a>}
      ]}
    ]}
  ]
  const matches = (text: string) => text.toLowerCase().includes(term)
  const filtered = categories.map(category => ({...category, groups:category.groups.map(group => ({
    ...group, rows:group.rows.filter(row => matches([category.name, group.title, row.name, row.detail,
      row.name === '客户端配置' ? '连接帮助 MCP STDIO JSON 启动命令 工作目录 参数' : '',
      row.name === '动画效果' ? '动效 过渡 动画 运动 性能 减少动画 motion animation transition' : '',
      row.name === '颜色模式' ? '界面主题' : ''].join(' ')))
  })).filter(group => group.rows.length)})).filter(category => category.groups.length ||
    (category.name === '存储空间' && matches('存储空间 储存空间 工作空间 磁盘 缓存 输入 输出 清理 临时文件 workspace')))
  const current = filtered.find(category => category.name === selected) ?? filtered[0]

  return <div className="preferences">
    <div className="preferences-sidebar">
      <button className="return-app" onClick={back}><ArrowLeft/>返回应用</button>
      <SearchField placeholder="搜索设置" value={query} onChange={search}/>
      {['应用','帮助'].map(title => {
        const items = filtered.filter(item => item.section === title)
        return items.length > 0 && <div key={title}>
          <h2>{title}</h2>
          {items.map(({name, icon:Icon}) => <button key={name} aria-current={current.name === name}
            onClick={() => select(name)}><Icon/>{name}</button>)}
        </div>
      })}
    </div>
    {current ? <div className="preferences-body" key={current.name + term}>
      <h1>{current.name}</h1><p>{current.description}</p>
      {current.name === '存储空间' && <Storage state={storage} send={send} running={running}/>}
      {current.groups.map(group => {
        const rows = group.rows.map(row => <div className="preference-row" key={row.name}>
          <div>{row.name}{row.detail && <p>{row.detail}</p>}</div>
          {row.control}
        </div>)
        return group.title === '高级'
          ? <details key={group.title} className="preferences-group" open={!!term}><summary>高级</summary>{rows}</details>
          : <div className="preferences-group" key={group.title}><h2>{group.title}</h2>{rows}</div>
      })}
    </div> : <div className="preferences-body"><h1>未找到匹配的设置</h1>
      <button onClick={() => search('')}>清除搜索</button></div>}
  </div>
}
