import { GIFEncoder, applyPalette, quantize } from 'gifenc'
import { bounds, drawFrame, type Bank } from './animation'

export type GifRequest = {
  bank: Bank; texture: ImageBitmap; hidden: Set<string>; fps: number; loop: boolean
  size?: {width: number; height: number}
}

self.onmessage = ({data}: MessageEvent<GifRequest>) => {
  const {bank, texture, hidden, fps, loop} = data
  const box = bounds(bank, hidden)
  if (!(box.width > 0 && box.height > 0)) throw new Error('没有可导出的图层。')
  const {size} = data
  const scale = size ? Math.min(size.width / box.width, size.height / box.height)
    : Math.min(1, 2048 / Math.max(box.width, box.height))
  const width = size?.width ?? Math.ceil(box.width * scale)
  const height = size?.height ?? Math.ceil(box.height * scale)
  const ctx = new OffscreenCanvas(width, height).getContext('2d', {willReadFrequently:true})!
  const gif = GIFEncoder()
  // GIF stores centiseconds. Round cumulative time to avoid drift at fractional frame rates.
  const ticks = Math.max(1, 100 / fps)
  let progress = 0
  for (const [i, frame] of bank.frames.entries()) {
    ctx.resetTransform()
    ctx.clearRect(0, 0, width, height)
    ctx.translate(width / 2, height / 2)
    ctx.scale(scale, scale)
    ctx.translate(-box.centerX, -box.centerY)
    drawFrame(ctx, frame, texture, hidden)
    const rgba = ctx.getImageData(0, 0, width, height).data
    const palette = quantize(rgba, 255)
    const pixels = applyPalette(rgba, palette)
    // Reserve index zero for transparency, even when the artwork contains opaque black.
    palette.unshift([0, 0, 0])
    for (let p = 0; p < pixels.length; p++) pixels[p] = rgba[p*4+3] < 128 ? 0 : pixels[p] + 1
    const delay = 10 * (Math.round((i+1) * ticks) - Math.round(i * ticks))
    gif.writeFrame(pixels, width, height, {palette, delay, transparent:true, dispose:2, repeat:loop ? 0 : -1})
    const percent = Math.floor((i+1) * 100 / bank.frames.length)
    if (percent !== progress) self.postMessage(progress = percent)
  }
  texture.close()
  gif.finish()
  self.postMessage(new Blob([gif.bytesView()], {type:'image/gif'}))
}
