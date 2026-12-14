declare module 'gifenc' {
  export function quantize(data: Uint8ClampedArray, count: number): number[][]
  export function applyPalette(data: Uint8ClampedArray, palette: number[][]): Uint8Array
  export function GIFEncoder(): {
    writeFrame(pixels: Uint8Array, width: number, height: number, options: {
      palette: number[][]; delay: number; transparent: boolean; repeat: number; dispose: number
    }): void
    finish(): void
    bytesView(): Uint8Array<ArrayBuffer>
  }
}
