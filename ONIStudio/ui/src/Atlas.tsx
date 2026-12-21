import resources from './skyResources.json'
import elements from './oniIcons.json'
import sky from './sky.json'
import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react'
import {Orbit, Pencil, Waves, X} from 'lucide-react'
import {GeyserEditor} from './GeyserEditor'
import {canEditGeyser,prepareGeyser,type GeyserChanges} from './geyserEdit'
import {climateLevels,climateTrait,climateValue,canEditPlanetClimate,choosePlanetClimate,
  type ClimateKey,type PlanetClimateChanges} from './climateEdit'
import {SeedSelect,type SeedSelectOption} from './SeedSelect'
import palette from './oniPalette.json'
import type {Cluster,Planet,Location,Geyser} from './cluster'
import assets from './atlasAssets.json'
import strings from './atlasNames.json'
import './atlas.css'

const names:Record<string,string>=strings
// HarvestablePOIConfig resource types, independent of remaining quantities.
const deposits:Record<string,number[]>=resources
const elementFiles:Record<number,string>=elements
const animations:Record<string,string>=sky
const icons:Record<string,string>=assets.planets
const ventTypes:Record<string,{name:string,icon?:string,output?:string,celsius?:number}>=assets.vents
const title=(p:Planet)=>p.name||names[p.type]||'星球 '+p.id
export const planetTitle=(p:Planet)=>title(p)
const position=(p:Location)=>'R '+p.r+' · Q '+p.q
// Space junk is a separate destination family: ArtifactSpacePOI_* carries ArtifactPOIClusterGridEntity.
const artifact=(tag:string)=>tag.startsWith('ArtifactSpacePOI_')
const pointKey=(tag:string)=>
  artifact(tag)?'STRINGS.UI.SPACEDESTINATIONS.ARTIFACT_POI.'+tag.slice('ArtifactSpacePOI_'.length).toUpperCase()+'.NAME':
  tag.startsWith('HarvestableSpacePOI_')?'STRINGS.UI.SPACEDESTINATIONS.HARVESTABLE_POI.'+tag.slice('HarvestableSpacePOI_'.length).toUpperCase()+'.NAME':''
const pointName=(tag:string)=>tag==='TemporalTear'?'时空裂口':names[pointKey(tag)]||tag
const distance=(a:Location,b:Location)=>Math.max(Math.abs(a.r-b.r),Math.abs(a.q-b.q),Math.abs(a.r+a.q-b.r-b.q))
const kind=(tag:string)=>tag==='OilWell'?'油井':tag==='SmallReefGeyser'?'潮汐泉':'喷泉与火山'
const cycles=(seconds:number)=>(seconds/600).toFixed(1)
const speed=(kg:number)=>kg>=1?kg.toFixed(2)+' kg/s':Math.round(kg*1000)+' g/s'
const seconds=(value:number)=>value.toFixed(1)+' 秒'
const mass=(kg:number)=>Math.round(kg).toLocaleString('zh-CN')+' kg'
// Geyser.configuration is randomized per instance, so the tooltip carries the eruption cycle.
const eruption=(g:Geyser|undefined)=>g&&[
  '平均喷发量 '+speed(g.average)+' · 每周期 '+mass(g.average*600),
  '每轮喷发 '+seconds(g.erupt)+'，间隙 '+seconds(g.idle)+'（一轮 '+seconds(g.iteration)+'）',
  '活跃期 '+cycles(g.active)+' 周期，休眠期 '+cycles(g.dormant)+' 周期',
  '活跃期平均 '+speed(g.activeRate)+' · 喷发瞬间 '+speed(g.burst),
].join('\n')
const eruptionTip=(g:Geyser|undefined,tag:string)=>eruption(g) ??
  (tag==='OilWell'?'油井按储量稳定出油，没有喷发周期':tag==='SmallReefGeyser'?'潮汐泉吸入后再排出液体，不产生新增资源':undefined)

function Portrait({p}:{p:Planet}) {
  return icons[p.icon]?<img src={icons[p.icon]} alt=""/>:<Orbit/>
}

function Traits({label,items}:{label:string,items:string[]}) {
  return <div className="atlas-traits"><b>{label}</b>
    {items.length?items.map(item=>{
      const key=item.split('::').pop()!
      return <span key={item} data-tip={names[key+'.desc']||item}>{names[key]||key.split('/').pop()}</span>
    }):<small>未记录</small>}
  </div>
}

