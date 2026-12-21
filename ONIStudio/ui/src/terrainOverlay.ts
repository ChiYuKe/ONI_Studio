import menu from './buildMenu.json' with {type:'json'}
import {isLooseItem,sceneLayer} from './terrainLayers.ts'
import type {Placement} from './scenery'

export const overlays={
  all:['全部','#d1d9e5'],liquid:['液管','#42c7ff'],gas:['气管','#82e0ad'],
  power:['电力','#ffcd57'],logic:['自动化','#ef99ef'],solid:['运输','#ffa268'],
  wall:['背景墙','#abaaff'],building:['建筑','#6be4db'],tile:['地砖','#c5d4ec']
} as const
export type Overlay=keyof typeof overlays
const buildings=new Set(Object.values(menu).flat().map(tag=>tag.toLowerCase()))
for(const tag of ['batterymedium','batterysmart','steamturbine2','poibunkerexteriordoor','warpportal',
  'warpreceiver','geneshuffler','geothermalcontrollerentity','geothermalvententity','lonelymailbox'])buildings.add(tag)
const groups:Record<string,Overlay>={
  LiquidConduits:'liquid',LiquidConduitBridges:'liquid',GasConduits:'gas',GasConduitBridges:'gas',
  SolidConduits:'solid',SolidConduitBridges:'solid',Wires:'power',WireBridges:'power',WireBridgesFront:'power',
  LogicWires:'logic',LogicGates:'logic',LogicGatesFront:'logic',Backwall:'wall',InteriorWall:'wall',
  TileMain:'tile',GlassTile:'tile'
}

// Classify by function, not the current Z position of a moving object.
export function objectOverlay({tag,plant}:Placement):Overlay|undefined{
  const layer=sceneLayer(tag)
  if(groups[layer])return groups[layer]
  if(plant || isLooseItem(tag) || tag==='planktoncoral' || tag==='smallreefgeyser')return
  if(buildings.has(tag) || layer==='Building' || tag.startsWith('prop') || tag.startsWith('gravitas')
    || tag.startsWith('modularlaunchpadport') || tag.startsWith('monument'))return 'building'
}
