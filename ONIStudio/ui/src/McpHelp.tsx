import { useRef, useState } from 'react'
import { CircleHelp, Copy, X } from 'lucide-react'
import type { McpState } from './Preferences'
import './mcpHelp.css'

const testPrompt = '请列出 oniStudio 提供的 MCP 工具和用途，先不要转换或导出文件。'

export function McpHelp({mcp, copyConfig}: {mcp?: McpState; copyConfig: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [message, report] = useState('')
  const workspace = mcp?.directory && `${mcp.directory}\\Workspace`
  const example = workspace && `请将 ${workspace}\\Input 中的 hero.png、hero_anim.bytes 和 hero_build.bytes 转为 SCML，输出到 ${workspace}\\Output\\SCML。写入前先和我确认。`
  const fields = [
    ['名称', 'oniStudio'],
    ['启动命令', mcp?.command],
    ['参数', mcp?.argument],
    ['工作目录', mcp?.directory]
  ] as const

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      report(`已复制${label}`)
    } catch { report('复制失败，请选中文字后按 Ctrl+C。') }
  }

  return <>
    <button className="browse-path" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
      <CircleHelp/>连接帮助
    </button>
    <dialog ref={dialog} className="mcp-help" aria-labelledby="mcp-help-title"
      onKeyDown={event => event.stopPropagation()} onClose={() => report('')}>
      <div className="mcp-help-heading">
        <h2 id="mcp-help-title">连接 MCP 客户端</h2>
        <button aria-label="关闭连接帮助" onClick={() => dialog.current?.close()}><X/></button>
      </div>
      <div className="mcp-help-body">
        <div className="mcp-mode">
          {!mcp ? '请在桌面版中查看本机的启动命令和参数。' : mcp.autoStart
            ? '当前由 Studio 启动服务。请保持 Studio 打开，一次只能连接一个客户端。'
            : '当前由客户端独立启动服务，无需保持 Studio 打开。此时设置页显示“已停止”也可以连接。'}
          {mcp?.autoStart && (mcp.running ? <div role="status">{mcp.status}</div>
            : <div role="alert">服务尚未运行，请先返回设置页检查服务状态。</div>)}
        </div>
        <h4>1. 添加本地服务</h4>
        <p>在 MCP 客户端的「添加自定义服务」页面，选择 <strong>STDIO</strong>，不要选流式 HTTP。启动命令和参数分开填写，路径不加引号。</p>
        <div className="mcp-fields">
          {fields.map(([name, value]) => <div key={name}>
            <span>{name}</span><code>{value || '请在桌面版查看'}</code>
            {value && <button aria-label={'复制' + name} onClick={() => copy(name, value)}><Copy/></button>}
          </div>)}
        </div>
        <p>「环境变量」和「环境变量传递」留空。切换启动方式或移动安装目录后，请更新配置。</p>
        <details>
          <summary>使用 JSON 配置的客户端</summary>
          <p>如果客户端支持 <code>mcpServers</code>，可直接使用下方的「复制配置」。已有其他服务时，只合并 <code>oniStudio</code> 条目，不要覆盖原有配置。无需再填写上面的表单。</p>
        </details>
        <h4>2. 保存并验证连接</h4>
        <p>保存并重新连接，确认 oniStudio 下可以看到 create_animation_project。也可以新建会话，发送这条指令。</p>
        <div className="mcp-prompt"><span>{testPrompt}</span>
          <button aria-label="复制测试指令" onClick={() => copy('测试指令', testPrompt)}><Copy/></button>
        </div>
        <h4>3. 让客户端执行任务</h4>
        <p>把 PNG 放入工作空间的 Input，客户端就可以在后台创建动画、设置关键帧、预览和导出。断开连接前请保存草稿。MCP 保存的副本位于 Output/SCML。</p>
        <details>
          <summary>在高级模式中实时制作动画</summary>
          <p>先保存手动修改，再在「文件」菜单开启「允许 MCP 实时编辑」。已有工程请让客户端调用 open_animation_project，传入 live=true。空白窗口请调用 create_animation_project，传入工程名和 live=true。编辑完成后可在 Studio 中保存。</p>
        </details>
        <p>客户端可搜索工作空间里的 PNG 和工程，也能在游戏关闭时用中文查询本地动作、部件和轨迹。通过资源桥预览或导出游戏资源时，需要启动《缺氧》并启用资源桥 Mod。</p>
        <details>
          <summary>示例：用自己的角色素材制作动作</summary>
          <p>请先查找 Input 中的身体和手臂 PNG，缺少时告诉我。将手臂绑定到身体，以肩部为轴心，用批量关键帧制作挥手动作，检查循环并生成 6 帧预览图。</p>
        </details>
        {example && <details>
          <summary>示例：把 KAnim 转为 SCML</summary>
          <p>从设置页打开工作空间，把三件套放入 Input。复制后将 hero 替换为实际资源名。</p>
          <div className="mcp-prompt"><span>{example}</span>
            <button aria-label="复制转换示例" onClick={() => copy('转换示例', example)}><Copy/></button>
          </div>
        </details>}
      </div>
      <div className="mcp-help-actions">
        <span role="status">{message}</span>
        <button className="browse-path" disabled={!mcp} onClick={() => { report(''); copyConfig() }}><Copy/>复制配置</button>
        <button className="accent" onClick={() => dialog.current?.close()}>完成</button>
      </div>
    </dialog>
  </>
}
