import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {activeDuringCycle,loopKey,loopOffset} from './src/terrainLoops.ts'
import {idlePages} from './src/terrainPlayback.ts'
import {spriteLayer} from './src/terrainLayers.ts'
import catalog from './src/terrainLoops.json' with {type:'json'}

test('every exported loop has changing frames and valid RGBA source regions',()=>{
  const file=name=>readFileSync(new URL('./public/terrain/'+name,import.meta.url))
  const {boxes,banks,slots,swaps}=JSON.parse(gunzipSync(file('loops.bin')))
  const image=file('loops.webp')
  assert.equal(image.toString('ascii',12,16),'VP8L')
  const size=image.readUInt32LE(21),width=(size&16383)+1,height=((size>>>14)&16383)+1
  for(const {source:[x,y,w,h],rect} of boxes){
    assert.ok(w>0 && h>0 && x>=0 && y>=0 && x+w<=width && y+h<=height)
    assert.ok(rect.every(Number.isFinite))
  }
  assert.deepEqual(new Set(Object.values(catalog)),new Set(Object.keys(banks)))
  for(const [key,{frames,fps}] of Object.entries(banks)){
    assert.ok(fps>0 && new Set(frames.map(f=>JSON.stringify(f))).size>1,key)
    for(const frame of frames){
      assert.ok(frame.length,key)
      for(const row of frame)assert.ok(row.length===8 && boxes[row[0]] && row.every(Number.isFinite),key)
    }
  }
  assert.deepEqual(Object.values(slots).sort(),['eyes','hair','headshape','mouth'])
  for(const name of ['headshape_004','eyes_001','hair_038','mouth_004'])assert.ok(boxes[swaps[name]],name)
})

test('saved activity, disabled flags and plant state gate working loops',()=>{
  const pump={tag:'liquidpump',operating:true}
  assert.equal(loopKey(pump),'pumpliquid/working_loop')
  assert.equal(loopKey({...pump,disabled:true}),undefined)
  assert.equal(loopKey({...pump,operating:false}),undefined)
  assert.equal(loopKey({tag:'coldwheat',motion:{states:['root.alive.wilting']}}),undefined)
  assert.equal(loopKey({tag:'spacetreebranch',bakedKey:'spacetree:harvest_ready_branch_b'}),'syrup_tree/harvest_ready_branch_b')
  assert.equal(loopKey({tag:'hijackedheadquarters',motion:{states:['root.operational.interceptLoop']}}),'hijacked_hq/intercept_loop')
  assert.equal(loopOffset('gaspump'),.5)
  assert.equal(loopOffset('steamturbine2'),0)
  assert.ok(spriteLayer({tag:'oilfloater'})>spriteLayer({tag:'oilfloateregg'}))
  const active=(a,b,time)=>activeDuringCycle(new Map([['activeStartTime',a],['inactiveStartTime',b],['activeTime',time]]))
  assert.ok(active(4,3,0))
  assert.ok(!active(4,5,10))
  assert.ok(active(4,4,10))
  assert.ok(!active(4,4,0))
})

test('independent HD pages keep each tile size as other clips enter the view',()=>{
  const clip={box:{width:410,height:180},frames:36}
  const [page]=idlePages([clip],64,8192)
  assert.ok(page.w>=136 && page.h<page.w)
  assert.equal(page.count,36)
  const crowded=idlePages(Array(120).fill(clip),64,4096)
  assert.ok(crowded.every(p=>p.w===page.w && p.h===page.h && p.count<=p.grid*p.rows && Math.ceil(p.count/p.grid)===p.rows))
  assert.ok(crowded.reduce((n,p)=>n+p.grid*p.rows*p.w*p.h*5.25,0)<=128*1024*1024)
  assert.ok(idlePages([clip],16,8192)[0].w<page.w)
  for(const limit of [2048,4096,8192]){
    const [big]=idlePages([{box:{width:3600,height:2400},frames:180}],96,limit)
    assert.ok(big.rows*big.h<=limit && big.grid*big.w<=limit && big.count>1 && big.w>=512)
  }
  const [turbine]=idlePages([{box:{width:1140,height:1800},frames:28}],56,4096)
  assert.equal(turbine.count,28)
  assert.equal(turbine.grid*turbine.rows,28)
  assert.deepEqual(idlePages([],64,2048),[])
})
