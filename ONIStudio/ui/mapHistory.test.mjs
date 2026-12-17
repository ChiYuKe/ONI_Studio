import test from 'node:test'
import assert from 'node:assert/strict'
import {mapHistory} from './src/mapHistory.ts'

const map = {version:1,width:2,height:1,cells:[0,1]}
const initial = {steps:[{map,cycle:42,entities:new Map(),geysers:new Map()}],index:0}

test('map history steps through cycle, entities, terrain and geysers in editing order',()=>{
  const edits = [
    {cycle:43},{entities:new Map([[1,'new']])},
    {map:{...map,cells:[1,1]}},{geysers:new Map([[2,{rate:5}]])}
  ]
  let state = edits.reduce(mapHistory,initial)
  assert.equal(state.steps[2].map,map)
  assert.equal(state.steps[4].entities,edits[1].entities)
  for (let i=3;i>=0;i--) {
    state = mapHistory(state,'undo')
    assert.equal(state.index,i)
    assert.deepEqual(state.steps[i],Object.assign({},initial.steps[0],...edits.slice(0,i)))
  }
  assert.equal(mapHistory(state,'undo'),state)
  for (let i=1;i<=4;i++) {
    state = mapHistory(state,'redo')
    assert.equal(state.index,i)
  }
  state = mapHistory(mapHistory(state,'undo'),{cycle:44})
  assert.equal(mapHistory(state,'redo'),state)
  assert.equal(state.steps.at(-1).geysers.size,0)
})

test('map history keeps 20 undo steps and ignores unchanged values',()=>{
  let state = initial
  for (let i=43;i<=100;i++) state = mapHistory(state,{cycle:i})
  assert.equal(state.steps.length,21)
  assert.equal(state.steps[0].cycle,80)
  assert.equal(mapHistory(state,{cycle:100}),state)
})
