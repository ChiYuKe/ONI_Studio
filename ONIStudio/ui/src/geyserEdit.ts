import type {Cluster,Geyser} from './cluster.ts'

// U60 GeyserGenericConfig.GenerateConfigs, kg per active cycle.
const rates:Record<string,[number,number]>={
  steam:[1000,2000],hot_steam:[500,1000],hot_water:[2000,4000],slush_water:[1000,2000],
  filthy_water:[2000,4000],slush_salt_water:[1000,2000],salt_water:[2000,4000],
  small_volcano:[400,800],big_volcano:[800,1600],liquid_co2:[100,200],hot_co2:[70,140],
  hot_hydrogen:[70,140],hot_po2:[70,140],slimy_po2:[70,140],chlorine_gas:[70,140],
  chlorine_gas_cool:[70,140],methane:[70,140],molten_copper:[200,400],molten_iron:[200,400],
  molten_gold:[200,400],molten_aluminum:[200,400],molten_tungsten:[200,400],
  molten_niobium:[800,1600],molten_cobalt:[200,400],oil_drip:[1,250],liquid_sulfur:[1000,2000],
  murky_brine:[2000,4000]
}
function ranges(tag:string){
  const type=tag.replace(/^GeyserGeneric_/,'')
  if(!Object.hasOwn(rates,type))return
  const volcano=type.endsWith('_volcano')||type==='molten_niobium'
  const metal=type.startsWith('molten_'),oil=type==='oil_drip'
  return [rates[type],oil?[600,600]:volcano?[6000,12000]:metal?[480,1080]:[60,1140],
    oil?[1,1]:volcano?[.005,.01]:metal?[.016666668,.1]:[.1,.9],
    oil?[100,500]:[15000,135000],[.4,.8]]
}

const scaled=['scaledRate','scaledIterationLength','scaledIterationPercent','scaledYearLength','scaledYearPercent']
const rolls=['rateRoll','iterationLengthRoll','iterationPercentRoll','yearLengthRoll','yearPercentRoll']
const layout=new WeakMap<Geyser,{tag:string,offsets:Map<string,number>}>()
export function registerGeyser(g:Geyser,tag:string,offsets:Map<string,number>){
  if(ranges(tag) && [...scaled,...rolls].every(k=>offsets.has(k)))layout.set(g,{tag,offsets})
}
export const canEditGeyser=(g:Geyser)=>layout.has(g)
export type GeyserInput=Pick<Geyser,'average'|'erupt'|'idle'|'active'|'dormant'>
export type GeyserChanges=Map<Geyser,GeyserInput>

// Init() recomputes the scaled fields on load. Invert Resample and check the
// actual float32 result before accepting a change near the logarithm's limits.
const f=Math.fround,epsilon=f(.002472623),span=f(1-2*epsilon)
export function resample(roll:number,min:number,max:number){
  const p=f(f(roll*span)+epsilon)
  return f(f(f(f(-f(Math.log(f(f(1/p)-1)))+6)/12)*f(f(max)-f(min)))+f(min))
}
export function prepareGeyser(original:Geyser,input:GeyserInput){
  const source=layout.get(original)
  if(!source)throw Error('缺少可写的喷发配置')
  const limits=ranges(source.tag)!
  const {average,erupt,idle,active,dormant}=input
  if(![average,erupt,idle,active,dormant].every(Number.isFinite) ||
    average<=0 || erupt<=0 || active<=0 || idle<0 || dormant<0)throw Error('平均产量、喷发时间和活跃期须大于零，间隔与休眠期不能为负')
  const iteration=erupt+idle,year=active+dormant
  const requested=[average*600/(active/year),iteration,erupt/iteration,year,active/year]
  const old=[original.rate,original.iteration,original.erupt/original.iteration,original.year,original.active/original.year]
  const writes=new Map<number,number>()
  const labels=['活跃期产量','单轮总时长','喷发占比','活跃与休眠总时长','活跃占比']
  const values=requested.map((value,i)=>{
    if(Math.abs(value-old[i])<=Math.abs(old[i])*1e-10)return old[i]
    const [min,max]=limits[i]
    if(min===max)throw Error('该泉的喷发时间与间隔固定，不能修改')
    const z=12*(value-min)/(max-min)-6
    const roll=f((1/(1+Math.exp(-z))-epsilon)/span)
    const actual=resample(roll,min,max)
    if(!Number.isFinite(actual)||actual<=0||Math.abs(actual-value)>value*.0001 ||
       ((i===2||i===4)&&actual>1)){
      const hint=i===0?'，当前活跃占比下自然平均产量为 '+(min*active/year/600).toFixed(4)+' ~ '+(max*active/year/600).toFixed(4)+' kg/s':''
      throw Error(labels[i]+'无法准确写回'+hint)
    }
    writes.set(source.offsets.get(rolls[i])!,roll)
    writes.set(source.offsets.get(scaled[i])!,actual)
    return actual
  })
  const [rate,length,fraction,period,share]=values
  const g:Geyser={rate,iteration:length,erupt:length*fraction,idle:length*(1-fraction),
    year:period,active:period*share,dormant:period*(1-share),average:rate/600*share,
    activeRate:rate/600,burst:rate/600/fraction}
  return {g,writes}
}

export function writeGeysers(target:DataView,cluster:Cluster,changes:GeyserChanges){
  const known=new Set(cluster.planets.flatMap(p=>p.vents.map(v=>v.geyser)))
  for(const [original,input] of changes){
    if(!known.has(original))throw Error('喷泉不属于当前存档')
    for(const [offset,value] of prepareGeyser(original,input).writes)target.setFloat32(offset,value,true)
  }
}
