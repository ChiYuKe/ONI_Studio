import {bounds,drawFrame,type Bank} from './animation'
import {windowBridge} from './Shell'
import {idleLayout} from './terrainPlayback'
import type {Placement} from './scenery'
import {isGeyser,motionKey,motionTags} from './terrainMotion'
import {plantFrame,plantKey,plantTags,type PlantBank} from './terrainPlants'

// Critters whose body sheet and idle loop resolve without symbol overrides.
const supported=new Set(['crab','hatch','drecko','lightbug','pacu','puft',
  'squid','pufferfish','parrotfish','snail','snailiron'])
type Clip=Bank & {tag:string,texture:string,error?:boolean,banks?:PlantBank[],motion?:boolean}
export type IdlePose={left:number,top:number,size:number,first:number,count:number,fps:number,grid:number}

function clipsFor(clip:Clip,objects:Placement[]){
  if(!clip.banks)return [{keys:[clip.tag],bank:clip}]
  if(clip.motion){
    // State-driven objects play one bank at a time; only the saved states are packed.
    const banks=new Map(clip.banks.map(b=>[b.name,b]))
    const result=new Map<string,{keys:string[],bank:Bank}>()
    for(const o of objects){
      const motion=o.renderMotion
      if(!motion || motion.tag!==clip.tag)continue
      const key=motionKey(motion.tag,motion.part)
      if(result.has(key))continue
      const bank=banks.get(motion.part)
      if(!bank?.frames.length)continue
      let frames=bank.frames
      if(frames.length>1){
        const first=JSON.stringify(frames[0])
        if(frames.every(f=>JSON.stringify(f)===first))frames=[frames[0]]
      }
      result.set(key,{keys:[key],bank:{...bank,frames}})
    }
    return [...result.values()]
  }
  const banks=new Map(clip.banks.map(b=>[b.name,b]))
  const result=new Map<string,{keys:string[],bank:Bank}>()
  for(const o of objects){
    if(o.renderPlant?.tag!==clip.tag)continue
    for(const part of o.renderPlant.parts){
      const bank=banks.get(part.name)
      if(!bank?.frames.length)continue
      const frame=plantFrame(part,bank.frames.length)
      const id=`${part.name}/${frame??'loop'}/${part.fruit??''}`
      const key=plantKey(clip.tag,part)
      const existing=result.get(id)
      if(existing){existing.keys.push(key);continue}
      let frames=frame===undefined?bank.frames:[bank.frames[frame]]
      if(frames.length>1){
        const first=JSON.stringify(frames[0])
        if(frames.every(f=>JSON.stringify(f)===first))frames=[frames[0]]
      }
      if(part.fruit){
        const anchor=banks.get(part.fruit)?.anchor
        if(!anchor)continue
        const parent=new DOMMatrix(anchor)
        frames=frames.map(f=>f.map(sprite=>{
          const m=parent.multiply(new DOMMatrix(sprite.transform))
          return {...sprite,transform:[m.a,m.b,m.c,m.d,m.e,m.f] as typeof sprite.transform}
        }))
      }
      result.set(id,{keys:[key],bank:{...bank,frames}})
    }
  }
  return [...result.values()]
}

