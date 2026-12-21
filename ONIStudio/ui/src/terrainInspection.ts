import type {Placement} from './scenery'
import {visitFootprint} from './terrainFoundations.ts'
import {isLooseItem,sceneLayer,spriteLayer} from './terrainLayers.ts'
import definitions from './terrainObjects.json' with {type:'json'}

// Prefab tag → localized name, footprint in cells, scene layer. Unknown mods retain their tag.
const prefabs=new Map(Object.entries(definitions) as [string,[string,number,number,string]][])
const layers:Record<string,string>={
  Building:'建筑',Front:'前景',Creatures:'动物',BuildingBack:'后景建筑',BuildingFront:'前景建筑',
  TileMain:'基础',InteriorWall:'内墙',LiquidConduitBridges:'液桥',Ore:'物品',Backwall:'背景墙',
  Move:'移动',GasConduits:'气管',GasConduitBridges:'气桥',GlassTile:'基础',FXFront2:'特效',
  LiquidConduits:'液管',BuildingUse:'建筑',LogicGates:'自动化',SolidConduits:'运输',
  SolidConduitBridges:'运输桥',Wires:'电力',WireBridges:'电桥',WireBridgesFront:'电桥',LogicWires:'自动化线',Vista:'远景'
}
const globalTags=new Set(['savegame','minionassignablesproxy','orbitalbg'])
type Entity={tag:string,name:string,kind:string,x:number,y:number}
type Entry={layer:string,name:string,count:number,objects:Placement[]}

export function selectionTargets(entries:Entry[],width:number,height:number){
  return entries.flatMap(({name,layer,objects})=>objects.map(object=>{
    const [,w,h]=prefabs.get(object.tag)??['',1,1]
    let left=width,top=height,right=-1,bottom=-1
    visitFootprint(object,w,layer==='复制人'?2:h,width,height,i=>{
      const x=i%width,y=Math.floor(i/width)
      left=Math.min(left,x);right=Math.max(right,x)
      top=Math.min(top,y);bottom=Math.max(bottom,y)
    })
    return {name,layer,object,left,top,w:right-left+1,h:bottom-top+1}
  })).sort((a,b)=>spriteLayer(a.object)-spriteLayer(b.object)).reverse()
}

export function indexCellObjects(objects:Placement[],width:number,height:number,entities:Entity[]=[]){
  const cells=new Map<number,Entry[]>()
  const identities=new Map<string,Entity[]>()
  for(const e of entities){
    const key=e.tag.toLowerCase()+':'+e.x+':'+e.y
    const list=identities.get(key)??[]
    list.push(e)
    identities.set(key,list)
  }
  for(const obj of objects){
    const {tag,x,row,displayItem}=obj
    if(globalTags.has(tag))continue
    const entity=identities.get(tag+':'+Math.floor(x)+':'+Math.floor(height-row))?.pop()
    const [label,w,h]=prefabs.get(tag)??[tag,1,1]
    const layer=sceneLayer(tag)
    const group=entity?.kind??(obj.plant?'植物':isLooseItem(tag)?'物品':layers[layer]??'对象')
    let name=entity?.name||label
    if(displayItem)name+=' · '+(prefabs.get(displayItem)?.[0]??displayItem)
    visitFootprint(obj,w,entity?.kind==='复制人'?2:h,width,height,i=>{
      const list=cells.get(i)??[]
      const same=list.find(item=>item.name===name && item.layer===group)
      if(same){same.count++;same.objects.push(obj)}
      else list.push({layer:group,name,count:1,objects:[obj]})
      cells.set(i,list)
    })
  }
  return cells
}
