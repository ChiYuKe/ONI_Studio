import test from 'node:test'
import assert from 'node:assert/strict'
import {liquidHeight,updateDepth,updateLiquidMask} from './src/liquidField.ts'

const palette=Uint8Array.of(0,0,0,0, 0,0,0,2, 0,0,0,3)
test('thin film, submerged cell and solid ceiling have independent surface masks',()=>{
  const cells=Uint8Array.of(0,0,255,0, 2,0,0,0, 1,0,2,0, 1,0,3,0, 1,0,5,0, 0,0,0,0)
  const mask=new Uint8Array(cells.length)
  updateLiquidMask(mask,cells,palette,2,0,0,1,2)
  assert.deepEqual([...mask],[0,0,0,0, 255,0,0,0, 0,255,255,2, 0,255,0,255, 0,255,0,255, 0,0,0,0])
  cells[8]=0
  updateLiquidMask(mask,cells,palette,2,0,1,0,2)
  assert.equal(mask[19],5)
  assert.equal(mask[15],255)
  assert.equal(cells[14],3)
})
test('a submerged trace of another liquid keeps its amount and has no free surface',()=>{
  const phases=Uint8Array.of(...palette,0,0,0,2,0,0,0,1)
  const cells=Uint8Array.of(4,0,155,0, 1,0,255,0, 3,0,liquidHeight(.3),0, 2,0,0,0)
  const mask=new Uint8Array(cells.length)
  updateLiquidMask(mask,cells,phases,1,0,0,0,3)
  assert.deepEqual([...mask.slice(4,12)],[0,255,255,255, 0,255,0,255])
  assert.equal(cells[10],liquidHeight(.3))
  cells[4]=4
  updateLiquidMask(mask,cells,phases,1,0,1,0,2)
  assert.deepEqual([...mask.slice(4,12)],[0,0,0,0, 0,255,255,liquidHeight(.3)])
})
test('liquid amounts keep thin films before conversion to byte',()=>{
  assert.equal(liquidHeight(0),0)
  assert.ok(liquidHeight(.08)>0)
  assert.equal(liquidHeight(1000),255)
  assert.equal(liquidHeight(1160),255)
})
test('depth follows the top surface across materials and resets when separated',()=>{
  const cells=Uint8Array.of(0,0,0,0, 1,0,128,0, 1,0,1,0, 1,0,255,0)
  updateDepth(cells,palette,1,0,0,0,3)
  assert.deepEqual([cells[3],cells[7],cells[11],cells[15]],[17,49,81,113])
  cells[4]=2
  updateDepth(cells,palette,1,0,0,0,3)
  assert.deepEqual([cells[3],cells[11],cells[15]],[0,65,97])
})
test('depth refresh stays in the dirty column and never wraps at the bottom',()=>{
  const cells=Uint8Array.of(1,0,255,42, 0,0,0,0, 1,0,255,42, 0,0,0,0)
  updateDepth(cells,palette,2,1,0,1,1)
  assert.deepEqual([cells[3],cells[7],cells[11],cells[15]],[42,0,42,0])
})
