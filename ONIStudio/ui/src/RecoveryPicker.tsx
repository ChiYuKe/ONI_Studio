import {useEffect, useRef, useState} from 'react'
import {recoveries, type Recovery} from './recoveryStore'
import './recovery.css'

export function RecoveryPicker({restore,report}:{
  restore:(row:Recovery)=>Promise<void>; report:(text:string)=>void
}) {
  const [rows,setRows] = useState<Recovery[]>([])
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    let active = true
    recoveries().then(result=>{if (active) setRows(result)}).catch(()=>{
      if (active) report('无法读取本地恢复记录，请检查浏览器存储权限')
    })
    return ()=>{ active=false }
  },[])
  if (!rows.length) return null
  const title = '恢复动画草稿'
  return <>
    <button onClick={()=>dialog.current?.showModal()}>{title}（{rows.length}）</button>
    <dialog ref={dialog} className="recovery-picker" aria-label={title}>
      <h2>{title}</h2>
      <p>恢复为独立副本，原文件保持不变。请检查后另行保存。</p>
      {rows.map(row=><button key={row.id} onClick={()=>{
        dialog.current?.close()
        void restore(row).catch(error=>report('恢复失败 · '+error.message))
      }}>
        <span>自动草稿 · {row.name}</span>
        <time>{new Date(row.time).toLocaleString()}</time>
      </button>)}
      <button onClick={()=>dialog.current?.close()}>取消</button>
    </dialog>
  </>
}
