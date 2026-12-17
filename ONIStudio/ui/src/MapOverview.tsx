import type { SaveSource as Save } from './useMapSave'
import { useState,useRef,useMemo,useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Check,ChevronDown } from 'lucide-react'
import { changeParameters,type Terrain } from './terrain'
import { ids,saveMaterials,phases,fmt,values } from './mapMaterials'
import { ElementIcon } from './ElementIcon'
import { usePopup } from './usePopup'
import palette from './oniPalette.json'

const colors:Record<string,string> = {solid:'#b79877',liquid:'#50b5ec',gas:'#77c7a0',vacuum:'#80899d',unknown:'#bb8acf'}
const bands = ['< −50','−50 ~ 0','0 ~ 25','25 ~ 50','50 ~ 100','100 ~ 500','≥ 500']
const heat = ['#7798eb','#53bcec','#54c8b1','#95c975','#e4bb53','#ef904d','#ee6e67']
const pct = (n:number)=>n>0 && n<0.0001?'<0.01%':fmt(n*100)+'%'

function summarize(save:Save,map:Terrain) {
  const groups = new Map<number,{id:number,name:string,color:string,phase:string,indices:number[],mass:number,
    sum:number,samples:number,low:number,high:number,minMass:number,maxMass:number,bins:number[]}>()
  const bins = bands.map(()=>0)
  let changed = 0
  map.cells.forEach((index,i)=>{
    const cell = save.inspect(i)
    const id = ids[index] ?? cell.id
    let row = groups.get(id)
    if (!row) {
      const [name,color] = saveMaterials[index]
      row = {id,name:palette[index]?name:name+' '+id,color,phase:String(palette[index]?.[3]??'unknown'),
        indices:[],mass:0,sum:0,samples:0,low:Infinity,high:-Infinity,minMass:Infinity,maxMass:-Infinity,bins:bands.map(()=>0)}
      groups.set(id,row)
    }
    const [k,kg] = values(save,map,i,cell)
    if (index!==save.map.cells[i] || !Object.is(k,cell.temperature) || !Object.is(kg,cell.mass)) changed++
    row.indices.push(i)
    if (Number.isFinite(kg)) {
      row.mass+=kg
      row.minMass=Math.min(row.minMass,kg)
      row.maxMass=Math.max(row.maxMass,kg)
    }
    if (kg>0 && Number.isFinite(k)) {
      const c = k-273.15
      row.sum+=c
      row.samples++
      row.low=Math.min(row.low,c)
      row.high=Math.max(row.high,c)
      const bin = c< -50?0:c<0?1:c<25?2:c<50?3:c<100?4:c<500?5:6
      bins[bin]++
      row.bins[bin]++
    }
  })
  const rows = Array.from(groups.values(),row=>({...row,count:row.indices.length,average:row.samples?row.sum/row.samples:-Infinity}))
  return {rows,bins,changed}
}
type Resource = ReturnType<typeof summarize>['rows'][number]

// Native <select> popups follow the OS theme in WebView2, so the page uses the app's own menu.
function Choice<T extends string>({label,value,options,change}:{
  label:string; value:T; options:{value:T,label:string}[]; change:(value:T)=>void
}) {
  const {panel,show,trigger,popup,dismiss,navigate} = usePopup()
  const current = options.find(item=>item.value===value)?.label ?? ''
  return <>
    <button ref={trigger} className="map-choice" aria-label={label+'：'+current} aria-haspopup="menu" aria-expanded={!!panel}
      onClick={()=>show(panel?null:'list')}
      onKeyDown={event=>{
        if(event.key==='ArrowDown'||event.key==='ArrowUp'){
          event.preventDefault()
          show('list')
        }
      }}>
      <span>{current}</span><ChevronDown/>
    </button>
    {panel && createPortal(<div ref={popup} className="color-popover color-list map-choices" role="menu"
      aria-label={label} onKeyDown={navigate}>
      {options.map(option=><button key={option.value} role="menuitemradio" aria-checked={option.value===value}
        onClick={()=>{change(option.value);dismiss()}}>
        {option.label}{option.value===value&&<Check/>}
      </button>)}
    </div>,document.body)}
  </>
}


