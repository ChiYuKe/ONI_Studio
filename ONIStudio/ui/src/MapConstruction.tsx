import {orientedRect} from './terrainFoundations'
import { useState } from 'react'
import { Grid2x2,List,X,Search } from 'lucide-react'
import { ids,saveMaterials } from './mapMaterials'
import { ElementIcon } from './ElementIcon'
import catalog from './buildMenu.json'
import materialGroups from './buildMaterials.json'
import definitions from './terrainObjects.json'
import icons from './buildingIcons.json'

const buildCategories = [
  ['基地','base'], ['氧气','oxygen'], ['电力','electrical'], ['食物','food'], ['管道','plumbing'],
  ['通风','ventilation'], ['精炼','refinery'], ['医疗','medical'], ['家具','furniture'], ['站台','misc'],
  ['实用','utilities'], ['自动化','automation'], ['运输','shipping'], ['火箭','rocketry'], ['辐射','radiation'],
] as const

export type Construction={tag:string,i:number,element?:number,orientation?:number}
export function spec(tag:string){
  const [label,width,height]=definitions[tag.toLowerCase() as keyof typeof definitions]
  return {name:String(label),w:Number(width),h:Number(height)}
}
export function footprint(item:Construction,width:number){
  const {w:width0,h:height0}=spec(item.tag)
  const [x,y,w,h]=orientedRect(-Math.floor((width0-1)/2)-.5,.5-height0,width0,height0,item.orientation)
  const left=item.i%width+x+.5,top=Math.floor(item.i/width)+y+.5
  return {left,top,w,h,cells:Array.from({length:w*h},(_,n)=>(top+Math.floor(n/w))*width+left+n%w)}
}
function BuildIcon({tag,side=36}:{tag:string,side?:number}){
  const n=icons[tag as keyof typeof icons]
  return <span aria-hidden style={{display:'block',width:side,height:side,backgroundImage:'url("./building-icons.webp")',
    backgroundSize:side*32+'px auto',backgroundPosition:(-side*(n%32))+'px '+(-side*Math.floor(n/32))+'px'}}/>
}
export function Blueprint({item,width,size,preview,rendered}:{item:Construction,width:number,size:number,preview?:string,rendered?:boolean}){
  const {left,top,w,h}=footprint(item,width)
  return <div className={'build-object '+(preview??'')} style={{left:left*size,top:top*size,width:w*size,height:h*size}}>
    {!rendered && spec(item.tag).name}
  </div>
}


export function materialsFor(tag:string){
  const group=Object.entries(materialGroups).find(([,tags])=>tags.includes(tag))?.[0]
  const rock=[493438017,-105943486,-355957251,183408504]
  const ore=[-1736594426,1608833498,167973730,361868060]
  const metal=[-1725038055,1306370440,-279785280,-899253461]
  switch(group){
    case 'RAW_MINERALS_OR_WOOD':return [...rock,16214647]
    case 'WOODS':return [16214647]
    case 'PLASTICS':return [-1142341158]
    case 'GLASSES':return [623986332]
    case 'REFINED_METALS':return metal
    case 'RAW_METALS':return ore
    case 'ALL_METALS':return [...ore,...metal]
    case 'RAW_MINERALS_OR_METALS':return [...rock,...ore]
    default:return /Wire|Door|Generator|Pump/.test(tag)?ore:rock
  }
}

export function BuildCategories({selected,open,select,place,building,element,change}:{
  selected:string,open:boolean,select:(name:string)=>void,place:(tag:string)=>void,building:string,element:number,change:(id:number)=>void
}){
  const category=buildCategories.find(([name])=>selected===name)
  const [query,search]=useState('')
  const [list,toggle]=useState(false)
  const [filter,filterMaterials]=useState('')
  const visible=category?catalog[category[1]].filter(tag=>(spec(tag).name+tag).toLowerCase().includes(query.trim().toLowerCase())):[]
  return <>
    {category && open && <div className="plan-dock">
      <div className="plan-menu" aria-label={selected}>
        <div className="plan-heading">{selected}<button aria-label="关闭建造菜单" onClick={()=>select('')}><X size={15}/></button></div>
        <div className="plan-find"><Search size={15}/><button aria-label="切换列表" onClick={()=>toggle(!list)}>{list?<Grid2x2 size={16}/>:<List size={17}/>}</button>
          <input type="search" placeholder="搜索本类建筑…" aria-label="搜索建筑" value={query} onChange={e=>search(e.target.value)}/></div>
        <div key={selected} className={'plan-items'+(list?' as-list':'')}>
          {visible.map(tag=>{
            const {name,w,h}=spec(tag)
            return <button key={tag} aria-pressed={building===tag} title={name+' · '+w+' × '+h}
              onClick={()=>{filterMaterials('');place(tag)}}>
              <BuildIcon tag={tag} side={list?29:38}/>{name}
            </button>
          })}
          {!visible.length && <small>没有匹配的建筑</small>}
        </div>
      </div>
      {building && <div className="plan-menu plan-detail">
        <div className="plan-heading">{spec(building).name}<button aria-label="取消建造" onClick={()=>place('')}><X size={15}/></button></div>
        <div className="plan-find"><Search size={15}/><input type="search" placeholder="搜索材料…" aria-label="搜索建造材料" value={filter} onChange={e=>filterMaterials(e.target.value)}/></div>
        <div className="plan-label">建筑蓝图</div>
        <div className="plan-info"><BuildIcon tag={building}/>{spec(building).name} · {spec(building).w} × {spec(building).h}</div>
        <div className="plan-label">选择材料 · {saveMaterials[ids.indexOf(element)][0]}</div>
        <div className="plan-materials">{materialsFor(building).map(id=>{
          const [name,color]=saveMaterials[ids.indexOf(id)]
          return name.includes(filter.trim()) && <button key={id} aria-pressed={element===id} onClick={()=>change(id)}>
            <ElementIcon id={id} color={color}/>{name}
          </button>
        })}</div>
      </div>}
    </div>}
    <div className="build-categories" role="group" aria-label="建造分类">
      {buildCategories.map(([name,icon]) =>
        <button key={name} aria-expanded={open && selected===name} aria-pressed={selected===name} data-tip={name}
          onClick={()=>{search('');select(name)}}>
          <img src={`./build-icons/${icon}.png`} alt="" draggable={false}/>{name}
        </button>)}
    </div>
  </>
}
