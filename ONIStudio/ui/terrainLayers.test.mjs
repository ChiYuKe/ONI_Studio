import assert from 'node:assert/strict'
import test from 'node:test'
import {aboveLiquid,spriteLayer} from './src/terrainLayers.ts'
import {indexCellObjects,selectionTargets} from './src/terrainInspection.ts'
import {foundationCells} from './src/terrainFoundations.ts'
import {objectOverlay} from './src/terrainOverlay.ts'

test('overview groups utility crossings with their networks even under foreground tiles',()=>{
  const cases={
    liquid:['insulatedliquidconduit','liquidconduitradiant','liquidconduitbridge','contactconductivepipebridge'],
    gas:['gasconduit','gasconduitbridge'],power:['wire','wirerefinedhighwattage','wirerubberbridge'],
    logic:['logicwire','logicgateand','logicribbonbridge'],solid:['solidconduit','solidconduitbridge'],
    wall:['propgravitaslabwindow','exteriorwall'],building:['headquarters','batterysmart','liquidconditioner'],
    tile:['hydroponicfarm','meshtile','glasstile']
  }
  for(const [layer,tags] of Object.entries(cases))
    for(const tag of tags)assert.equal(objectOverlay({tag,z:-30.5}),layer,tag)
  for(const tag of ['minion','oilfloater','ice','spacetree','beachvista','savegame'])
    assert.equal(objectOverlay({tag}),undefined,tag)
})

function sorted(tags){
  return tags.map(tag=>({tag})).sort((a,b)=>spriteLayer(a)-spriteLayer(b)).map(o=>o.tag)
}

test('crossing networks and bridges follow Grid.SceneLayer in either save order',()=>{
  const expected=['exteriorwall','insulatedgasconduit','gasconduitbridge','insulatedliquidconduit',
    'contactconductivepipebridge','solidconduit','solidconduitbridge','wirerefinedhighwattage',
    'wirerefinedbridge','wirebridgehighwattage','logicwire','logicgateand','canvas',
    'geysergeneric_molten_copper','solidconduitinbox','traveltube','sand','hatchhard','minion',
    'eggshell','rocketenvelopewindowtile','tile','digplacer']
  assert.deepEqual(sorted([...expected].reverse()),expected)
  assert.deepEqual(sorted(expected),expected)
  assert.deepEqual(sorted(['logicwirebridge','logicribbon','wirerubber']),['wirerubber','logicribbon','logicwirebridge'])
})

test('tile faces cover submerged networks, while windows and machines remain below liquid',()=>{
  for(const tag of ['hydroponicfarm','rocketinteriorgasoutputport','rocketinteriorliquidinputport','floorswitch']){
    assert.equal(aboveLiquid({tag}),true,tag)
    assert.deepEqual([...foundationCells([{tag,x:1.5,row:.99}],3,1)],[0,1,0])
  }
  for(const tag of ['glasstile','rocketenvelopewindowtile','liquidconditioner','liquidconduit','minion'])
    assert.equal(aboveLiquid({tag}),false,tag)
})

test('same-cell clicks start at the visible face and cycle down through utility layers',()=>{
  const objects=['logicwire','hydroponicfarm','wire','liquidconduit','logicgateand','gasconduit']
    .map(tag=>({tag,x:1.5,row:1.99}))
  const entries=indexCellObjects(objects,4,4).get(5)
  assert.deepEqual(selectionTargets(entries,4,4).map(t=>t.object.tag),
    ['hydroponicfarm','logicgateand','logicwire','wire','liquidconduit','gasconduit'])
})

test('placed plants and their branches use scene layers rather than the harvested item layer',()=>{
  assert.deepEqual(sorted(['spacetreebranch','spacetree','generator','sand']),
    ['spacetree','generator','spacetreebranch','sand'])
  assert.ok(spriteLayer({tag:'gasgrass',renderPlant:{order:0}})>spriteLayer({tag:'generator'}))
})

test('saved depth separates identical plants and preserves fractional branch offsets in both modes',()=>{
  const plant={tag:'coldwheat',x:1.5,row:2.99}
  const rear={...plant,z:-18.5},front={...plant,z:-21.5}
  const machine={...plant,tag:'generator',z:-19.5}
  const entries=indexCellObjects([front,machine,rear],5,5).get(11)
  assert.deepEqual(selectionTargets(entries,5,5).map(t=>t.object),[front,machine,rear])
  const branch={tag:'spacetreebranch',z:-21.82}
  assert.ok(spriteLayer({...branch,renderPlant:{order:8}})<spriteLayer({...branch,z:-21.98}))
  for(const z of [0,NaN,Infinity,-100,undefined])assert.equal(spriteLayer({...machine,z}),19)
  assert.equal(aboveLiquid({tag:'digplacer',z:-.65}),true)
})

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
