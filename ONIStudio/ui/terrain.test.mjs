import {makeClockSave} from './saveFixture.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { changeParameters, resetPainted, fill, stroke, buildPath } from './src/terrain.ts'
import {readScenery} from './src/scenery.ts'

test('scene reads fractional anchors, orientation and biome polygons in top-down coordinates',()=>{
  const join=(...parts)=>Buffer.concat(parts)
  const int=n=>{const b=Buffer.alloc(4); b.writeInt32LE(n); return b}
  const float=n=>{const b=Buffer.alloc(4); b.writeFloatLE(n); return b}
  const block=(...parts)=>{const b=join(...parts);return join(int(b.length),b)}
  const text=s=>block(Buffer.from(s))
  const list=(count,...parts)=>join(int(join(...parts).length),int(count),...parts)
  const pod=block(float(2.5),float(1),float(-19.5),Buffer.alloc(29),int(1),text('Rotatable'),block(int(5)))
  const poly=block(list(4,...[0,0,2,0,2,1,0,1].map(float)))
  const space=block(list(4,...[0,1,2,1,2,3,0,3].map(float)))
  const data=join(Buffer.alloc(12),int(1),text('Headquarters'),int(1),pod,
    text('Game'),block(list(2,block(poly,int(27)),block(space,int(7)))))
  const scene=readScenery(data,new Map([
    ['Game',[{name:'worldDetail',code:0,typeName:'Detail'}]],
    ['Detail',[{name:'overworldCells',code:17}]],
    ['Klei.WorldDetailSave+OverworldCell',[{name:'poly',code:0,typeName:'Polygon'},{name:'zoneType',code:13}]],
    ['Polygon',[{name:'vertices',code:17}]]
  ]),4,3)
  assert.deepEqual(scene.pod,{tag:'headquarters',x:2.5,row:.5,z:-19.5,orientation:5})
  // Only explicit Space cells get stars, not the unmapped gap to the right.
  assert.deepEqual([...scene.zones],[254,254,255,255,254,254,255,255,17,17,255,255])
})

test('scenery keeps the utility connection mask saved by KAnimGraphTileVisualizer',()=>{
  const join=(...parts)=>Buffer.concat(parts)
  const int=n=>{const b=Buffer.alloc(4); b.writeInt32LE(n); return b}
  const float=n=>{const b=Buffer.alloc(4); b.writeFloatLE(n); return b}
  const block=(...parts)=>{const b=join(...parts);return join(int(b.length),b)}
  const text=s=>block(Buffer.from(s))
  const list=(count,...parts)=>join(int(join(...parts).length),int(count),...parts)
  const object=block(float(1.5),float(1),Buffer.alloc(33),int(1),text('KAnimGraphTileVisualizer'),block(int(5)))
  const data=join(Buffer.alloc(12),int(1),text('Wire'),int(1),object,text('Game'),block(list(0)))
  const scene=readScenery(data,new Map([
    ['KAnimGraphTileVisualizer',[{name:'_connections',code:6}]],
    ['Game',[{name:'worldDetail',code:17}]]
  ]),4,3)
  assert.equal(scene.objects.length,1)
  assert.equal(scene.objects[0].tag,'wire')
  assert.equal(scene.objects[0].connections,5)
})

