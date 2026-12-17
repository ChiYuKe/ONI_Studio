import {simHash,type PaletteRow,type Template} from './template.ts'
import type {Placement} from './scenery'
import type {Terrain} from './terrain'
import type {openSave} from './oniSave'

// The terrain window renders saves through createScene(); templates carry the
// same information once the sparse cells and object lists are shifted into the
// save's top-down grid. The adapter below keeps the YAML model untouched and
// exposes only what createScene() actually reads.
export type TemplateWorld = {
  source: Awaited<ReturnType<typeof openSave>>
  map: Terrain
  defaults: (index:number)=>number[]
  colors: string[][]
}

export function buildTemplateWorld(template:Template,palette:PaletteRow[]):TemplateWorld {
  const ids = palette.map(row=>row.id)
  const byId = new Map(ids.map((id,index)=>[id,index]))
  const unknownId = palette.length
  const vacuum = Math.max(0,ids.indexOf(758759285))
  const defaults = defaultValues(palette)
  const {width,height,originX,originY} = template
  const total = width*height
  const cells:number[] = new Array(total)
  const savedId = new Int32Array(total)
  const masses = new Float32Array(total)
  const temperatures = new Float32Array(total)
  for (let y=0;y<height;y++) {
    for (let x=0;x<width;x++) {
      const source = y*width+x
      // Templates store rows bottom-up; the renderer samples rows from the top.
      const target = (height-1-y)*width+x
      const material = template.cells[source]
      if (material<0) {
        cells[target] = vacuum
        savedId[target] = ids[vacuum]
        masses[target] = 0
        temperatures[target] = 293.15
        continue
      }
      const row = template.materials[material]
      const hash = row.id ?? simHash(row.tag.toLowerCase())
      const index = byId.get(hash) ?? unknownId
      const fallback = defaults(index)
      cells[target] = index
      savedId[target] = hash
      masses[target] = Number.isFinite(template.masses[source]) ? template.masses[source] : fallback[1]
      temperatures[target] = Number.isFinite(template.temperatures[source]) ? template.temperatures[source] : fallback[0]
    }
  }
  const map:Terrain = {version:1,width,height,cells}
  // Templates carry no zone or backwall. Keep solid cells on the first biome so
  // their rock keeps its colour, and mark open cells unassigned so gas, liquids
  // and vacuum sit on a flat backdrop instead of borrowed biome art.
  const zones = new Uint8Array(total)
  for (let i=0;i<total;i++) zones[i] = palette[cells[i]]?.phase==='solid' ? 0 : 255
  const types = new Uint8Array(total)
  const walls = new Uint8Array(total)
  // Save sprites pivot on the bottom-centre of their footprint; templates store
  // the cell itself. Keep the pivot just inside the bottom edge so floor(row)
  // selects the occupied cell for foundation masks and tile connections.
  const objects:Placement[] = [...template.buildings,...template.entities].map(item=>({
    tag:item.id.toLowerCase(),
    x:item.x-originX+.5,
    row:height-(item.y-originY)-1e-6,
    orientation:0,connections:item.connections
  }))
  const world = {zones,types,walls,objects}
  const source = {
    map,
    inspect:(index:number)=>({id:savedId[index],temperature:temperatures[index],mass:masses[index]}),
    readWorld:()=>world
  } as unknown as Awaited<ReturnType<typeof openSave>>
  return {source,map,defaults,colors:templateColors(palette)}
}

export function templateColors(palette:PaletteRow[]) {
  return [...palette.map(row=>[row.name,row.color]),['未知元素','#745778']]
}

export function defaultValues(palette:PaletteRow[]) {
  return (index:number) => {
    const row = palette[index]
    if (!row) return [293.15,1000]
    const temperature = row.id===-1075911705 ? 1973.15 : row.name.includes('冰') ? 253.15 : 293.15
    return [temperature,row.phase==='gas'?1:1000]
  }
}
