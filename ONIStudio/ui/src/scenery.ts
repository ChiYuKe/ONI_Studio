import {readFace} from './entities.ts'
import {activeDuringCycle,hasLoop} from './terrainLoops.ts'
import {fields,Reader,type Templates} from './cluster.ts'
import {plantTags,readPlantComponent,type PlantPart,type PlantState} from './terrainPlants.ts'
import {isGeyser,motionTags,readMotionComponent,type MotionState} from './terrainMotion.ts'

export type Placement={tag:string,x:number,row:number,orientation:number,bakedKey?:string,displayItem?:string,facade?:string,plant?:PlantState,doorPose?:'sealed'|'closed'|'open'|'locked',
  motion?:MotionState,renderPlant?:{tag:string,parts:PlantPart[],order:number},renderMotion?:{tag:string,part:string},
  z?:number,connections?:number,face?:string[],operating?:boolean,disabled?:boolean,element?:number,temperature?:number}
const biome=[0,1,2,3,4,5,5,3,6,7,8,9,10,11,12,7,3,13,0,0,0,14,15,16,4,6,18,17]
// Keep saved Space polygons distinct from unassigned cells between worlds (255).
const spaceBackground=254
export function zoneBackground(zone:number) {
  return zone===7?spaceBackground:biome[zone]??0
}

// Worldgen prefabs that have not spawned yet (for example geysers on a planet
// the colony has not visited) live in SaveGame.WorldGenSpawner.spawnInfos
// instead of the saved scene. Their coordinates are global and bottom-up.
// Only geysers are added to the map: the other templates include unrevealed
// ruins and plants whose state is not serialized until the game spawns them.
export function readPendingGeysers(reader:Reader,templates:Templates,width:number,height:number) {
  const geysers:Placement[]=[]
  try {
    fields(reader,templates,'WorldGenSpawner',undefined,(name,list,count)=>{
      if(name!=='spawnInfos')return
      for(let i=0;i<count;i++){
        const info=fields(list.block(list.int()),templates,'TemplateClasses.Prefab')
        const tag=String(info.get('id')??'').toLowerCase()
        const x=Number(info.get('location_x')),y=Number(info.get('location_y'))
        if(!isGeyser(tag) || !Number.isInteger(x) || !Number.isInteger(y) || x<0 || x>=width || y<0 || y>height)continue
        // A spawned geyser sits at x + 0.5, row = height - y - 0.01. No state
        // machine exists yet, so let motionBank choose the inactive bank.
        geysers.push({tag,x:x+.5,row:height-y-.01,orientation:Number(info.get('rotationOrientation'))||0,motion:{states:[]}})
      }
    })
  } catch { /* An unknown spawner layout must not hide the placed scene. */ }
  return geysers
}

// Rasterize the saved Voronoi polygons once at cell resolution. No game simulation required.
function zonesFromSave(reader:Reader,templates:Templates,width:number,height:number,zones:Uint8Array,types:Uint8Array) {
  fields(reader,templates,reader.string(),f=>f.name==='worldDetail',(name,list,count)=>{
    if (name!=='overworldCells') return
    for (let n=0;n<count;n++) {
      const cell=list.block(list.int()), points:number[][]=[]
      const values=fields(cell,templates,'Klei.WorldDetailSave+OverworldCell',f=>f.name==='poly',(key,verts,len)=>{
        if (key==='vertices') for (let i=0;i<len;i++) points.push([verts.float(),height-verts.float()])
      })
      const zone=Number(values.get('zoneType'))
      if (!points.length || !Number.isFinite(zone)) continue
      const ys=points.map(v=>v[1])
      const stop=Math.min(height,Math.ceil(Math.max(...ys)))
      for(let y=Math.max(0,Math.floor(Math.min(...ys)));y<stop;y++) {
        const xs:number[]=[]
        let [a,b]=points.at(-1)!
        for(const [x,t] of points) {
          if ((b>y+.5)!==(t>y+.5)) xs.push(a+(x-a)*(y+.5-b)/(t-b))
          a=x; b=t
        }
        xs.sort((a,b)=>a-b)
        for(let i=1;i<xs.length;i+=2) {
          const start=Math.max(0,Math.round(xs[i-1])),end=Math.min(width,Math.round(xs[i]))
          if (end>start) {
            zones.fill(zoneBackground(zone),y*width+start,y*width+end)
            types.fill(zone<biome.length?zone:3,y*width+start,y*width+end)
          }
        }
      }
    }
  })
}