test('pending worldgen geysers join the scene with their quiescent state',()=>{
  const join=(...parts)=>Buffer.concat(parts)
  const int=n=>{const b=Buffer.alloc(4); b.writeInt32LE(n); return b}
  const float=n=>{const b=Buffer.alloc(4); b.writeFloatLE(n); return b}
  const block=(...parts)=>{const b=join(...parts);return join(int(b.length),b)}
  const text=s=>block(Buffer.from(s))
  const list=(count,...parts)=>join(int(join(...parts).length),int(count),...parts)
  const prefab=(id,x,y)=>block(text(id),int(x),int(y))
  // WorldgenSpawner.spawnInfos is a list of length-prefixed TemplateClasses.Prefab records.
  const spawns=list(2,prefab('GeyserGeneric_hot_water',10,100),prefab('SeaLettuce',12,100))
  const save=block(float(0),float(0),Buffer.alloc(33),int(1),text('WorldGenSpawner'),block(spawns))
  const data=join(Buffer.alloc(12),int(1),text('SaveGame'),int(1),save,text('Game'),block(list(0)))
  const scene=readScenery(data,new Map([
    ['WorldGenSpawner',[{name:'spawnInfos',code:17}]],
    ['TemplateClasses.Prefab',[{name:'id',code:12},{name:'location_x',code:6},{name:'location_y',code:6}]],
    ['Game',[{name:'worldDetail',code:17}]]
  ]),32,128)
  const pending=scene.objects.filter(o=>o.tag==='geysergeneric_hot_water')
  assert.equal(pending.length,1)
  // Spawner coordinates are global and measured from the bottom of the map.
  assert.equal(pending[0].x,10.5)
  assert.ok(Math.abs(pending[0].row-27.99)<1e-6)
  assert.deepEqual(pending[0].motion,{states:[]})
  assert.ok(!scene.objects.some(o=>o.tag==='sealettuce'))
})

test('fill stops at walls and does not wrap rows', () => {
  const map = {width:3,height:3,cells:Array(9).fill(0)}
  stroke(map,1,7,7)
  fill(map,0,3)
  assert.deepEqual(map.cells,[3,7,0,3,7,0,3,7,0])
})

test('large region fill', () => {
  const map = {width:512,height:512,cells:Array(512*512).fill(0)}
  fill(map,0,1)
  assert.ok(map.cells.every(id => id===1))
})

test('fill stops at brick foundations and cannot start on one', () => {
  const map = {width:4,height:3,cells:Array(12).fill(0)}
  const blocked = new Uint8Array(12)
  for (let row=0;row<3;row++) blocked[row*4+2]=1
  fill(map,0,9,blocked)
  assert.deepEqual(map.cells,[9,9,0,0,9,9,0,0,9,9,0,0])
  const untouched = map.cells.slice()
  fill(map,2,7,blocked)
  assert.deepEqual(map.cells,untouched)
  fill(map,3,7,blocked)
  assert.deepEqual(map.cells,[9,9,0,7,9,9,0,7,9,9,0,7])
})

import { openSave, writeSaveCopy } from './src/oniSave.ts'

test('empty and incomplete saves have actionable errors',async()=>{
  await assert.rejects(openSave(new Blob(),[]),/0 字节/)
  await assert.rejects(openSave(new Blob(['abc']),[]),/不完整/)
})

test('save copy skips existing names and detects write corruption',async()=>{
  const blob = new Blob(['abc'])
  let saved = new Blob()
  let corrupt = false
  const directory = {async getFileHandle(name,opts){
    if (name==='仓库-edited.sav') return {}
    assert.equal(name,'仓库-edited-2.sav')
    if (!opts?.create) throw new DOMException('missing','NotFoundError')
    let staged
    return {getFile:async()=>saved,createWritable:async()=>({
      write:async data=>{ staged=data },close:async()=>{ saved=corrupt?new Blob(['def']):staged }
    })}
  }}
  assert.equal(await writeSaveCopy(directory,'仓库.sav',blob),'仓库-edited-2.sav')
  saved = new Blob()
  corrupt = true
  await assert.rejects(writeSaveCopy(directory,'仓库.sav',blob),/校验失败/)
})

