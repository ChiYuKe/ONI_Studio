import {registerGeyser} from './geyserEdit.ts'
import {registerPlanetClimate} from './climateEdit.ts'

export type Templates = Map<string,{name:string,code:number,typeName?:string}[]>
export type Location = {r:number,q:number}
// Eruption cycle stored by the geyser itself: iteration length in seconds, active fraction and
// the long-term rate in kg per 600-second cycle. Values come from the save, not the prefab.
export type Geyser = {
  iteration:number,erupt:number,idle:number,year:number,active:number,dormant:number,
  rate:number,activeRate:number,burst:number,average:number
}
export type Vent = {tag:string,x:number,y:number,geyser?:Geyser}
export type Planet = {
  id:number,name:string,type:string,icon:string,location?:Location,start:boolean,discovered:boolean,visited:boolean,
  x:number,y:number,width:number,height:number,sunlight?:number,radiation?:number,
  sunlightTrait?:string,radiationTrait?:string,
  traits:string[],stories:string[],seasons:string[],vents:Vent[]
}
export type Cluster = {planets:Planet[],points:(Location & {tag:string,open?:boolean})[],unassigned:Vent[],error?:string}

export class Reader {
  view:DataView
  pos=0
  decoder=new TextDecoder()
  constructor(bytes:Uint8Array) {this.view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)}
  take(n:number) {
    const p=this.pos
    if(n<0 || !Number.isInteger(n) || p+n>this.view.byteLength) throw Error('存档区块长度无效')
    this.pos+=n
    return p
  }
  int(){return this.view.getInt32(this.take(4),true)}
  float(){return this.view.getFloat32(this.take(4),true)}
  string(){
    const n=this.int()
    if(n===-1)return ''
    return this.decoder.decode(new Uint8Array(this.view.buffer,this.view.byteOffset+this.take(n),n))
  }
  block(n:number){
    return new Reader(new Uint8Array(this.view.buffer,this.view.byteOffset+this.take(n),n))
  }
}

type Fields = Map<string,number|string|boolean|string[]|number[]|Fields>

// Read only the fields needed by the atlas. All unrelated objects stay in the original byte stream.
// Nested objects are skipped unless `expand` names them, so world and entity data stay cheap.
export function fields(reader:Reader,templates:Templates,type:string,expand?:(field:{name:string,code:number,typeName?:string})=>boolean,
  onList?:(name:string,list:Reader,count:number)=>void, offsets?:Map<string,number>) {
  const result:Fields=new Map()
  for(const field of templates.get(type)??[]){
    const {name,code}=field
    offsets?.set(name,reader.view.byteOffset+reader.pos)
    if(code===3) result.set(name,!!reader.view.getUint8(reader.take(1)))
    else if(code===6 || code===13) result.set(name,reader.int())
    else if(code===10) {
      result.set(name,reader.float())
    }
    else if(code===12) result.set(name,reader.string())
    else if(code===14) result.set(name,[reader.int(),reader.int()])
    else if(code===0){
      const length=reader.int()
      if(length<0) continue
      const nested=reader.block(length)
      if(name==='m_location'){
        const axial=fields(nested,templates,'AxialI')
        result.set(name,[Number(axial.get('r')),Number(axial.get('q'))])
      } else if(field.typeName && expand?.(field)) result.set(name,fields(nested,templates,field.typeName,expand,onList,offsets))
    } else if([17,19,20,21,22].includes(code)){
      const length=reader.int(),count=reader.int()
      if(count<0) continue
      const list=reader.block(length)
      onList?.(name,list,count)
      if(['m_worldTraitIds','m_storyTraitIds','m_seasonIds'].includes(name)){
        if(count>10000) throw Error('特质列表长度异常')
        result.set(name,Array.from({length:count},()=>list.string()))
      }
    } else reader.take([0,1,1,1,2,2,4,4,8,8,4,8,0,4,8,8,12][code])
  }
  return result
}

const SECONDS_PER_CYCLE=600
// Geyser.configuration stores the final per-instance eruption parameters: scaled rate per cycle,
// iteration length and percent, year length and percent. Without them the geyser is unknown.
function eruption(configuration:Fields|undefined) {
  const number=(key:string)=>{
    const value=configuration?.get(key)
    return typeof value==='number'&&Number.isFinite(value)?value:undefined
  }
  const rate=number('scaledRate'),iteration=number('scaledIterationLength'),fraction=number('scaledIterationPercent')
  const year=number('scaledYearLength'),yearFraction=number('scaledYearPercent')
  if(rate===undefined||iteration===undefined||fraction===undefined||year===undefined||yearFraction===undefined) return
  if(rate<0||iteration<=0||year<=0||fraction<0||fraction>1||yearFraction<0||yearFraction>1) return
  const perCycle=rate/SECONDS_PER_CYCLE
  return {rate,iteration,erupt:iteration*fraction,idle:iteration*(1-fraction),
    year,active:year*yearFraction,dormant:year*(1-yearFraction),
    activeRate:perCycle,burst:fraction>0?perCycle/fraction:0,average:perCycle*yearFraction} satisfies Geyser
}

