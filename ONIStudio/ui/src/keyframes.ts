import type { Asset, Bank } from './animation'

export const neutral = {x:0, y:0, angle:0, scale:100, opacity:100}
export type Pose = typeof neutral
export type Interpolation = 'linear' | 'instant' | 'smooth'
type Sample = Pose & {interpolation?:Interpolation}
export type Key = Sample & {frame:number}
type Track = {layer:string; keys:Key[]}
export type Anchor = {name:string; x:number; y:number; source:string}
export type Actor = {
  id:string; template:string; motion:string; sourceFrames:number; sourceFps:number; referenceFrame:number
  x:number; y:number; scale:number; mirrored:boolean; hidden:boolean
}
type TemplateTrack = {asset:string; keys:Key[]; drawOrder:number[]; offsetX?:number; offsetY?:number}
export type Binding = {
  layer:string; parent?:string|null; pivotX?:number; pivotY?:number; actorId?:string|null; flipX?:boolean
  anchors?:Anchor[]|null; templateTrack?:TemplateTrack|null; parentAnchor?:string|null; mountAnchor?:string|null
}
export type Clip = {
  bank:Bank; tracks:Track[]; hidden:string[]; looping?:boolean; rig?:Binding[]; actors?:Actor[]|null
  // A template part can be absent from every frame, yet still carry keys and parent bindings.
  catalog?:Bank['frames'][number]
  unusedAnchors?:Map<string,Anchor[]>
}
export type Pivots = Record<string,[number,number]>
export type Project = {pivots?:Pivots; name:string; texture:string; clips:Clip[]; active:number; spriteNames?:Record<string,string>}

export function fromAsset({name, texture, banks}:Asset, active=0):Project {
  return {name, texture, active, clips:banks.map(bank => ({bank,tracks:[],hidden:[]}))}
}

export function sample(keys: Key[], frame:number): Sample {
  if (!keys.length) return neutral
  let i = 0, end = keys.length
  while (i < end) {
    const mid = (i+end) >>> 1
    if (keys[mid].frame < frame) i = mid+1
    else end = mid
  }
  if (i === keys.length) return keys[i-1]
  if (!i || keys[i].frame === frame) return keys[i]
  const a = keys[i-1], b = keys[i]
  const u = (frame-a.frame)/(b.frame-a.frame)
  const t = a.interpolation==='instant' ? 0 : a.interpolation==='smooth' ? u*u*(3-2*u) : u
  const mix = (field:keyof Pose) => a[field] + (b[field]-a[field])*t
  const pose = {x:mix('x'), y:mix('y'), angle:mix('angle'), scale:mix('scale'), opacity:mix('opacity')}
  return a.interpolation ? {...pose,interpolation:a.interpolation} : pose
}

export function editKey(tracks:Track[], layer:string, frame:number, pose?:Sample):Track[] {
  const old = tracks.find(t => t.layer === layer)?.keys ?? []
  const keys = old.filter(k => k.frame !== frame)
  if (pose) {
    if (!old.length && frame > 0) keys.push({...neutral, frame:0})
    const interpolation = pose.interpolation ?? old.find(k=>k.frame===frame)?.interpolation
    keys.push(interpolation ? {...pose, frame, interpolation} : {...pose, frame})
    keys.sort((a,b) => a.frame-b.frame)
  }
  const next = tracks.filter(t => t.layer !== layer)
  if (keys.length) next.push({layer,keys})
  return next
}

export function allLayers(bank:Bank, catalog?:Clip['catalog']) {
  const result = new Map(catalog?.map(s=>[s.layer,s]))
  for (const frame of bank.frames) for (const s of frame) if (!result.has(s.layer)) result.set(s.layer,s)
  return [...result.values()]
}

// Front to back. Hold the edit until an existing change in relative order.
export function moveLayer(bank:Bank, frame:number, name:string, slot:number) {
  const start = bank.frames[frame].map(s=>s.layer)
  const from = start.indexOf(name)
  if (from<0 || slot===from || slot===from+1) return bank
  const anchor = start[slot>from ? slot-1 : slot]
  const frames = bank.frames.slice()
  for (let f=frame;f<frames.length;f++) {
    const parts = frames[f]
    const a = parts.findIndex(s=>s.layer===name), b = parts.findIndex(s=>s.layer===anchor)
    if (a<0 || b<0 || (a<b)!==(slot>from)) break
    const next = parts.slice()
    next.splice(b,0,...next.splice(a,1))
    frames[f] = next
  }
  return {...bank,frames}
}

// SCML uses one image per layer. Reuse its rig so child layers inherit the pivot.
export function withPivots(clip:Clip, pivots:Pivots):Clip {
  const rig = new Map(clip.rig?.map(b=>[b.layer,b]))
  for (const {layer,source,asset} of allLayers(clip.bank,clip.catalog)) {
    const point = pivots[spriteId(asset ?? layer,source)]
    if (point) rig.set(layer,{...rig.get(layer),layer,pivotX:point[0],pivotY:point[1]})
  }
  return {...clip,rig:[...rig.values()]}
}

