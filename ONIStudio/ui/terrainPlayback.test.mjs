import assert from 'node:assert/strict'
import test from 'node:test'
import {skyDaylight,idleRuns,idleWindow,TerrainClock,liquidHeat,scrollSpeeds,hasWaterCaustics} from './src/terrainPlayback.ts'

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

test('idle viewport has overscan and changes only across camera bands',()=>{
  const a=idleWindow(25,17,40,24,37)
  assert.ok(a.left<=19 && a.top<=11 && a.right>=71 && a.bottom>=47)
  assert.deepEqual(idleWindow(26,18,40,24,39),a)
  assert.notDeepEqual(idleWindow(57,17,40,24,37),a)
  assert.ok(idleWindow(25,17,40,24,74).density>a.density)
})

test('texture changes preserve intervening sprites and reset only animated UV offsets',()=>{
  const pages=[-1,2,2,-1,0,-1,2]
  const data=new Float32Array(pages.flatMap(page=>[0,0,1,1,page<0?.25:page,1,1,0,0,page<0?1:-4]))
  assert.deepEqual(idleRuns(data),[{first:0,count:4,page:2},{first:4,count:2,page:0},{first:6,count:1,page:2}])
  assert.deepEqual([...data.filter((_,i)=>i%10===4)],[.25,0,0,.25,0,.25,0])
  assert.deepEqual(idleRuns(new Float32Array()),[])
})

test('surface sky follows the 525-second daylight curve and wraps at 600 seconds',()=>{
  assert.equal(skyDaylight(0),0)
  assert.equal(skyDaylight(262.5),1)
  assert.equal(skyDaylight(525),0)
  assert.equal(skyDaylight(599),0)
  assert.equal(skyDaylight(610),skyDaylight(10))
  assert.ok(Math.abs(skyDaylight(100)-skyDaylight(425))<1e-9)
})
