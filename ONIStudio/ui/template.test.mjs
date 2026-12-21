import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {parseYaml} from './src/yaml.ts'
import {buildTemplate,simHash} from './src/template.ts'
import {buildTemplateWorld,templateColors} from './src/templateWorld.ts'
import {foundationCells} from './src/terrainFoundations.ts'

// The checked-in palette is the same table the map editor renders with.
const palette = JSON.parse(readFileSync(new URL('./src/oniPalette.json',import.meta.url),'utf8'))
  .map(([name,color,id,phase])=>({name:String(name),color:String(color),id:Number(id),phase:String(phase)}))

const sample = `name: chunk
info:
  size:
    X: 3
    Y: 2
  min:
    X: -1
    Y: -1
  area: 4
cells:
- element: SandStone
  mass: 1000
  temperature: 300
  location_x: -1
  location_y: -1
- element: Oxygen
  mass: 1.5
  temperature: 290.15
- element: Vacuum
  location_x: 1
  location_y: 0
buildings:
- id: MetalTile
  location_x: 0
  location_y: 0
  element: Copper
  temperature: 290
  type: Other
otherEntities:
- id: PropFacilityHangingLight
  location_x: 1
  location_y: 0
  element: Unobtanium
  units: 1
pickupables: []
elementalOres:
- id: Unobtanium
  location_x: -1
  location_y: 0
  element: Unobtanium
  units: 20000
`

test('template cells follow info.min and default missing locations to zero',()=>{
  const template = buildTemplate(sample,palette)
  assert.equal(template.name,'chunk')
  assert.deepEqual([template.width,template.height,template.originX,template.originY],[3,2,-1,-1])
  // Cells are stored bottom-up: row 0 is y = info.min.Y, the last row is the top.
  assert.equal(template.cells.length,6)
  assert.equal(template.cells[0],template.materials.find(row=>row.tag==='SandStone').index)
  assert.equal(template.cells[1*3+1],template.materials.find(row=>row.tag==='Oxygen').index)
  assert.equal(template.cells[1*3+2],template.materials.find(row=>row.tag==='Vacuum').index)
  assert.equal(template.cells[1*3+0],-1)
  assert.ok(Math.abs(template.temperatures[1*3+1]-290.15)<.001)
})

test('SimHash matches the save element ids so the palette names apply',()=>{
  assert.equal(simHash('sandstone'),493438017)
  assert.equal(simHash('oxygen'),-1528777920)
  const template = buildTemplate(sample,palette)
  const sandstone = template.materials.find(row=>row.tag==='SandStone')
  assert.equal(sandstone.id,493438017)
  assert.equal(sandstone.name,'砂岩')
  assert.equal(sandstone.count,1)
  assert.equal(sandstone.mass,1000)
})

test('buildings, props and ores stay separate from terrain',()=>{
  const template = buildTemplate(sample,palette)
  assert.deepEqual(template.buildings.map(item=>[item.id,item.x,item.y,item.group]),[['MetalTile',0,0,'建筑']])
  assert.deepEqual(template.entities.map(item=>[item.id,item.group]),[
    ['PropFacilityHangingLight','实体'],['Unobtanium','矿物']
  ])
  assert.equal(template.buildings.length+template.entities.length,3)
})

test('missing info.min falls back to the cell bounds',()=>{
  const template = buildTemplate(`info:
  size:
    X: 2
    Y: 2
cells:
- element: Oxygen
  location_x: -1
- element: Oxygen
  location_y: 1
`,palette)
  assert.deepEqual([template.originX,template.originY,template.width,template.height],[-1,0,3,2])
})

test('unknown element tags keep their name and a fallback colour',()=>{
  const template = buildTemplate(`cells:
- element: UnregisteredTestOre
  location_x: 4
  location_y: 2
`,palette)
  assert.deepEqual([template.originX,template.originY,template.width,template.height],[4,2,1,1])
  assert.equal(template.materials[0].tag,'UnregisteredTestOre')
  assert.equal(template.materials[0].name,'UnregisteredTestOre')
  assert.equal(template.materials[0].id,undefined)
  assert.equal(template.materials[0].color,'#745778')
})