// Offsets are source pixels relative to the image centre.
export function pivotPoint({rect:[x,y,w,h],source:[,,sw,sh]}:Bank['frames'][number][number], [dx,dy]:[number,number]) {
  return {x:x+w*(.5+dx/sw),y:y+h*(.5+dy/sh)}
}

// The point fixed during rotation is either the mount or the pivot adjusted for replacement art.
function attachment(binding:Binding, bindings:Map<string,Binding>) {
  const {parent,parentAnchor,mountAnchor,anchors,pivotX=0,pivotY=0,templateTrack} = binding
  if (parent && parentAnchor && mountAnchor) {
    const target = bindings.get(parent)?.anchors?.find(a=>a.name===parentAnchor)
    const mount = anchors?.find(a=>a.name===mountAnchor)
    if (target && mount) return {target,mount}
  }
  return {target:{x:pivotX,y:pivotY},mount:{x:pivotX-(templateTrack?.offsetX ?? 0),y:pivotY-(templateTrack?.offsetY ?? 0)}}
}

// Undo the actor root, then the parent chain, for a drag expressed in screen axes.
export function dragAxes(clip:Clip, layer:string, frame:number, factor:number) {
  const binding = clip.rig?.find(b=>b.layer===layer)
  const actor = clip.actors?.find(a=>a.id===binding?.actorId)
  const direction = actor?.mirrored ? -1 : 1
  let angle = 0, scale = (actor?.scale ?? 100)/100
  for (let id=binding?.parent; id; id=clip.rig?.find(b=>b.layer===id)?.parent) {
    const p = sample(clip.tracks.find(t=>t.layer===id)?.keys ?? [],frame)
    angle += p.angle*Math.PI/180
    scale *= p.scale/100
  }
  const c = factor*Math.cos(angle)/scale, s = factor*Math.sin(angle)/scale
  return {direction,delta:(dx:number,dy:number)=>({x:direction*dx*c+dy*s,y:dy*c-direction*dx*s})}
}

export function animate(bank:Bank, tracks:Track[], rig:Binding[]=[], pivots?:Pivots, actors?:Actor[]|null):Bank {
  if (!tracks.length && !rig.length && !pivots) return bank
  const map = new Map(tracks.map(t => [t.layer,t.keys]))
  const bindings = new Map(rig.map(b=>[b.layer,b]))
  const roots = new Map(actors?.map(a=>[a.id,a]))
  const joints = new Map(rig.map(b=>[b.layer,attachment(b,bindings)]))
  const frames = bank.frames.map((sprites, frame) => {
    const poses = new Map<string,Pose>()
    function world(layer:string):Pose {
      const cached = poses.get(layer)
      if (cached) return cached
      const local = sample(map.get(layer) ?? [], frame)
      const binding = bindings.get(layer)
      if (!binding) return local
      const {target,mount} = joints.get(layer)!
      const angle = local.angle*Math.PI/180, scale = local.scale/100
      const x = local.x + target.x - scale*(mount.x*Math.cos(angle)-mount.y*Math.sin(angle))
      const y = local.y + target.y - scale*(mount.x*Math.sin(angle)+mount.y*Math.cos(angle))
      const p = binding.parent ? world(binding.parent) : neutral
      const a = p.angle*Math.PI/180, s = p.scale/100
      const pose = {x:p.x+s*(x*Math.cos(a)-y*Math.sin(a)),y:p.y+s*(x*Math.sin(a)+y*Math.cos(a)),
        scale:local.scale*s,angle:p.angle+local.angle,opacity:p.opacity*local.opacity/100}
      poses.set(layer,pose)
      return pose
    }
    return sprites.map(sprite => {
      const binding = bindings.get(sprite.layer)
      const point = pivots?.[spriteId(sprite.asset ?? sprite.layer,sprite.source)]
      const mount = joints.get(sprite.layer)?.mount
      const pivot: [number,number] | undefined = point ?? (mount && [binding?.flipX ? -mount.x : mount.x,mount.y])
      if (!map.has(sprite.layer) && !binding) return pivot ? {...sprite,pivot} : sprite
      // Cached poses are actor-local. Never apply the root again when a child samples its parent.
      const pose = world(sprite.layer)
      const actor = binding?.actorId ? roots.get(binding.actorId) : undefined
      const rootScale = (actor?.scale ?? 100)/100, direction = actor?.mirrored ? -1 : 1
      const dx = (actor?.x ?? 0) + direction*pose.x*rootScale, dy = (actor?.y ?? 0) + pose.y*rootScale
      const scale = pose.scale/100*rootScale, flip = !!binding?.flipX !== !!actor?.mirrored
      const [x,y,w,h] = sprite.rect
      const base = new DOMMatrix(sprite.transform)
      const centre = base.transformPoint(point ? pivotPoint(sprite,point) : {x:x+w/2,y:y+h/2})
      const m = new DOMMatrix().translate(centre.x+2*dx, centre.y+2*dy)
        .rotate(direction*pose.angle).scale(flip ? -scale : scale,scale).translate(-centre.x,-centre.y).multiply(base)
      const transform: typeof sprite.transform = [m.a,m.b,m.c,m.d,m.e,m.f]
      return {...sprite, pivot, transform, alpha:actor?.hidden ? 0 : sprite.alpha*pose.opacity/100}
    })
  })
  return {...bank,frames}
}

