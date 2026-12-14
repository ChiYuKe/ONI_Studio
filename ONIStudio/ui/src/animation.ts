type Box = [number, number, number, number]
type Sprite = {
  layer: string
  asset?: string
  source: Box
  rect: Box
  transform: [number, number, number, number, number, number]
  pivot?: [number,number]
  alpha: number
}
export type Bank = { name: string; fps: number; frames: Sprite[][] }
export type Asset = { name: string; texture: string; banks: Bank[]; dupeLayers?: string[]; dupeBody?: string; sourceSize?: [number,number] }

export function drawFrame(context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  frame: Sprite[], texture: CanvasImageSource, hidden: Set<string>, highlightedLayer?: string) {
  const highlight = highlightedLayer !== undefined && !hidden.has(highlightedLayer)
  for (let i = frame.length - 1; i >= 0; i--) {
    const sprite = frame[i]
    if (hidden.has(sprite.layer)) continue
    context.save()
    context.transform(...sprite.transform)
    context.globalAlpha = highlight && sprite.layer !== highlightedLayer ? sprite.alpha * 0.15 : sprite.alpha
    context.drawImage(texture, ...sprite.source, ...sprite.rect)
    context.restore()
  }
}

export function layerBounds(frame: Sprite[], layer: string) {
  const parts = frame.filter(sprite => sprite.layer === layer && sprite.alpha > 0 && sprite.rect[2] && sprite.rect[3])
  return parts.length ? bounds({frames: [parts]}) : undefined
}

export function bounds(bank: Pick<Bank, 'frames'>, hidden?: Set<string>) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const frame of bank.frames) for (const sprite of frame) {
    if (hidden?.has(sprite.layer)) continue
    const matrix = new DOMMatrix(sprite.transform)
    const [startX, startY, width, height] = sprite.rect
    for (const horizontal of [startX, startX + width]) for (const vertical of [startY, startY + height]) {
      const point = matrix.transformPoint({x: horizontal, y: vertical})
      left = Math.min(left, point.x)
      top = Math.min(top, point.y)
      right = Math.max(right, point.x)
      bottom = Math.max(bottom, point.y)
    }
  }
  return { width: right - left, height: bottom - top, centerX: (left + right)/2, centerY: (top + bottom)/2 }
}
