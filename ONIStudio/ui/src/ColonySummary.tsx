import {useMemo,useState} from 'react'
import {Blocks,Server} from 'lucide-react'
import icons from './buildingIcons.json'
import type {Day,readSummary} from './colony'
import './colony.css'

// Local KAnim UI frames packed in 32 columns of 64px cells, displayed at half size.
const buildingIcons:Record<string,number>=icons
function BuildingIcon({tag}:{tag:string}){
  const index=buildingIcons[tag]
  if(!Number.isInteger(index)){
    const Fallback=tag.startsWith('StorageNetwork')?Server:Blocks
    return <Fallback aria-hidden className="building-icon"/>
  }
  return <span aria-hidden className="building-icon" style={{backgroundPosition:`${-32*(index%32)}px ${-32*Math.floor(index/32)}px`}}/>
}

const buildingNames:Record<string,string>={
  TilePOI:'砖块',Tile:'砖块',ExteriorWall:'干板墙',PropGravitasWall:'墙面',LogicWire:'信号线',
  InsulatedLiquidConduit:'隔热液体管道',WireRefined:'导线',MeshTile:'网孔砖',PropGravitasLabWall:'实验室墙面',
  GasConduitRadiant:'导热气体管道',Wire:'电线',GlassTile:'窗户砖',Ladder:'梯子',ManualPressureDoor:'手动气闸',
  SolidConduit:'运输轨道',PropGravitasLabWindow:'实验室窗户',GravitasDoor:'格拉维塔斯门',MetalTile:'金属砖',
  POIBunkerExteriorDoor:'地堡门',FlushToilet:'抽水马桶',RationBox:'口粮箱',GravitasPedestal:'展示台',
  LogicSwitch:'信号开关',BunkerTile:'地堡砖',PropGravitasLabWindowHorizontal:'水平窗户',GasConduit:'气体管道',
  LogicGateAND:'与门',POIDoorInternal:'内部气闸',LiquidConduit:'液体管道',InsulatedGasConduit:'隔热气体管道',
  DevGenerator:'调试发电机',CornerMoulding:'墙角饰板',LiquidVent:'排液口',DevPumpLiquid:'调试液泵',DevPumpGas:'调试气泵',
  GasVent:'排气口',Door:'气动门',LogicRibbon:'信号线组',LogicDuplicantSensor:'复制人运动传感器',LogicWireBridge:'信号线桥',
  CarpetTile:'地毯砖',SolidConduitInbox:'运输装载器',SolidVent:'运输滑槽',Bed:'床铺',Headquarters:'打印舱',
  Outhouse:'户外厕所',WashBasin:'洗手池',LogicGateNOT:'非门',Checkpoint:'检查站',Battery:'小电池',
  InsulationTile:'隔热砖',GasPump:'气泵',LiquidPump:'液泵',StorageLocker:'储存箱',FarmTile:'种植砖',PressureDoor:'机械气闸',
}

type Metric=Exclude<keyof Day,'day'>
const charts:[Metric,string,string,string][]=[
  ['oxygen','总氧气生产','kg','#39c5bd'],['breathing','总氧气消耗','kg','#47aadd'],
  ['food','卡路里生成','kcal','#e7a84c'],['eaten','卡路里消耗','kcal','#e38765'],
  ['energy','发电量','kJ','#d6b649'],['waste','浪费电量','kJ','#cf8262'],
  ['work','总工作时间','秒','#ed8757'],['travel','总步行时间','秒','#939add'],
  ['avgWork','平均工作时间','%','#ed8757'],['avgTravel','平均步行时间','%','#939add'],
  ['population','复制人','人','#e3a940'],['stress','平均压力产生','%','#e46b75'],
  ['relief','平均压力缓解','%','#62b997'],['tame','驯服小动物','只','#72b784'],['wild','野生小动物','只','#85aacd'],
]
const number=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2})
const compact=new Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1})

