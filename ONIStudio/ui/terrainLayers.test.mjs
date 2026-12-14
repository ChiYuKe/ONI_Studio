import assert from 'node:assert/strict'
import test from 'node:test'
import {spriteLayer} from './src/terrainLayers.ts'

function sorted(tags){
  return tags.map(tag=>({tag})).sort((a,b)=>spriteLayer(a)-spriteLayer(b)).map(o=>o.tag)
}

test('lab windows stay behind the poster and desk regardless of prefab group order',()=>{
  for(const window of ['propgravitaslabwindow','propgravitaslabwindowhorizontal','facilitybackwallwindow']){
    const furniture=['gravitasposterplants','gravitasdesk']
    assert.deepEqual(sorted([...furniture,window]),[window,...furniture])
    assert.deepEqual(sorted([window,...furniture]),[window,...furniture])
    assert.deepEqual(sorted([window,...furniture,'propgravitaslabwall']),['propgravitaslabwall',window,...furniture])
  }
})

test('wall-mounted props and decorative windows keep their building order between backwalls and glass tiles',()=>{
  const props=['gravitasfridge','propfacilitywalldegree','flowervasewall','propgravitasdecorativewindow']
  assert.deepEqual(sorted(['glasstile',...props,'propgravitaslabwall']),['propgravitaslabwall',...props,'glasstile'])
})
