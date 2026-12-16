import type {Reader} from './cluster'
import type {Placement} from './scenery'

// World objects whose KAnim is played by the terrain renderer instead of the
// static sprite atlas. Plants with growth data keep their own pipeline.
export type MotionState={states:string[]}
export type MotionPlacement={tag:string,part:string}
export const motionTags=new Set([
  'smallreefgeyser','underwatervent','warpconduitsender','warpreceiver',
  // Prefabs the sprite atlas never included: without their KAnim they render as
  // nothing at all, so the terrain view played them from the game assets instead.
  'filamentplant','musselsprout','watercups','toeplant','swamplilyflower',
  // The urchin plant is a crop in game, but the map shows its bloom loop so the
  // plant keeps the silhouette of the sprite atlas it replaces.
  'urchinplant',
  // The sap tree keeps its own state machine, and the critter trap swaps between
  // an open mouth, a digesting loop and a harvestable bloom.
  'saptree','crittertrapplant'
])

// Every machine state the prefab saved. Bank choice below only looks at keywords,
// so a renamed or extra machine cannot hide the state the artwork needs.
export function readMotionComponent(motion:MotionState,name:string,data:Reader){
  if(name!=='StateMachineController' || data.int()!==20)return
  const list=data.block(data.int())
  for(let n=list.int();n>0;n--){
    list.int()
    list.string()
    list.string()
    motion.states.push(list.string())
    // The trailing parameter block has its own length; consume it to reach the next machine.
    list.block(list.int())
  }
}

export function isGeyser(tag:string){
  return tag.startsWith('geysergeneric_') || tag==='smallreefgeyser' || tag==='underwatervent'
}

// Placed entities with even widths are centred between the two middle cells.
export function geyserOffset(tag:string){
  if(tag==='smallreefgeyser' || tag.startsWith('geysergeneric_molten_') || tag.endsWith('_volcano'))return 0
  return isGeyser(tag) ? .5 : 0
}

export function overviewGeysers(objects:Placement[]){
  return objects.filter(o=>isGeyser(o.tag)).map(o=>{
    const part=o.tag==='smallreefgeyser'?'exhale_loop':o.tag==='underwatervent'?'erupting':'erupt'
    return {...o,renderMotion:{tag:o.tag,part}}
  })
}

// The game banks are named after the animation state, not the machine state.
export function motionBank(tag:string,states:string[]=[]){
  const value=states.join(' ')
  if(tag.startsWith('geysergeneric_')){
    if(value.includes('pre_erupt') || value.includes('post_erupt'))return 'shake'
    return value.includes('erupting')?'erupt':'inactive'
  }
  if(tag==='smallreefgeyser')return value.includes('inhale')?'inhale_loop':value.includes('exhale')?'exhale_loop':'inactive'
  if(tag==='underwatervent')return value.includes('erupting')?'erupting':value.includes('blocked')?'blocked':'idle'
  if(tag==='warpconduitsender')return value.includes('sending')?'sending_loop':value.includes('working')?'working_loop':
    value.includes('idle')?'idle':'off'
  if(tag==='warpreceiver')return value.includes('printing')?'printing_loop':value.includes('off')?'off':'idle'
  // Ornamental plants have a single idle loop; the wilted ones keep their pose.
  if(tag==='musselsprout' || tag==='filamentplant')return 'idle'
  if(tag==='watercups' || tag==='toeplant')return value.includes('wilt')?'wilt1':'idle'
  if(tag==='swamplilyflower')return 'object'
  if(tag==='urchinplant')return value.includes('wilt')?'wilt1':'idle_full'
  // A withered sap tree stays a single frame; everything else loops the idle bank.
  if(tag==='saptree')return value.includes('wither')?'withered':'idle'
  if(tag==='crittertrapplant'){
    if(value.includes('digest'))return 'digesting_loop'
    if(value.includes('harvest') || value.includes('fruiting'))return 'harvestable_loop'
    if(value.includes('trap') && !value.includes('open'))return 'trap'
    return 'idle_open'
  }
  return undefined
}

export function motionKey(tag:string,part:string){
  return `${tag}/${part}`
}

export function motionPlacements(objects:Placement[]){
  return objects.map(o=>{
    if(!o.motion && !isGeyser(o.tag))return o
    const part=motionBank(o.tag,o.motion?.states)
    return part?{...o,renderMotion:{tag:o.tag,part}}:o
  })
}