function Parameters({row,apply}:{row:Resource,apply:(patch:{mass?:number,temperature?:number})=>void}) {
  const [mass,setMass] = useState('')
  const [temp,setTemp] = useState('')
  const valid = (mass!=='' || temp!=='') && (mass==='' || Math.fround(+mass)>0 && Number.isFinite(Math.fround(+mass))) &&
    (temp==='' || Number(temp)>=-273.15 && Number.isFinite(Math.fround(+temp+273.15)))
  return <form className="resource-detail" onSubmit={e=>{
    e.preventDefault()
    if (!valid) return
    apply({mass:mass===''?undefined:+mass,temperature:temp===''?undefined:+temp+273.15})
    setMass('')
    setTemp('')
  }}>
    <h2><ElementIcon id={row.id} color={row.color}/>{row.name}<small>{phases[row.phase]}</small></h2>
    <div>每格平均质量<b>{fmt(row.mass/row.count)} kg</b></div>
    <div>质量范围<b>{fmt(row.minMass)} ~ {fmt(row.maxMass)} kg</b></div>
    <div>温度范围<b>{row.samples?fmt(row.low)+' ~ '+fmt(row.high)+' °C':'—'}</b></div>
    {row.phase==='vacuum'||row.phase==='unknown' ? <p>此元素仅供查看</p> : <>
      <h3>全图批量设置 · {fmt(row.count)} 格</h3>
      <label>每格质量 (kg)<input type="number" step="any" min="0" placeholder="保持原值" value={mass} onChange={e=>setMass(e.target.value)}/></label>
      <label>温度 (°C)<input type="number" step="any" min="-273.15" placeholder="保持原值" value={temp} onChange={e=>setTemp(e.target.value)}/></label>
      <p>{mass && valid?'修改后总质量 '+fmt(+mass*row.count)+' kg':'留空保留原值，质量必须大于 0。'}</p>
      <button className="accent" disabled={!valid}>应用到 {fmt(row.count)} 格</button>
    </>}
  </form>
}

