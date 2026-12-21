import type {Cluster,Planet} from './cluster.ts'

// U60 WorldContainer.OnSpawn -> UpgradeFixedTraits / RefreshFixedTraits.
// Sunlight and cosmic radiation are fixed-trait levels: the game derives the
// numeric value and the runtime intensity from the trait name. Edit both the
// name and the cached integer; an arbitrary number would be overwritten on load.
export const climateKeys = ['sunlight','radiation'] as const
export type ClimateKey = typeof climateKeys[number]
export type ClimateLevel = {id:string,label:string,value:number}

export const climateLevels:Record<ClimateKey,readonly ClimateLevel[]> = {
  sunlight: [
    {id:'sunlightNone',label:'无',value:0},
    {id:'sunlightVeryVeryLow',label:'极低',value:10000},
    {id:'sunlightVeryLow',label:'很低',value:20000},
    {id:'sunlightLow',label:'低',value:30000},
    {id:'sunlightMedLow',label:'中低',value:35000},
    {id:'sunlightMed',label:'中',value:40000},
    {id:'sunlightMedHigh',label:'中高',value:50000},
    {id:'sunlightHigh',label:'高',value:60000},
    {id:'sunlightVeryHigh',label:'很高',value:80000},
    {id:'sunlightVeryVeryHigh',label:'极高',value:100000},
    {id:'sunlightVeryVeryVeryHigh',label:'最高',value:120000},
  ],
  radiation: [
    {id:'cosmicRadiationNone',label:'无',value:0},
    {id:'cosmicRadiationVeryVeryLow',label:'极低',value:62},
    {id:'cosmicRadiationVeryLow',label:'很低',value:125},
    {id:'cosmicRadiationLow',label:'低',value:187},
    {id:'cosmicRadiationMedLow',label:'中低',value:218},
    {id:'cosmicRadiationMed',label:'中',value:250},
    {id:'cosmicRadiationMedHigh',label:'中高',value:312},
    {id:'cosmicRadiationHigh',label:'高',value:375},
    {id:'cosmicRadiationVeryHigh',label:'很高',value:500},
    {id:'cosmicRadiationVeryVeryHigh',label:'极高',value:750},
  ]
}

export type PlanetClimate = Partial<Record<ClimateKey,string>>
export type PlanetClimateChanges = Map<Planet,PlanetClimate>

type ClimateSpec = {
  value:'sunlight'|'radiation'
  trait:'sunlightTrait'|'radiationTrait'
  valueField:string
  traitField:string
}
const specs:Record<ClimateKey,ClimateSpec> = {
  sunlight: {value:'sunlight',trait:'sunlightTrait',valueField:'sunlight',traitField:'sunlightFixedTrait'},
  radiation: {value:'radiation',trait:'radiationTrait',valueField:'cosmicRadiation',traitField:'cosmicRadiationFixedTrait'}
}

export type PlanetClimateLayout = {
  offsets:Map<string,number>
  codes:Map<string,number>
  start:number
  length:number
  groupLength:number
}
const layouts=new WeakMap<Planet,PlanetClimateLayout>()
export function registerPlanetClimate(planet:Planet,layout:PlanetClimateLayout){
  layouts.set(planet,layout)
}

const level=(key:ClimateKey,id:string|undefined)=>
  id===undefined?undefined:climateLevels[key].find(item=>item.id===id)

// The game only accepts its own trait identifiers. Saves written before fixed
// traits existed have no name; the integer maps back to a level on next load.
export function climateTrait(planet:Planet,key:ClimateKey){
  const spec=specs[key]
  const trait=planet[spec.trait]
  if(level(key,trait))return trait
  if(trait)return undefined
  return climateLevels[key].find(item=>item.value===planet[spec.value])?.id
}

export function climateValue(key:ClimateKey,trait:string|undefined){
  return level(key,trait)?.value
}

export function canEditPlanetClimate(planet:Planet,key:ClimateKey){
  const layout=layouts.get(planet)
  if(!layout)return false
  const spec=specs[key]
  const code=layout.codes.get(spec.valueField)
  if((code!==6 && code!==13) || !layout.offsets.has(spec.valueField))return false
  const trait=planet[spec.trait]
  return !trait || (layout.codes.get(spec.traitField)===12 && layout.offsets.has(spec.traitField))
}

/** Store a chosen fixed-trait level, or remove the override when it matches the save. */
export function choosePlanetClimate(changes:PlanetClimateChanges,planet:Planet,key:ClimateKey,trait:string){
  if(!level(key,trait))throw Error('未知的星球环境档位')
  const wanted=trait===climateTrait(planet,key)?undefined:trait
  const current=changes.get(planet)
  if(current?.[key]===wanted)return changes
  const next=new Map(changes),choice={...(current??{})}
  if(wanted===undefined)delete choice[key]
  else choice[key]=wanted
  if(Object.keys(choice).length)next.set(planet,choice)
  else next.delete(planet)
  return next
}

