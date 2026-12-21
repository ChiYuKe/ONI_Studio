import test from 'node:test'
import assert from 'node:assert/strict'
import {plantFrame,plantPlacements,readPlantComponent} from './src/terrainPlants.ts'
import {Reader} from './src/cluster.ts'

const at=(tag,x,row,plant={})=>({tag,x,row,orientation:0,plant})
const int=n=>{const b=Buffer.alloc(4);b.writeInt32LE(n);return b}
const block=(...data)=>{const b=Buffer.concat(data);return Buffer.concat([int(b.length),b])}
const text=s=>block(Buffer.from(s))

test('read only bounded state parameters, including branch number and parent',()=>{
  const state={}
  const machine=(type,key,value)=>Buffer.concat([int(0),text(type+'+Instance'),int(-1),text('root.mature.healthy.growing.wild'),
    block(int(1),block(text('IntParameter'),text(key),int(value)))])
  const data=Buffer.concat([int(20),block(int(2),machine('PlantBranch','Trunk',53),machine('SeaTreeBranch','BranchNumber',8))])
  readPlantComponent(state,'StateMachineController',new Reader(data))
  assert.deepEqual(state,{trunk:53,number:8,state:'root.mature.healthy.growing.wild'})
  const legacy={}
  readPlantComponent(legacy,'StateMachineController',new Reader(int(17)))
  assert.deepEqual(legacy,{})
})

test('the seven arbor slots use the parent pivot and keep original placement intact',()=>{
  const tree=at('foresttree',5.5,10.99,{id:81})
  const offsets=[[-1,0],[-1,1],[-1,2],[0,2],[1,2],[1,1],[1,0]]
  const branches=offsets.map(([x,y])=>at('foresttreebranch',tree.x+x,tree.row-y,{trunk:81}))
  const other=at('foresttree',7.5,10.99,{id:82})
  const sample=[...branches,other,tree,at('foresttreebranch',35,18)]
  const before=structuredClone(sample)
  const result=plantPlacements(sample)
  assert.equal(result.length,9)
  for(const [index,slot] of [...'abcdefg'].entries()){
    assert.equal(result[index].renderPlant.parts[0].name,`branch_${slot}_idle_full`)
    assert.equal(result[index].x,tree.x)
    assert.equal(result[index].row,tree.row)
  }
  assert.deepEqual(sample,before)
})

test('sea tree segments start two cells above the root, with a separate growing fruit and eighth tip',()=>{
  const result=plantPlacements([at('seatree',1.5,12.99),at('seatreebranch',1.5,10.99,{maturity:3,fruit:1.5}),
    at('seatreebranch',1.5,3.99,{maturity:3,fruit:3}),at('seatreebranch',1.5,9.99,{number:2,maturity:1,fruit:0})])
  const parts=result.map(o=>o.renderPlant.parts)
  assert.deepEqual(parts.map(a=>a.map(p=>p.name)),[['idle_full'],['branch_idle','bulb_meter_grow'],['end_branch_idle','bulb_meter_ready'],['branch_grow']])
  assert.equal(plantFrame(parts[1][1],5),2)
  assert.equal(plantFrame(parts[2][1],41),undefined)
  assert.equal(plantFrame(parts[3][0],5),1)
})

test('saved mature crop determines growth frame and wilt stage for this save',()=>{
  const parts=plantPlacements([at('sealettuce',1,2,{state:'root.alive.fruiting',maturity:6}),
    at('sealettuce',2,2,{state:'root.alive.idle',maturity:3}),at('sealettuce',3,2,{state:'root.alive.wilting',maturity:5})])
    .map(o=>o.renderPlant.parts[0])
  assert.deepEqual(parts.map(p=>p.name),['idle_full','grow','wilt2'])
  assert.equal(plantFrame(parts[1],7),3)
})

test('gas grass uses the saved growth stage and holds the final wilt pose',async()=>{
  const {gasGrassCycles}=await import('./src/gasGrassGrowth.generated.ts')
  const {readFileSync}=await import('node:fs')
  const banks=JSON.parse(readFileSync(new URL('./public/terrain/gasgrass.json',import.meta.url)))
  const grass=(fraction,state='root.alive.wilting')=>at('gasgrass',3,5,{state,maturity:fraction*gasGrassCycles})
  const parts=plantPlacements([grass(.2),grass(.82),grass(1),grass(.4,'root.alive.idle'),grass(1,'root.alive.fruiting')])
    .map(o=>o.renderPlant.parts[0])
  assert.deepEqual(parts.map(p=>p.name),['wilt1','wilt2','wilt3','grow','idle_full'])
  for(const {name} of parts){
    const bank=banks.find(b=>b.name===name)
    assert.ok(bank.frames.every(frame=>frame.length>0))
    assert.equal(bank.frames.length===1,name.startsWith('wilt'))
  }
  assert.equal(parts[3].percent,.4)
})

