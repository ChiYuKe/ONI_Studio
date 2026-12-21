import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {foundationCells,meshDecorationTiles,plannedPlacements,tileFoundationCells,tiles} from './src/terrainFoundations.ts'
import {meshDecor} from './src/meshDecor.ts'
import {readScenery} from './src/scenery.ts'

const at=(tag,x,y,orientation=0)=>({tag,x:x+.5,row:y+.99,orientation})
const covered=(...objects)=>Array.from(foundationCells(objects,8,6)).flatMap((v,i)=>v?[i]:[])

test('POI door and glass tiles exclude only their own cells from natural rock',()=>{
  assert.deepEqual(covered(at('poibunkerexteriordoor',1,4,5),at('glasstile',6,2),at('glasstile',6,3),
    at('tilepoi',1,5),at('exteriorwall',2,4),at('clam',2,3)),[22,25,30,33,41])
  assert.equal(tiles.insulationtile,'insulated')
  assert.equal(tiles.mouldingtile,'moulding')
})

test('every mapped tile prefab has its connected atlas and the remaining game tile prefabs are aliased',()=>{
  const art=JSON.parse(readFileSync(new URL('./public/terrain/index.json',import.meta.url),'utf8'))
  for(const prefab of ['tile','tilepoi','meshtile','glasstile','carpettile','metaltile','bunkertile','insulationtile',
    'insulatedtile','mouldingtile','plastictile','woodtile','rubbertile','snowtile','gaspermeablemembrane','rocketwalltile','rocketenvelopewindowtile'])
    assert.ok(tiles[prefab],`${prefab} has no tile atlas mapping`)
  assert.equal(tiles.gaspermeablemembrane,'gasmembrane')
  assert.equal(tiles.rocketenvelopewindowtile,'glass')
  assert.equal(tiles.rocketwalltile,'rocket_wall_int')
  for(const name of new Set(Object.values(tiles)))assert.ok(art.objects['tiles_'+name],`tiles_${name} atlas is missing`)
})

test('gas-permeable membranes connect to mesh tiles for their shared decoration',()=>{
  assert.ok(meshDecorationTiles.has('meshtile'))
  assert.ok(meshDecorationTiles.has('gaspermeablemembrane'))
  const withBase=meshDecor(0,1,0,()=>.9,2,true,0),joinedBase=meshDecor(0,1,0,()=>.9,2,true,1)
  assert.notDeepEqual(withBase[0],joinedBase[0])
  assert.deepEqual(withBase.slice(1),joinedBase.slice(1))
})

test('all block-tile prefabs mask their own cells from the natural rock layer',()=>{
  assert.deepEqual(covered(at('gaspermeablemembrane',2,3),at('rocketwalltile',4,3),at('rocketenvelopewindowtile',6,3)),[26,28,30])
})

test('editor-added bricks and saved tiles share the fill foundation mask',()=>{
  assert.deepEqual(plannedPlacements([{tag:'Tile',i:12}],8),[{tag:'tile',x:4.5,row:1.99,orientation:0}])
  const mask=tileFoundationCells([at('meshtile',7,4),at('bed',1,1)],
    [{tag:'Tile',i:2},{tag:'insulationtile',i:19,orientation:1},{tag:'Bed',i:0}],8,6)
  assert.deepEqual(Array.from(mask).flatMap((v,i)=>v?[i]:[]),[2,19,39])
  // A tile addition never wraps onto the next row at the map edge.
  const edge=tileFoundationCells([],[{tag:'Tile',i:7}],8,6)
  assert.deepEqual(Array.from(edge).flatMap((v,i)=>v?[i]:[]),[7])
})

test('the Gravitas manipulator only masks its four central solid cells',()=>{
  assert.deepEqual(covered(at('gravitascreaturemanipulator',3,4)),[11,19,27,35])
})

test('rotated airlocks, wide doors and map edges use the saved pivot without row wrap',()=>{
  assert.deepEqual(covered(at('manualpressuredoor',2,2,1)),[18,19])
  assert.deepEqual(covered(at('poidoorinternal',7,2,1)),[23])
  assert.deepEqual(covered(at('pressuredoor',4,0)),[4])
  assert.deepEqual(covered(at('bunkerdoor',2,3)),[25,26,27,28])
  assert.deepEqual(covered(at('poifacilitydoor',3,4)),[19,20,27,28,35,36])
})

test('bunker entrance follows the saved seal and control state, not the requested state',()=>{
  const int=n=>{const b=Buffer.alloc(4);b.writeInt32LE(n);return b}
  const float=n=>{const b=Buffer.alloc(4);b.writeFloatLE(n);return b}
  const block=b=>Buffer.concat([int(b.length),b])
  const text=s=>block(Buffer.from(s))
  const doors=[[0,1],[1,0],[1,1],[1,2]].map(([unsealed,control],i)=>Buffer.concat([
    float(i+.5),float(1),Buffer.alloc(33),int(1),text('Door'),block(Buffer.concat([Buffer.from([unsealed]),int(control),int(1)]))]))
  const bytes=Buffer.concat([Buffer.alloc(12),int(1),text('POIBunkerExteriorDoor'),int(4),block(Buffer.concat(doors))])
  const templates=new Map([['Door',[{name:'hasBeenUnsealed',code:3},{name:'controlState',code:13},{name:'requestedState',code:13}]]])
  assert.deepEqual(readScenery(bytes,templates,8,6).objects.map(o=>o.doorPose),['sealed','closed','open','locked'])
})
