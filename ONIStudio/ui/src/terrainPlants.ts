import {gasGrassCycles} from './gasGrassGrowth.generated.ts'
import type {Reader} from './cluster'
import type {Placement} from './scenery'
import type {Bank} from './animation'

export type PlantState={id?:number,trunk?:number,number?:number,maturity?:number,fruit?:number,state?:string}
export type PlantPart={name:string,percent?:number,fruit?:string}
export type PlantBank=Bank & {anchor?:[number,number,number,number,number,number]}
export const plantTags=new Set(['gasgrass','seatree','foresttree','sealettuce','saltysticksplant','oxycoral','planktoncoral',
  // Prefabs the sprite atlas never included; the map played them from a baked
  // frame until these tags reached the plant pipeline.
  'dewpalm','wormplant','superwormplant'])

// Only the v20 state machine payload is decoded. The enclosing component has
// its own length, so an older save can still use spatial branch matching.
export function readPlantComponent(plant:PlantState,name:string,data:Reader){
  if(name==='KPrefabID')plant.id=data.int()
  if(name==='Klei.AI.Modifiers'){
    for(let n=data.int();n>0;n--){
      const key=data.string(),value=data.block(data.int())
      if(value.view.byteLength!==4)continue
      const amount=value.float()
      if(!Number.isFinite(amount) || amount<0)continue
      if(key==='Maturity')plant.maturity=amount
      if(key==='Maturity2')plant.fruit=amount
    }
  }
  if(name!=='StateMachineController' || data.int()!==20)return
  const machines=data.block(data.int())
  for(let n=machines.int();n>0;n--){
    machines.int()
    const type=machines.string()
    machines.string()
    const state=machines.string(),params=machines.block(machines.int())
    if(type==='StandardCropPlant+StatesInstance' || type==='SeaTreeRoot+Instance' || type==='SeaTreeBranch+Instance' ||
      type==='SpaceTreePlant+Instance' || type==='SpaceTreeBranch+Instance' || type==='OxyCoral+Instance')plant.state=state
    if(type!=='PlantBranch+Instance' && type!=='SeaTreeBranch+Instance')continue
    for(let k=params.int();k>0;k--){
      const entry=params.block(params.int())
      entry.string()
      const key=entry.string()
      if(entry.view.byteLength-entry.pos!==4)continue
      if(key==='Trunk')plant.trunk=entry.int()
      if(key==='BranchNumber')plant.number=entry.int()
    }
  }
}

const slots=[[-1,0],[-1,1],[-1,2],[0,2],[1,2],[1,1],[1,0]]
const maxGrowth:Record<string,number>={gasgrass:gasGrassCycles,foresttree:4.5,foresttreebranch:4.5,sealettuce:12,saltysticksplant:4,seatreebranch:3,planktoncoral:4,superwormplant:2}
const wilt=(fraction:number)=>fraction<.75?1:fraction<1?2:3