export function readCluster(bytes:Uint8Array,templates:Templates):Cluster {
  const planets:Planet[]=[],points:Cluster['points']=[],vents:Vent[]=[]
  const manager=new Reader(bytes)
  let error:string|undefined
  try {
    manager.take(12)
    for(let groups=manager.int();groups>0;groups--){
      const tag=manager.string()
      if(!tag) break
      const count=manager.int()
      const groupLengthAt=manager.view.byteOffset+manager.pos
      const group=manager.block(manager.int())
      const vent=/^GeyserGeneric(?:_|$)|^SmallReefGeyser$|^OilWell$|Fountain/i.test(tag)
      // Artifact POIs are starmap destinations too, but they carry ArtifactPOIClusterGridEntity.
      if(!vent && !/^(Asteroid|WorldContainer|TemporalTear|HarvestableSpacePOI_|ArtifactSpacePOI_)/i.test(tag)) continue
      for(let n=0;n<count;n++){
        const x=group.float(),y=group.float()
        group.take(33)
        let world:ReturnType<typeof fields>|undefined,entity:ReturnType<typeof fields>|undefined,geyser:Geyser|undefined
        let climate:{offsets:Map<string,number>,codes:Map<string,number>,start:number,length:number,groupLength:number}|undefined
        for(let c=group.int();c>0;c--){
          const type=group.string()
          const component=group.block(group.int())
          if(type==='WorldContainer'){
            const offsets=new Map<string,number>()
            world=fields(component,templates,type,undefined,undefined,offsets)
            climate={
              offsets,
              codes:new Map((templates.get(type)??[]).map(field=>[field.name,field.code])),
              start:component.view.byteOffset,length:component.view.byteLength,groupLength:groupLengthAt
            }
          }
          if(['AsteroidGridEntity','TemporalTear','HarvestablePOIClusterGridEntity','ArtifactPOIClusterGridEntity'].includes(type))
            entity=fields(component,templates,type)
          if(vent && type==='Geyser'){
            try {
              const offsets=new Map<string,number>()
              const configuration=fields(component,templates,type,field=>field.name==='configuration',undefined,offsets).get('configuration')
              if(configuration instanceof Map)geyser=eruption(configuration)
              if(geyser)registerGeyser(geyser,tag,offsets)
            } catch {}
          }
        }
        if(vent) vents.push(geyser?{tag,x,y,geyser}:{tag,x,y})
        const coords=entity?.get('m_location') as number[]|undefined
        const location=coords?.every(Number.isInteger)?{r:coords[0],q:coords[1]}:undefined
        if(!world){
          if(location)points.push({...location,tag,...(tag==='TemporalTear'?{open:entity?.get('m_open')===true}:{})})
          continue
        }
        if(world.get('isModuleInterior'))continue
        const [width,height]=world.get('worldSize') as number[]
        const [ox,oy]=world.get('worldOffset') as number[]
        const list=(key:string)=>(world.get(key) as string[]|undefined)??[]
        const planet:Planet={id:Number(world.get('id')),name:String(entity?.get('m_name')||world.get('overrideName')||''),
          type:String(world.get('worldType')||world.get('worldName')||''),icon:String(entity?.get('m_asteroidAnim')||''),
          start:!!world.get('isStartWorld'),discovered:!!world.get('isDiscovered'),visited:!!world.get('isDupeVisited'),
          x:ox,y:oy,width,height,location,sunlight:world.get('sunlight') as number|undefined,radiation:world.get('cosmicRadiation') as number|undefined,
          sunlightTrait:world.get('sunlightFixedTrait') as string|undefined,
          radiationTrait:world.get('cosmicRadiationFixedTrait') as string|undefined,
          traits:list('m_worldTraitIds'),stories:list('m_storyTraitIds'),seasons:list('m_seasonIds'),vents:[]}
        if(climate)registerPlanetClimate(planet,climate)
        planets.push(planet)
      }
    }
  } catch(e){ error=(e as Error).message }
  const unassigned:Vent[]=[]
  for(const v of vents){
    const planet=planets.find(p=>v.x>=p.x&&v.y>=p.y&&v.x<p.x+p.width&&v.y<p.y+p.height)
    ;(planet?.vents??unassigned).push(v)
  }
  planets.sort((a,b)=>Number(b.start)-Number(a.start)||a.id-b.id)
  return {planets,points,unassigned,error}
}