test('reef corals pick their bank from the saved state instead of the atlas frame',()=>{
  const state={}
  const coral=Buffer.concat([int(0),text('OxyCoral+Instance'),int(-1),text('root.producing'),block(int(0))])
  readPlantComponent(state,'StateMachineController',new Reader(Buffer.concat([int(20),block(int(1),coral)])))
  assert.equal(state.state,'root.producing')

  const parts=plantPlacements([
    at('oxycoral',1.5,20,{state:'root.producing'}),
    at('oxycoral',2.5,20,{state:'root.noProducing.noLight'}),
    at('oxycoral',3.5,20,{state:'root.noProducing.wilted'}),
    at('planktoncoral',4.5,20,{state:'root.alive.fruiting',maturity:4}),
    at('planktoncoral',5.5,20,{state:'root.alive.wilting',maturity:1}),
    at('planktoncoral',6.5,20,{state:'root.alive.idle',maturity:2})
  ]).map(o=>o.renderPlant.parts)
  assert.deepEqual(parts.map(part=>part.map(p=>p.name)),
    [['oxygen_idle_loop'],['idle_loop'],['wilt'],['idle_full'],['wilt1'],['grow']])
  // The Flue Coral reports no maturity: both of its live states loop the bank.
  assert.equal(plantFrame(parts[0][0],126),undefined)
  assert.equal(plantFrame(parts[1][0],112),undefined)
  // The Starnacle is a standard crop, so growth still selects a single frame.
  assert.equal(plantFrame(parts[5][0],5),2)
})

test('dew palms and worm plants loop their mature sheet and keep wilt stages',()=>{
  const parts=plantPlacements([
    at('dewpalm',89.5,147.99),
    at('dewpalm',110.5,145.99,{state:'root.alive.wilting',maturity:0}),
    at('wormplant',481.5,221.99),
    at('wormplant',484.5,224.99,{state:'root.alive.wilting',maturity:0.9}),
    at('wormplant',486.5,221.99,{state:'root.alive.fruiting',maturity:2})
  ]).map(o=>o.renderPlant.parts[0])
  // The fruiting sibling reports Maturity 2, so the wilted 0.9 plant is at 45%.
  assert.deepEqual(parts.map(p=>p.name),['idle_full','wilt1','basic_idle_full','basic_wilt1','basic_idle_full'])
  // Without a growth percentage the whole bank loops, so these plants animate.
  for(const part of parts) assert.equal(part.percent,undefined)
  assert.equal(plantFrame(parts[0],3),undefined)
  assert.equal(plantFrame(parts[1],1),undefined)
})

test('super worm plants select their own bank prefix and skip hides them without the game',()=>{
  const parts=plantPlacements([
    at('superwormplant',20,30),
    at('superwormplant',21,30,{state:'root.alive.wilting',maturity:.8}),
    at('superwormplant',22,30,{state:'root.alive.fruiting',maturity:2})
  ]).map(o=>o.renderPlant.parts[0])
  assert.deepEqual(parts.map(p=>p.name),['super_idle_full','super_wilt1','super_idle_full'])
  // No percentage means the whole mature bank loops instead of freezing a frame.
  for(const part of parts) assert.equal(part.percent,undefined)
})

test('syrup branches share the saved parent pivot, not a neighbouring trunk',()=>{
  const left=at('spacetree',9.5,12.99,{id:1})
  const right=at('spacetree',11.5,12.99,{id:2,state:'root.harvest.prevented'})
  const branch=at('spacetreebranch',10.5,10.99,{trunk:2,state:'root.grown.healthy.trunkReadyForHarvest.idle'})
  const hidden=at('spacetreebranch',11.5,10.99,{trunk:2,state:'root.halt.hidden'})
  const wilt=at('spacetreebranch',12.5,11.99,{trunk:2,state:'root.halt.trunkWilted'})
  const placed=plantPlacements([left,right,branch,hidden,wilt])
  assert.deepEqual(placed.map(o=>o.bakedKey),['spacetree:grown','spacetree:harvest_ready',
    'spacetree:harvest_ready_branch_c','spacetree:branch_f_wilt'])
  assert.deepEqual(placed.slice(2).map(o=>[o.x,o.row]),[[11.5,12.99],[11.5,12.99]])
  assert.deepEqual([branch.x,branch.row],[10.5,10.99])
})
