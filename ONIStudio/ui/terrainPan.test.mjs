import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addPanSample,panFlingVelocity,TERRAIN_FLING_IDLE,TERRAIN_FLING_WINDOW,
  panStep,terrainPanSpeed,terrainPanVector,
} from './src/terrainPan.ts'

test('rounded scrolling preserves pan distance and slow glide at high refresh rates',()=>{
  for(const hz of [60,120,144,165,240]){
    const box={scrollLeft:0,scrollTop:100,
      scrollTo(x,y){this.scrollLeft=Math.round(x);this.scrollTop=Math.round(y)}}
    const remainder={x:0,y:0}
    for(let i=0;i<hz;i++)panStep(box,remainder,640/hz,-24/hz)
    assert.equal(box.scrollLeft,640)
    assert.equal(box.scrollTop,76)
  }
})

test('WASD pans the terrain viewport in the expected direction',()=>{
  assert.deepEqual(terrainPanVector('w','KeyW'),{x:0,y:-1})
  assert.deepEqual(terrainPanVector('s','KeyS'),{x:0,y:1})
  assert.deepEqual(terrainPanVector('a','KeyA'),{x:-1,y:0})
  assert.deepEqual(terrainPanVector('d','KeyD'),{x:1,y:0})
  // Shift turns the letters into uppercase key values; the physical code still matches.
  assert.deepEqual(terrainPanVector('W','KeyW'),{x:0,y:-1})
  assert.deepEqual(terrainPanVector('D','KeyD'),{x:1,y:0})
  // Non-Latin layouts and virtual keyboards still produce the physical WASD keys.
  assert.deepEqual(terrainPanVector('ц','KeyW'),{x:0,y:-1})
  assert.deepEqual(terrainPanVector('d'),{x:1,y:0})
})

test('arrow keys pan and unrelated keys are ignored',()=>{
  assert.deepEqual(terrainPanVector('ArrowUp','ArrowUp'),{x:0,y:-1})
  assert.deepEqual(terrainPanVector('ArrowDown','ArrowDown'),{x:0,y:1})
  assert.deepEqual(terrainPanVector('ArrowLeft','ArrowLeft'),{x:-1,y:0})
  assert.deepEqual(terrainPanVector('ArrowRight','ArrowRight'),{x:1,y:0})
  for (const [key,code] of [['q','KeyQ'],['o','KeyO'],['1','Digit1'],[' ','Space'],['',''],['ArrowUpLeft','']])
    assert.equal(terrainPanVector(key,code),null)
})

test('shift scrolls faster than a normal key',()=>{
  assert.equal(terrainPanSpeed(false),640)
  assert.equal(terrainPanSpeed(true),1440)
  assert.ok(terrainPanSpeed(true)>terrainPanSpeed(false))
})

test('fling velocity follows the recent pointer movement',()=>{
  const slow=[{x:0,y:0,time:0},{x:10,y:0,time:100}]
  const fast=[{x:0,y:0,time:0},{x:40,y:0,time:100}]
  assert.deepEqual(panFlingVelocity(slow,100),{x:100,y:0})
  assert.deepEqual(panFlingVelocity(fast,100),{x:400,y:0})
  assert.ok(panFlingVelocity(fast,100).x>panFlingVelocity(slow,100).x)
  assert.deepEqual(panFlingVelocity([{x:0,y:0,time:0},{x:0,y:-30,time:100}],100),{x:0,y:-300})
})

test('a paused pointer carries no fling and a single sample is still',()=>{
  const samples=[{x:0,y:0,time:0},{x:50,y:0,time:100}]
  assert.equal(panFlingVelocity(samples,100+TERRAIN_FLING_IDLE+1).x,0)
  assert.equal(panFlingVelocity(samples,100+TERRAIN_FLING_IDLE-1).x,500)
  assert.deepEqual(panFlingVelocity([{x:12,y:9,time:100}],100),{x:0,y:0})
  assert.deepEqual(panFlingVelocity([],100),{x:0,y:0})
  assert.deepEqual(panFlingVelocity([{x:0,y:0,time:100},{x:9,y:0,time:100}],100),{x:0,y:0})
})

test('only samples from the recent fling window set the release velocity',()=>{
  const samples=[
    {x:0,y:0,time:0},{x:100,y:0,time:60},{x:100,y:0,time:80},{x:110,y:0,time:120},
  ]
  const velocity=panFlingVelocity(samples,120)
  // 100 → 110 over 60ms; the old 100px jump from t=0 is outside the window.
  assert.ok(Math.abs(velocity.x-10*1000/60)<1e-9)
  assert.ok(velocity.x<900)
})

test('drag samples are trimmed to the fling window',()=>{
  const samples=[]
  addPanSample(samples,0,0,0)
  addPanSample(samples,10,0,40)
  addPanSample(samples,20,0,100)
  addPanSample(samples,40,0,250)
  assert.deepEqual(samples.map(sample=>sample.time),[100,250])
  assert.equal(TERRAIN_FLING_WINDOW,100)
})
