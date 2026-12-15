import { useId, useLayoutEffect, useRef, useState } from 'react'
import { FileCode2, FolderOpen, Layers, UserRound, Files, Combine, Download, X } from 'lucide-react'
import './scmlExport.css'

export type ScmlExportPrompt = {id:string; name:string}

const modes = [
  {value:1, title:'只导出复制人', description:'仅复制人动画与素材，生成 1 个独立工程', icon:UserRound, summary:'生成 1 个复制人工程 · _duplicant'},
  {value:0, title:'只导出目标动画', description:'仅目标资源的动画与素材，生成 1 个独立工程', icon:FileCode2, summary:'生成 1 个目标动画工程'},
  {value:2, title:'分别导出两个工程', description:'目标动画和复制人各自保存为独立 SCML 工程', icon:Files, summary:'生成 2 个独立工程 · 目标动画 + 复制人'},
  {value:3, title:'合并导出一个工程', description:'同一时间轴内保留双方图层与前后遮挡关系', icon:Combine, summary:'生成 1 个合并工程 · _combined'}
]

export function ScmlExportDialog({prompt, choose}:{prompt:ScmlExportPrompt; choose:(choice:number)=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState(2)
  const title = useId()
  const description = useId()
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.querySelector<HTMLInputElement>('input:checked')?.focus()
    return () => element.close()
  }, [])
  return <dialog ref={dialog} className="scml-export-dialog" aria-labelledby={title} aria-describedby={description}
    onCancel={event => {event.preventDefault(); choose(-1)}}
    onKeyDown={event => event.stopPropagation()}>
    <form onSubmit={event => {event.preventDefault(); choose(mode)}}>
    <div className="scml-export-heading">
      <FileCode2/><h2 id={title}>导出到 SCML 工程</h2>
      <button type="button" aria-label="取消导出" onClick={() => choose(-1)}><X/></button>
    </div>
    <div className="scml-export-body">
      <div className="scml-export-resource"><Layers/><span data-tip={prompt.name}>{prompt.name}</span><span>联合动画</span></div>
      <h3>选择导出内容与工程组织方式</h3>
      <p id={description}>包含当前资源的全部动画及所选内容的配套 PNG。每个工程都可独立打开编辑。</p>
      <fieldset className="scml-export-modes">
        <legend>导出方式</legend>
        {modes.map(({value,title,description,icon:Icon}) => <label key={value} data-selected={mode===value}>
          <input type="radio" name="scml-export-mode" value={value} checked={mode===value} onChange={() => setMode(value)}/>
          <Icon/><span><strong>{title}</strong><span>{description}</span></span>
        </label>)}
      </fieldset>
      <p className="scml-export-summary" aria-live="polite">{modes.find(item => item.value===mode)!.summary}</p>
      <div className="scml-export-destination"><FolderOpen/><span>Workspace / Output / SCML</span><span>重名自动编号</span></div>
    </div>
    <div className="scml-export-actions">
      <button type="button" onClick={() => choose(-1)}>取消</button>
      <button type="submit" className="accent" data-primary><Download/>导出</button>
    </div>
    </form>
  </dialog>
}