export function Overview({save,map,commit,cycle,changeCycle,actions,log}:{
  save:Save,map:Terrain,commit:(map:Terrain)=>void,cycle?:number,changeCycle:(value:string)=>void,
  actions:React.ReactNode,log:(message:string)=>void}) {
  const [query,search] = useState('')
  const [phase,filter] = useState('')
  const [selected,pick] = useState<number>()
  const [bin,focusBand] = useState<number>()
  const [sort,order] = useState<'mass'|'count'|'average'>('mass')
  const {info} = save
  const {rows,bins,changed} = useMemo(()=>summarize(save,map),[map,save])
  const previousMap = useRef(map)
  const initialCycle = useRef(cycle)
  useEffect(()=>{
    if (previousMap.current===map) return
    previousMap.current = map
    log(changed ? '与打开时相比已修改 '+fmt(changed)+' 格' : '地图已恢复到打开时的状态')
  },[map,changed,log])
  const visible = rows.filter(r=>(!phase || phase===r.phase) && r.name.toLowerCase().includes(query.trim().toLowerCase()) &&
    (bin===undefined || r.bins[bin]>0)).sort((a,b)=>b[sort]-a[sort] || b.count-a.count)
  const current = visible.find(r=>r.id===selected) ?? visible[0]
  let end = 0
  const shares = Object.keys(phases).map(key=>{
    const count = rows.reduce((n,r)=>r.phase===key?n+r.count:n,0)
    const start = end
    end+=count/map.cells.length*100
    return {key,count,stop:colors[key]+' '+start+'% '+end+'%'}
  }).filter(s=>s.count)
  return <div className="map-data">
    <div className="terrain-row">
      <h2>{info.name || save.name}</h2>
      <span data-tip={info.cluster}>{save.name} · {info.cluster || '未知星群'}</span>
      {actions}
    </div>
    <dl>
      <div><dt>周期</dt><dd>
        <input className="cycle" type="number" inputMode="numeric" min="0" step="1" aria-label="周期"
          data-tip="另存或覆盖时写入存档摘要和游戏时钟" placeholder="—"
          value={cycle ?? ''} onChange={e=>changeCycle(e.target.value)}
          onFocus={()=>{initialCycle.current=cycle}}
          onBlur={()=>{
            if (cycle!==initialCycle.current) log(cycle===undefined ? '保留原存档周期' : `周期 ${(initialCycle.current ?? info.cycles) ?? '—'} → ${cycle}`)
          }}/>
      </dd></div>
      {Object.entries({'复制人':info.duplicants??'—','地图尺寸':map.width+' × '+map.height,
        '总格数':fmt(map.cells.length),'元素种类':rows.length}).map(([label,value])=>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <div className="resource-charts">
      <section>
        <h2>全图构成 <small>按格数</small></h2>
        <div className="phase-chart">
          <div className="phase-ring">
            <span className="phase-fill" aria-hidden="true"
              style={{background:'conic-gradient('+shares.map(s=>s.stop).join(',')+')'}}/>
            <span className="phase-cover" aria-hidden="true"/>
            <b>{rows.length} 种</b>
          </div>
          <div>{shares.map(({key,count},index)=><button key={key} aria-pressed={phase===key}
            style={{animationDelay:140+index*60+'ms'}} onClick={()=>filter(phase===key?'':key)}>
            <i style={{background:colors[key]}}/>{phases[key]}<span>{fmt(count)}</span><b>{pct(count/map.cells.length)}</b>
          </button>)}</div>
        </div>
      </section>
      <section>
        <h2>温度分布 <small>有质量的格子 · °C</small>
          {bin!==undefined && <button onClick={()=>focusBand(undefined)}>清除筛选</button>}
        </h2>
        <div className="heat-chart">{bins.map((n,i)=><button key={i} disabled={!n} aria-pressed={bin===i}
          data-tip={bands[i]+' °C · '+fmt(n)+' 格，筛选包含该温区的元素'} onClick={()=>focusBand(bin===i?undefined:i)}>
          <span>{fmt(n)}</span><i style={{background:heat[i],height:n?Math.max(3,n/Math.max(...bins)*75):0,
            animationDelay:i*45+'ms'}}/>{bands[i]}
        </button>)}</div>
      </section>
    </div>
    <div className="terrain-row">
      <h2>地图数据</h2>
      <span>{visible.length} 种 · {bin===undefined?'全图统计':'含 '+bands[bin]+' °C 的元素 · 全图统计'}</span>
      <input type="search" aria-label="搜索元素" placeholder="搜索元素" value={query} onChange={e=>search(e.target.value)}/>
      <Choice label="筛选类型" value={phase} change={filter}
        options={[{value:'',label:'全部类型'},...Object.entries(phases).map(([value,label])=>({value,label}))]}/>
      <Choice label="排序" value={sort} change={order}
        options={[{value:'mass',label:'质量从高到低'},{value:'count',label:'格数从多到少'},{value:'average',label:'温度从高到低'}]}/>
    </div>
    <div className="resource-work">
      <div className="map-table">
        <table>
          <thead><tr><th>元素</th><th>类型</th><th>格数</th><th>全图占比</th><th>总质量 (kg)</th><th>均温 (°C)</th></tr></thead>
          <tbody>{visible.map(row=><tr key={row.id} aria-selected={row===current} onClick={()=>pick(row.id)}>
            <td><button onClick={()=>pick(row.id)}><ElementIcon id={row.id} color={row.color}/>{row.name}</button></td>
            <td>{phases[row.phase]}</td><td>{fmt(row.count)}</td>
            <td>{pct(row.count/map.cells.length)}</td>
            <td>{fmt(row.mass)}</td><td>{row.samples?row.average.toFixed(1):'—'}</td>
          </tr>)}</tbody>
        </table>
        {!visible.length && <div className="map-empty">没有匹配的元素</div>}
      </div>
      {current && <Parameters key={current.id} row={current} apply={patch=>{
        pick(current.id)
        focusBand(undefined)
        commit(changeParameters(map,current.indices,patch))
      }}/>}
    </div>
  </div>
}
