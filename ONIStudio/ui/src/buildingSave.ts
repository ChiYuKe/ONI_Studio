import {Reader,type Templates} from './cluster.ts'
import definitions from './terrainObjects.json' with {type:'json'}
import catalog from './buildMenu.json' with {type:'json'}

const tags=new Set(Object.values(catalog).flat())
const layers='Backwall Gas GasConduits GasConduitBridges LiquidConduits LiquidConduitBridges SolidConduits SolidConduitContents SolidConduitBridges Wires WireBridges WireBridgesFront LogicWires LogicGates LogicGatesFront InteriorWall GasFront BuildingBack Building BuildingUse BuildingFront TransferArm Ore Creatures Move Front GlassTile Liquid Ground TileMain TileFront FXFront FXFront2'.split(' ')
const encoder=new TextEncoder()
function integer(n:number){
  const data=new Uint8Array(4)
  new DataView(data.buffer).setInt32(0,n,true)
  return data
}
function join(...parts:Uint8Array[]){
  const out=new Uint8Array(parts.reduce((sum,p)=>sum+p.length,0))
  let pos=0
  for(const p of parts){out.set(p,pos);pos+=p.length}
  return out
}
function sized(bytes:Uint8Array){return join(integer(bytes.length),bytes)}
function name(value:string){return sized(encoder.encode(value))}
function component(type:string,bytes:Uint8Array){return join(name(type),sized(bytes))}

// A new completed prefab uses its own initial state, never a neighbour's inventory or references.
function record(tag:string,id:number,x:number,y:number,selected?:number,orientation=0){
  const layer=String(definitions[tag.toLowerCase() as keyof typeof definitions][3])
  const depth=layers.indexOf(layer)+1 || 19
  const transform=new Uint8Array(41)
  const view=new DataView(transform.buffer)
  const values=[x+.5,y+.01,-depth-.5,0,0,0,1,1,1,1]
  values.forEach((v,i)=>view.setFloat32(i*4,v,true))
  const element=new Uint8Array(24)
  const fields=new DataView(element.buffer)
  const material=/Glass/.test(tag)?623986332:/Plastic|LadderFast/.test(tag)?-1142341158:
    /Wire|Generator|Battery|Pump|Switch|Sensor|Door|Metal|FirePole/.test(tag)?-1736594426:493438017
  fields.setInt32(0,selected??material,true)
  fields.setFloat32(4,293.15,true)
  fields.setInt32(8,4,true) // serialized HashedString, no disease
  fields.setFloat32(20,1,true)
  return join(transform,integer(orientation?4:3),
    orientation?component('Rotatable',integer(orientation)):new Uint8Array(),
    component('KPrefabID',join(integer(id),integer(0),integer(0))),
    component('PrimaryElement',element),component('BuildingComplete',integer(-1082130432))) // creationTime = -1f
}

export function addBuildings(output:Uint8Array<ArrayBuffer>,base:number,start:number,templates:Templates,
  width:number,height:number,items:readonly {tag:string,i:number,element?:number,orientation?:number}[]){
  const schema=(type:string)=>templates.get(type)?.map(f=>f.name+':'+f.code).join(',')
  if(schema('Game+Settings')!=='nextUniqueID:6,gameID:6' ||
     schema('KPrefabID')!=='InstanceID:6,serializedTags:21' ||
     schema('PrimaryElement')!=='ElementID:13,_Temperature:10,diseaseID:0,diseaseCount:6,Units:10' ||
     schema('BuildingComplete')!=='creationTime:10' ||
     !name('Game+Settings').every((b,i)=>output[base-29+i]===b))
    throw Error('当前存档的建筑组件版本不支持新增建筑')
  const view=new DataView(output.buffer,output.byteOffset,output.length)
  let id=view.getInt32(base-12,true)
  if(id<0 || id+items.length>0x7fffffff)throw Error('建筑 ID 超出范围')
  const pending=new Map<string,Uint8Array[]>()
  for(const {tag,i,element,orientation} of items){
    if(orientation && schema('Rotatable')!=='orientation:13')throw Error('当前存档不支持写入建筑方向')
    if(!tags.has(tag)||!Number.isInteger(i)||i<0||i>=width*height)throw Error('建筑或位置无效')
    const list=pending.get(tag)??[]
    list.push(record(tag,id++,i%width,height-1-Math.floor(i/width),element,orientation))
    pending.set(tag,list)
  }
  const reader=new Reader(output.subarray(start))
  if(reader.int()!==0x5641534b || reader.int()!==7)throw Error('无法识别存档对象区')
  reader.int()
  const count=reader.int()
  if(count<1)throw Error('存档对象区为空')
  const parts=[output.subarray(0,start+16)]
  let last=start+16
  for(let n=0;n<count;n++){
    const tag=reader.string(),pos=start+reader.pos,total=reader.int(),length=reader.int()
    reader.take(length)
    const list=pending.get(tag)
    if(!list)continue
    const bytes=join(...list)
    const from=last
    last=start+reader.pos
    parts.push(output.subarray(from,pos),integer(total+list.length),integer(length+bytes.length),output.subarray(pos+8,last),bytes)
    pending.delete(tag)
  }
  const end=start+reader.pos
  if(reader.string()!=='Game+GameSaveData')throw Error('存档对象区尾部不匹配')
  parts.push(output.subarray(last,end))
  for(const [tag,list] of pending)parts.push(name(tag),integer(list.length),sized(join(...list)))
  parts.push(output.subarray(end))
  view.setInt32(base-12,id,true)
  view.setInt32(start+12,count+pending.size,true)
  return join(...parts)
}