const encoder=new TextEncoder()
function join(parts:readonly Uint8Array[]):Uint8Array<ArrayBuffer>{
  const bytes=new Uint8Array(parts.reduce((total,part)=>total+part.length,0))
  let at=0
  for(const part of parts){bytes.set(part,at);at+=part.length}
  return bytes
}
function integer(value:number):Uint8Array<ArrayBuffer>{
  const bytes=new Uint8Array(4)
  new DataView(bytes.buffer).setInt32(0,value,true)
  return bytes
}
function stringField(value:string){
  const text=encoder.encode(value)
  return join([integer(text.length),text])
}
type Replacement={start:number,end:number,bytes:Uint8Array}

/**
 * Rewrite only the WorldContainer fields that encode the two climate levels.
 * Trait names have different lengths, so the WorldContainer component and its
 * Asteroid group both need their length prefixes adjusted. Everything else in
 * the decompressed save is copied byte-for-byte.
 */
export function writePlanetClimate(output:Uint8Array<ArrayBuffer>,cluster:Cluster,changes:PlanetClimateChanges):Uint8Array<ArrayBuffer>{
  if(!changes.size)return output
  const known=new Set(cluster.planets)
  const view=new DataView(output.buffer,output.byteOffset,output.length)
  const shift=output.byteOffset
  const edited:{start:number,end:number,bytes:Uint8Array,groupLength:number}[]=[]
  const groupDelta=new Map<number,number>()
  for(const [planet,choice] of changes){
    if(!known.has(planet))throw Error('星球不属于当前存档')
    const layout=layouts.get(planet)
    if(!layout)throw Error('该存档缺少可编辑的星球环境配置')
    const replacements:Replacement[]=[]
    for(const key of climateKeys){
      const id=choice[key]
      if(id===undefined)continue
      const value=level(key,id)
      if(!value)throw Error('未知的星球环境档位')
      const spec=specs[key]
      if(planet[spec.trait]===id && planet[spec.value]===value.value)continue
      const valueOffset=layout.offsets.get(spec.valueField)
      const code=layout.codes.get(spec.valueField)
      if(valueOffset===undefined || (code!==6 && code!==13))throw Error('当前存档不支持写入该星球环境字段')
      const start=valueOffset-shift
      if(start<layout.start-shift || start+4>layout.start-shift+layout.length)throw Error('星球环境字段位置无效')
      replacements.push({start,end:start+4,bytes:integer(value.value)})
      const oldTrait=planet[spec.trait]
      if(oldTrait && oldTrait!==id){
        const traitOffset=layout.offsets.get(spec.traitField)
        if(traitOffset===undefined || layout.codes.get(spec.traitField)!==12)throw Error('当前存档无法改写星球环境档位')
        const at=traitOffset-shift
        const length=view.getInt32(at,true)
        if(length<0 || at+4+length>layout.start-shift+layout.length)throw Error('星球环境档位数据无效')
        replacements.push({start:at,end:at+4+length,bytes:stringField(id)})
      }
    }
    if(!replacements.length)continue
    replacements.sort((a,b)=>a.start-b.start)
    const start=layout.start-shift,end=start+layout.length
    let cursor=start
    const parts:Uint8Array[]=[]
    for(const replacement of replacements){
      if(replacement.start<cursor || replacement.end>end)throw Error('星球环境字段重叠')
      parts.push(output.subarray(cursor,replacement.start),replacement.bytes)
      cursor=replacement.end
    }
    parts.push(output.subarray(cursor,end))
    const bytes=join(parts)
    edited.push({start,end,bytes,groupLength:layout.groupLength})
    groupDelta.set(layout.groupLength,(groupDelta.get(layout.groupLength)??0)+bytes.length-layout.length)
  }
  if(!edited.length)return output
  const all:Replacement[]=[]
  for(const {start,end,bytes} of edited)all.push({start:start-4,end,bytes:join([integer(bytes.length),bytes])})
  for(const [offset,delta] of groupDelta){
    const at=offset-shift
    const length=view.getInt32(at,true)+delta
    if(length<0)throw Error('星球环境写入后长度无效')
    all.push({start:at,end:at+4,bytes:integer(length)})
  }
  all.sort((a,b)=>a.start-b.start)
  let cursor=0
  const parts:Uint8Array[]=[]
  for(const replacement of all){
    if(replacement.start<cursor || replacement.end>output.length)throw Error('星球环境写入范围无效')
    parts.push(output.subarray(cursor,replacement.start),replacement.bytes)
    cursor=replacement.end
  }
  parts.push(output.subarray(cursor))
  return join(parts)
}
