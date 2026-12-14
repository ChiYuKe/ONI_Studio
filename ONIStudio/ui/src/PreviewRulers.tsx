import { memo } from 'react'

type Props = { width: number; height: number; x: number; y: number; pixelsPerUnit: number; rulers: boolean }

// Ten subdivisions per major tick, with screen spacing independent of zoom.
function ticks(length: number, zero: number, pixelsPerUnit: number) {
  const target = 90 / pixelsPerUnit
  const power = 10 ** Math.floor(Math.log10(target))
  const major = ([1, 2, 5, 10].find(factor => factor * power >= target) ?? 10) * power
  const step = major * pixelsPerUnit / 10
  const first = Math.ceil(-zero / step)
  const count = Math.floor((length - zero) / step) - first + 1
  return Array.from({length: count}, (_, offset) => {
    const index = first + offset
    const position = Math.floor(zero + index * step) + .5
    const label = index % 10 === 0 ? String(Number((index / 10 * major).toPrecision(8))) : ''
    return {position, label, depth: label ? 8 : index % 5 === 0 ? 5 : 3}
  })
}

export const PreviewRulers = memo(function PreviewRulers({width, height, x, y, pixelsPerUnit, rulers}: Props) {
  const inset = rulers ? 26 : 0
  const horizontal = rulers ? ticks(width, x, pixelsPerUnit) : []
  const vertical = rulers ? ticks(height, y, pixelsPerUnit) : []
  const axisX = Math.floor(x) + .5
  const axisY = Math.floor(y) + .5
  return <svg className="preview-rulers" aria-hidden="true">
    <g textAnchor="middle">
      <path className="ruler-axes" d={
        (axisX > 0 && axisX < width ? `M${axisX} 0V${height}` : '') +
        (axisY > 0 && axisY < height ? `M0 ${axisY}H${width}` : '')}/>
      {rulers && <g>
        <rect className="ruler-strip" width="100%" height={inset}/>
        <rect className="ruler-strip" width={inset} height="100%"/>
        <path className="ruler-edge" d={`M0 ${inset-.5}H${width} M${inset-.5} 0V${height}`}/>
        <text className="ruler-unit" x={inset/2} y={inset-10}>px</text>
        <path className="ruler-ticks" d={
          horizontal.filter(t => t.position > inset).map(t => `M${t.position} ${inset-1}v-${t.depth}`).join('') +
          vertical.filter(t => t.position > inset).map(t => `M${inset-1} ${t.position}h-${t.depth}`).join('')}/>
        {horizontal.map(({position, label}) => label && Math.min(position-inset, width-position) > label.length*3.5 &&
          <text key={'x'+label} x={position} y={inset-12} className={label === '0' ? 'ruler-zero' : undefined}>{label}</text>)}
        {vertical.map(({position, label}) => label && Math.min(position-inset, height-position) > label.length*3.5 &&
          <text key={'y'+label} transform={`translate(${inset-12} ${position}) rotate(-90)`}
            className={label === '0' ? 'ruler-zero' : undefined}>{label}</text>)}
      </g>}
    </g>
  </svg>
})
