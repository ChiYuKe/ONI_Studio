import {fields,Reader,type Templates} from './cluster.ts'

// Labels are checked against strings_preinstalled_zh_klei.po using the
// STRINGS.DUPLICANTS.STATS, STRINGS.CREATURES.STATS, and
// STRINGS.DUPLICANTS.ATTRIBUTES contexts.
export const entityStatDefinitions:Record<string,[string,string,number]>={
  HitPoints:['生命值','',10000],Stress:['压力','%',100],Stamina:['体力','%',100],
  Breath:['呼吸','',1000],Bladder:['膀胱','%',100],ImmuneLevel:['免疫','%',100],
  Calories:['卡路里','千卡',1000000],RadiationBalance:['吸收的辐射剂量','',100000],
  Age:['年龄','周期',100000],Wildness:['野性','%',100],Fertility:['繁殖度','%',100],
  Happiness:['幸福度','',100],Toxicity:['毒性','%',100],Tameness:['驯化度','%',100]
}
// PowerTinker and FarmTinker have no matching ATTRIBUTES.*.NAME entries in
// the game locale, so their labels describe the displayed skill IDs.
export const entityAttributeLabels:Record<string,string>={Immunity:'免疫',PowerTinker:'电力调校',FarmTinker:'农业调校',
  SpaceNavigation:'驾驶',Construction:'建造',Digging:'挖掘',Machinery:'机械',Athletics:'运动',
  Learning:'科学',Cooking:'烹饪',Caring:'医疗',Strength:'力量',Art:'创作',Botanist:'农业',
  Ranching:'畜牧',LifeSupport:'维生',Toggle:'切换'}
