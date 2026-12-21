import {bounds,drawFrame,type Bank} from './animation'
import {windowBridge} from './Shell'
import {loadLoopCatalog,loopKey} from './terrainLoops'
import {idlePages,idleWindow,type IdleWindow} from './terrainPlayback'
import type {Placement} from './scenery'
import {isGeyser,motionKey,motionTags} from './terrainMotion'
import {plantFrame,plantKey,plantTags,type PlantBank} from './terrainPlants'

// Critters whose body sheet and idle loop resolve without symbol overrides.
const supported=new Set(['crab','hatch','drecko','lightbug','pacu','puft',
  'squid','pufferfish','parrotfish','snail','snailiron'])
type Clip=Bank & {tag:string,texture:string,error?:boolean,banks?:PlantBank[],motion?:boolean}
export type IdlePose={left:number,top:number,w:number,h:number,page:number,count:number,fps:number,grid:number}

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

type Job={bank:Bank,keys:string[],texture:string,box:ReturnType<typeof bounds>,frames:number}
type Page={texture:WebGLTexture,scale:number,pose:IdlePose}
export type IdleSet={poses:Map<string,IdlePose>,textures:WebGLTexture[],visible:Set<Placement>}

export function loadIdle(gl:WebGL2RenderingContext,el:HTMLCanvasElement,objects:Placement[],
  update:(pages?:IdleSet)=>void){
  const bridge=windowBridge(el.ownerDocument.defaultView!)
  const candidates=objects.flatMap(o=>{
    const tag=o.renderPlant?.tag??o.tag,loop=loopKey(o)
    const host=tag==='gasgrass' || !!bridge && (isGeyser(tag)||plantTags.has(tag)||motionTags.has(tag)||supported.has(tag))
    if(!host && !loop)return []
    const keys=o.renderPlant?o.renderPlant.parts.map(p=>plantKey(tag,p))
      :o.renderMotion?[motionKey(o.renderMotion.tag,o.renderMotion.part)]:[tag]
    return [{o,tag,keys,loop,host}]
  })
  const jobs=new Map<string,Job>(),pages=new Map<Job,Page>()
  const images=new Map<string,Promise<HTMLImageElement>>()
  const loaded=new Set<string>()
  let catalog:ReturnType<typeof loadLoopCatalog>|undefined
  let view:IdleWindow|undefined,disposed=false,busy=false,dirty=false
  let wanted:string[]=[],waiting='',timeout=0,timer=0
  const sheet=document.createElement('canvas')
  const ctx=sheet.getContext('2d',{willReadFrequently:true})!,hidden=new Set<string>()
  const limit=gl.getParameter(gl.MAX_TEXTURE_SIZE)
  // Freeze the current set of poses while paused, including during a late
  // image decode. A camera change may request a new view at the frozen time.
  let resume:(()=>void)|undefined
  let held:Promise<void>|undefined
  function pause(value:boolean){
    if(value && view && !held){
      held=new Promise<void>(resolve=>{resume=resolve})
    }else if(!value){
      resume?.()
      resume=undefined
      held=undefined
    }
  }

  function register(bank:Bank,keys:string[],texture:string){
    if(!bank.frames.length)return
    const box=bounds(bank),extent=Math.max(box.width,box.height)
    if(!Number.isFinite(extent)||extent<=0)return
    const job={bank,keys,texture,box,frames:bank.frames.length}
    for(const key of keys)jobs.set(key,job)
  }
  // Request only visible host tags. Missing host banks never block the
  // bundled animations, and a pan replaces the queue of unstarted requests.
  function request(){
    if(disposed||waiting)return
    const tag=wanted.find(t=>!loaded.has(t))
    if(!tag)return
    waiting=tag
    loaded.add(tag)
    timeout=window.setTimeout(()=>accept({tag,error:true} as Clip),30000)
    if(tag==='gasgrass'){
      fetch('./terrain/gasgrass.json').then(r=>r.json()).then(banks=>
        accept({tag,banks,texture:'./terrain/gasgrass.webp'} as Clip)
      ).catch(()=>accept({tag,error:true} as Clip))
    }else bridge?.postMessage('terrain-idle:'+tag)
  }
  function receive(event:Event){accept((event as MessageEvent).data?.terrainIdle)}
  function accept(clip:Clip){
    if(disposed || !clip || clip.tag!==waiting)return
    window.clearTimeout(timeout)
    waiting=''
    try{
      if(!clip.error){
        for(const {keys,bank} of clipsFor(clip,objects))register(bank,keys,clip.texture)
        if(view && wanted.includes(clip.tag))schedule()
      }
    }catch(error){console.warn('待机动作读取失败',clip.tag,error)}
    request()
  }

  function decode(src:string){
    let pending=images.get(src)
    if(!pending){
      const image=new Image()
      image.src=src
      pending=image.decode().then(()=>image)
      images.set(src,pending)
    }
    return pending
  }
  async function bake(job:Job,plan:ReturnType<typeof idlePages>[number],camera:IdleWindow){
    const image=await decode(job.texture)
    if(held)await held
    if(view!==camera || gl.isContextLost())return
    const {w,h,scale,grid,count}=plan
    const {bank,box:{centerX,centerY}}=job
    sheet.width=w*grid
    sheet.height=h*plan.rows
    let start=performance.now()
    for(let i=0;i<count;i++){
      ctx.setTransform(scale,0,0,scale,(i%grid+.5)*w-centerX*scale,(Math.floor(i/grid)+.5)*h-centerY*scale)
      drawFrame(ctx,bank.frames[Math.floor(i*job.frames/count)],image,hidden)
      if(performance.now()-start>7){
        await new Promise(resolve=>window.setTimeout(resolve,0))
        if(held)await held
        if(view!==camera || gl.isContextLost())return
        start=performance.now()
      }
    }
    const texture=gl.createTexture()
    if(!texture)return
    const target=gl.TEXTURE_2D
    gl.activeTexture(gl.TEXTURE10)
    try{
      gl.bindTexture(target,texture)
      gl.texStorage2D(target,3,gl.RGBA8,sheet.width,sheet.height)
      gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
      gl.texSubImage2D(target,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,sheet)
      gl.generateMipmap(target)
    }catch(error){gl.deleteTexture(texture);throw error}
    finally{gl.activeTexture(gl.TEXTURE0)}
    const spanX=w/scale*.005,spanY=h/scale*.005
    return {texture,scale,pose:{left:centerX*.005-spanX/2,top:centerY*.005-spanY/2,w:spanX,h:spanY,
      page:0,count,fps:bank.fps*count/job.frames,grid}}
  }
  function publish(visible:Set<Placement>){
    const poses=new Map<string,IdlePose>(),textures:WebGLTexture[]=[]
    for(const [job,{pose,texture}] of pages){
      const current={...pose,page:textures.length}
      textures.push(texture)
      for(const key of job.keys)poses.set(key,current)
    }
    update(poses.size?{poses,textures,visible}:undefined)
  }
  async function refresh(camera:IdleWindow){
    if(held)await held
    if(view!==camera)return
    const items=candidates.filter(({o})=>o.x>=camera.left&&o.row>=camera.top&&o.x<camera.right&&o.row<camera.bottom)
    // Start at the centre before filling the overscan margin.
    const distance=({o}:typeof items[number])=>Math.abs(2*o.x-camera.left-camera.right)+Math.abs(2*o.row-camera.top-camera.bottom)
    items.sort((a,b)=>distance(a)-distance(b))
    wanted=[...new Set(items.filter(item=>item.host).map(item=>item.tag))]
    request()
    const missing=new Set(items.flatMap(({keys,loop})=>loop&&!jobs.has(loop)&&!keys.some(k=>jobs.has(k))?[loop]:[]))
    if(missing.size){
      const read=await (catalog??=loadLoopCatalog()).catch(error=>{console.warn('动画目录加载失败',error)})
      if(held)await held
      if(view!==camera)return
      if(read)for(const key of missing)register(read(key),[key],'./terrain/loops.webp')
    }
    const needed=new Set<Job>(),visible=new Set<Placement>()
    for(const {o,keys,loop} of items){
      visible.add(o)
      const parts=keys.map(key=>jobs.get(key))
      if(loop&&!parts.some(Boolean))parts.push(jobs.get(loop))
      for(const part of parts)if(part)needed.add(part)
    }
    const list=[...needed],plans=idlePages(list,camera.density,limit)
    const expired:WebGLTexture[]=[]
    for(const [job,page] of pages)if(!needed.has(job)){
      pages.delete(job)
      expired.push(page.texture)
    }
    // Swap complete pages only. Reuse nearby clips, and keep the old
    // resolution onscreen until its replacement has been uploaded.
    let changed=true,last=performance.now()
    function commit(){
      publish(visible)
      for(const texture of expired)gl.deleteTexture(texture)
      expired.length=0
      changed=false
      last=performance.now()
    }
    if(expired.length)commit()
    for(const [index,job] of list.entries()){
      const old=pages.get(job),plan=plans[index]
      if(old?.scale===plan.scale && old.pose.count===plan.count && old.pose.grid===plan.grid)continue
      try{
        const page=await bake(job,plan,camera)
        if(view!==camera){
          if(page)gl.deleteTexture(page.texture)
          break
        }
        if(!page)continue
        pages.set(job,page)
        if(old)expired.push(old.texture)
        changed=true
      }catch(error){console.warn('动画图集生成失败',job.bank.name,error)}
      if(performance.now()-last>135 || expired.length>=3){
        commit()
        await new Promise(resolve=>window.setTimeout(resolve,0))
        if(held)await held
        if(view!==camera)break
      }
    }
    if(changed && !disposed && view)commit()
    else for(const texture of expired)gl.deleteTexture(texture)
    sheet.width=sheet.height=1
  }
  function schedule(){
    dirty=true
    if(busy||timer||disposed||!view)return
    timer=window.setTimeout(async()=>{
      timer=0
      if(!view)return
      busy=true
      dirty=false
      try{await refresh(view)}catch(error){console.warn('待机动画加载失败',error)}
      finally{busy=false;if(dirty)schedule()}
    },40)
  }
  function move(x:number,y:number,w:number,h:number,px:number){
    const next=idleWindow(x,y,w,h,px)
    if(view && next.left===view.left && next.top===view.top && next.bottom===view.bottom &&
      next.right===view.right && next.density===view.density)return
    pause(false)
    view=next
    schedule()
  }
  function release(){
    pause(false)
    view=undefined
    wanted=[]
    window.clearTimeout(timer)
    timer=0
    for(const page of pages.values())gl.deleteTexture(page.texture)
    pages.clear()
    if(!disposed)update()
  }
  bridge?.addEventListener('message',receive)
  return {move,pause,release,destroy(){
    disposed=true
    release()
    window.clearTimeout(timeout)
    bridge?.removeEventListener('message',receive)
    images.clear()
    jobs.clear()
  }}
}
