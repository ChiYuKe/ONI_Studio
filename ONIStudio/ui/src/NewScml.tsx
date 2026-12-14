import type { Bank } from './animation'
import { allLayers, fromAsset, spriteId, withPivots, type Actor, type Binding, type Pivots, type Clip, type Key } from './keyframes'
import './newScml.css'

type Layer = Omit<Binding,'layer'> & {name:string; asset?:string|null; png:string; keys:Key[]; hidden:boolean}
type Order = {frame:number; ids:number[]}
export type ScmlDraft = {order?:Order[]; actors?:Actor[]|null; liveRename?:boolean; workspaceId?:string; name:string; animation:string; fps:number; frames:number; looping?:boolean; layers:Layer[]; palette?:Layer[]; additional?:ScmlDraft[]}
export type Atlas = {texture:HTMLImageElement; images:Map<string,string>; sprites:Bank['frames'][number]; palette?:Map<string,Layer>}

async function image(src:string) {
  const img = new Image()
  img.src = src
  await img.decode()
  return img
}

// Keep earlier atlas coordinates stable so undo/redo can reuse the same texture.
export async function appendLayers(atlas:Atlas, bank:Bank, layers:Layer[], reserved:string[] = [], library=false) {
  const count = allLayers(bank).length + layers.length
  if (count * bank.frames.length > 500000 || count > (library ? 4096 : 256))
    throw new Error('图层过多，请减少图层或帧数。')
  const names = new Set(atlas.sprites.map(sprite=>sprite.layer))
  for (const name of reserved) names.add(name)
  const images = new Map(atlas.images)
  const sprites:Bank['frames'][number] = []
  let width = atlas.texture.naturalWidth, height = atlas.texture.naturalHeight
  const additions:{img:HTMLImageElement;x:number;y:number}[] = []
  let rowX = 0, rowY = height
  for (const layer of layers) {
    if (!layer.png.startsWith('data:image/png;base64,')) throw new Error('请使用 PNG 图片。')
    const img = await image(layer.png)
    const w = img.naturalWidth, h = img.naturalHeight
    const right = (width+w)*Math.max(height,h) <= (height+h)*Math.max(width,w)
    // Initial project loads pack the shared library in rows, not one whole strip per sprite.
    if (library && rowX+w>4096) { rowX=0; rowY=height }
    const x = library ? rowX : right ? width : 0, y = library ? rowY : right ? 0 : height
    if (library) rowX += w
    width = Math.max(width,x+w); height = Math.max(height,y+h)
    if (width>16384 || height>16384 || width*height>33554432) throw new Error('图集过大，请缩小图片后重试。')
    let name = layer.name
    for (let n=2; names.has(name); n++) name = `${layer.name} (${n})`
    names.add(name)
    images.set(`${x},${y}`,layer.png)
    additions.push({img,x,y})
    sprites.push({layer:name,source:[x,y,w,h],rect:[-w,-h,2*w,2*h],transform:[1,0,0,1,0,0],alpha:1})
  }
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  const context = canvas.getContext('2d')!
  if (atlas.texture.naturalWidth) context.drawImage(atlas.texture,0,0)
  for (const {img,x,y} of additions) context.drawImage(img,x,y)
  const texture = await image(canvas.toDataURL('image/png'))
  return {atlas:{...atlas,texture,images,sprites:[...atlas.sprites,...sprites]},bank:{...bank,frames:bank.frames.map(frame=>[...sprites,...frame])}}
}

