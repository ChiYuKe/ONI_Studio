import assert from 'node:assert/strict'
import test from 'node:test'
import {indexCellObjects} from './src/terrainInspection.ts'

const prefab=(tag,x=2.5,row=4.9,orientation=0)=>({tag,x,row,orientation})

test('overlapping utilities, backwall and loose stacks retain their layers',()=>{
  const objects=['exteriorwall','wire','logicwire','liquidconduit','gasconduit','solidconduit','algae','algae'].map(tag=>prefab(tag))
  const entries=indexCellObjects(objects,8,6).get(34)
  assert.deepEqual(entries.map(e=>e.layer),['背景墙','电力','自动化线','液管','气管','运输','物品'])
  assert.deepEqual(entries.at(-1),{layer:'物品',name:'藻类',count:2})
})

test('even footprints, rotated bridges and clipped edges use the terrain pivot',()=>{
  const cells=indexCellObjects([prefab('headquarters')],8,6)
  assert.equal(cells.size,16)
  assert.equal(cells.get(1*8+4)[0].name,'打印舱')
  assert.equal(cells.has(1*8+5),false)
  const bridge=indexCellObjects([prefab('wirebridge',0.5,0.5,1)],8,6)
  assert.deepEqual([...bridge.keys()],[0,8])
})

test('named duplicant occupies two cells, unknown objects retain tags and global records stay hidden',()=>{
  const cells=indexCellObjects(['minion','modthing','savegame'].map(tag=>prefab(tag)),8,6,
    [{name:'米玛',kind:'复制人',x:2,y:1,tag:'Minion'}])
  assert.deepEqual(cells.get(26),[{name:'米玛',layer:'复制人',count:1}])
  assert.deepEqual(cells.get(34).map(e=>e.name),['米玛','modthing'])
})
