import test from 'node:test'
import assert from 'node:assert/strict'
import {addBuildings} from './src/buildingSave.ts'
import {Reader} from './src/cluster.ts'

const schema=new Map(Object.entries({
  'Game+Settings':{nextUniqueID:6,gameID:6},
  KPrefabID:{InstanceID:6,serializedTags:21},
  PrimaryElement:{ElementID:13,_Temperature:10,diseaseID:0,diseaseCount:6,Units:10},
  BuildingComplete:{creationTime:10},
}).map(([type,fields])=>[type,Object.entries(fields).map(([name,code])=>({name,code}))]))
const int=n=>{const b=Buffer.alloc(4);b.writeInt32LE(n);return b}
const text=s=>Buffer.concat([int(s.length),Buffer.from(s)])
const sample=()=>Buffer.concat([text('Game+Settings'),int(42),int(7),int(0),
  Buffer.from('KSAV'),int(7),int(37),int(1),text('Ladder'),int(1),int(45),Buffer.alloc(45),
  text('Game+GameSaveData'),int(123)])

test('building groups merge, allocate distinct IDs and preserve trailing game data',()=>{
  const items=[{tag:'Ladder',i:15,element:-105943486},{tag:'Tile',i:26},{tag:'Ladder',i:38}]
  const r=new Reader(addBuildings(sample(),29,29,schema,10,10,items))
  assert.equal(r.string(),'Game+Settings')
  assert.equal(r.int(),45)
  r.take(20)
  assert.equal(r.int(),2)
  for(const [tag,indices] of [['Ladder',[0,2]],['Tile',[1]]]){
    assert.equal(r.string(),tag)
    assert.equal(r.int(),tag==='Ladder'?3:1)
    const group=r.block(r.int())
    if(tag==='Ladder')group.take(45)
    for(const n of indices){
      assert.equal(group.float(),items[n].i%10+.5)
      assert.equal(Math.floor(group.float()),9-Math.floor(items[n].i/10))
      assert.equal(group.float(),tag==='Ladder'?-19.5:-30.5)
      group.take(29)
      assert.equal(group.int(),3)
      assert.equal(group.string(),'KPrefabID')
      assert.equal(group.block(group.int()).int(),42+n)
      assert.equal(group.string(),'PrimaryElement')
      assert.equal(group.int(),24)
      assert.equal(group.int(),n===0?-105943486:493438017)
      group.take(20)
      assert.equal(group.string(),'BuildingComplete')
      assert.equal(group.block(group.int()).float(),-1)
    }
    assert.equal(group.pos,group.view.byteLength)
  }
  assert.equal(r.string(),'Game+GameSaveData')
  assert.equal(r.int(),123)
})
test('new automation bridges reload above the wires they cross',()=>{
  const reader=new Reader(addBuildings(sample(),29,29,schema,10,10,[{tag:'LogicWireBridge',i:32}]))
  reader.take(29+16)
  assert.equal(reader.string(),'Ladder')
  reader.int()
  reader.take(reader.int())
  assert.equal(reader.string(),'LogicWireBridge')
  assert.equal(reader.int(),1)
  const group=reader.block(reader.int())
  group.take(8)
  assert.equal(group.float(),-14.5)
})
test('unknown save schemas and invalid coordinates reject building writes',()=>{
  const item={tag:'Tile',i:100}
  assert.throws(()=>addBuildings(sample(),29,29,new Map(),10,10,[item]),/组件版本/)
  assert.throws(()=>addBuildings(sample(),29,29,schema,10,10,[item]),/位置无效/)
})

test('rotated building writes a Rotatable component only with a compatible schema',()=>{
  const items=[{tag:'Door',i:42,orientation:1}]
  assert.throws(()=>addBuildings(sample(),29,29,schema,10,10,items),/方向/)
  const templates=new Map(schema).set('Rotatable',[{name:'orientation',code:13}])
  const reader=new Reader(addBuildings(sample(),29,29,templates,10,10,items))
  reader.take(29+16)
  assert.equal(reader.string(),'Ladder')
  reader.int()
  reader.take(reader.int())
  assert.equal(reader.string(),'Door')
  assert.equal(reader.int(),1)
  const group=reader.block(reader.int())
  group.take(41)
  assert.equal(group.int(),4)
  assert.equal(group.string(),'Rotatable')
  assert.equal(group.block(group.int()).int(),1)
})
