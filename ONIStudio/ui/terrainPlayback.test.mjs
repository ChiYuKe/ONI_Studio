import assert from 'node:assert/strict'
import test from 'node:test'
import {skyDaylight,idleLayout,TerrainClock,liquidHeat,scrollSpeeds,hasWaterCaustics} from './src/terrainPlayback.ts'

test('blue caustics follow the substance, independent of crystal texture or hue',()=>{
  assert.ok(hasWaterCaustics(1836671383))
  assert.ok(hasWaterCaustics(1911997537))
  for(const id of [-324547888,1832607973,-2044124200,-1412059381,-1908044868,0]){
    assert.equal(hasWaterCaustics(id),false)
  }
})

test('variable frame cadence and speed changes preserve the accumulated playhead',()=>{
  const time=new TerrainClock()
  time.tick(12000,1)
  time.tick(12050,1)
  time.tick(13000,1)
  assert.equal(time.seconds,1)
  time.tick(13500,2)
  time.tick(14500,3)
  assert.equal(time.seconds,5)
  assert.ok(Math.abs(time.gasTime-(.1+.75+.5+1.25))<1e-9)
})

test('pause and hidden windows do not advance either effect on resume',()=>{
  const time=new TerrainClock()
  time.tick(0,1);time.tick(4000,1)
  time.tick(6000,0);time.tick(60000,2)
  assert.equal(time.seconds,4)
  assert.equal(time.gasTime,3.1)
  time.suspend();time.tick(80000,2);time.tick(80500,2)
  assert.equal(time.seconds,5)
  assert.equal(time.gasTime,3.6)
})

test('phase proximity follows the liquid and keeps unknown temperatures neutral',()=>{
  const water=1836671383,brine=-324547888
  assert.equal(liquidHeat(water,272.5),0)
  assert.equal(liquidHeat(water,372.5),255)
  assert.ok(liquidHeat(water,274.15)<25)
  assert.ok(liquidHeat(brine,274.15)>25)
  assert.equal(liquidHeat(water,293.15),53)
  assert.equal(liquidHeat(water,NaN),128)
  assert.equal(liquidHeat(99999,0),128)
  assert.equal(scrollSpeeds[6],.01)
  assert.equal(scrollSpeeds[7],-.01)
})

import {pressureByte,updateGasField,flowRadius} from './src/gasField.ts'

test('pressure follows the prefab range, visibility floor and empty-cell exception',()=>{
  assert.deepEqual([0,.001,1,2,9].map(pressureByte),[0,38,129,255,255])
})

test('flow planes reset half a cycle apart and are independent of frame cadence',()=>{
  const a=new TerrainClock(),b=new TerrainClock()
  for(const c of [a,b])c.tick(0,1)
  for(let i=1;i<=20;i++)a.tick(i*100,1)
  b.tick(2000,1)
  a.tick(3000,3);b.tick(3000,3)
  assert.equal(a.flow0,5)
  assert.ok(Math.abs(a.flow1-2.04)<1e-8)
  assert.ok(Math.abs(b.flow1-a.flow1)<1e-8)
  a.tick(5000,0);a.tick(9000,2)
  assert.equal(a.flow0,5)
  a.tick(10500,2)
  assert.ok(Math.abs(a.flow0-.7)<1e-8)
  assert.ok(Math.abs(a.flow1-5.04)<1e-8)
})

test('gas pressure carries into the liquid surface and local flow edits match a full rebuild',()=>{
  const width=9,field=new Uint8Array(width*width*4),cells=field.slice(),lut=new Uint8Array(6144)
  lut[7]=1;lut[11]=2;lut[15]=3
  lut[5*1024+10]=255
  for(let i=0;i<cells.length;i+=4){
    cells[i]=1;cells[i+2]=32;field[i]=pressureByte(1)
  }
  const mid=(4*width+4)*4
  cells[mid+4*width]=2
  cells[mid-4]=3
  updateGasField(field,cells,lut,width,0,0,8,8)
  assert.deepEqual([...field.slice(mid+36,mid+40)],[129,255,128,128])
  cells[mid+2]=128;field[mid]=pressureByte(4)
  const full=field.slice()
  updateGasField(full,cells,lut,width,0,0,8,8)
  updateGasField(field,cells,lut,width,4-flowRadius,4-flowRadius,4+flowRadius,4+flowRadius)
  assert.deepEqual(field,full)
  assert.equal(field[mid+36],255)
  assert.equal(field[mid-6],128)
  assert.ok(field[mid+6]>128)
})

test('an idle atlas fits all installed critter loops without rounding each clip to a row',()=>{
  const counts=[51,48,72,52,47,33,141,77,49,71,71]
  const total=counts.reduce((a,b)=>a+b,0)
  for(const limit of [2048,4096,8192,16384]){
    const {grid,tile,edge}=idleLayout(total,limit)
    assert.equal(grid,27)
    assert.equal(edge,grid*tile)
    assert.ok(edge<=Math.min(limit,5376))
    assert.equal(tile%8,0)
    assert.ok(grid*grid>=total)
  }
})

test('small scenes keep full resolution and capacity grows past the old 256 frame boundary',()=>{
  assert.deepEqual(idleLayout(1,8192),{grid:1,tile:336,edge:336})
  assert.deepEqual(idleLayout(256,8192),{grid:16,tile:336,edge:5376})
  assert.equal(idleLayout(257,8192).grid,17)
  assert.throws(()=>idleLayout(0,8192))
})

test('surface sky follows the 525-second daylight curve and wraps at 600 seconds',()=>{
  assert.equal(skyDaylight(0),0)
  assert.equal(skyDaylight(262.5),1)
  assert.equal(skyDaylight(525),0)
  assert.equal(skyDaylight(599),0)
  assert.equal(skyDaylight(610),skyDaylight(10))
  assert.ok(Math.abs(skyDaylight(100)-skyDaylight(425))<1e-9)
})