export function readScenery(bytes:Uint8Array,templates:Templates,width:number,height:number) {
  const reader=new Reader(bytes), objects:Placement[]=[],zones=new Uint8Array(width*height).fill(255)
  const types=new Uint8Array(width*height).fill(7)
  const pending:Placement[]=[]
  let pod:Placement|undefined
  try {
    reader.take(12)
    for(let groups=reader.int();groups>0;groups--) {
      const tag=reader.string().toLowerCase(), count=reader.int(),group=reader.block(reader.int())
      try {
        for(let i=0;i<count;i++) {
          const x=group.float(),row=height-group.float(),z=group.float()
          group.take(29)
          const object:Placement={tag,x,row,z,orientation:0}
          if(tag==='spacetree' || tag==='spacetreebranch' || plantTags.has(tag) || tag==='foresttreebranch' || tag==='seatreebranch')object.plant={}
          if(motionTags.has(tag) || isGeyser(tag) || hasLoop(tag))object.motion={states:[]}
          let blocked=false,connected=false
          for(let n=group.int();n>0;n--) {
            const name=group.string(),block=group.block(group.int())
            if(name==='Storage' && (tag==='gravitaspedestal' || tag==='itempedestal') && templates.has(name)){
              // Storage.Serialize appends a count and nested SaveLoadRoot records after template fields.
              // SingleEntityReceptacle holds one item. Keep its transform relative to the pedestal.
              try{
                fields(block,templates,name)
                if(block.int()===1){
                  object.displayItem=block.string().toLowerCase()
                  if(object.displayItem.startsWith('artifact_')){
                    block.take(41) // nested transform and save flags, same as the outer object
                    for(let k=block.int();k>0;k--){
                      const component=block.string(),data=block.block(block.int())
                      if(component==='SpaceArtifact' && fields(data,templates,component).get('loadCharmed')===true)
                        object.displayItem+='_entombed'
                    }
                  }
                }
              }catch{ /* A truncated optional inventory must not hide the pedestal or its neighbours. */ }
            }
            if(object.plant){
              try{readPlantComponent(object.plant,name,block)}catch{ /* Optional plant metadata varies across saves. */ }
            }
            if(object.motion){
              try{readMotionComponent(object.motion,name,block)}catch{ /* Optional state payload varies across saves. */ }
            }
            if(tag==='geothermalvententity' && (name==='GeothermalVent' || name==='ConnectionManager')){
              try {
                const values=fields(block,templates,name)
                if(name==='GeothermalVent')blocked=values.get('progress')===1
                else connected=values.get('connected')===true
              } catch { /* Older saves use the unobstructed, disconnected vent. */ }
            }
            if(object.motion && (name==='Operational' || name==='BuildingEnabledButton')){
              try {
                const values=fields(block,templates,name)
                if(name==='Operational')object.operating=activeDuringCycle(values)
                else object.disabled=values.get('buildingEnabled')===false
              } catch { /* Keep the static pose when activity data is unavailable. */ }
            }
            if(name==='Accessorizer' && (tag==='minion' || tag==='bionicminion'))
              object.face=readFace(block,templates)
            if(name==='PrimaryElement'){
              try {
                const data=fields(block,templates,name)
                const element=data.get('ElementID'),temperature=data.get('_Temperature')
                if(typeof element==='number')object.element=element
                if(typeof temperature==='number' && Number.isFinite(temperature) && temperature>=0)object.temperature=temperature
              } catch { /* Optional object properties must not discard a prefab group. */ }
            }
            if(name==='Rotatable' && block.view.byteLength>=4) object.orientation=block.int()
            if(name==='KAnimGraphTileVisualizer'){
              try {
                const connections=fields(block,templates,name).get('_connections')
                if(typeof connections==='number') object.connections=connections
              } catch { /* Older saves can omit the visualizer payload. */ }
            }
            if(tag==='poibunkerexteriordoor' && name==='Door'){
              try {
                const door=fields(block,templates,name),state=door.get('controlState')
                object.doorPose=door.get('hasBeenUnsealed')!==true?'sealed':state===1?'open':state===2?'locked':'closed'
              } catch { /* Older door records default to the sealed pose. */ }
            }
            if(tag==='savegame' && name==='WorldGenSpawner')
              pending.push(...readPendingGeysers(block,templates,width,height))
            if(name==='BuildingFacade'){
              try {
                const facade=fields(block,templates,name).get('currentFacade')
                if(typeof facade==='string' && facade) object.facade=facade
              } catch { /* Optional skin data must not discard the rest of the prefab group. */ }
            }
          }
          if (!(x>=0 && row>=0 && x<width && row<=height)) continue
          if(tag==='geothermalvententity')
            object.bakedKey='geothermalvententity:'+(blocked?'blocked':connected?'connected':'open')
          objects.push(object)
          if (tag==='headquarters' || (!pod && tag==='exobaseheadquarters')) pod={...object,row:row-1.5}
        }
      } catch { /* Other prefab groups have their own length boundaries. */ }
    }
    zonesFromSave(reader,templates,width,height,zones,types)
  } catch { /* Older saves can omit the optional world detail section. */ }
  objects.push(...pending)
  return {objects,zones,types,pod}
}