export async function openDraft(draft:ScmlDraft, fresh=false) {
  const clips = [draft,...draft.additional ?? []]
  const images = new Map<string,Layer>()
  for (const layer of [...clips.flatMap(c=>c.layers),...draft.palette ?? []])
    images.set(layer.png+'|'+(layer.asset ?? layer.name),{...layer,name:layer.asset ?? layer.name})
  const blank:Atlas = {texture:new Image(),images:new Map(),sprites:[]}
  const empty:Bank = {name:'',fps:24,frames:[[]]}
  const atlas = images.size ? (await appendLayers(blank,empty,[...images.values()],[],true)).atlas : blank
  const sources = new Map([...images.keys()].map((key,i)=>[key,atlas.sprites[i]]))
  const project = fromAsset({name:draft.name,texture:atlas.texture.src,banks:[]})
  project.clips = clips.map(c=>{
    const sprites = c.layers.map(l=>({...sources.get(l.png+'|'+(l.asset ?? l.name))!,layer:l.name,asset:l.asset ?? undefined}))
    const orders = new Map(c.order?.map(o=>[o.frame,o.ids]))
    let parts = sprites
    return {
      bank:{name:c.animation,fps:c.fps,frames:Array.from({length:c.frames},(_,frame)=>{
        const ids = orders.get(frame)
        if (ids) parts = ids.map(id=>sprites[id])
        return parts
      })},
      looping:c.looping ?? true,
      actors:c.actors,
      catalog:sprites,
      rig:c.layers.map(({name,asset,png,keys,hidden,...binding})=>({layer:name,...binding})),
      tracks:c.layers.filter(l=>l.keys.length).map(l=>({layer:l.name,keys:l.keys})),
      hidden:c.layers.filter(l=>l.hidden).map(l=>l.name)
    }
  })
  project.pivots = {}
  // Keep a shared pivot for later insertions without overriding differing per-clip rigs.
  const shared = new Map<string,[number,number] | null>()
  for (const c of clips) for (const l of c.layers) {
    const key = l.png+'|'+(l.asset ?? l.name)
    const old = shared.get(key)
    const x = l.pivotX ?? 0, y = l.pivotY ?? 0
    shared.set(key,old===undefined || (old && old[0]===x && old[1]===y) ? [x,y] : null)
  }
  for (const [key,point] of shared) {
    const sprite = sources.get(key)!
    if (point && (point[0] || point[1])) project.pivots[spriteId(sprite.layer,sprite.source)] = point
  }
  atlas.palette = new Map()
  for (const l of draft.palette ?? []) {
    const sprite = sources.get(l.png+'|'+(l.asset ?? l.name))!
    atlas.palette.set(sprite.layer,l)
    if (l.pivotX || l.pivotY) project.pivots[spriteId(sprite.layer,sprite.source)] = [l.pivotX ?? 0,l.pivotY ?? 0]
  }
  return {project,texture:atlas.texture,frame:0,atlas,fresh,liveRename:draft.liveRename,workspaceId:draft.workspaceId}
}

export async function addPng(atlas:Atlas, bank:Bank, files:File[], reserved:string[]) {
  const layers = await Promise.all(files.map(async file => {
    const png = await new Promise<string>((resolve,reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
    return {name:file.name.replace(/\.png$/i,'').trim() || '图层',png,keys:[],hidden:false}
  }))
  return appendLayers(atlas,bank,layers,reserved)
}

function clipDraft(name:string, atlas:Atlas, {bank,tracks,hidden,looping,rig,actors,catalog}:Clip):ScmlDraft {
  const sprites = allLayers(bank,catalog)
  const indices = new Map(sprites.map((s,i)=>[s.layer,i]))
  const order:Order[] = []
  let last = sprites
  bank.frames.forEach((parts,frame)=>{
    if (parts.length===last.length && parts.every((s,i)=>s.layer===last[i].layer)) return
    order.push({frame,ids:parts.map(s=>indices.get(s.layer)!)})
    last = parts
  })
  return {name,actors,order:order.length ? order : undefined,animation:bank.name,fps:bank.fps,frames:bank.frames.length,looping:looping ?? true,
    layers:sprites.map(({layer,asset,source:[x,y]})=>({name:layer,asset,png:atlas.images.get(`${x},${y}`)!,
      ...bindingFor(layer),keys:tracks.find(t=>t.layer===layer)?.keys ?? [], hidden:hidden.includes(layer)}))}
  function bindingFor(id:string) {
    const b = rig?.find(b=>b.layer===id)
    if (!b) return
    const {layer,...binding} = b
    return binding
  }
}

export function scmlDraft(name:string, atlas:Atlas, clips:Clip[], names:Record<string,string> = {}, pivots:Pivots = {}):ScmlDraft {
  const [first,...additional] = clips.map(c=>clipDraft(name,atlas,withPivots(c,pivots)))
  const used = new Set(clips.flatMap(c=>allLayers(c.bank,c.catalog).map(s=>s.source)))
  const unused = new Map(clips.flatMap(c=>[...c.unusedAnchors ?? []]))
  const palette:Layer[] = atlas.sprites.filter(s=>!used.has(s.source)).map(({layer,source})=>({
    ...atlas.palette?.get(layer),
    anchors:unused.get(spriteId(layer,source)) ?? atlas.palette?.get(layer)?.anchors,
    pivotX:pivots[spriteId(layer,source)]?.[0],pivotY:pivots[spriteId(layer,source)]?.[1],
    name:layer,png:atlas.images.get(source.slice(0,2).join(','))!,keys:[],hidden:false
  }))
  // Resolve file names only after matching tracks and visibility by stable layer ID.
  const renamed = new Map(atlas.sprites.map(s=>[s.layer,names[spriteId(s.layer,s.source)]]))
  for (const layers of [first.layers,...additional.map(c=>c.layers),palette])
    for (const layer of layers) {
      if (layer.asset) layer.asset = renamed.get(layer.asset) ?? layer.asset
      else layer.name = renamed.get(layer.name) ?? layer.name
      if (layer.parent) layer.parent = renamed.get(layer.parent) ?? layer.parent
      const track = layer.templateTrack
      if (track && renamed.get(track.asset)) layer.templateTrack = {...track,asset:renamed.get(track.asset)!}
    }
  return {...first,additional,palette}
}
