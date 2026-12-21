import type {Placement} from './scenery'
import definitions from './terrainObjects.json' with {type:'json'}
import {tiles} from './terrainFoundations.ts'

// Grid.SceneLayer, back to front. The renderer composites liquid and ground
// separately, so TileMain and higher must also use the foreground batch.
const order=[
  'Vista','Backwall','Gas','GasConduits','GasConduitBridges','LiquidConduits','LiquidConduitBridges',
  'SolidConduits','SolidConduitContents','SolidConduitBridges','Wires','WireBridges','WireBridgesFront',
  'LogicWires','LogicGates','LogicGatesFront','InteriorWall','GasFront','BuildingBack','Building',
  'BuildingUse','BuildingFront','TransferArm','Ore','Creatures','Move','Front','GlassTile','Liquid',
  'Ground','TileMain','TileFront','FXFront','FXFront2'
] as const
type Layer=typeof order[number]
const ranks=new Map<string,number>(order.map((name,i)=>[name,i]))
const layers=new Map(Object.entries(definitions).map(([tag,row])=>[tag,String(row[3])]))

// Some prefab IDs differ from their config class or the catalog describes a
// harvested product / secondary animation instead of the placed object.
const overrides:Partial<Record<Layer,string[]>>={
  Backwall:['thermalblockunderconstruction'],
  Wires:['highwattagewire','wirerefinedhighwattage','wirerubber'],
  WireBridges:['wirebridge','wirerefinedbridge','wirerubberbridge','wirerefinedbridgehighwattage','wirehighwattagerefinedbridge'],
  WireBridgesFront:['wirebridgehighwattage','wirehighwattagebridge'],
  LogicGates:['logicwirebridge','logicribbonbridge'],
  BuildingBack:['wormplant','superwormplant','crittertrapplant','dewpalm','warpportal','warpreceiver','geneshuffler',
    'basicforageplant','swampforageplant','rubberboots','icebellypoop','basicfabric','customclothing'],
  Building:['foresttree','liquidconduittemperaturesensor'],
  BuildingFront:['foresttreebranch','seatreebranch','spacetreebranch','toeplant','saltplant','spicevine'],
  Creatures:['scoutrover'],
  Move:['minion','bionicminion'],
  Front:['orbitalresearchdatabank','meat','hardskinberry','swamplilyflower','eggshell','crabshell',
    'cookedpikeapple','cookedmeat','spicenut','surfandturf','spicebread','berrypie','coldwheatbread',
    'railgunpayload','fruitcake','wormsuperfruit','rotpile','basicplantfood','powerstationtools','lettuce','wormbasicfruit'],
  FXFront2:['digplacer']
}
for(const [layer,tags] of Object.entries(overrides))for(const tag of tags)layers.set(tag,layer)
for(const [tag,kind] of Object.entries(tiles))layers.set(tag,kind==='glass'?'GlassTile':'TileMain')
const backwallWindows=new Set(['facilitybackwallwindow','propgravitaslabwindow','propgravitaslabwindowhorizontal'])
// Loose ore and debris are drawn above buildings (Grid.SceneLayer.Ore = 23).
const debris=new Set(['toxicsand','nori','solidcarbondioxide','woodlog','sand','dirt','toxicmud','regolith','katairite','ice',
  'lime','slimemold','solidchlorine','solidnuclearwaste','phosphorite','zincore','polypropylene','igneousrock','uraniumore',
  'graphite','dirtyice','palmwood','granite','carbon','fossilrock','fossilresin','fossilice','bleachstone','algae','urchin',
  'salt','siltstone','sandstone','dirtywater','crudeoil','water','sulfur','cuprite','copper','oxyrock','coquina','corallium',
  'ironore','clay','obsidian','fertilizer','snow','refinedcarbon','sedimentaryrock','lead','diamond','brineice','iron','steel',
  'glass','aluminum','goldamalgam','cinnabar','zinc','pearl','fossil','spicenut','swampfruit','pricklefruit','wormsuperfruit','mushroom',
  'solidmercury','tallow','crushedice','solidpetroleum','sucrose','rust','maficrock','cobalt','mud','gold',
  'solidcrudeoil','cobaltite','wolframite','solidoxygen','ceramic','phosphorus','aluminumore','tungsten','fullerene',
  'sugarwater','oxygen','carbondioxide','nuclearwaste','ethanol','mercury','saltwater','brine','supercoolant','naphtha',
  'hardskinberry','carrot','berrypie','cookedpikeapple','icebellypoop','plasticgasket','atmo_suit','oxygen_mask',
  'lubricationstick','rubbergasket','disposableelectrobank_rawmetal','swampforageplant','rubberboots'])

export function isLooseItem(tag:string){
  return debris.has(tag) || tag.startsWith('keepsake_') || (tag.endsWith('seed') && tag!=='gravitasposterseed') || tag.endsWith('egg')
}

export function sceneLayer(tag:string){
  if(tag.startsWith('geysergeneric_') || tag.startsWith('modularlaunchpadport'))return 'BuildingBack'
  return layers.get(tag) || (isLooseItem(tag)?'Ore':'')
}

export function prefabDepth(tag:string){
  return ranks.get(sceneLayer(tag))??ranks.get('Building')!
}

export function spriteLayer({tag,z,renderPlant}:Placement){
  // SaveLoadRoot writes the transform, including per-instance offsets for
  // branches, rocket modules and plants. Grid.GetLayerZ(layer) = -.5 - layer.
  // Ignore unset transforms and tool markers that have their own overlay pass.
  const saved=z!==undefined && z<=-1.5 && z>-order.length-.5 && tag!=='digplacer'
  const rank=saved ? -z-.5 : prefabDepth(tag)
  // Keep overlap details within their layer, even for multi-branch plants.
  if(backwallWindows.has(tag))return rank+.5
  if(!saved && renderPlant)return rank+Math.min(.9,renderPlant.order*.05)
  return rank
}

export function aboveLiquid(object:Placement){
  return spriteLayer(object)>=ranks.get('TileMain')!
}