test('SIMSAVE preserves border, auxiliary bytes, unknown cells and unrelated sections', async () => {
  const data = new Uint8Array(512)
  const view = new DataView(data.buffer)
  const int = (i,n) => view.setInt32(i,n,true)
  int(20,5)
  data.set(new TextEncoder().encode('world'),24)
  int(36,29+12*36)
  data.set(new TextEncoder().encode('SIMSAVE'),40)
  int(48,15)
  int(52,4)
  int(56,3)
  const cell = 40+29+5*16
  int(cell,1)
  int(cell+12,12345)
  int(cell+16,345)
  data[511] = 27
  const source = await openSave(new Blob([data]),[1,2])
  assert.deepEqual(source.map.cells,[0,2])
  await assert.rejects(source.encode([0,1],()=>[20,30]))
  const hot = changeParameters(source.map,[0],{temperature:321})
  const result = await source.encode(hot.cells,()=>[1,2],hot.parameters)
  const reopened = await openSave(result,[1,2])
  assert.deepEqual(reopened.inspect(0),{id:1,temperature:321,mass:0})
  const both = changeParameters(hot,[0],{mass:45})
  const updated = await source.encode(both.cells,()=>[1,2],both.parameters)
  assert.deepEqual((await openSave(updated,[1,2])).inspect(0),{id:1,temperature:321,mass:45})
  // The preview gets a SIMSAVE-only buffer, while encode writes the complete file.
  const preview = data.slice(40,40+29+12*36)
  const previewCells = [1,2]
  source.writeTerrain(new DataView(preview.buffer),previewCells,()=>[298,70],both.parameters)
  const encoded = await source.encode(previewCells,()=>[298,70],both.parameters)
  assert.deepEqual(preview,new Uint8Array(await encoded.arrayBuffer(),40,preview.length))
  assert.deepEqual((await openSave(encoded,[1,2])).inspect(0),{id:2,temperature:321,mass:45})
  assert.equal(source.inspect(0).id,1)
  let disk = new Blob([data]), staged
  const handle = {getFile:async()=>disk,createWritable:async()=>({
    write:async blob=>{ staged=blob },close:async()=>{ disk=staged },abort:async()=>{ staged=null }
  })}
  await source.overwrite(handle,result)
  assert.equal(disk,result)
  await source.overwrite(handle,updated)
  assert.equal(disk,updated)
  disk = result
  await assert.rejects(source.overwrite(handle,updated),/文件已变更/)
  assert.equal(disk,result)
  assert.equal(staged,updated)
  assert.throws(()=>changeParameters(both,[0],{mass:-1}))
  assert.throws(()=>changeParameters(both,[0],{temperature:Infinity}))
  const painted = resetPainted(both,{...both,cells:[1,2]})
  assert.ok(Number.isNaN(painted.parameters.temperature[0]))
  assert.equal(both.parameters.temperature[0],321)
  const output = await source.encode([1,2],()=>[20,30])
  int(cell,2)
  view.setFloat32(cell+4,20,true)
  view.setFloat32(cell+8,30,true)
  assert.deepEqual(new Uint8Array(await output.arrayBuffer()),data)
})

import {readCluster} from './src/cluster.ts'
import {prepareGeyser,writeGeysers,resample,canEditGeyser} from './src/geyserEdit.ts'

