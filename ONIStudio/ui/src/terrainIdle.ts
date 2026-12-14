import {bounds,drawFrame,type Bank} from './animation'
import {windowBridge} from './Shell'
import {idleGrid,idleTile} from './terrainShaders'
import type {Placement} from './scenery'
import {motionKey,motionTags} from './terrainMotion'
import {plantFrame,plantKey,plantTags,type PlantBank} from './terrainPlants'

// Pack only requested growth frames. All instances share the looping clips.
const tile=idleTile,columns=idleGrid,rows=idleGrid
// One atlas row is 48 clips; a colony can ask for more artwork than fits. Trim
// long loops by sampling frames and stretch fps so the playback speed is kept.
const maxFrames=64
// Critters whose body sheet and idle loop resolve without symbol overrides.
const supported=new Set(['crab','hatch','drecko','lightbug','pacu','puft',
  'squid','pufferfish','parrotfish','snail','snailiron'])
type Clip=Bank & {tag:string,texture:string,error?:boolean,banks?:PlantBank[],motion?:boolean}
export type IdlePose={left:number,top:number,size:number,first:number,count:number,fps:number}

function capped(bank:Bank):Bank{
  if(bank.frames.length<=maxFrames)return bank
  const step=bank.frames.length/maxFrames,frames:Bank['frames']=[]
  for(let i=0;i<maxFrames;i++)frames.push(bank.frames[Math.floor(i*step)])
  return {...bank,frames,fps:bank.fps*maxFrames/bank.frames.length}
}

function clipsFor(clip:Clip,objects:Placement[]){
  if(!clip.banks)return [{keys:[clip.tag],bank:capped(clip as Bank)}]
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
    return [...result.values()].map(c=>({...c,bank:capped(c.bank)}))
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
  return [...result.values()].map(c=>({...c,bank:capped(c.bank)}))
}

export function loadIdle(gl:WebGL2RenderingContext,el:HTMLCanvasElement,objects:Placement[],
  update:(poses:Map<string,IdlePose>)=>void){
  const bridge=windowBridge(el.ownerDocument.defaultView!)
  const tags=new Set(objects.map(o=>o.renderPlant?.tag??o.tag))
  const pending=[...plantTags,...motionTags,...supported].filter(tag=>tags.has(tag))
  const poses=new Map<string,IdlePose>()
  let disposed=false,first=0,waiting=false,atlas:WebGLTexture|null=null
  function request(){
    if(disposed || !pending.length)return
    const tag=pending[0]
    if(tag==='gasgrass'){
      // Bundled KAnim banks are available even without a desktop asset bridge.
      fetch('./terrain/gasgrass.json').then(r=>r.json()).then(banks=>
        accept({tag,banks,texture:'./terrain/gasgrass.webp'} as Clip)
      ).catch(()=>accept({tag,error:true} as Clip))
    }else bridge?.postMessage('terrain-idle:'+tag)
  }
  async function receive(event:Event){
    const clip:Clip=(event as MessageEvent).data?.terrainIdle
    await accept(clip)
  }
  async function accept(clip:Clip){
    if(disposed || !clip || waiting || !pending.length || clip.tag!==pending[0])return
    waiting=true
    try {
      if(clip.error || gl.isContextLost())return
      const clips=clipsFor(clip,objects)
      const count=clips.reduce((n,c)=>n+c.bank.frames.length,0),lines=Math.ceil(count/columns)
      if(!count || first+lines*columns>columns*rows || gl.getParameter(gl.MAX_TEXTURE_SIZE)<rows*tile)return
      const image=new Image()
      image.src=clip.texture
      await image.decode()
      if(disposed || gl.isContextLost())return
      const sheet=document.createElement('canvas')
      sheet.width=columns*tile;sheet.height=lines*tile
      const ctx=sheet.getContext('2d')!,hidden=new Set<string>()
      let i=0
      for(const {keys,bank} of clips){
        const {width,height,centerX,centerY}=bounds(bank)
        const scale=(tile-10)/Math.max(width,height)
        if(!Number.isFinite(scale) || scale<=0)continue
        const size=tile/scale*.005
        const pose={left:centerX*.005-size/2,top:centerY*.005-size/2,size,first:first+i,count:bank.frames.length,fps:bank.fps}
        for(const key of keys)poses.set(key,pose)
        for(const frame of bank.frames){
          ctx.setTransform(scale,0,0,scale,(i%columns+.5)*tile-centerX*scale,(Math.floor(i/columns)+.5)*tile-centerY*scale)
          drawFrame(ctx,frame,image,hidden)
          i++
        }
      }
      const target=gl.TEXTURE_2D
      gl.activeTexture(gl.TEXTURE10)
      if(!atlas){
        atlas=gl.createTexture()
        gl.bindTexture(target,atlas)
        gl.texStorage2D(target,4,gl.RGBA8,columns*tile,rows*tile)
        gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
      }
      gl.texSubImage2D(target,0,0,first/columns*tile,gl.RGBA,gl.UNSIGNED_BYTE,sheet)
      gl.generateMipmap(target)
      first+=lines*columns
      update(poses)
    } catch(error){console.warn('待机动作加载失败',clip.tag,error)}
    finally {
      if(!disposed)gl.activeTexture(gl.TEXTURE0)
      waiting=false
      pending.shift()
      request()
    }
  }
  bridge?.addEventListener('message',receive)
  request()
  return ()=>{
    disposed=true
    bridge?.removeEventListener('message',receive)
    gl.deleteTexture(atlas)
  }
}