// 物种中文名取自游戏中文语言包 strings_preinstalled_zh_klei.po，即
// STRINGS.CREATURES.SPECIES.<物种>[.VARIANT_<变种>].NAME / .BABY.NAME（已去掉 <link> 标记）。
// 键是存档里的 prefab 标识，值是 [成年体, 幼体]；没有幼体的物种沿用成年体名称。
const species:Record<string,[string,string]>={
  AlgaeStego:['叶块兽','叶块兽幼崽'],Bee:['辐射蜂','辐射蜂幼虫'],BeeHive:['辐射蜂巢','辐射蜂巢'],
  Butterfly:['拟蛾','拟蛾'],Chameleon:['逸蜥','逸蜥幼崽'],Clam:['巨钳蚌','巨钳蚌'],
  Crab:['抛壳蟹','抛壳蟹幼体'],CrabFreshWater:['沙泥蟹','沙泥蟹幼体'],CrabWood:['木壳蟹','木壳蟹幼体'],
  DieselMoo:['魁梧海牛','魁梧海牛'],DivergentBeetle:['甜素甲虫','甜素甲虫幼虫'],
  DivergentWorm:['虫果果虫','虫果果虫幼虫'],Drecko:['毛鳞壁虎','毛鳞壁虎幼崽'],
  DreckoPlastic:['滑鳞壁虎','滑鳞壁虎幼崽'],GlassDeer:['碎晶狐鹿','碎晶狐鹿幼崽'],
  Glom:['疫病章鱼','疫病章鱼'],GoldBelly:['皇犸兔','皇犸兔幼崽'],
  Hatch:['好吃哈奇','好吃哈奇幼崽'],HatchHard:['石壳哈奇','石壳哈奇幼崽'],
  HatchMetal:['光滑哈奇','光滑哈奇幼崽'],HatchVeggie:['草质哈奇','草质哈奇幼崽'],
  IceBelly:['绒犸兔','绒犸兔幼崽'],LightBug:['发光虫','发光虫幼虫'],
  LightBugBlack:['深渊虫','深渊虫幼虫'],LightBugBlue:['天蓝虫','天蓝虫幼虫'],
  LightBugCrystal:['光耀虫','光耀虫幼虫'],LightBugOrange:['阳光虫','阳光虫幼虫'],
  LightBugPink:['珊瑚虫','珊瑚虫幼虫'],LightBugPurple:['皇家虫','皇家虫幼虫'],
  LightBugRadioactive:['电离虫','电离虫幼虫'],Mole:['锹环田鼠','锹环田鼠幼崽'],
  MoleDelicacy:['珍馐田鼠','珍馐田鼠幼崽'],Moo:['释气海牛','释气海牛'],
  Mosquito:['蚋虱','蚋虱幼虫'],Oilfloater:['浮油生物','浮油生物幼体'],
  OilfloaterDecor:['长毛浮油生物','长毛浮油生物幼体'],OilfloaterHighTemp:['熔岩浮油生物','熔岩浮油生物幼体'],
  Pacu:['帕库鱼','帕库鱼苗'],PacuCleaner:['大嘴鱼','大嘴鱼苗'],PacuTropical:['热带帕库鱼','热带帕库鱼苗'],
  ParrotFish:['灯喙鱼','灯喙鱼苗'],PrehistoricPacu:['颚鱼','颚鱼苗'],PufferFish:['鼓气鱼','鼓气鱼苗'],
  Puft:['喷浮飞鱼','喷浮飞鱼幼体'],PuftAlpha:['贵族飞鱼','贵族飞鱼幼体'],
  PuftBleachstone:['洁净飞鱼','洁净飞鱼幼体'],PuftOxylite:['厚壳飞鱼','厚壳飞鱼幼体'],
  Raptor:['霸王鹦','霸王鹦幼鸟'],SeaFairy:['藻蝌蚪','藻蝌蚪'],SeaHorse:['海马','海马鱼苗'],
  SeaTurtle:['矿甲龟','矿甲龟幼体'],Seal:['栓角海豹','栓角海豹幼崽'],Shockworm:['闪电虫','闪电虫'],
  Snail:['缓螺','缓螺幼体'],SnailIron:['金螺','金螺幼体'],Squid:['彩斑鱿','彩斑鱿幼体'],
  Squirrel:['树鼠','树鼠幼崽'],SquirrelAquatic:['树鼠鱼','树鼠鱼幼崽'],
  SquirrelHug:['毛绒树鼠','毛绒树鼠幼崽'],Staterpillar:['电弧蛞蝓','电弧蛞蝓幼体'],
  StaterpillarGas:['烟雾蛞蝓','烟雾蛞蝓幼体'],StaterpillarLiquid:['海绵蛞蝓','海绵蛞蝓幼体'],
  Stego:['尖块兽','尖块兽幼崽'],Urchin:['针胆','针胆'],WoodDeer:['狐鹿','狐鹿幼崽']}
// 幼体 prefab 标识一律是成年标识加 Baby 后缀，例如 PacuBaby、LightBugOrangeBaby。
function speciesName(tag:string){
  const baby=tag.endsWith('Baby'),names:[string,string]|undefined=species[baby?tag.slice(0,-4):tag]
  return names?.[baby?1:0]??tag
}

export type EntityChanges=ReadonlyMap<number,string>
type Stat={id:string,label:string,unit:string,max:number,level:boolean,offset:number,value:number}
type Entity={id:number,kind:'复制人'|'动物',tag:string,name:string,x:number,y:number,stats:Stat[],face?:string[],components:{name:string,size:number,fields:string[]}[]}

export function readFace(component:Reader,templates:Templates){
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
      if(!Object.hasOwn(entityStatDefinitions,id)||block.view.byteLength!==4)continue
      const [label,unit,max]=entityStatDefinitions[id],value=block.float()/(id==='Calories'?1000:1)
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
        if(Object.hasOwn(entityAttributeLabels,id))stats.push({id,label:entityAttributeLabels[id],value,offset,level:true,unit:'级',max:20})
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
          const name=identity?fields(identity,templates,'MinionIdentity').get('name'):speciesName(tag)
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
