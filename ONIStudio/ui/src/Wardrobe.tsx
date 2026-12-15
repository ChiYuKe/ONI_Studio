import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, RotateCcw, Shirt, Upload, X } from 'lucide-react'
import { imported, WardrobeImport } from './WardrobeImport'
import { native } from './Shell'
import { SearchField } from './SearchField'
import { bounds, drawFrame, type Bank } from './animation'
import { availableOutfits, defaults, matchesSlot, type WardrobeMeta, groups, suitLooks, suitTitle, type Group } from './suitLooks'
import './wardrobe.css'

export type Part = {name:string; texture:string; fps:number; frames:(Bank['frames'][number][number] | null)[][]}
export type Piece = Omit<Part,'texture'> & {image:HTMLImageElement}
type Look = {id?:string; label:string; ids:string[]}
const {slots} = groups.日常服
const words: Record<string,string> = {
  standard:'标准', basic:'基础', bionic:'仿生', regal:'皇家', neutronium:'中子', flannel:'法兰绒',
  red:'红色', blue:'蓝色', green:'绿色', yellow:'黄色', white:'白色', black:'黑色', pink:'粉色',
  purple:'紫色', grey:'灰色', orange:'橙色', brown:'棕色', middle:'', orchid:'兰花', tan:'浅棕色',
  athlete:'运动', denim:'牛仔', swim:'泳装', velour:'天鹅绒', circuit:'电路', gi:'道服', nautical:'航海',
  knit:'针织', jersey:'球衣', sweater:'毛衣', jacket:'夹克', cuffless:'无袖口', gold:'金色'
}
function title(id:string) {
  const [key,...tokens] = id.split('_')
  return tokens.map(t => words[t] ?? t).join(' ').replace(/(?<=[\u4e00-\u9fff]) +(?=[\u4e00-\u9fff])/g,'').trim() +
    ['上衣','手套','长裤','鞋子'][slots.indexOf(key)]
}

function looks(pieces:Map<string,Piece>) {
  const ids = [...pieces.keys()]
  const defaults = ['top_standard_yellow','gloves_basic_gold','pants_basic_black','shoes_basic_black']
    .map((id,i) => pieces.has(id) ? id : ids.find(k => k.startsWith(slots[i]+'_')))
  if (!pieces.has('mannequin') || defaults.some(id => !id)) return []
  const result:Look[] = []
  for (const suffix of ['standard_yellow','standard_red','standard_green','standard_blue','bionic','regal_neutronium',
    ...ids.filter(k => k.startsWith('top_basic_')).map(k => k.slice(4)),
    'athlete','denim_blue','circuit_green','gi_white','velour_black','velour_blue','velour_pink','knit_polkadot_turq','snapjacket_brine']) {
    const ids = slots.map((slot,i) => pieces.has(slot+'_'+suffix) ? slot+'_'+suffix : defaults[i]!)
    if (ids[0] !== 'top_'+suffix) continue
    const label = suffix === 'bionic' ? '标准仿生制服' : title(ids[0]).replaceAll(' ','').replace('上衣',suffix.startsWith('standard_') ? '制服' : '套装')
    result.push({label,ids})
  }
  if (!result.length) result.push({label:'默认搭配',ids:defaults as string[]})
  return result
}

const hidden = new Set<string>()
type Sprite = NonNullable<Part['frames'][number][number]>

// Keep each cuff attached to its hand while turning the two arms' poses upright.
function glovePair(sprites:Sprite[]) {
  const hands = sprites.filter(s => s.layer === 'hand_paint').sort((a,b) => a.transform[4]-b.transform[4])
  if (hands.length !== 2) return sprites
  const middle = (hands[0].transform[4]+hands[1].transform[4])/2
  return hands.flatMap((hand,i) => {
    const side = sprites.filter(s => Number(s.transform[4] > middle) === i)
    const cuff = side.find(s => s.layer === 'cuff')
    const [,,,,x,y] = hand.transform
    const angle = cuff ? -90 - Math.atan2(y-cuff.transform[5], x-cuff.transform[4])*180/Math.PI : i ? -135 : 135
    const rotation = new DOMMatrix().rotate(angle).translate(-x,-y)
    const upright = side.map(s => {
      const {a,b,c,d,e,f} = rotation.multiply(new DOMMatrix(s.transform))
      return {...s, transform:[a,b,c,d,e,f]} satisfies Sprite
    })
    const box = bounds({frames:[upright]})
    for (const s of upright) {
      s.transform[4] += (i ? 1 : -1)*box.width*.56 - box.centerX
      s.transform[5] -= box.centerY
    }
    return upright
  })
}

