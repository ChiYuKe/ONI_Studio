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

// Relative ordering within the sprite batches. Equal ranks preserve save order.
export function spriteLayer({tag,renderPlant}:Placement){
  if(backwalls.has(tag))return 0
  // Window frames overlap adjacent wall panels by a few pixels.
  if(backwallWindows.has(tag))return .5
  if(tag==='glasstile')return 5
  if(tiles[tag])return 1
  if(tag.includes('ladder'))return 2
  if(renderPlant)return 2.1+renderPlant.order*.05
  return tag.endsWith('port')?4:3
}