export function loadIdle(gl:WebGL2RenderingContext,el:HTMLCanvasElement,objects:Placement[],
  update:(poses:Map<string,IdlePose>)=>void){
  const bridge=windowBridge(el.ownerDocument.defaultView!)
  const tags=new Set(objects.map(o=>o.renderPlant?.tag??o.tag))
  const pending=[...tags].filter(tag=>(bridge || tag==='gasgrass') &&
    (isGeyser(tag) || plantTags.has(tag) || motionTags.has(tag) || supported.has(tag)))
  const sources:{tag:string,texture:string,clips:ReturnType<typeof clipsFor>}[]=[]
  let disposed=false,atlas:WebGLTexture|null=null,timer:number|undefined

  function request(){
    if(disposed)return
    if(!pending.length){
      bridge?.removeEventListener('message',receive)
      void pack().catch(error=>console.warn('待机动画图集生成失败',error))
      return
    }
    const tag=pending[0]
    // A lost host response must not block all the subsequent tags.
    timer=window.setTimeout(()=>accept({tag,error:true} as Clip),30000)
    if(tag==='gasgrass'){
      fetch('./terrain/gasgrass.json').then(r=>r.json()).then(banks=>
        accept({tag,banks,texture:'./terrain/gasgrass.webp'} as Clip)
      ).catch(()=>accept({tag,error:true} as Clip))
    }else bridge?.postMessage('terrain-idle:'+tag)
  }
  function receive(event:Event){
    accept((event as MessageEvent).data?.terrainIdle)
  }
  function accept(clip:Clip){
    if(disposed || !clip || !pending.length || clip.tag!==pending[0])return
    window.clearTimeout(timer)
    pending.shift()
    try {
      if(!clip.error){
        const clips=clipsFor(clip,objects).filter(c=>c.bank.frames.length)
        if(clips.length)sources.push({tag:clip.tag,texture:clip.texture,clips})
      }
    }catch(error){console.warn('待机动作读取失败',clip.tag,error)}
    request()
  }

  async function pack(){
    const total=sources.reduce((n,s)=>s.clips.reduce((m,c)=>m+c.bank.frames.length,n),0)
    if(!total || gl.isContextLost())return
    const {grid,tile,edge}=idleLayout(total,gl.getParameter(gl.MAX_TEXTURE_SIZE))
    const target=gl.TEXTURE_2D
    atlas=gl.createTexture()
    gl.activeTexture(gl.TEXTURE10)
    gl.bindTexture(target,atlas)
    gl.texStorage2D(target,4,gl.RGBA8,edge,edge)
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
    gl.activeTexture(gl.TEXTURE0)

    // Stage one row at a time. An animation can begin or end anywhere in it.
    const sheet=document.createElement('canvas')
    sheet.width=edge
    sheet.height=tile
    const ctx=sheet.getContext('2d')!,hidden=new Set<string>()
    const poses=new Map<string,IdlePose>()
    let next=0
    function uploadRow(){
      gl.activeTexture(gl.TEXTURE10)
      gl.bindTexture(target,atlas)
      gl.texSubImage2D(target,0,0,Math.floor((next-1)/grid)*tile,gl.RGBA,gl.UNSIGNED_BYTE,sheet)
      gl.activeTexture(gl.TEXTURE0)
      ctx.resetTransform()
      ctx.clearRect(0,0,edge,tile)
    }
    while(sources.length){
      const source=sources.shift()!
      try {
        const image=new Image()
        image.src=source.texture
        await image.decode()
        if(disposed || gl.isContextLost())return
        for(const {keys,bank} of source.clips){
          const {width,height,centerX,centerY}=bounds(bank)
          const scale=(tile-10)/Math.max(width,height)
          if(!Number.isFinite(scale) || scale<=0)continue
          const size=tile/scale*.005
          const pose={left:centerX*.005-size/2,top:centerY*.005-size/2,size,first:next,
            count:bank.frames.length,fps:bank.fps,grid}
          for(const frame of bank.frames){
            ctx.setTransform(scale,0,0,scale,(next%grid+.5)*tile-centerX*scale,tile/2-centerY*scale)
            drawFrame(ctx,frame,image,hidden)
            if(++next%grid===0)uploadRow()
          }
          for(const key of keys)poses.set(key,pose)
        }
      }catch(error){console.warn('待机动作加载失败',source.tag,error)}
    }
    if(disposed || gl.isContextLost())return
    if(next%grid)uploadRow()
    gl.activeTexture(gl.TEXTURE10)
    gl.bindTexture(target,atlas)
    gl.generateMipmap(target)
    gl.activeTexture(gl.TEXTURE0)
    update(poses)
  }
  bridge?.addEventListener('message',receive)
  request()
  return ()=>{
    disposed=true
    window.clearTimeout(timer)
    sources.length=0
    bridge?.removeEventListener('message',receive)
    gl.deleteTexture(atlas)
  }
}
