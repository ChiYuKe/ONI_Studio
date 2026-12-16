import {useLayoutEffect,useRef,useState} from 'react'
import type {Geyser} from './cluster'
import {SeedSelect} from './SeedSelect'
import {prepareGeyser,type GeyserInput} from './geyserEdit'

type Props={
  title:string
  original:Geyser
  current?:GeyserInput
  apply:(input?:GeyserInput)=>void
  close:()=>void
}
const labels={average:'长期平均产量',erupt:'单次喷发（秒）',idle:'喷发间隔（秒）',active:'活跃期（周期）',dormant:'休眠期（周期）'}
const keys=Object.keys(labels) as (keyof GeyserInput)[]
const fmt=(value:number)=>String(+value.toPrecision(7))

export function GeyserEditor({title,original,current,apply,close}:Props){
  const dialog=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{dialog.current?.showModal()},[])
  const initial=current??original
  const [grams,setGrams]=useState(initial.average<1)
  const [draft,setDraft]=useState<Partial<Record<keyof GeyserInput,string>>>({})
  const factor=(k:keyof GeyserInput)=>k==='average'?(grams?1000:1):k==='active'||k==='dormant'?1/600:1
  // Keep untouched values at save precision, independent of the displayed rounding.
  const input={} as GeyserInput
  for(const k of keys){
    const text=draft[k]
    input[k]=text===undefined?initial[k]:text===''?NaN:Number(text)/factor(k)
  }
  let preview:ReturnType<typeof prepareGeyser>|undefined,error=''
  try{preview=prepareGeyser(original,input)}catch(e){error=(e as Error).message}
  const result=preview?.g
  return <dialog ref={dialog} className="map-overwrite geyser-editor" aria-labelledby="vent-title"
    onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <form onSubmit={e=>{e.preventDefault();if(preview)apply(preview.writes.size?input:undefined)}}>
      <h2 id="vent-title">编辑喷发数据</h2>
      <p>{title}</p>
      <div className="geyser-fields">
        {keys.map(k=><div key={k}>
          <label htmlFor={'vent-'+k}>{labels[k]}</label>
          <input type="number" id={'vent-'+k} min="0" step="any" required
            value={draft[k]??fmt(initial[k]*factor(k))}
            onChange={e=>setDraft({...draft,[k]:e.target.value})}/>
          {k==='average'&&<SeedSelect label="平均产量单位" value={grams?'g':'kg'}
            options={[{id:'g',label:'g/s'},{id:'kg',label:'kg/s'}]} onChange={unit=>{
            const next=unit==='g'
            if(draft.average)setDraft({...draft,average:String(input.average*(next?1000:1))})
            setGrams(next)
          }}/>}
        </div>)}
      </div>
      <div className="geyser-preview" aria-live="polite">
        {result?<>喷发时 {fmt(result.burst)} kg/s · 活跃期平均 {fmt(result.activeRate)} kg/s<br/>
          每轮 {fmt(result.iteration)} 秒 · 活跃与休眠合计 {fmt(result.year/600)} 周期</>:<span role="alert">{error}</span>}
      </div>
      <p>应用后，使用星球页的「保存」写入存档。</p>
      <div className="map-overwrite-actions">
        <button type="button" onClick={()=>apply()}>恢复原值</button>
        <button type="button" onClick={close}>取消</button>
        <button type="submit" className="accent" disabled={!preview}>应用</button>
      </div>
    </form>
  </dialog>
}
