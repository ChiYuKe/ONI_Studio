import { useCallback, useContext, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { PreviewMenu } from './Shell'
import type { GifClip } from './GifExportDialog'
import { drawFrame, type Bank } from './animation'

export function save(blob: Blob, name: string, folder?: string) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.href = folder ? `${url}#gif-folder=${encodeURIComponent(folder)}` : url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export function usePreviewExport({name, bank, texture, stage, hidden, enabled, canBrowse, report, clear, scml}: {
  hidden: Set<string>
  name?: string; bank?: Bank; texture?: HTMLImageElement; canBrowse: boolean
  stage: RefObject<HTMLDivElement | null>; enabled: boolean; report: (message: string) => void
  clear?: () => void
  scml?: () => void
}) {
  const menu = useContext(PreviewMenu)
  const worker = useRef<Worker | null>(null)
  const [choosing, choose] = useState(false)
  const [progress, update] = useState<number | null>(null)
  const running = progress !== null
  const prefix = `${name}_${bank?.name}`
  const cancel = useCallback(() => {
    worker.current?.terminate()
    worker.current = null
    update(null)
  }, [])
  useLayoutEffect(() => () => {
    worker.current?.terminate()
    worker.current = null
  }, [])

  const png = useCallback(() => {
    const preview = stage.current?.querySelector('canvas')
    const frame = bank?.frames[Number(preview?.dataset.frame) - 1]
    if (!preview || !frame || !texture) return report('没有可导出的画面。')
    // Keep the viewport transform but omit the temporary layer highlight.
    const image = document.createElement('canvas')
    image.width = preview.width
    image.height = preview.height
    const context = image.getContext('2d')!
    context.setTransform(preview.getContext('2d')!.getTransform())
    drawFrame(context, frame, texture, hidden)
    const filename = `${prefix}_${preview.dataset.frame}.png`
    image.toBlob(blob => blob ? save(blob, filename) : report('图片编码失败。'))
  }, [stage, prefix, report, bank, texture, hidden])

  const start = useCallback((clips: GifClip[], folder?: string) => {
    if (!texture || !clips.length || worker.current) return
    report('')
    update(0)
    let index = 0
    const fail = () => {
      cancel()
      report(`GIF 导出中断：${clips[index].bank.name} 编码失败。`)
    }
    try {
      const job = new Worker(new URL('./gif.worker.ts', import.meta.url), {type:'module'})
      worker.current = job
      const next = async () => {
        try {
          const bitmap = await createImageBitmap(texture)
          if (worker.current !== job) return bitmap.close()
          job.postMessage({...clips[index], texture:bitmap}, [bitmap])
        } catch { if (worker.current === job) fail() }
      }
      job.onerror = () => { if (worker.current === job) fail() }
      job.onmessage = ({data}: MessageEvent<number | Blob>) => {
        if (worker.current !== job) return
        if (typeof data === 'number') return update(Math.floor((index * 100 + data) / clips.length))
        save(data, `${name}_${clips[index].bank.name}.gif`, folder)
        if (++index === clips.length) cancel()
        else next()
      }
      next()
    } catch { fail() }
  }, [texture, name, report, cancel])
  const close = useCallback(() => choose(false), [])

  useLayoutEffect(() => {
    menu([
      {text:'导出动画 GIF…', action:canBrowse && !running ? () => choose(true) : undefined},
      {text:'导出当前帧 PNG', action:enabled ? png : undefined},
      ...(scml ? [{text:'导出到 SCML 工程…', action:canBrowse && !running ? scml : undefined}] : []),
      ...(clear ? [null, {text:'清空画布', action:canBrowse && !running ? clear : undefined}] : [])
    ])
  }, [menu, enabled, canBrowse, running, png, clear, scml])
  return {png, progress, cancel, choosing, close, start}
}
