import {useState,type ReactNode} from 'react'
import {ChevronRight,PawPrint,RotateCcw,UserRound} from 'lucide-react'
import {validStat,type readEntities,type EntityChanges} from './entities'
import layers from './faceLayers.json'
import './entities.css'

type Props={data:ReturnType<typeof readEntities>,changes:EntityChanges,update:(next:Map<number,string>)=>void,
  actions:ReactNode,busy:boolean}

function Portrait({item}:{item:Props['data']['items'][number]}){
  const [failed,setFailed]=useState(false)
  if(item.kind==='动物'){
    if(failed||!/^\w+$/.test(item.tag))return <PawPrint/>
    return <img className="entity-portrait" alt="" draggable={false} src={`./entity-icons/critters/${item.tag}.webp`}
      onError={()=>setFailed(true)}/>
  }
  const indices=item.face?.map(name=>layers.indexOf(name))
  if(!indices?.length||indices[0]<0||!item.face?.[0].startsWith('headshape_'))return <UserRound/>
  const rows=Math.ceil(layers.length/10)
  return <i className="entity-portrait" aria-hidden>{indices.map(index=>index<0?null:
    <i key={index} style={{backgroundSize:`1000% ${rows*100}%`,
      backgroundPosition:`${index%10*100/9}% ${Math.floor(index/10)*100/(rows-1)}%`}}/>)}</i>
}

const componentLabels:Record<string,string>={KPrefabID:'预制体标识',StateMachineController:'状态机',MinionModifiers:'生理数值',
  'Klei.AI.Traits':'特质','Klei.AI.Effects':'状态效果','Klei.AI.AttributeLevels':'属性等级','Klei.AI.Modifiers':'生理数值',
  MinionBrain:'复制人行为',CreatureBrain:'动物行为',Health:'健康',MinionIdentity:'身份',Storage:'储物',
  Accessorizer:'外观',WearableAccessorizer:'穿戴',Navigator:'导航',OxygenBreather:'呼吸',PrimaryElement:'主要元素',MinionResume:'技能履历'}

function GameComponents({records}:{records:Props['data']['items'][number]['components']}){
  const [query,search]=useState('')
  const term=query.trim().toLowerCase()
  const matches=records.filter(c=>[c.name,componentLabels[c.name],...c.fields].some(s=>s?.toLowerCase().includes(term)))
  return <div className="entity-components">
    <div className="component-tools"><h3>游戏组件<small>{term?`${matches.length} / `:''}{records.length}</small></h3>
      <input type="search" aria-label="搜索游戏组件" placeholder="搜索组件或字段" value={query} onChange={e=>search(e.target.value)}/>
    </div>
    <div className="component-list" key={term}>
      {matches.map((c,i)=><details key={i}>
        <summary data-tip={c.name}><ChevronRight aria-hidden="true"/><span>{componentLabels[c.name]||c.name}</span></summary>
        <div>{c.name} · {c.size} 字节</div>
        {c.fields.length>0&&<div>字段：{c.fields.join('、')}</div>}
      </details>)}
      {!matches.length&&<p>{records.length?'没有匹配的组件':'暂无组件'}</p>}
    </div>
  </div>
}

export function EntityEditor({data:{items,error},changes,update,actions,busy}:Props){
  const people=items.filter(item=>item.kind==='复制人')
  const [kind,choose]=useState<'复制人'|'动物'>(people.length?'复制人':'动物')
  const [query,search]=useState('')
  const [id,select]=useState<number>()
  const visible=items.filter(item=>item.kind===kind&&`${item.name} ${item.tag} ${item.x},${item.y}`.toLowerCase().includes(query.trim().toLowerCase()))
  const selected=visible.find(item=>item.id===id)??visible[0]
  const changed=(item:typeof items[number])=>item.stats.some(stat=>changes.has(stat.offset))
  return <div className="terrain entity-editor">
    {error&&<div role="alert">{error}</div>}
    <div className="entity-body">
      <aside>
        <div className="entity-kinds" role="group" aria-label="实体分类">
          {(['复制人','动物'] as const).map(key=><button key={key} aria-pressed={kind===key}
            onClick={()=>{choose(key);search('')}}>{key==='复制人'?<UserRound/>:<PawPrint/>}{key} {key==='复制人'?people.length:items.length-people.length}</button>)}
        </div>
        <input type="search" aria-label="搜索实体" placeholder="搜索名称、类型或坐标" value={query} onChange={e=>search(e.target.value)}/>
        <div className="entity-list stagger" key={kind+query}>
          {visible.map(item=><button key={item.id} aria-pressed={selected===item} onClick={()=>select(item.id)}>
            <Portrait item={item}/><span>{item.name}{changed(item)&&' *'}</span><small>{item.x}, {item.y}</small>
          </button>)}
        </div>
      </aside>
      <div className="entity-detail">
        <div className="entity-heading">
          {selected&&<Portrait key={selected.id} item={selected}/>}
          <div key={`name-${selected?.id??'none'}`}><h2>{selected?.name??'没有匹配的实体'}</h2>
            {selected&&<small>{selected.tag} · X {selected.x}　Y {selected.y}</small>}
          </div>
          {selected&&<button disabled={busy||!changed(selected)} onClick={()=>{
            const next=new Map(changes)
            selected.stats.forEach(stat=>next.delete(stat.offset))
            update(next)
          }}><RotateCcw/>恢复原值</button>}
          {actions}
        </div>
        {selected?<div className="entity-fields" key={selected.id}>
        {!selected.stats.length&&<p>没有支持修改的字段</p>}
        {[false,true].map(level=>{
          const stats=selected.stats.filter(stat=>stat.level===level)
          if(!stats.length)return null
          return <div key={String(level)}><h3>{level?'属性等级':'生理状态'}{level&&<small>0 – 20 级</small>}</h3>
            <div className="entity-stats" data-level={level}>{stats.map(stat=>{
              const original=String(Number(stat.value.toFixed(3))),text=changes.get(stat.offset)
              const invalid=text!==undefined&&!validStat(stat,text)
              return <label key={stat.offset} data-tip={stat.id}>
                <span>{stat.label}{!level&&stat.unit&&` (${stat.unit})`}</span>
                <input type="number" min={0} max={stat.max} step={level?1:'any'} disabled={busy}
                  value={text??original} aria-invalid={invalid} data-changed={text!==undefined}
                  onChange={e=>{
                    const next=new Map(changes),value=e.target.value
                    if(value===original)next.delete(stat.offset)
                    else next.set(stat.offset,value)
                    update(next)
                  }}/>
                {text!==undefined&&<small>{invalid?`请输入 0 至 ${stat.max}${level?' 的整数':''}`:`原值 ${original}`}</small>}
              </label>
            })}</div>
          </div>
        })}
        <GameComponents records={selected.components}/>
        </div>:<p>{items.length?'请切换分类或调整搜索条件':'未找到复制人或动物'}</p>}
      </div>
    </div>
  </div>
}