type Editor={changes:GeyserChanges,busy:boolean,actions:React.ReactNode,update:(changes:GeyserChanges)=>void,
  climate:PlanetClimateChanges,updateClimate:(changes:PlanetClimateChanges)=>void}

const climateLabels:Record<ClimateKey,string>={sunlight:'日照强度',radiation:'宇宙辐射'}
const climateUnit:Record<ClimateKey,string>={sunlight:' lux',radiation:' rad/周期'}
const climateOptions:Record<ClimateKey,readonly SeedSelectOption[]> = {
  sunlight:climateLevels.sunlight.map(level=>({id:level.id,label:`${level.label} · ${level.value.toLocaleString('zh-CN')} lux`})),
  radiation:climateLevels.radiation.map(level=>({id:level.id,label:`${level.label} · ${level.value} rad/周期`}))
}
const climateReading=(p:Planet,key:ClimateKey)=>key==='sunlight'?p.sunlight:p.radiation
const formatClimate=(key:ClimateKey,value:number|undefined)=>
  value===undefined?'—':(key==='sunlight'?value.toLocaleString('zh-CN'):String(value))+climateUnit[key]

function ClimateMetric({p,kind,editor}:{p:Planet,kind:ClimateKey,editor?:Editor}){
  const chosen=editor?.climate.get(p)?.[kind]
  const trait=chosen??climateTrait(p,kind)
  const value=climateValue(kind,trait)??climateReading(p,kind)
  const label=climateLabels[kind]
  if(!editor||!canEditPlanetClimate(p,kind))
    return <div>{label}<b>{formatClimate(kind,value)}</b></div>
  // A modded/unrecognised trait is kept visible so the user can replace it with a game level.
  const options=trait?climateOptions[kind]:
    [{id:'',label:`${formatClimate(kind,value)} · 当前档位`},...climateOptions[kind]]
  return <div className="atlas-climate" data-edited={chosen!==undefined}>
    <span>{label}</span>
    <SeedSelect label={label} value={trait??''} options={options} disabled={editor.busy}
      className="atlas-climate-select" onChange={id=>{
        if(!id)return
        const next=choosePlanetClimate(editor.climate,p,kind,id)
        if(next!==editor.climate)editor.updateClimate(next)
      }}/>
  </div>
}

function PlanetDetails({p,editor}:{p:Planet,editor?:Editor}) {
  const [editing,edit]=useState<{original:Geyser,title:string}>()
  const [group,setGroup]=useState('')
  const vents=p.vents.filter(v=>!group||kind(v.tag)===group).sort((a,b)=>a.tag.localeCompare(b.tag))
  return <div className="atlas-details">
    <div className="atlas-head">
      <Portrait p={p}/>
      <div><h2>{title(p)} {p.start && <em>起始星</em>}</h2>
        <span>{names[p.type]||p.type} · {p.visited?'已到访':p.discovered?'已发现':'未发现'}</span>
      </div>
      <small>{p.location?position(p.location):'未记录星图坐标'}</small>
      {editor?.actions}
    </div>
    <div className="atlas-metrics">
      <div>星球尺寸<b>{p.width} × {p.height}</b></div>
      <div>全图原点<b>{p.x}, {p.y}</b></div>
      <ClimateMetric p={p} kind="sunlight" editor={editor}/>
      <ClimateMetric p={p} kind="radiation" editor={editor}/>
    </div>
    <Traits label="世界特质" items={p.traits}/>
    <Traits label="故事特质" items={p.stories}/>
    <div className="atlas-filters">
      {['','喷泉与火山','潮汐泉','油井'].map(key=><button key={key} aria-pressed={group===key} onClick={()=>setGroup(key)}>
        {key||'全部'} {p.vents.filter(v=>!key||kind(v.tag)===key).length}
      </button>)}
    </div>
    <div className="map-table">
      <table>
        <thead><tr><th>资源点</th><th>产物</th><th>喷发数据</th><th>喷出温度</th><th>星球坐标 X, Y</th><th>全图坐标 X, Y</th></tr></thead>
        <tbody>{vents.map(({x,y,tag,geyser:original},i)=>{
          const v=ventTypes[tag]
          const changed=original&&editor?.changes.get(original)
          const geyser=original&&changed?prepareGeyser(original,changed).g:original
          const name=(v?.name||tag)+' · X '+Math.floor(x-p.x)+'　Y '+Math.floor(y-p.y)
          const value=geyser?<span><b>{speed(geyser.average)}</b>
            <small>活跃 {cycles(geyser.active)} · 休眠 {cycles(geyser.dormant)} 周期</small></span>:'—'
          return <tr key={i}><td><div className="atlas-vent">{v?.icon?<img src={v.icon} alt=""/>:<Waves/>}{v?.name||tag}</div></td>
            <td>{v?.output??'—'}</td>
            <td className="atlas-eruption" data-tip={eruptionTip(geyser,tag)}>
              {editor&&original&&canEditGeyser(original)?
                <button className="atlas-edit-rate" disabled={editor.busy} data-edited={!!changed}
                  aria-label={'编辑喷发数据 · '+name} onClick={()=>edit({original,title:name})}>
                  {value}<Pencil/>
                </button>:value}
            </td>
            <td>{v?.celsius!==undefined?v.celsius+' °C':'—'}</td>
            <td>{Math.floor(x-p.x)}, {Math.floor(y-p.y)}</td><td>{Math.floor(x)}, {Math.floor(y)}</td></tr>
        })}</tbody>
      </table>
      {!vents.length&&<div className="map-empty">未找到该类资源点</div>}
    </div>
    <small>{editor&&`点击铅笔编辑喷发数据，点击日照强度或宇宙辐射切换游戏档位 · 全部星球已修改 ${editor.changes.size} 处喷发数据、${editor.climate.size} 颗星球环境 · `}坐标从左下角起算 · 产物与喷出温度取自游戏配置</small>
    {editing&&editor&&<GeyserEditor {...editing} current={editor.changes.get(editing.original)}
      close={()=>edit(undefined)} apply={input=>{
        const next=new Map(editor.changes)
        if(input)next.set(editing.original,input)
        else next.delete(editing.original)
        editor.update(next)
        edit(undefined)
      }}/>}
  </div>
}