// The game positions branch sprites at the parent's pivot even though the
// branch instances are saved in different cells. Never move the saved objects.
export function plantPlacements(objects:Placement[]){
  const trees=new Map<number,Placement>(),positions=new Map<string,Placement>()
  const key=(x:number,y:number)=>Math.floor(x)+','+Math.floor(y)
  const maxima=new Map<string,number>()
  for(const o of objects){
    if(o.tag==='spacetree' || o.tag==='foresttree' || o.tag==='seatree'){
      if(o.plant?.id!==undefined)trees.set(o.plant.id,o)
      positions.set(key(o.x,o.row),o)
    }
    // Mods can change the number of cycles to harvest. A fruiting plant
    // carries the effective maximum in its saved Maturity amount.
    if(o.plant?.state==='root.alive.fruiting' && o.plant.maturity)
      maxima.set(o.tag,Math.max(maxima.get(o.tag)??0,o.plant.maturity))
  }
  // A vanilla colony can exceed the locally configured MiniBox harvest time.
  if(!maxima.has('gasgrass') && objects.some(o=>o.tag==='gasgrass' && (o.plant?.maturity??0)>gasGrassCycles))
    maxima.set('gasgrass',4)
  const placed:Placement[]=[]
  for(const o of objects){
    if(!o.plant && o.tag!=='spacetree' && o.tag!=='spacetreebranch'){placed.push(o);continue}
    const {state,maturity,fruit,trunk,number:branchNumber}=o.plant??{}
    const fraction=Math.min(1,(maturity??Infinity)/(maxima.get(o.tag)??maxGrowth[o.tag]??1))
    const wilted=state?.includes('wilt')
    const parts:PlantPart[]=[]
    let x=o.x,row=o.row,tag=o.tag,order=0
    // SpaceTreeBranchConfig anchors B..F at the trunk. The legacy atlas
    // incorrectly uses the same bare trunk for every branch.
    if(tag==='spacetree'){
      const bank=wilted?'wilt3':state?.includes('.harvest.')?'harvest_ready':'grown'
      placed.push({...o,bakedKey:'spacetree:'+bank})
      continue
    }
    if(tag==='spacetreebranch'){
      if(state?.endsWith('.hidden'))continue
      const parent=trunk===undefined?undefined:trees.get(trunk)
      for(let i=1;i<=5;i++){
        const [dx,dy]=slots[i]
        const root=positions.get(key(o.x-dx,o.row+dy))
        if(root?.tag!=='spacetree' || (parent && parent!==root))continue
        const branch='branch_'+'abcdefg'[i]
        const bank=state?.includes('trunkReadyForHarvest')?'harvest_ready_'+branch:
          branch+(wilted || state?.includes('trunkWilted')?'_wilt':'_idle')
        placed.push({...o,x:root.x,row:root.row,bakedKey:'spacetree:'+bank})
        break
      }
      continue
    }
    if(tag==='seatreebranch'){
      tag='seatree'
      let number=branchNumber
      if(!number)for(let i=1;i<=8;i++)if(positions.get(key(o.x,o.row+i+1))?.tag==='seatree'){number=i;break}
      const prefix=(number??1)>=8?'end_branch_':'branch_'
      const growing=state?.includes('undevelopedBranch') || fraction<1
      const name=prefix+(wilted?'wilted'+wilt(fraction):growing?'grow':'idle')
      parts.push({name,percent:growing && !wilted?fraction:undefined})
      if(!growing && fruit!==undefined){
        const ready=fruit>=3 || state?.endsWith('harvestReady')
        parts.push({name:wilted?'bulb_meter_wilt'+wilt(fruit/3):ready?'bulb_meter_ready':'bulb_meter_grow',
          percent:wilted || ready?undefined:fruit/3,fruit:name})
      }
      order=number??1
    }else if(tag==='oxycoral'){
      // The Flue Coral toggles its white bloom lines with the producing state.
      // Wilted coral has a single frame; an unlit coral keeps the plain loop.
      parts.push({name:wilted?'wilt':state==='root.producing'?'oxygen_idle_loop':'idle_loop'})
    }else if(tag==='dewpalm' || tag==='wormplant' || tag==='superwormplant'){
      // Dew palms and worm plants are decorative here: keep the mature loop and
      // let wilting pick its stage sheet. A saved Maturity is not a crop cycle
      // for these prefabs, so growth frames are left out on purpose.
      const prefix=tag==='wormplant'?'basic_':tag==='superwormplant'?'super_':''
      parts.push({name:prefix+(wilted?'wilt'+wilt(fraction):'idle_full')})
    }else{
      let prefix=''
      if(tag==='foresttreebranch'){
        tag='foresttree'
        const parent=trunk===undefined?undefined:trees.get(trunk)
        const slot=slots.findIndex(([dx,dy])=>{
          const tree=positions.get(key(o.x-dx,o.row+dy))
          return tree?.tag===tag && (!parent || parent===tree)
        })
        if(slot<0)continue
        const root=positions.get(key(o.x-slots[slot][0],o.row+slots[slot][1]))!
        x=root.x;row=root.row;order=slot+1
        prefix='branch_'+'abcdefg'[slot]+'_'
      }
      const growing=state==='root.alive.idle' || (!state && fraction<1)
      parts.push({name:prefix+(wilted?'wilt'+wilt(fraction):growing?'grow':'idle_full'),percent:growing?fraction:undefined})
    }
    placed.push({...o,x,row,renderPlant:{tag,parts,order}})
  }
  return placed
}

export function plantFrame(part:PlantPart,count:number){
  const p=part.percent
  if(p===undefined)return undefined
  if(p<=0 || count<=1)return 0
  if(p>=1)return count-1
  if(part.fruit)return Math.floor(1+p*(count-2))
  return Math.floor(p*count)
}

export function plantKey(tag:string,part:PlantPart){
  return `${tag}/${part.name}/${part.percent??''}/${part.fruit??''}`
}