function Portrait({pieces, group, ids, large=false, reaction=0, part}:{pieces:Map<string,Piece>; group:Group; ids:string[]; large?:boolean; reaction?:number; part?:string}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const gloves = part?.includes('gloves_')
  useLayoutEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    const model = pieces.get('mannequin')!
    // A one-piece garment can supply symbols for an unspecified slot.
    // Let its own symbols win over the default clothing underneath.
    const layers = ids.filter(Boolean).reverse().map(id => pieces.get(id)!)
    ids.forEach((id,i) => {if (!id) layers.push(pieces.get(defaults[group][i])!)})
    layers.push(model)
    // Each array retains the original idle pose indices, including absent symbols.
    const single = part ? pieces.get(part) : undefined
    const sprites = single?.frames[0].filter((s):s is Sprite => !!s && s.alpha > 0) ?? []
    const frames = (large ? model.frames : [model.frames[0]]).map((pose,index) => single ? (gloves ? glovePair(sprites) : sprites)
      .map(sprite => ({sprite,image:single.image})) : pose.flatMap((_,i) => {
      const piece = layers.find(p => p.frames[index]?.[i])
      return piece ? [{sprite:piece.frames[index][i]!, image:piece.image}] : []
    }))
    // Fit once to keep the camera fixed during playback.
    const box = bounds({frames:frames.map(frame => frame.map(x => x.sprite))})
    const scale = (single && !gloves ? .8 : .92) * Math.min(canvas.width / box.width, canvas.height / box.height)
    function paint(index:number) {
      const frame = frames[index]
      ctx.resetTransform()
      ctx.clearRect(0,0,canvas.width,canvas.height)
      if (!frame.length) return
      ctx.translate(canvas.width/2,canvas.height/2)
      ctx.scale(scale,scale)
      ctx.translate(-box.centerX,-box.centerY)
      for (let i = frame.length-1; i >= 0; i--)
        drawFrame(ctx,[frame[i].sprite],frame[i].image,hidden)
    }
    paint(0)
    if (!reaction || frames.length < 2) return
    const start = performance.now()
    let current = 0
    let request = requestAnimationFrame(tick)
    function tick(now:number) {
      const next = Math.min(frames.length-1, Math.floor((now-start)*model.fps/1000))
      if (next > current) {
        current = next
        paint(current)
      }
      if (current < frames.length-1) request = requestAnimationFrame(tick)
    }
    return () => cancelAnimationFrame(request)
  },[pieces,group,ids,part,gloves,large,reaction])
  return <canvas ref={ref} className={gloves ? 'glove-pair' : undefined}
    width={large ? 560 : gloves ? 240 : 180} height={large ? 640 : gloves ? 150 : 206} aria-hidden="true"/>
}

