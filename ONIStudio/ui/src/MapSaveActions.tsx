import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { Save, ChevronDown, TriangleAlert } from 'lucide-react'
import { usePopup } from './usePopup'

export function SaveActions({exporting,name,needsFile,write,separate=false,added}:{
  added:number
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
        {added>0 && <p>新增 {added} 栋建筑。建议先保存副本并在游戏中确认可正常加载。</p>}
        此操作会替换原文件，不会自动备份。如需保留原件，请选择“保存副本”。{needsFile && '请在下一步选择原文件。'}
      </div>
      <div className="map-overwrite-actions">
        <button onClick={()=>dialog.current?.close()}>取消</button>
        <button className="accent" disabled={exporting} onClick={()=>{dialog.current?.close();write(true)}}>确认覆盖</button>
      </div>
    </dialog>
  </>
}
