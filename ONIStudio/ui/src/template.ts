import {parseYaml,type YamlValue} from './yaml.ts'

// Oxygen Not Included stores copied buildings, POIs and story traits as
// "template" YAML: info.size/info.min plus a sparse cell list and object lists.
// The save's element table is keyed by SimHash, so the element tag is hashed the
// same way the game does before it can be matched with the palette.
export type PaletteRow = {id:number, name:string, color:string, phase:string}
export type TemplateMaterial = {
  index:number; id?:number; name:string; tag:string; color:string; phase:string
  count:number; mass:number; minTemperature:number; maxTemperature:number
}
export type TemplateEntity = {
  id:string; x:number; y:number; group:'建筑'|'实体'|'物品'|'矿物'
  element?:string; temperature?:number; units?:number; type?:string; connections?:number
}
export type Template = {
  name:string
  width:number; height:number; originX:number; originY:number
  cells:Int32Array; masses:Float32Array; temperatures:Float32Array
  materials:TemplateMaterial[]
  buildings:TemplateEntity[]
  entities:TemplateEntity[]
}

const unknownColor = '#745778'
// ONI Save Lab's generated table leaves DLC elements with a category name
// ("Liquid", "Molten"); the YAML tag is more useful than repeating the phase.
const categories = /^(Liquid|Molten|Solid|Gas|Vacuum|Creature)$/

export function simHash(name:string) {
  let hash = 0
  for (let i=0;i<name.length;i++) hash = (name.charCodeAt(i) + (hash<<6) + (hash<<16) - hash) | 0
  return hash
}

export function buildTemplate(source:string, palette:PaletteRow[] = []):Template {
  const root = parseYaml(source)
  const data = record(root)
  if (!data) throw Error('模板文件为空，或顶层不是键值结构')
  const cells = data.cells
  if (!Array.isArray(cells)) throw Error('不是缺氧模板 YAML：找不到 cells 列表')
  const info = record(data.info)
  const size = record(info?.size)
  const min = record(info?.min)
  const startX = Math.round(number(min?.X) ?? 0)
  const startY = Math.round(number(min?.Y) ?? 0)
  const sizeX = number(size?.X)
  const sizeY = number(size?.Y)

  const entries:RawCell[] = []
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity
  for (const value of cells) {
    const cell = record(value)
    const element = text(cell?.element)
    if (!cell || !element) continue
    const x = Math.round(number(cell.location_x) ?? 0)
    const y = Math.round(number(cell.location_y) ?? 0)
    entries.push({x,y,element,mass:number(cell.mass) ?? NaN,temperature:number(cell.temperature) ?? NaN})
    left = Math.min(left,x); right = Math.max(right,x)
    bottom = Math.min(bottom,y); top = Math.max(top,y)
  }
  const originX = info ? Math.min(Number.isFinite(left)?left:startX,startX) : Number.isFinite(left)?left:startX
  const originY = info ? Math.min(Number.isFinite(bottom)?bottom:startY,startY) : Number.isFinite(bottom)?bottom:startY
  const lastX = info ? Math.max(Number.isFinite(right)?right:startX,startX+Math.round(sizeX??1)-1) : Number.isFinite(right)?right:originX
  const lastY = info ? Math.max(Number.isFinite(top)?top:startY,startY+Math.round(sizeY??1)-1) : Number.isFinite(top)?top:originY
  const width = lastX-originX+1, height = lastY-originY+1
  if (!(width>0 && height>0)) throw Error('模板尺寸无效')
  if (width*height>8_000_000) throw Error(`模板尺寸过大：${width} × ${height}`)

  const paletteById = new Map<number,PaletteRow>()
  for (const row of palette) paletteById.set(row.id,row)
  const materials:TemplateMaterial[] = []
  const byTag = new Map<string,TemplateMaterial>()
  function material(tag:string) {
    let row = byTag.get(tag)
    if (row) return row
    const known = paletteById.get(simHash(tag.toLowerCase()))
    const label = known && !categories.test(known.name) ? known.name : tag
    row = {index:materials.length,id:known?.id,name:label,tag,
      color:known?.color ?? unknownColor,phase:known?.phase ?? 'unknown',
      count:0,mass:0,minTemperature:Infinity,maxTemperature:-Infinity}
    materials.push(row)
    byTag.set(tag,row)
    return row
  }

  const grid = new Int32Array(width*height).fill(-1)
  const masses = new Float32Array(width*height).fill(NaN)
  const temperatures = new Float32Array(width*height).fill(NaN)
  for (const entry of entries) {
    const index = (entry.y-originY)*width + (entry.x-originX)
    if (index<0 || index>=grid.length) continue
    const row = material(entry.element)
    grid[index] = row.index
    masses[index] = entry.mass
    temperatures[index] = entry.temperature
    row.count++
    if (Number.isFinite(entry.mass)) row.mass += entry.mass
    if (Number.isFinite(entry.temperature)) {
      row.minTemperature = Math.min(row.minTemperature,entry.temperature)
      row.maxTemperature = Math.max(row.maxTemperature,entry.temperature)
    }
  }
  for (const row of materials) {
    if (row.minTemperature===Infinity) row.minTemperature = NaN
    if (row.maxTemperature===-Infinity) row.maxTemperature = NaN
  }

  const buildings = readItems(data.buildings,'建筑')
  const entities = [...readItems(data.otherEntities,'实体'),...readItems(data.pickupables,'物品'),...readItems(data.elementalOres,'矿物')]
  const name = text(data.name) ?? ''
  return {name,width,height,originX,originY,cells:grid,masses,temperatures,materials,buildings,entities}
}

type RawCell = {x:number, y:number, element:string, mass:number, temperature:number}

function readItems(value:YamlValue|undefined, group:TemplateEntity['group']):TemplateEntity[] {
  if (!Array.isArray(value)) return []
  const items:TemplateEntity[] = []
  for (const entry of value) {
    const data = record(entry)
    const id = text(data?.id)
    if (!data || !id) continue
    items.push({id,x:number(data.location_x) ?? 0,y:number(data.location_y) ?? 0,group,
      element:text(data.element),temperature:number(data.temperature),units:number(data.units),type:text(data.type),
      connections:number(data.connections)})
  }
  return items
}

function record(value:YamlValue|undefined):{[key:string]:YamlValue}|undefined {
  return value && typeof value==='object' && !Array.isArray(value) ? value : undefined
}

function number(value:YamlValue|undefined) {
  return typeof value==='number' && Number.isFinite(value) ? value : undefined
}

function text(value:YamlValue|undefined) {
  return typeof value==='string' && value ? value : undefined
}