function DressingRoom({pieces:original,group,meta}:{pieces:Map<string,Piece>; group:Group; meta?:WardrobeMeta}) {
  const {slots,tabs} = groups[group]
  const [importing,showImport] = useState(false)
  const [pieces,update] = useState(() => new Map([...original,...imported]))
  const describe = (id:string) => !id ? '默认' : imported.has(id) ? '导入 · '+imported.get(id)!.name :
    meta?.items[id]?.label ?? (group === '日常服' ? title(id) : suitTitle(group,id))
  const presets = useMemo<Look[]>(() => {
    const outfits = availableOutfits(group,original,meta)
    if (outfits.length) return outfits
    return group === '日常服' ? looks(original) : suitLooks(group,original)
  },[original,group,meta])
  const [tab, setTab] = useState(0)
  const [query, search] = useState('')
  const [base, setBase] = useState(presets[0])
  const [ids, setIds] = useState(base?.ids)
  const [reaction, react] = useState(0)
  function wear(next:string[]) {
    setIds(next)
    react(n => n+1)
  }
  if (!base) return <p>未找到完整的服装部件，请检查本地游戏版本。</p>
  function switchTab(i:number) {setTab(i); search('')}
  function apply(index:number,piece:Piece) {
    const key = slots[index]+'_@'+crypto.randomUUID()
    imported.set(key,piece)
    update(new Map([...original,...imported]))
    wear(ids.map((id,i) => i === index ? key : id))
    switchTab(index+1)
    showImport(false)
  }
  function remove() {
    const key = ids[tab-1]
    imported.delete(key)
    update(new Map([...original,...imported]))
    wear(ids.map((id,i) => id === key ? base.ids[i] : id))
  }
  function choose(look:Look) {
    if (!tab) setBase(look)
    wear(look.ids)
  }
  const choices:Look[] = tab ? [...[...imported.keys()].reverse(), ...[...original.keys()].sort()].filter(k => matchesSlot(k,group,tab-1,meta)).map(k => ({
    label:describe(k), ids:ids.map((id,i) => i === tab-1 ? k : id)
  })) : presets
  const filtered = choices.filter(c => (c.label + ' ' + (c.id ?? '') + ' ' + (tab ? c.ids[tab-1] : c.ids.join(' '))).toLowerCase().includes(query.trim().toLowerCase()))
  const changed = ids.some((id,i) => id !== base.ids[i])
  return <div className="outfit-room">
    <div className="outfit-options">
      <div className="outfit-tabs">{tabs.map((name,i) => <button key={name} aria-pressed={tab===i} onClick={() => switchTab(i)}>{name}</button>)}</div>
      <div className="outfit-search">
        <SearchField placeholder={`搜索 ${choices.length} ${tab ? '件服装' : '套搭配'}的名称或资源 ID`} value={query} onChange={search}/>
        <button onClick={() => showImport(true)}><Upload/>导入部件</button>
        {tab > 0 && imported.has(ids[tab-1]) && <button onClick={remove}>移除导入</button>}
      </div>
      {importing && <WardrobeImport group={group} initial={Math.max(0,tab-1)} templates={ids.map((id,i) => pieces.get(id || defaults[group][i])!)}
        apply={apply} close={() => showImport(false)}/>}
      <div className="outfit-grid" key={tab+':'+query+':'+pieces.size}>
        {filtered.map(look => {
          const selected = ids.every((id,i) => id === look.ids[i])
          const key = tab ? look.ids[tab-1] : look.id ?? look.ids.join('|')
          return <button key={key} data-tip={imported.get(key)?.name ?? key} aria-label={look.label} aria-pressed={selected} onClick={() => choose(look)}>
            {selected && <Check/>}<Portrait group={group} pieces={pieces} ids={look.ids} part={tab ? key : undefined}/>
            <span>{tab ? look.label : look.label.replace(/(气压服|喷气服)套装$/, '$1')}</span>
          </button>
        })}
        {!filtered.length && <p>没有匹配的服装</p>}
      </div>
    </div>
    <div className="outfit-detail">
      <div className="outfit-name"><strong>{changed ? '自定义搭配' : base.label}</strong>
        <button disabled={!changed} onClick={() => wear(base.ids)}><RotateCcw/>还原套装</button>
      </div>
      <div className="outfit-stage"><Portrait group={group} pieces={pieces} ids={ids} reaction={reaction} large/></div>
      {ids.map((id,i) => <button key={slots[i]} aria-pressed={tab===i+1} data-tip={pieces.get(id || defaults[group][i])?.name} onClick={() => switchTab(i+1)}>
        <small>{i || group !== '日常服' ? tabs[i+1] : '上衣'}</small><span>{describe(id)}</span>
      </button>)}
    </div>
  </div>
}

export function Wardrobe({close}:{close:()=>void}) {
  const [group, selectGroup] = useState<Group>('日常服')
  const dialog = useRef<HTMLDialogElement>(null)
  const [meta,setMeta] = useState<WardrobeMeta>()
  const [pieces, setPieces] = useState<Map<string,Piece>>()
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  },[])
  useEffect(() => {
    const id = crypto.randomUUID()
    const parts = new Map<string,Piece>()
    const decoding:Promise<void>[] = []
    let live = true
    const timeout = window.setTimeout(() => fail('读取超时，请确认已重新打开最新版 Studio。'),45000)
    function receive(event:Event) {
      const result = (event as MessageEvent).data.workspace?.wardrobe
      if (result?.id !== id) return
      if (result.batch) {
        for (const part of result.batch as Part[]) {
          const image = new Image()
          image.src = part.texture
          parts.set(part.name,{name:part.name,frames:part.frames,fps:part.fps,image})
          decoding.push(image.decode().catch(() => {parts.delete(part.name)}))
        }
      } else {
        window.clearTimeout(timeout)
        if (result.error) fail(result.error)
        else if (result.done) void Promise.all(decoding).then(() => {if (live) {setMeta(result.meta); setPieces(parts)}})
      }
    }
    native?.addEventListener('message',receive)
    native?.postMessage({Action:'wardrobe',Field:id})
    return () => {
      live = false
      window.clearTimeout(timeout)
      native?.removeEventListener('message',receive)
      native?.postMessage({Action:'closeWardrobe'})
    }
  },[attempt])
  return <dialog className="wardrobe" aria-label="套装显示" ref={dialog} onCancel={close} onKeyDown={e => e.stopPropagation()}>
    <div className="outfit-heading"><Shirt/>套装显示<small>本地游戏{pieces && ' · '+(pieces.size-1)+' 件服装'}</small>
      <div className="outfit-groups" role="group" aria-label="服装类别">
        {(Object.keys(groups) as Group[]).map(key => <button key={key} aria-pressed={group===key}
          onClick={() => selectGroup(key)}>{key}</button>)}
      </div>
      <button aria-label="关闭套装显示" onClick={close}><X/></button>
    </div>
    {error ? <p>{error}<button onClick={() => {fail(''); retry(attempt+1)}}>重试</button></p>
      : pieces ? <DressingRoom meta={meta} key={group} pieces={pieces} group={group}/> : <p role="status">正在读取本地服装…</p>}
  </dialog>
}
