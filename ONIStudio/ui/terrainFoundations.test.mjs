import assert from 'node:assert/strict'
import test from 'node:test'
import {foundationCells,tiles} from './src/terrainFoundations.ts'
import {readScenery} from './src/scenery.ts'

const at=(tag,x,y,orientation=0)=>({tag,x:x+.5,row:y+.99,orientation})
const covered=(...objects)=>Array.from(foundationCells(objects,8,6)).flatMap((v,i)=>v?[i]:[])

test('POI door and glass tiles exclude only their own cells from natural rock',()=>{
  assert.deepEqual(covered(at('poibunkerexteriordoor',1,4,5),at('glasstile',6,2),at('glasstile',6,3),
    at('tilepoi',1,5),at('exteriorwall',2,4),at('clam',2,3)),[22,25,30,33,41])
  assert.equal(tiles.insulationtile,'insulated')
  assert.equal(tiles.mouldingtile,'moulding')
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
