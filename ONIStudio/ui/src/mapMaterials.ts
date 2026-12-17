import type { openSave } from './oniSave'
import type { Terrain } from './terrain'
import palette from './oniPalette.json'

type Save = Awaited<ReturnType<typeof openSave>>

// Generated from ONI Save Lab's element and substance tables.
export const ids = palette.map(row=>Number(row[2]))
export const paletteRows = palette.map(([name,color,id,phase])=>({name:String(name),color:String(color),id:Number(id),phase:String(phase)}))
export const saveMaterials = [...palette.map(row=>[String(row[0]),String(row[1])]),['未知元素','#745778']]

export function defaults(i:number) {
  if (!i) return [0,0]
  const k = ids[i]===-1075911705 ? 1973.15 : saveMaterials[i][0].includes('冰') ? 253.15 : 293.15
  return [k,palette[i][3]==='gas'?1:1000]
}

export const phases:Record<string,string> = {solid:'固体',liquid:'液体',gas:'气体',vacuum:'真空',unknown:'未识别'}
const number = new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2})
export const fmt = (n:number)=>Number.isFinite(n)?number.format(n):'—'

export function values(save:Save,map:Terrain,i:number,cell:ReturnType<Save['inspect']>) {
  const [t,m] = map.cells[i]===save.map.cells[i] ? [cell.temperature,cell.mass] : defaults(map.cells[i])
  const temp = map.parameters?.temperature?.[i] ?? NaN
  const mass = map.parameters?.mass?.[i] ?? NaN
  return [Number.isNaN(temp)?t:temp,Number.isNaN(mass)?m:mass]
}