type Props={cluster:Cluster,stars:boolean,preview?:boolean,disabled?:boolean,selected:number,select:(n:number)=>void,editor?:Editor}
type StarFocus={kind:'planet'|'point',index:number}
// Unity AxialUtil.AxialToWorld, with SVG's downward Y axis.
const project=({r,q}:Location)=>[Math.sqrt(3)*22*(r+q/2),33*q]
const elementNames=new Map(palette.map(row=>[Number(row[2]),String(row[0])]))

function SkyInfo({cluster,planet,site,close,preview,onPointerEnter,onPointerLeave}:{
  preview?:boolean,cluster:Cluster,planet:Planet,site?:Cluster['points'][number],close:()=>void,
  onPointerEnter?:()=>void,onPointerLeave?:()=>void
}) {
  const location=site??planet.location
  const start=cluster.planets.find(p=>p.start)?.location
  const ids=site?deposits[site.tag]:undefined
  return <aside className="sky-info" aria-label="星图详情" aria-live="polite"
    onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
    <div className="sky-heading">
      {!site&&<Portrait p={planet}/>}
      <h2>{site?pointName(site.tag):title(planet)}</h2>
      <button aria-label="关闭详情" data-tip="关闭详情" onClick={close}><X/></button>
    </div>
    {location&&<div className="sky-coords">{position(location)}{start&&` · 距起始星 ${distance(location,start)} 格`}</div>}
    {site ? site.tag==='TemporalTear'?(preview?null:<div>状态：{site.open?'已开启':'未开启'}</div>):
      artifact(site.tag)?<>
        <b>太空垃圾</b>
        <div>火箭装有工业品运输舱才能取用</div>
      </>:
      ids?.length?<><b>可采集资源</b>{ids.map(id=><div className="sky-resource" key={id}>
        {elementFiles[id]&&<img src={'./element-icons/'+elementFiles[id]+'.webp'} alt=""/>}
        {elementNames.get(id)??elementFiles[id]??id}
      </div>)}</>:<div>暂无资源数据</div> : <>
      <div>{planet.start?'起始星 · ':''}{!preview && (planet.visited?'已到访 · ':planet.discovered?'已发现 · ':'未发现 · ')}{planet.width} × {planet.height}</div>
      <Traits label="世界特质" items={planet.traits}/>
      <b>资源点 · {planet.vents.length}</b>
      {[...new Set(planet.vents.map(v=>v.tag))].map(tag=><div key={tag}>{ventTypes[tag]?.name||tag} × {planet.vents.filter(v=>v.tag===tag).length}</div>)}
    </>}
  </aside>
}