// Keep the original single-animation JSON format. Multi-animation files share one atlas.
export function spriteId(layer:string, source:number[]) {
  return layer + ':' + source.join(',')
}

export function writeProject({name, texture, clips, active, spriteNames, pivots}:Project) {
  return JSON.stringify(clips.length === 1 ? {version:1,name,texture,pivots,spriteNames,...clips[0]} :
    {version:2,name,texture,pivots,clips,active,spriteNames})
}

function validClip({bank, hidden, tracks, looping, rig}:Clip) {
  if (rig !== undefined && !validRig(rig,bank)) return false
  const tuple = (a:number[], n:number) => Array.isArray(a) && a.length === n && a.every(Number.isFinite)
  return (looping === undefined || typeof looping === 'boolean') &&
    typeof bank.name === 'string' && Number.isFinite(bank.fps) && bank.fps > 0 &&
    Array.isArray(bank.frames) && bank.frames.length > 0 && bank.frames.every(f => Array.isArray(f) &&
      f.every(s => typeof s.layer === 'string' && tuple(s.rect,4) && tuple(s.source,4) &&
        tuple(s.transform,6) && Number.isFinite(s.alpha))) &&
    Array.isArray(hidden) && hidden.every(h => typeof h === 'string') &&
    Array.isArray(tracks) && tracks.every(t => typeof t.layer === 'string' && Array.isArray(t.keys) &&
      t.keys.every((k,i) => Number.isInteger(k.frame) && k.frame >= 0 && k.frame < bank.frames.length &&
        (k.interpolation === undefined || ['linear','instant','smooth'].includes(k.interpolation)) &&
        (!i || k.frame > t.keys[i-1].frame) && tuple([k.x,k.y,k.angle,k.scale,k.opacity],5)))
}

function validRig(rig:Binding[], bank:Bank) {
  if (!Array.isArray(rig) || rig.length>256 || !Array.isArray(bank?.frames?.[0])) return false
  const layers = new Set(allLayers(bank).map(s=>s.layer))
  const parents = new Map<string,string>()
  for (const b of rig) {
    if (!b || !layers.has(b.layer) || parents.has(b.layer) || !Number.isFinite(b.pivotX ?? 0) ||
      !Number.isFinite(b.pivotY ?? 0) || (b.parent!=null && !layers.has(b.parent))) return false
    parents.set(b.layer,b.parent ?? '')
  }
  for (const layer of parents.keys()) {
    const seen = new Set<string>()
    for (let p:string|undefined=layer;p;p=parents.get(p)) {
      if (seen.has(p)) return false
      seen.add(p)
    }
  }
  return true
}

export function readProject(text:string): Project {
  const p = JSON.parse(text)
  const {name, texture} = p
  const active = p.version === 1 ? 0 : p.active
  const clips = p.version === 1 ? [{bank:p.bank, tracks:p.tracks, hidden:p.hidden, looping:p.looping,rig:p.rig}] : p.clips
  if ((p.version !== 1 && p.version !== 2) || typeof name !== 'string' ||
    typeof texture !== 'string' || !texture.startsWith('data:image/png;base64,') ||
    !Array.isArray(clips) || !clips.every(validClip) ||
    !Number.isInteger(active) || active < 0 || active >= clips.length) throw new Error('Invalid project')
  const pivots = p.pivots
  if (pivots !== undefined && (!pivots || typeof pivots!=='object' || Array.isArray(pivots) ||
      Object.values(pivots).some(v=>!Array.isArray(v) || v.length!==2 || !v.every(Number.isFinite))))
    throw new Error('Invalid pivots')
  const spriteNames = p.spriteNames
  if (spriteNames !== undefined && (!spriteNames || typeof spriteNames !== 'object' || Array.isArray(spriteNames) ||
      Object.values(spriteNames).some(n=>typeof n!=='string' || !n.trim()))) throw new Error('Invalid sprite names')
  return {name, texture, clips, active, spriteNames, pivots}
}