function HistoryChart({days,metric,selected,hover}:{days:Day[],metric:typeof charts[number],selected?:number,hover:(day?:number)=>void}){
  const [key,label,unit,color]=metric
  const first=days[0].day,last=days[days.length-1].day
  const plot=useMemo(()=>{
    let max=0
    for(const day of days)max=Math.max(max,day[key]??0)
    const step=10**Math.floor(Math.log10(max||1))
    const top=Math.ceil(max/step)*step||1
    let path='',previous=-Infinity
    const points=new Map<number,{x:number,y:number,value:number}>()
    for(const row of days){
      const value=row[key]
      if(value===undefined)continue
      const x=last===first?50:100*(row.day-first)/(last-first),y=100-100*value/top
      points.set(row.day,{x,y,value})
      path+=(row.day===previous+1?'L':'M')+x.toFixed(3)+' '+y.toFixed(3)+'h0'
      previous=row.day
    }
    return {top,path,points}
  },[days,key,first,last])
  if(!plot.points.size)return null
  const cycle=selected??last,point=plot.points.get(cycle)
  const ticks=Math.min(4,last-first)
  return <section className="colony-chart">
    <div className="colony-heading"><b>{label}</b><span>周期 {cycle}　<strong>{point?number.format(point.value):'—'} {unit}</strong></span></div>
    <div className="colony-plot" onPointerLeave={()=>hover()}
      onPointerMove={e=>{
        const rect=e.currentTarget.getBoundingClientRect()
        const day=first+Math.round((last-first)*Math.min(1,Math.max(0,(e.clientX-rect.left)/rect.width)))
        hover(day)
      }}>
      {[0,1,2,3,4].map(i=><div key={i} className="colony-level" style={{top:i*25+'%'}}><span>{compact.format(plot.top*(4-i)/4)}</span></div>)}
      {Array.from({length:ticks+1},(_,i)=>{
        const day=first+Math.round((last-first)*i/(ticks||1))
        return <div key={i} className="colony-tick" style={{left:(ticks?100*(day-first)/(last-first):50)+'%'}}><span>{day}</span></div>
      })}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-label={label+'（'+unit+'）'}>
        <path d={plot.path} pathLength={1} stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" fill="none"/>
      </svg>
      {selected!==undefined&&point&&<div className="colony-cursor" style={{left:point.x+'%'}}/>}
      {point&&<i style={{left:point.x+'%',top:point.y+'%',background:color}}/>}
    </div>
  </section>
}

export function ColonySummary({name,summary}:{name:string,summary:ReturnType<typeof readSummary>}){
  const {days,buildings,error}=summary
  const [query,search]=useState('')
  const [cycle,hover]=useState<number>()
  const rows=buildings.filter(({tag})=>(tag+' '+(buildingNames[tag]??'')).toLowerCase().includes(query.trim().toLowerCase()))
  return <div className="colony-summary">
    <div className="colony-heading"><b>{name}</b><span>{days.length} 份周期报告 · {number.format(buildings.reduce((n,b)=>n+b.count,0))} 座建筑</span></div>
    {error&&<p role="status">{error}</p>}
    <div className="colony-grid">
      <div className="colony-buildings">
        <div className="colony-heading"><b>建筑</b><span>{rows.length} 种</span></div>
        <input type="search" placeholder="搜索建筑或 ID" aria-label="搜索建筑或 ID" value={query} onChange={e=>search(e.target.value)}/>
        <div className="colony-ranking">
          {rows.map(({tag,count},index)=><div key={tag} data-tip={tag} style={{animationDelay:Math.min(index,10)*22+'ms'}}>
            <BuildingIcon tag={tag}/><span>{buildingNames[tag]??tag}</span><strong>{number.format(count)}</strong>
            <i style={{width:100*count/rows[0].count+'%',animationDelay:Math.min(index,10)*22+'ms'}}/></div>)}
          {!rows.length&&<p>{buildings.length?'没有匹配的建筑':'暂无建筑记录'}</p>}
        </div>
      </div>
      <div className="colony-history">
        {days.length?charts.map(metric=><HistoryChart key={metric[0]} days={days} metric={metric} selected={cycle} hover={hover}/>):<p>暂无已完成的周期报告</p>}
      </div>
    </div>
  </div>
}