test('planet bounds assign vents, preserve traits and interpret axial coordinates',()=>{
  const int=n=>{const b=Buffer.alloc(4);b.writeInt32LE(n);return b}
  const text=s=>Buffer.concat([int(Buffer.byteLength(s)),Buffer.from(s)])
  const block=(...parts)=>{const b=Buffer.concat(parts);return Buffer.concat([int(b.length),b])}
  const group=(name,x,...parts)=>{
    const transform=Buffer.alloc(41)
    transform.writeFloatLE(x)
    return Buffer.concat([text(name),int(1),block(transform,int(parts.length/2),...parts)])
  }
  const trait=text('traits/Geodes')
  const world=block(int(4),int(10),int(0),int(20),int(30),int(trait.length),int(1),trait)
  const asteroid=block(text('Home'),block(int(-2),int(5)))
  const float=n=>{const b=Buffer.alloc(4);b.writeFloatLE(n);return b}
  // Geyser.configuration: the per-instance eruption parameters written by the game.
  const configuration=block(float(1660.4156),float(165.70667),float(0.42167616),float(113645.95),float(0.6344382))
  const bytes=Buffer.concat([Buffer.alloc(12),int(3),
    group('Asteroid',0,text('WorldContainer'),world,text('AsteroidGridEntity'),asteroid),
    group('GeyserGeneric_steam',10,text('Geyser'),block(configuration)),group('OilWell',30)])
  const fields=(...items)=>items.map(([name,code])=>({name,code}))
  const cluster=readCluster(bytes,new Map([
    ['WorldContainer',fields(['id',6],['worldOffset',14],['worldSize',14],['m_worldTraitIds',20])],
    ['AsteroidGridEntity',fields(['m_name',12],['m_location',0])],
    ['AxialI',fields(['r',6],['q',6])],
    ['Geyser',[{name:'configuration',code:0,typeName:'GeyserConfigurator+GeyserInstanceConfiguration'}]],
    ['GeyserConfigurator+GeyserInstanceConfiguration',fields(['scaledRate',10],['scaledIterationLength',10],
      ['scaledIterationPercent',10],['scaledYearLength',10],['scaledYearPercent',10])]
  ]))
  assert.equal(cluster.error,undefined)
  assert.deepEqual(cluster.planets[0].location,{r:-2,q:5})
  assert.deepEqual(cluster.planets[0].traits,['traits/Geodes'])
  const vent=cluster.planets[0].vents[0]
  assert.equal(vent.tag,'GeyserGeneric_steam')
  assert.ok(Math.abs(vent.geyser.average-1660.4156/600*0.6344382)<1e-4)
  assert.ok(Math.abs(vent.geyser.erupt-165.70667*0.42167616)<1e-4)
  assert.ok(Math.abs(vent.geyser.active+vent.geyser.dormant-vent.geyser.year)<1e-4)
  assert.equal(cluster.unassigned[0].tag,'OilWell')
  assert.equal(cluster.unassigned[0].geyser,undefined)
  assert.equal(canEditGeyser(vent.geyser),false)

  // Include both the rolls used at game load and the five cached values.
  const rolls=['rateRoll','iterationLengthRoll','iterationPercentRoll','yearLengthRoll','yearPercentRoll']
  const scaled=['scaledRate','scaledIterationLength','scaledIterationPercent','scaledYearLength','scaledYearPercent']
  const config='GeyserConfigurator+GeyserInstanceConfiguration'
  const templates=new Map([
    ['WorldContainer',fields(['id',6],['worldOffset',14],['worldSize',14],['m_worldTraitIds',20])],
    ['Geyser',[{name:'configuration',code:0,typeName:config}]],
    [config,[...rolls,...scaled].map(name=>({name,code:10}))]
  ])
  const methane=block(...Array(5).fill(float(.5)),float(105),float(600),float(.5),float(75000),float(.6))
  const raw=new Uint8Array(Buffer.concat([Buffer.alloc(12),int(2),group('Asteroid',0,text('WorldContainer'),world),
    group('GeyserGeneric_methane',12,text('Geyser'),block(methane))]))
  const parsed=readCluster(raw,templates)
  const g=parsed.planets[0].vents[0].geyser
  assert.equal(prepareGeyser(g,g).writes.size,0)
  assert.equal(prepareGeyser(g,{...g,average:.1}).writes.size,2)
  assert.throws(()=>prepareGeyser(g,{...g,average:.5}),/无法准确写回/)
  assert.throws(()=>prepareGeyser(g,{...g,erupt:0}),/大于零/)
  const input={average:.1,erupt:100,idle:300,active:42000,dormant:30000}
  const copy=raw.slice()
  const view=new DataView(copy.buffer)
  writeGeysers(view,parsed,new Map([[g,input]]))
  assert.deepEqual(copy.slice(0,-40),raw.slice(0,-40))
  const reopened=readCluster(copy,templates).planets[0].vents[0].geyser
  for(const k of Object.keys(input))assert.ok(Math.abs(reopened[k]/input[k]-1)<1e-5,k)
  const limits=[[70,140],[60,1140],[.1,.9],[15000,135000],[.4,.8]]
  limits.forEach(([lo,hi],i)=>{
    const offset=copy.length-40+4*i
    assert.equal(resample(view.getFloat32(offset,true),lo,hi),view.getFloat32(offset+20,true))
  })
})

