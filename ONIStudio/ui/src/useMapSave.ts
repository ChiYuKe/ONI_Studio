import {useState, useLayoutEffect, useRef} from 'react'
import { writeSaveCopy, type openSave } from './oniSave'
import type { MapSnapshot } from './mapHistory'

export type SaveSource = Awaited<ReturnType<typeof openSave>> & {name:string; handle?:FileSystemFileHandle}
type SaveOptions = {
  source:SaveSource
  snapshot:MapSnapshot
  defaults:(index:number)=>number[]
  validate:()=>string | undefined
  report:(message:string)=>void
}

async function pickOriginal() {
  const picker = (window as Window & {showOpenFilePicker?:(options:object)=>Promise<FileSystemFileHandle[]>}).showOpenFilePicker
  if (!picker) throw Error('当前环境不支持覆盖，请保存副本')
  const [handle] = await picker.call(window,{types:[{description:'缺氧存档',accept:{'application/octet-stream':['.sav']}}]})
  return handle
}

async function authorizeOverwrite(handle:FileSystemFileHandle,name:string) {
  if (handle.name!==name) throw Error('请选择打开时的原文件 '+name)
  const writable = handle as FileSystemFileHandle & {requestPermission?:(opts:object)=>Promise<PermissionState>}
  if (writable.requestPermission && await writable.requestPermission({mode:'readwrite'})!=='granted')
    throw Error('未获得写入权限')
}

function encodeMap(source:SaveSource,{map,cycle,entities,geysers,climate}:MapSnapshot,defaults:SaveOptions['defaults']) {
  return source.encode(map.cells,defaults,map.parameters,{cycle,entities,geysers,climate,buildings:map.buildings})
}

export function useMapSave({source,snapshot,defaults,validate,report}:SaveOptions) {
  const [exporting,setExporting] = useState(false)
  const [saved,setSaved] = useState(snapshot)
  const dirty = saved!==snapshot
  const writing = useRef(false)
  const original = useRef(source.handle)
  const latest = useRef(snapshot)
  useLayoutEffect(()=>{ latest.current = snapshot },[snapshot])

  async function write(overwrite:boolean) {
    if (writing.current) return
    const problem = validate()
    if (problem) return report(problem)
    // Both paths encode the snapshot from the click, even if a picker takes time.
    const encode = () => encodeMap(source,snapshot,defaults)
    writing.current = true
    setExporting(true)
    try {
      let message:string
      if (overwrite) {
        const handle = original.current ?? await pickOriginal()
        await authorizeOverwrite(handle,source.name)
        report('正在覆盖并校验存档…')
        await source.overwrite(handle,await encode())
        original.current = handle
        message = '已覆盖并校验 '+handle.name
      } else {
        const picker = (window as Window & {showDirectoryPicker?:(opts:object)=>Promise<FileSystemDirectoryHandle>}).showDirectoryPicker
        if (!picker) throw Error('当前环境不支持选择保存目录')
        const directory = await picker.call(window,{mode:'readwrite',id:'oni-save'})
        report('正在保存并校验副本…')
        const name = await writeSaveCopy(directory,source.name,await encode())
        message = '已校验，请在游戏中加载 '+directory.name+'/'+name
      }
      setSaved(snapshot)
      report(message+(snapshot!==latest.current?'（后续修改尚未保存）':''))
    } catch(error) {
      report((error as Error).name==='AbortError'?'保存已取消，未确认写入':'导出失败 · '+(error as Error).message)
    } finally {
      writing.current = false
      setExporting(false)
    }
  }

  return {dirty,added:snapshot.map.buildings?.length ?? 0,exporting,name:source.name,needsFile:!original.current,write}
}