function StarMap({cluster,selected,select,preview,disabled}:Props) {
  const hex=useId()
  const {planets,points}=cluster
  const [focus,setFocus]=useState<StarFocus|null>(null)
  const hideTimer=useRef<number|null>(null)
  const cancelHide=()=>{
    if(hideTimer.current!==null)window.clearTimeout(hideTimer.current)
    hideTimer.current=null
  }
  const hideSoon=(target?:StarFocus)=>{
    cancelHide()
    hideTimer.current=window.setTimeout(()=>{
      hideTimer.current=null
      setFocus(current=>!target || (current?.kind===target.kind && current.index===target.index) ? null : current)
    },100)
  }
  const show=(target:StarFocus)=>{cancelHide();setFocus(target)}
  const dismiss=()=>{cancelHide();setFocus(null)}
  const release=(target:StarFocus)=>setFocus(current=>
    current?.kind===target.kind&&current.index===target.index?null:current)
  const locations=[...points,...planets.flatMap(v=>v.location?[v.location]:[])]
  const radius=Math.max(2,...locations.map(v=>distance(v,{r:0,q:0})))
  const w=radius*38.11+46,h=radius*33+46
  const viewport=useRef<SVGSVGElement>(null)
  const drag=useRef<{id:number,x:number,y:number}|null>(null)
  useLayoutEffect(()=>{
    const svg=viewport.current
    if(!svg)return
    // Keep the point beneath the cursor fixed in SVG coordinates.
    const wheel=(e:WheelEvent)=>{
      e.preventDefault()
      const matrix=svg.getScreenCTM()
      if(!matrix)return
      const cursor=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse())
      const view=svg.viewBox.baseVal
      const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?svg.clientHeight:1)
      const zoom=Math.max(1,Math.min(8,2*w/view.width*Math.exp(-delta*0.0016)))
      const ratio=2*w/zoom/view.width
      const x=cursor.x+(view.x-cursor.x)*ratio
      const y=cursor.y+(view.y-cursor.y)*ratio
      view.width=2*w/zoom
      view.height=2*h/zoom
      view.x=zoom===1?-w:x
      view.y=zoom===1?-h:y
    }
    svg.addEventListener('wheel',wheel,{passive:false})
    return ()=>svg.removeEventListener('wheel',wheel)
  },[w,h,cluster])
  useEffect(()=>()=>cancelHide(),[])
  if (!locations.length) return <div className="map-empty">此存档未记录星图坐标</div>
  if(radius>64)return <div className="map-empty">星图坐标超出显示范围</div>
  const grid=[]
  for(let r=-radius;r<=radius;r++)for(let q=-radius;q<=radius;q++){
    if(Math.abs(r+q)>radius)continue
    const [x,y]=project({r,q})
    grid.push(<use key={r+','+q} className="sky-cell" href={'#'+hex} x={x} y={y}/>)
  }
  return (
    <div className="atlas-sky">
      <svg ref={viewport} viewBox={[-w,-h,2*w,2*h].join(' ')} aria-label="星群六边形星图，悬停星球或资源点查看详情"
        onClick={dismiss}
        onContextMenu={e=>e.preventDefault()}
        onAuxClick={e=>{if(e.button===1)e.preventDefault()}}
        onPointerDown={e=>{
          if(e.button!==1 && e.button!==2)return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current={id:e.pointerId,x:e.clientX,y:e.clientY}
        }}
        onPointerMove={e=>{
          const last=drag.current
          if(last?.id!==e.pointerId || !(e.buttons&6))return
          const svg=e.currentTarget
          const matrix=svg.getScreenCTM()
          if(!matrix)return
          const view=svg.viewBox.baseVal
          view.x+=(last.x-e.clientX)/matrix.a
          view.y+=(last.y-e.clientY)/matrix.d
          last.x=e.clientX
          last.y=e.clientY
        }}
        onLostPointerCapture={()=>{drag.current=null}}>
        <defs>
          <path id={hex} d="M-1.6 -18.8 Q0 -19.7 1.6 -18.8 L15.4 -10.9 Q17 -10 17 -8.2 V8.2 Q17 10 15.4 10.9 L1.6 18.8 Q0 19.7 -1.6 18.8 L-15.4 10.9 Q-17 10 -17 8.2 V-8.2 Q-17 -10 -15.4 -10.9 Z"/>
        </defs>
        {grid}
        {planets.map(v=>{
          if(!v.location)return null
          const [x,y]=project(v.location)
          return <image key={v.id} href={sky.orbit} x={x-40} y={y-40} width="80" height="80"/>
        })}
        {points.map((pt,i)=>{
          const [x,y]=project(pt)
          const sprite=pt.open && pt.tag==='TemporalTear'?sky.TemporalTearOpen:animations[pt.tag]
          const materials=deposits[pt.tag]??[]
          const target:StarFocus={kind:'point',index:i}
          return <g key={i} className={focus?.kind==='point'&&focus.index===i?'is-current':''} transform={'translate('+x+','+y+')'}
            data-tip={pointName(pt.tag)+' · '+position(pt)} onClick={e=>{e.stopPropagation();show(target)}}
            onPointerEnter={()=>show(target)} onPointerLeave={()=>hideSoon(target)}>
            <use href={'#'+hex}/>
            {sprite?<image href={sprite} x="-22" y="-22" width="44" height="44"/>:
              artifact(pt.tag)?<path className="sky-artifact" d="M0 -8 L-6.6 0 L0 8 L6.6 0 Z"/>:<circle r="5" fill="#74cbe9"/>}
            {materials.map((id,index)=>{
              const angle=2*Math.PI*index/materials.length+Math.PI/2
              return <image key={id} href={'./element-icons/'+elementFiles[id]+'.webp'}
                x={Math.cos(angle)*9-2.6} y={Math.sin(angle)*9-2.6} width="5.2" height="5.2"/>
            })}
          </g>
        })}
        {planets.map((v,i)=>{
          if(!v.location)return null
          const [x,y]=project(v.location)
          const target:StarFocus={kind:'planet',index:i}
          const current=(focus?.kind==='planet'&&focus.index===i)||(focus===null&&preview&&i===selected)
          const activate=()=>{if(!disabled){select(i);show(target)}}
          return <g key={v.id} className={current?'is-current':''} transform={'translate('+x+','+y+')'}
            role="button" tabIndex={disabled?-1:0} aria-disabled={disabled} aria-label={title(v)}
            onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();activate()}}}
            data-tip={title(v)+' · '+position(v.location)} onClick={e=>{e.stopPropagation();activate()}}
            onPointerEnter={()=>show(target)} onPointerLeave={()=>hideSoon(target)}
            onFocus={()=>show(target)} onBlur={()=>{cancelHide();release(target)}}>
            <use href={'#'+hex}/>
            <g className="sky-planet" style={{animationDelay:`-${i+2.0944}s`}}>
              {animations[v.icon]?<image href={animations[v.icon]} x="-57" y="-57" width="114" height="114"/>:
                icons[v.icon]?<image href={icons[v.icon]} x="-34" y="-34" width="68" height="68"/>:<circle r="12" fill="#9ac6dc"/>}
            </g>
            {current&&<use className="sky-outline" href={'#'+hex}/>}
          </g>
        })}
      </svg>
      {focus&&(focus.kind==='planet'?planets[focus.index]:points[focus.index])&&
        <SkyInfo key={focus.kind+focus.index} cluster={cluster}
          preview={preview} planet={focus.kind==='planet'?planets[focus.index]:planets[selected]}
          site={focus.kind==='point'?points[focus.index]:undefined}
          close={dismiss} onPointerEnter={cancelHide} onPointerLeave={()=>hideSoon()}/>}
    </div>
  )
}

export function Atlas(props:Props) {
  const {cluster,selected,select,stars}=props
  const p=cluster.planets[selected]
  return <>
    {cluster.error&&<div role="status">星群数据未完整读取 · {cluster.error}</div>}
    {cluster.unassigned.length>0&&<div>有 {cluster.unassigned.length} 处资源点未匹配星球</div>}
    {!p?<div className="map-empty">存档中没有可读取的星球记录</div>:<div className="atlas-body">
      {!stars&&<div className="atlas-list">{cluster.planets.map((v,i)=>
        <button key={v.id} aria-pressed={selected===i} onClick={()=>select(i)}>
          <Portrait p={v}/><div>{title(v)}{v.start&&<em>起始星</em>}<small>世界特质 {v.traits.length} · 资源点 {v.vents.length}</small></div>
        </button>)}</div>}
      {stars?<StarMap {...props}/>:<PlanetDetails key={p.id} p={p} editor={props.editor}/>}
    </div>}
  </>
}
