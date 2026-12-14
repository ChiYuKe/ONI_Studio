import {fields,Reader,type Templates} from './cluster.ts'

const amounts:Record<string,[string,string,number]>={
  HitPoints:['生命值','',10000],Stress:['压力','%',100],Stamina:['耐力','%',100],
  Breath:['呼吸','',1000],Bladder:['膀胱','%',100],ImmuneLevel:['免疫力','%',100],
  Calories:['热量','千卡',1000000],RadiationBalance:['辐射剂量','',100000],
  Age:['年龄','周期',100000],Wildness:['野性','%',100],Fertility:['繁殖进度','%',100],
  Happiness:['幸福度','',100],Toxicity:['毒性','%',100],Tameness:['驯化度','%',100]
}
const attributes:Record<string,string>={Immunity:'免疫',PowerTinker:'电力调校',FarmTinker:'农业调校',
  SpaceNavigation:'太空驾驶',Construction:'建造',Digging:'挖掘',Machinery:'机械',Athletics:'运动',
  Learning:'科学',Cooking:'烹饪',Caring:'医疗',Strength:'力量',Art:'创造力',Botanist:'农业',
  Ranching:'畜牧',LifeSupport:'生命维持',Toggle:'操作开关'}
const species:Record<string,string>={Hatch:'哈奇',Pacu:'帕库鱼',Crab:'抛壳蟹',LightBug:'发光虫',
  Squirrel:'树鼠',Puft:'喷浮飞鱼',Drecko:'毛鳞壁虎',Oilfloater:'浮油生物',Mole:'锹环田鼠',
  PacuCleaner:'吞水鱼',PacuTropical:'热带帕库鱼',PuftAlpha:'喷浮飞鱼王子',BeeHive:'蜂巢',
  PufferFish:'河豚',ParrotFish:'鹦嘴鱼',Snail:'蜗牛',SeaHorse:'海马',SeaTurtle:'海龟',Squid:'鱿鱼'}

export type EntityChanges=ReadonlyMap<number,string>
type Stat={id:string,label:string,unit:string,max:number,level:boolean,offset:number,value:number}
type Entity={id:number,kind:'复制人'|'动物',tag:string,name:string,x:number,y:number,stats:Stat[],face?:string[],components:{name:string,size:number,fields:string[]}[]}

function readFace(component:Reader,templates:Templates){
  const parts=new Map<string,string>()
  try{
    fields(component,templates,'Accessorizer',undefined,(key,list,count)=>{
      if(key!=='accessories')return
      for(let i=0;i<count;i++){
        // ResourceRef<Accessory> wraps a Guid object containing the full resource path.
        const ref=list.block(list.int())
        const guid=ref.block(ref.int()).string()
        const match=/^Root\.Accessories\.((headshape|eyes|hair|mouth)_\d+)$/i.exec(guid)
        if(match)parts.set(match[2].toLowerCase(),match[1].toLowerCase())
      }
    })
  }catch{ return undefined } // Unsupported cosmetics must not hide an editable duplicant.
  return ['headshape','eyes','hair','mouth'].flatMap(key=>parts.get(key)??[])
}

function statsFor(components:Map<string,Reader>,templates:Templates){
  const stats:Stat[]=[]
  const values=components.get('MinionModifiers')??components.get('Klei.AI.Modifiers')
  // Modifiers serialize a custom sequence of names and length-prefixed AmountInstances.
  if(values && templates.get('Klei.AI.AmountInstance')?.[0]?.name==='value' && templates.get('Klei.AI.AmountInstance')?.[0]?.code===10){
    for(let n=values.int();n>0;n--){
      const id=values.string(),block=values.block(values.int())
      if(!Object.hasOwn(amounts,id)||block.view.byteLength!==4)continue
      const [label,unit,max]=amounts[id],value=block.float()/(id==='Calories'?1000:1)
      if(Number.isFinite(value))stats.push({id,label,unit,max,value,level:false,offset:block.view.byteOffset})
    }
  }
  const levels=components.get('Klei.AI.AttributeLevels')
  const schema=templates.get('Klei.AI.AttributeLevels+LevelSaveLoad')
  if(levels && schema?.map(f=>f.name+':'+f.code).join(',')==='attributeId:12,experience:10,level:6'){
    fields(levels,templates,'Klei.AI.AttributeLevels',undefined,(name,list,count)=>{
      if(name!=='saveLoadLevels')return
      for(let i=0;i<count;i++){
        const id=list.string()
        list.float() // experience stays intact
        const offset=list.view.byteOffset+list.pos,value=list.int()
        if(Object.hasOwn(attributes,id))stats.push({id,label:attributes[id],value,offset,level:true,unit:'级',max:20})
      }
      if(list.pos!==list.view.byteLength)throw Error('属性格式不匹配')
    })
  }
  return stats
}

export function readEntities(bytes:Uint8Array,templates:Templates){
  const reader=new Reader(bytes),items:Entity[]=[]
  let error=''
  try{
    reader.take(12)
    for(let groups=reader.int();groups>0;groups--){
      const tag=reader.string(),count=reader.int(),group=reader.block(reader.int())
      try{
        for(let i=0;i<count;i++){
          const id=group.view.byteOffset+group.pos,x=Math.floor(group.float()),y=Math.floor(group.float())
          group.take(33)
          const components=new Map<string,Reader>()
          const records=[]
          for(let c=group.int();c>0;c--){
            const name=group.string(),block=group.block(group.int())
            components.set(name,block)
            records.push({name,size:block.view.byteLength,fields:(templates.get(name)??[]).map(f=>f.name)})
          }
          const identity=components.get('MinionIdentity')
          const accessories=components.get('Accessorizer')
          const face=identity&&accessories?readFace(accessories,templates):undefined
          if(!identity&&!components.has('CreatureBrain'))break // same prefab throughout this group
          const base=tag.replace(/Baby$/,'')
          const name=identity?fields(identity,templates,'MinionIdentity').get('name'):
            Object.hasOwn(species,base)?species[base]+(base===tag?'':'幼崽'):tag
          items.push({id,tag,face,components:records,name:String(name||tag),kind:identity?'复制人':'动物',x,y,stats:statsFor(components,templates)})
        }
      }catch{error='部分实体格式不受支持，已跳过'}
    }
  }catch{error='存档对象不完整，部分实体无法读取'}
  return {items,error}
}

export function validStat(stat:Stat,text:string){
  const value=Number(text)
  return text.trim()!==''&&value>=0&&value<=stat.max&&(!stat.level||Number.isInteger(value))
}

export function writeEntities(target:DataView,items:Entity[],changes:EntityChanges){
  let written=0
  for(const item of items)for(const stat of item.stats){
    const text=changes.get(stat.offset)
    if(text===undefined)continue
    if(!validStat(stat,text))throw Error(`${item.name} (${item.x}, ${item.y}) · ${stat.label}需为 0 至 ${stat.max}${stat.level?' 的整数':''}`)
    if(stat.level)target.setInt32(stat.offset,Number(text),true)
    else target.setFloat32(stat.offset,Number(text)*(stat.id==='Calories'?1000:1),true)
    written++
  }
  if(written!==changes.size)throw Error('实体数据与当前存档不匹配')
}