test('artifact POIs join the starmap while unrelated POI prefabs stay out',()=>{
  const int=n=>{const b=Buffer.alloc(4);b.writeInt32LE(n);return b}
  const text=s=>Buffer.concat([int(Buffer.byteLength(s)),Buffer.from(s)])
  const block=(...parts)=>{const b=Buffer.concat(parts);return Buffer.concat([int(b.length),b])}
  const group=(name,...parts)=>{
    const transform=Buffer.alloc(41)
    return Buffer.concat([text(name),int(1),block(transform,int(parts.length/2),...parts)])
  }
  // Space junk is saved as ArtifactPOIClusterGridEntity, not the harvestable variant.
  const bytes=Buffer.concat([Buffer.alloc(12),int(3),
    group('ArtifactSpacePOI_GravitasSpaceStation1',text('ArtifactPOIClusterGridEntity'),block(block(int(2),int(7)))),
    group('HarvestableSpacePOI_SatelliteField',text('HarvestablePOIClusterGridEntity'),block(block(int(-3),int(4)))),
    group('MinnowImperativePOIA',text('MinnowImperativePOIClusterGridEntity'),block(block(int(1),int(1))))])
  const fields=(...items)=>items.map(([name,code])=>({name,code}))
  const cluster=readCluster(bytes,new Map([
    ['ArtifactPOIClusterGridEntity',fields(['m_location',0])],
    ['HarvestablePOIClusterGridEntity',fields(['m_location',0])],
    ['MinnowImperativePOIClusterGridEntity',fields(['m_location',0])],
    ['AxialI',fields(['r',6],['q',6])]
  ]))
  assert.equal(cluster.error,undefined)
  assert.deepEqual(cluster.points,[
    {r:2,q:7,tag:'ArtifactSpacePOI_GravitasSpaceStation1'},
    {r:-3,q:4,tag:'HarvestableSpacePOI_SatelliteField'}
  ])
})

test('cycle edits reach the summary header and GameClock',async()=>{
  const file=makeClockSave()
  const source=await openSave(new Blob([file]),[])
  assert.equal(source.info.cycles,42)
  assert.equal(source.cycleSeconds,262.5)
  const edited=await source.encode(source.map.cells,()=>[293.15,1000],undefined,{cycle:500})
  const reopened=await openSave(edited,[])
  assert.equal(reopened.info.cycles,500)
  assert.equal(reopened.cycleSeconds,262.5)
  const bytes=new Uint8Array(await edited.arrayBuffer())
  // The directory also names the template, so take the component occurrence in the payload.
  const at=Buffer.from(bytes).lastIndexOf('GameClock')
  assert.ok(at>0)
  assert.equal(new DataView(bytes.buffer).getInt32(at+25,true),500)
  await assert.rejects(source.encode(source.map.cells,()=>[1,2],undefined,{cycle:-1}),/周期/)
})

test('pedestals read nested artifacts, including unanalysed poses, without consuming neighbours',()=>{
  const int=n=>{const b=Buffer.alloc(4); b.writeInt32LE(n); return b}
  const block=b=>Buffer.concat([int(b.length),b])
  const text=s=>block(Buffer.from(s))
  const record=(name,data)=>Buffer.concat([Buffer.alloc(41),int(1),text(name),block(data)])
  const pedestal=contents=>record('Storage',Buffer.concat([Buffer.from([1]),...contents]))
  const artifact=(id,charmed)=>pedestal([int(1),text(id),record('SpaceArtifact',Buffer.from([charmed]))])
  const group=Buffer.concat([artifact('artifact_okayxray',1),pedestal([int(0)]),
    pedestal([int(1),int(100)]),artifact('artifact_vhs',0)])
  const data=Buffer.concat([Buffer.alloc(12),int(1),text('GravitasPedestal'),int(4),block(group)])
  const {objects}=readScenery(data,new Map([['Storage',[{name:'shouldSaveItems',code:3}]],
    ['SpaceArtifact',[{name:'loadCharmed',code:3}]]]),4,4)
  assert.deepEqual(objects.map(o=>o.displayItem),['artifact_okayxray_entombed',undefined,undefined,'artifact_vhs'])
})

test('building drags follow turns, interpolate gaps and avoid overlapping footprints',()=>{
  assert.deepEqual(buildPath(10,[21,24,44],24,1,1,false),[21,22,23,24,34,44])
  assert.deepEqual(buildPath(10,[21],54,1,1,false),[21,32,43,54])
  assert.deepEqual(buildPath(10,[21,25],45,2,2,false),[21,23,25,45])
  assert.deepEqual(buildPath(10,[21,24],44,1,1,true),[21,22,23,24])
  assert.deepEqual(buildPath(10,[21,24],63,1,2,true),[21,41,61])
})
