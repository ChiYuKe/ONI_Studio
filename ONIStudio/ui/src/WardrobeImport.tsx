import { useLayoutEffect, useRef, useState } from 'react'
import { Upload, X } from 'lucide-react'
import { native } from './Shell'
import { groups, type Group } from './suitLooks'
import type { Part, Piece } from './Wardrobe'

// Retain imported textures across wardrobe visits for the lifetime of the Studio page.
export const imported = new Map<string,Piece>()

function readBuild(files:File[]):Promise<Part> {
  return new Promise((resolve,reject) => {
    const id = crypto.randomUUID()
    function finish() {
      window.clearTimeout(timeout)
      native?.removeEventListener('message',receive)
    }
    function receive(event:Event) {
      const result = (event as MessageEvent).data.workspace?.wardrobe
      if (result?.id !== id) return
      finish()
      if (result.error) reject(new Error(result.error))
      else resolve(result.part)
    }
    const timeout = window.setTimeout(() => {
      finish()
      reject(new Error('读取超时，请重新打开最新版 Studio。'))
    },30000)
    native?.addEventListener('message',receive)
    try {
      if (!native) throw new Error('请使用桌面版导入 Build。')
      native.postMessageWithAdditionalObjects({Action:'importWardrobe',Field:id},files)
    } catch (e) { finish(); reject(e) }
  })
}

export function WardrobeImport({group,initial,templates,apply,close}:{
  group:Group; initial:number; templates:Piece[]; apply:(index:number,piece:Piece)=>void; close:()=>void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [index,select] = useState(initial)
  const [busy,loading] = useState(false)
  const [error,fail] = useState('')
  const template = templates[index]
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  },[])

  async function load(files:File[]) {
    if (!files.length || busy) return
    loading(true)
    fail('')
    const pngOnly = files.length === 1 && /\.png$/i.test(files[0].name)
    let url = ''
    try {
      const image = new Image()
      let piece:Piece
      if (pngOnly) {
        url = URL.createObjectURL(files[0])
        image.src = url
        await image.decode()
        if (image.naturalWidth !== template.image.naturalWidth || image.naturalHeight !== template.image.naturalHeight)
          throw new Error('尺寸与当前部件不一致，请选择配套的 Build 和 PNG。')
        piece = {...template,name:files[0].name.slice(0,-4),image}
      } else {
        const part = await readBuild(files)
        // Helmets and suits share the neck attachment. It cannot identify a slot by itself.
        if (!part.frames[0].some((sprite,i) => sprite && template.frames[0][i] && template.frames[0][i]?.layer !== 'neck'))
          throw new Error('图层与所选部位不匹配，请检查部位和 Build。')
        image.src = part.texture
        await image.decode()
        piece = {name:part.name,frames:part.frames,fps:part.fps,image}
      }
      if (dialog.current?.open) apply(index,piece)
    } catch (e) {
      fail(e instanceof DOMException ? '无法读取贴图，请检查 PNG 文件。' : String(e instanceof Error ? e.message : e))
    } finally {
      if (url) URL.revokeObjectURL(url)
      loading(false)
    }
  }

  return <dialog className="wardrobe-import" aria-label="导入部件" ref={dialog}
    onCancel={event => {event.stopPropagation(); close()}}>
    <div className="outfit-heading"><Upload/>导入部件 · {group}<button aria-label="取消导入" onClick={close}><X/></button></div>
    <div className="import-body">
      <div className="outfit-tabs">{groups[group].tabs.slice(1).map((label,i) =>
        <button key={label} disabled={busy} aria-pressed={index===i} onClick={() => {select(i); fail('')}}>{label}</button>)}</div>
      <input hidden ref={input} type="file" multiple accept=".bytes,.txt,.png" onChange={e => {
        void load(Array.from(e.target.files ?? []))
        e.target.value = ''
      }}/>
      <button className="import-zone" disabled={busy} onClick={() => input.current?.click()}
        onDragOver={e => e.preventDefault()} onDrop={e => {if (e.defaultPrevented) return; e.preventDefault(); void load(Array.from(e.dataTransfer.files))}}>
        <Upload/>{busy ? '正在导入…' : '选择或拖入 Build 和 PNG'}
        <small>支持 _build.bytes 或 _build.txt，可自动查找同目录同名贴图</small>
      </button>
      <div>仅导入 PNG 时，沿用当前部件的切图布局</div>
      <small>{template.name} · {template.image.naturalWidth} × {template.image.naturalHeight} px</small>
      <small>导入后立即试穿，关闭软件后清除。不会修改游戏文件。</small>
      {error && <div role="alert">{error}</div>}
    </div>
  </dialog>
}
