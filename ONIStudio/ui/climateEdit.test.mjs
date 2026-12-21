import test from 'node:test'
import assert from 'node:assert/strict'
import {readCluster} from './src/cluster.ts'
import {
  climateLevels,climateTrait,climateValue,canEditPlanetClimate,choosePlanetClimate,writePlanetClimate
} from './src/climateEdit.ts'

const int=n=>{const b=Buffer.alloc(4);b.writeInt32LE(n);return b}
const float=n=>{const b=Buffer.alloc(4);b.writeFloatLE(n);return b}
const text=s=>{const b=Buffer.from(s);return Buffer.concat([int(b.length),b])}
const block=(...parts)=>{const b=Buffer.concat(parts);return Buffer.concat([int(b.length),b])}
const stringList=items=>{
  const payload=Buffer.concat(items.map(text))
  return Buffer.concat([int(payload.length),int(items.length),payload])
}
const schema=(...items)=>items.map(([name,code])=>({name,code}))
const group=(name,count,...objects)=>
  Buffer.concat([text(name),int(count),block(Buffer.concat(objects))])
const worldObject=world=>
  Buffer.concat([Buffer.alloc(41),int(1),text('WorldContainer'),block(worldData(world))])

const worldFields=schema(
  ['id',6],['worldOffset',14],['worldSize',14],['isModuleInterior',3],['isStartWorld',3],
  ['isDiscovered',3],['isDupeVisited',3],['worldType',12],['overrideName',12],
  ['sunlight',6],['cosmicRadiation',6],['currentSunlightIntensity',10],['currentCosmicIntensity',10],
  ['sunlightFixedTrait',12],['cosmicRadiationFixedTrait',12],
  ['m_worldTraitIds',20],['m_storyTraitIds',20],['m_seasonIds',20]
)
const legacyFields=worldFields.filter(({name})=>!name.endsWith('FixedTrait'))

function worldData(world){
  const traits=world.traits??[],
    stories=world.stories??[],seasons=world.seasons??[]
  return Buffer.concat([
    int(world.id),int(0),int(0),int(world.width??160),int(world.height??274),
    Buffer.from([0,world.start?1:0,1,0]),
    text(world.type??'world'),text(''),
    int(world.sunlight??0),int(world.radiation??0),float(123),float(world.radiation??0),
    ...(world.legacy?[]:[text(world.sunlightTrait??'sunlightNone'),text(world.radiationTrait??'cosmicRadiationNone')]),
    stringList(traits),stringList(stories),stringList(seasons)
  ])
}

function makeCluster(worlds,{legacy=false,trailing=Buffer.from('tail-sentinel')}={}){
  const templates=new Map([['WorldContainer',legacy?legacyFields:worldFields]])
  const bytes=new Uint8Array(Buffer.concat([
    Buffer.alloc(12),int(2),
    group('Asteroid',worlds.length,...worlds.map(worldObject)),
    group('SaveGame',0),
    trailing
  ]))
  return {bytes,templates}
}

const planetById=(cluster,id)=>cluster.planets.find(planet=>planet.id===id)

test('climate levels cover every U60 fixed-trait value used by WorldContainer',()=>{
  assert.deepEqual(climateLevels.sunlight.map(level=>level.value),
    [0,10000,20000,30000,35000,40000,50000,60000,80000,100000,120000])
  assert.deepEqual(climateLevels.radiation.map(level=>level.value),
    [0,62,125,187,218,250,312,375,500,750])
  assert.equal(climateValue('sunlight','sunlightLow'),30000)
  assert.equal(climateValue('radiation','cosmicRadiationVeryLow'),125)
  assert.equal(climateValue('sunlight','not-a-level'),undefined)
})