test('palette category placeholders fall back to the element tag',()=>{
  const id = simHash('moltensalt')
  const template = buildTemplate('cells:\n- element: MoltenSalt\n',[{id,name:'Molten',color:'#e0390e',phase:'liquid'}])
  assert.equal(template.materials[0].name,'MoltenSalt')
  assert.equal(template.materials[0].id,id)
})

test('files without a cell list are rejected with a readable message',()=>{
  assert.throws(()=>buildTemplate('worlds:\n- name: forest\n',palette),/cells/)
  assert.throws(()=>buildTemplate('',palette),/空/)
})

test('reader handles comments, quotes, flow collections and nested lists',()=>{
  const value = parseYaml(`# leading comment
name: "Slush Salt Water" # trailing comment
tags:
  - Algae
  - {kind: solid, weight: 2}
rottable: {}
empty: []
nested:
  deep:
    value: 1.5e3
`)
  assert.deepEqual(value,{
    name:'Slush Salt Water',
    tags:['Algae',{kind:'solid',weight:2}],
    rottable:{}, empty:[], nested:{deep:{value:1500}}
  })
})

test('mismatched indentation fails instead of guessing',()=>{
  assert.throws(()=>parseYaml('a:\n  b: 1\n c: 2\n'),/缩进/)
})

test('world adapter flips template rows into the renderer grid',()=>{
  const template = buildTemplate(sample,palette)
  const world = buildTemplateWorld(template,palette)
  const index = hash => palette.findIndex(row=>row.id===hash)
  // Template rows count up from info.min.Y; the renderer samples from the top.
  assert.deepEqual([...world.map.cells.slice(0,3)],[index(758759285),index(-1528777920),index(758759285)])
  assert.deepEqual([...world.map.cells.slice(3,6)],[index(493438017),index(758759285),index(758759285)])
  const cell = world.source.inspect(1)
  assert.equal(cell.id,-1528777920)
  assert.ok(Math.abs(cell.temperature-290.15)<.001)
  assert.ok(Math.abs(cell.mass-1.5)<.001)
  assert.deepEqual(templateColors(palette).at(-1),['未知元素','#745778'])
})

test('world adapter keeps objects in renderer rows',()=>{
  const world = buildTemplateWorld(buildTemplate(sample,palette),palette)
  const placed = world.source.readWorld().objects
  // The MetalTile sits at (0,0); min is (-1,-1) and the grid is two rows high.
  // Sprites pivot on the bottom-centre of the footprint, not the cell corner.
  assert.deepEqual(placed.map(item=>[item.tag,item.x,Math.floor(item.row)]),[['metaltile',1.5,0],['propfacilityhanginglight',2.5,0],['unobtanium',0.5,0]])
  assert.ok(placed.every(item=>Math.abs(item.row-1)<.001))
})

test('templates carry utility connection masks into the renderer',()=>{
  const template=buildTemplate(`cells: []
buildings:
- id: Wire
  location_x: 0
  location_y: 0
  connections: 9
`,palette)
  assert.equal(template.buildings[0].connections,9)
  const world=buildTemplateWorld(template,palette)
  assert.equal(world.source.readWorld().objects[0].connections,9)
})

test('POI tiles mask rock in their own row including the bottom edge',()=>{
  const template = buildTemplate(sample,palette)
  template.buildings.push({id:'TilePOI',x:-1,y:-1})
  const world = buildTemplateWorld(template,palette)
  assert.deepEqual([...foundationCells(world.source.readWorld().objects,3,2)],[0,1,0,1,0,0])
  assert.equal(world.source.inspect(3).id,493438017)
})

test('map palette resolves uranium ore and keeps localized element names by sim hash',()=>{
  const byId=new Map(palette.map(row=>[row.id,row]))
  assert.deepEqual(byId.get(134298891),{name:'铀矿',color:'#91dd5b',id:134298891,phase:'solid'})
  assert.equal(byId.get(-87974045).name,'乙醇')
  assert.equal(byId.get(-756961258).name,'气态乙醇')
  assert.equal(byId.get(1618409177).name,'粘蛋白')
})
