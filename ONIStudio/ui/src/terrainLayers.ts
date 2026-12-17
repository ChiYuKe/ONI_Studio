import type {Placement} from './scenery'
import {tiles} from './terrainFoundations.ts'

// Grid.SceneLayer.Backwall prefabs. Lab windows are backwalls, while the
// decorative window and wall-mounted props belong to the building layer.
const backwalls=new Set([
  'exteriorwall','glassexteriorwall','largebackwallfarm','thermalblock',
  'propgravitaswall','propgravitaswallpurple','propgravitaswallpurplewhitediagonal',
  'propgravitaslabwall'
])
const backwallWindows=new Set(['facilitybackwallwindow','propgravitaslabwindow','propgravitaslabwindowhorizontal'])
// Utility networks sit above the backwall but behind buildings, matching
// Grid.SceneLayer.GasConduits(3) .. LogicWires(13) versus Building(19).
const networks=new Set(['wire','wirerefined','highwattagewire','wirerefinedhighwattage','wirerubber',
  'logicwire','logicribbon','logicwirebridge','logicribbonbridge','logicgateand','logicgatenot',
  'gasconduit','gasconduitradiant','insulatedgasconduit',
  'liquidconduit','liquidconduitradiant','insulatedliquidconduit','solidconduit','solidconduitinbox',
  'wirebridge','wirebridgehighwattage','wirerefinedbridge','wirerefinedbridgehighwattage','wirerubberbridge',
  'gasconduitbridge','liquidconduitbridge','solidconduitbridge'])
// Loose ore and debris are drawn above buildings (Grid.SceneLayer.Ore = 23).
const debris=new Set(['toxicsand','nori','solidcarbondioxide','woodlog','sand','dirt','toxicmud','regolith','katairite','ice',
  'lime','slimemold','solidchlorine','solidnuclearwaste','phosphorite','zincore','polypropylene','igneousrock','uraniumore',
  'graphite','dirtyice','palmwood','granite','carbon','fossilrock','fossilresin','fossilice','bleachstone','algae','urchin'])
// Plants whose art is baked instead of streamed: they belong to BuildingBack.
const staticPlants=new Set(['wormplant','saptree','dewpalm','crittertrapplant'])
const backBuildings=new Set(['geysergeneric_hot_po2','geysergeneric_murky_brine'])
// Vista set pieces are parallax backdrops: they belong behind the backwall layer,
// and the ground pass still hides them wherever rock is in front.
const vistas=new Set(['reefvista','kelpvista','beachvista','abyssvista'])

export function isLooseItem(tag:string){
  return debris.has(tag) || tag.endsWith('seed') || tag.endsWith('egg')
}

// Relative ordering within the sprite batches. Equal ranks preserve save order.
export function spriteLayer({tag,renderPlant}:Placement){
  if(vistas.has(tag))return -1
  if(backwalls.has(tag))return 0
  if(networks.has(tag))return .6
  // Window frames overlap adjacent wall panels by a few pixels.
  if(backwallWindows.has(tag))return .5
  if(tag==='glasstile')return 5
  if(tiles[tag])return 1
  if(tag.includes('ladder'))return 2
  // Travel tubes sit on BuildingFront, above ordinary machines.
  if(tag==='traveltube'||tag==='traveltubewallbridge')return 3.2
  if(renderPlant)return 2.1+renderPlant.order*.05
  if(staticPlants.has(tag))return 2.1
  if(backBuildings.has(tag))return 2.5
  // Loose ore and debris (SceneLayer.Ore = 23) and the seeds and eggs the game
  // drops on the same layer or in front of buildings (SceneLayer.Front = 26).
  if(isLooseItem(tag))return 3.6
  return tag.endsWith('port')?4:3
}