test('climate edits resize the component and group while preserving every other world',()=>{
  const source=makeCluster([
    {id:1,width:160,height:274,type:'world_a',start:true,sunlight:30000,radiation:125,
      sunlightTrait:'sunlightLow',radiationTrait:'cosmicRadiationVeryLow',traits:['traits/Geodes']},
    {id:2,width:80,height:120,type:'world_b',sunlight:80000,radiation:250,
      sunlightTrait:'sunlightVeryHigh',radiationTrait:'cosmicRadiationMed'}
  ])
  const cluster=readCluster(source.bytes,source.templates)
  assert.equal(cluster.error,undefined)
  assert.equal(cluster.planets.length,2)
  const a=planetById(cluster,1),b=planetById(cluster,2)
  assert.equal(a.sunlightTrait,'sunlightLow')
  assert.equal(a.radiationTrait,'cosmicRadiationVeryLow')
  assert.deepEqual(a.traits,['traits/Geodes'])
  assert.equal(a.sunlight,30000)
  assert.equal(a.radiation,125)
  assert.equal(climateTrait(a,'sunlight'),'sunlightLow')
  assert.equal(climateTrait(a,'radiation'),'cosmicRadiationVeryLow')
  assert.equal(canEditPlanetClimate(a,'sunlight'),true)
  assert.equal(canEditPlanetClimate(a,'radiation'),true)

  const original=source.bytes
  const result=writePlanetClimate(original,cluster,new Map([
    [a,{sunlight:'sunlightHigh'}],
    [b,{radiation:'cosmicRadiationVeryVeryHigh'}]
  ]))
  assert.notEqual(result,original)
  assert.deepEqual(original,source.bytes,'the input buffer is never mutated')
  const expectedDelta=
    Buffer.byteLength('sunlightHigh')-Buffer.byteLength('sunlightLow')+
    Buffer.byteLength('cosmicRadiationVeryVeryHigh')-Buffer.byteLength('cosmicRadiationMed')
  assert.equal(result.length-original.length,expectedDelta)
  assert.equal(Buffer.from(result.subarray(-13)).toString(),'tail-sentinel')
  const reopened=readCluster(result,source.templates)
  assert.equal(reopened.error,undefined)
  assert.equal(reopened.planets.length,2)
  const nextA=planetById(reopened,1),nextB=planetById(reopened,2)
  assert.equal(nextA.sunlight,60000)
  assert.equal(nextA.sunlightTrait,'sunlightHigh')
  assert.equal(nextA.radiation,125)
  assert.equal(nextA.radiationTrait,'cosmicRadiationVeryLow')
  assert.equal(nextA.width,160)
  assert.equal(nextA.height,274)
  assert.equal(nextA.type,'world_a')
  assert.equal(nextA.start,true)
  assert.deepEqual(nextA.traits,['traits/Geodes'])
  assert.equal(nextB.sunlight,80000)
  assert.equal(nextB.radiation,750)
  assert.equal(nextB.radiationTrait,'cosmicRadiationVeryVeryHigh')
  assert.equal(nextB.type,'world_b')
  assert.equal(nextB.width,80)

  // Shorter names must shrink both length prefixes again; both keys can be edited together.
  const shrunk=writePlanetClimate(result,reopened,new Map([
    [nextA,{sunlight:'sunlightNone',radiation:'cosmicRadiationNone'}],
    [nextB,{radiation:'cosmicRadiationNone'}]
  ]))
  assert.ok(shrunk.length<result.length)
  const after=readCluster(shrunk,source.templates)
  const finalA=planetById(after,1),finalB=planetById(after,2)
  assert.equal(finalA.sunlight,0)
  assert.equal(finalA.sunlightTrait,'sunlightNone')
  assert.equal(finalA.radiation,0)
  assert.equal(finalA.radiationTrait,'cosmicRadiationNone')
  assert.equal(finalB.radiation,0)
  assert.equal(finalB.radiationTrait,'cosmicRadiationNone')
  assert.equal(finalB.sunlight,80000)
  assert.equal(finalB.sunlightTrait,'sunlightVeryHigh')
  assert.equal(after.error,undefined)

  // Every offered level round-trips through the save and back.
  let current=shrunk,currentCluster=after
  for(const [key,levels] of Object.entries(climateLevels)){
    for(const level of levels){
      const planet=planetById(currentCluster,2)
      const written=writePlanetClimate(current,currentCluster,new Map([[planet,{[key]:level.id}]]))
      current=written
      currentCluster=readCluster(written,source.templates)
      assert.equal(currentCluster.error,undefined)
      const reopenedPlanet=planetById(currentCluster,2)
      assert.equal(key==='sunlight'?reopenedPlanet.sunlight:reopenedPlanet.radiation,level.value)
      assert.equal(climateTrait(reopenedPlanet,key),level.id)
    }
  }
})

test('legacy saves without trait names edit their numeric fixed trait',()=>{
  const source=makeCluster([
    {id:1,width:40,height:50,type:'legacy',sunlight:30000,radiation:125,legacy:true}
  ],{legacy:true})
  const cluster=readCluster(source.bytes,source.templates)
  const planet=cluster.planets[0]
  assert.equal(planet.sunlightTrait,undefined)
  assert.equal(planet.sunlight,30000)
  assert.equal(climateTrait(planet,'sunlight'),'sunlightLow')
  assert.equal(climateTrait(planet,'radiation'),'cosmicRadiationVeryLow')
  assert.equal(canEditPlanetClimate(planet,'sunlight'),true)
  const result=writePlanetClimate(source.bytes,cluster,new Map([[planet,{sunlight:'sunlightHigh',radiation:'cosmicRadiationNone'}]]))
  assert.equal(result.length,source.bytes.length,'numeric-only writes do not change the component size')
  const reopened=readCluster(result,source.templates).planets[0]
  assert.equal(reopened.sunlight,60000)
  assert.equal(reopened.radiation,0)
  assert.equal(reopened.sunlightTrait,undefined)
  assert.equal(climateTrait(reopened,'sunlight'),'sunlightHigh')
})

