import test from 'node:test'
import assert from 'node:assert/strict'
import {geyserOffset,motionBank,motionKey,motionPlacements,overviewGeysers,readMotionComponent} from './src/terrainMotion.ts'

test('geyser banks follow save states and overview uses a separate eruption pose',()=>{
  const tag='geysergeneric_steam'
  assert.equal(motionBank(tag,['root.erupt.erupting']),'erupt')
  assert.equal(motionBank(tag,['root.erupt.overpressure']),'inactive')
  for(const state of ['pre_erupt','post_erupt'])assert.equal(motionBank(tag,[state]),'shake')
  const objects=motionPlacements([{tag},{tag:'smallreefgeyser'},{tag:'underwatervent'},{tag:'tile'}])
  assert.deepEqual(overviewGeysers(objects).map(o=>o.renderMotion.part),['erupt','exhale_loop','erupting'])
  assert.equal(objects[0].renderMotion.part,'inactive')
  assert.equal(geyserOffset(tag),.5)
  assert.equal(geyserOffset('geysergeneric_slush_water'),.5)
  assert.equal(geyserOffset('geysergeneric_molten_gold'),0)
  assert.equal(geyserOffset('geysergeneric_small_volcano'),0)
})
import {Reader} from './src/cluster.ts'

const at=(tag,x,row,motion={states:[]})=>({tag,x,row,orientation:0,motion})
const int=n=>{const b=Buffer.alloc(4);b.writeInt32LE(n);return b}
const block=(...data)=>{const b=Buffer.concat(data);return Buffer.concat([int(b.length),b])}
const text=s=>block(Buffer.from(s))
const machine=(type,state)=>Buffer.concat([int(0),text(type),int(-1),text(state),block(int(0))])
const controller=(...machines)=>new Reader(Buffer.concat([int(20),block(int(machines.length),...machines)]))

test('saved state machines map to the bank the game plays',()=>{
  const geyser={states:[]}
  readMotionComponent(geyser,'StateMachineController',
    controller(machine('BreathingGeyser+Instance','root.active.inhale.loop'),machine('Geotracker+Instance','root.off')))
  assert.deepEqual(geyser.states,['root.active.inhale.loop','root.off'])
  assert.equal(motionBank('smallreefgeyser',geyser.states),'inhale_loop')
  assert.equal(motionBank('smallreefgeyser',['root.inactive']),'inactive')
  assert.equal(motionBank('smallreefgeyser',['root.active.exhale.loop']),'exhale_loop')
  assert.equal(motionBank('underwatervent',['root.on.blocked.idle']),'blocked')
  assert.equal(motionBank('underwatervent',['root.erupting']),'erupting')
  assert.equal(motionBank('warpconduitsender',['root.off']),'off')
  assert.equal(motionBank('warpconduitsender',['root.sending']),'sending_loop')
  assert.equal(motionBank('warpconduitsender',['root.working']),'working_loop')
  // The warp portal receiver has no saved state; it keeps the idle loop so the
  // prefab the sprite atlas missed still appears in the map.
  assert.equal(motionBank('warpreceiver'),'idle')
  assert.equal(motionBank('warpreceiver',['root.printing']),'printing_loop')
  const legacy={states:[]}
  readMotionComponent(legacy,'StateMachineController',new Reader(int(17)))
  assert.deepEqual(legacy,{states:[]})
})

test('atlas-missing plants pick their idle or wilted bank',()=>{
  assert.equal(motionBank('filamentplant',['root.alive.idle']),'idle')
  assert.equal(motionBank('musselsprout',['root.alive.idle']),'idle')
  assert.equal(motionBank('watercups',['root.alive.idle']),'idle')
  assert.equal(motionBank('watercups',['root.alive.wilting']),'wilt1')
  assert.equal(motionBank('toeplant',['root.alive.wilting']),'wilt1')
  assert.equal(motionBank('swamplilyflower'),'object')
})

test('state-driven placements carry the bank chosen for their saved state',()=>{
  const placed=motionPlacements([
    at('smallreefgeyser',1,2,{states:['root.active.exhale.loop']}),
    at('underwatervent',3,4,{states:['root.on.blocked.idle']}),
    at('warpconduitsender',5,6,{states:['root.off']}),
    at('warpreceiver',11,12),
    at('watercups',13,14,{states:['root.alive.wilting']}),
    at('sealettuce',7,8,{states:['root.alive.idle']}),
    {tag:'sandstone',x:9,row:10,orientation:0}
  ])
  assert.deepEqual(placed.map(o=>o.renderMotion??null),[
    {tag:'smallreefgeyser',part:'exhale_loop'},
    {tag:'underwatervent',part:'blocked'},
    {tag:'warpconduitsender',part:'off'},
    {tag:'warpreceiver',part:'idle'},
    {tag:'watercups',part:'wilt1'},
    null,
    null])
  assert.equal(motionKey('warpconduitsender','off'),'warpconduitsender/off')
  // A missing state still yields the fallback bank, so old saves keep animating.
  assert.equal(motionBank('smallreefgeyser'),'inactive')
  assert.equal(motionBank('underwatervent'),'idle')
})

test('the sap tree and the critter trap follow their own state words',()=>{
  assert.equal(motionBank('saptree',['root.idle']),'idle')
  assert.equal(motionBank('saptree',['root.withered']),'withered')
  assert.equal(motionBank('saptree'),'idle')
  assert.equal(motionBank('crittertrapplant',['root.idle']),'idle_open')
  assert.equal(motionBank('crittertrapplant',['root.harvestReady']),'harvestable_loop')
  assert.equal(motionBank('crittertrapplant',['root.digesting']),'digesting_loop')
  assert.equal(motionBank('crittertrapplant',['root.trap.closed']),'trap')
  // An open mouth is the resting pose, not the trap bank.
  assert.equal(motionBank('crittertrapplant',['root.trap.open']),'idle_open')
  const placed=motionPlacements([
    at('saptree',263.5,71.99,{states:['root.idle']}),
    at('crittertrapplant',67.5,271.99,{states:['root.harvestReady']}),
    at('dewpalm',89.5,147.99)
  ])
  assert.deepEqual(placed.map(o=>o.renderMotion??null),[
    {tag:'saptree',part:'idle'},
    {tag:'crittertrapplant',part:'harvestable_loop'},
    null])
})