test('unrecognised trait names can be replaced with a game level',()=>{
  const source=makeCluster([
    {id:1,width:40,height:50,type:'modded',sunlight:12345,radiation:321,
      sunlightTrait:'moddedSun',radiationTrait:'moddedRads'}
  ])
  const cluster=readCluster(source.bytes,source.templates)
  const planet=cluster.planets[0]
  assert.equal(climateTrait(planet,'sunlight'),undefined)
  assert.equal(canEditPlanetClimate(planet,'sunlight'),true)
  const result=writePlanetClimate(source.bytes,cluster,new Map([[planet,{sunlight:'sunlightMed',radiation:'cosmicRadiationMed'}]]))
  const reopened=readCluster(result,source.templates).planets[0]
  assert.equal(reopened.sunlight,40000)
  assert.equal(reopened.sunlightTrait,'sunlightMed')
  assert.equal(reopened.radiation,250)
  assert.equal(reopened.radiationTrait,'cosmicRadiationMed')
})

test('climate writes reject unknown levels, foreign planets and missing layouts',()=>{
  const source=makeCluster([
    {id:1,width:40,height:50,type:'a',sunlight:30000,radiation:125,
      sunlightTrait:'sunlightLow',radiationTrait:'cosmicRadiationVeryLow'}
  ])
  const cluster=readCluster(source.bytes,source.templates)
  const planet=cluster.planets[0]
  const copy=source.bytes.slice()
  assert.equal(writePlanetClimate(copy,cluster,new Map()),copy)
  assert.throws(()=>writePlanetClimate(copy,cluster,new Map([[planet,{sunlight:'sunlightUnknown'}]])),/未知的星球环境档位/,'bad trait')
  assert.throws(()=>writePlanetClimate(copy,cluster,new Map([[{...planet},{sunlight:'sunlightHigh'}]])),/星球不属于当前存档/,'foreign planet')
  const manual={...planet,sunlightTrait:undefined,radiationTrait:undefined}
  assert.equal(canEditPlanetClimate(manual,'sunlight'),false)
  cluster.planets.push(manual)
  assert.throws(()=>writePlanetClimate(copy,cluster,new Map([[manual,{sunlight:'sunlightHigh'}]])),/缺少可编辑的星球环境配置/)
  assert.deepEqual(copy,source.bytes,'failed or empty writes leave the buffer untouched')
})

test('history tracks climate picks alongside geysers and can be undone',async()=>{
  const {mapHistory}=await import('./src/mapHistory.ts')
  const map={version:1,width:1,height:1,cells:[0]}
  const initial={steps:[{map,cycle:42,entities:new Map(),geysers:new Map(),climate:new Map()}],index:0}
  const planet={id:1}
  const step={climate:new Map([[planet,{sunlight:'sunlightHigh'}]])}
  let state=mapHistory(initial,step)
  assert.equal(state.steps.length,2)
  assert.equal(state.steps[1].climate.get(planet).sunlight,'sunlightHigh')
  assert.equal(state.steps[1].geysers.size,0)
  state=mapHistory(state,'undo')
  assert.equal(state.index,0)
  assert.equal(state.steps[0].climate.size,0)
  state=mapHistory(state,'redo')
  assert.equal(state.index,1)
  assert.equal(state.steps[1].climate,step.climate)
})

test('choosing the active level is a true no-op and reverting removes the override',()=>{
  const source=makeCluster([
    {id:1,width:40,height:50,type:'a',sunlight:30000,radiation:125,
      sunlightTrait:'sunlightLow',radiationTrait:'cosmicRadiationVeryLow'}
  ])
  const cluster=readCluster(source.bytes,source.templates)
  const planet=cluster.planets[0]
  const empty=new Map()
  assert.equal(choosePlanetClimate(empty,planet,'sunlight','sunlightLow'),empty)
  const sun=choosePlanetClimate(empty,planet,'sunlight','sunlightHigh')
  assert.notEqual(sun,empty)
  assert.deepEqual(sun.get(planet),{sunlight:'sunlightHigh'})
  assert.equal(choosePlanetClimate(sun,planet,'sunlight','sunlightHigh'),sun)
  const both=choosePlanetClimate(sun,planet,'radiation','cosmicRadiationHigh')
  assert.deepEqual(both.get(planet),{sunlight:'sunlightHigh',radiation:'cosmicRadiationHigh'})
  const back=choosePlanetClimate(both,planet,'sunlight','sunlightLow')
  assert.deepEqual(back.get(planet),{radiation:'cosmicRadiationHigh'})
  const reverted=choosePlanetClimate(back,planet,'radiation','cosmicRadiationVeryLow')
  assert.equal(reverted.size,0)
  assert.throws(()=>choosePlanetClimate(empty,planet,'sunlight','sunlightNope'),/未知的星球环境档位/)
})
