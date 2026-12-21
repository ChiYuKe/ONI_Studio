import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import type {Terrain} from './terrain'
import type {openSave} from './oniSave'
import {createScene,loadArtwork,type Scene} from './terrainGpu'
import {TerrainClock} from './terrainPlayback'

type Source=Awaited<ReturnType<typeof openSave>>

export function exportTerrain(scene:Scene|undefined,map:Terrain,colors:string[][]) {
  const canvas=document.createElement('canvas')
  const size=Math.max(1,Math.min(12,Math.floor(8192/Math.max(map.width,map.height)),Math.floor(Math.sqrt(32000000/map.cells.length))))
  canvas.width=map.width*size
  canvas.height=map.height*size
  const ctx=canvas.getContext('2d')!
  if(scene){
    const el=scene.el
    const w=el.width,h=el.height
    // The liquid pass refracts the already drawn scene. Keep one cell of
    // neighbouring pixels on all sides and copy only the interior of a tile.
    const extent=Math.floor(2048/size),step=extent-2
    try {
      el.width=el.height=extent*size
      for(let y=0;y<map.height;y+=step) for(let x=0;x<map.width;x+=step){
        scene.draw(x-1,y-1,extent,extent,size,false,true,true)
        ctx.drawImage(el,size,size,step*size,step*size,x*size,y*size,step*size,step*size)
      }
    } finally {
      el.width=w;el.height=h
      el.dispatchEvent(new Event('redraw'))
    }
  } else map.cells.forEach((id,i)=>{
    ctx.fillStyle=colors[id][1]
    ctx.fillRect(i%map.width*size,Math.floor(i/map.width)*size,size,size)
  })
  return canvas
}

export function useWorldView(target:HTMLElement|null,source:Source,map:Terrain,defaults:(id:number)=>number[],
  colors:string[][],size:number,grid:boolean,animated=true) {
  const canvas=useRef<HTMLCanvasElement>(null)
  const viewport=useRef<HTMLDivElement>(null)
  const [scene,setScene]=useState<Scene>()
  const [error,setError]=useState('')
  const [textures,setTextures]=useState(true)
  const [playing,setPlaying]=useState(true)
  const [speed,setSpeed]=useState(1)
  const clock=useRef(new TerrainClock())
  const [generation,reset]=useState(0)
  const active=target && textures && !error ? scene : undefined

  // A single context, atlas pair and object batch live for the lifetime of the child window.
  useEffect(()=>{
    const el=canvas.current
    if(!target || !el || error) return
    let disposed=false, current:Scene|undefined
    function lost(event:Event){event.preventDefault();setScene(undefined)}
    function restored(){reset(n=>n+1)}
    el.addEventListener('webglcontextlost',lost)
    el.addEventListener('webglcontextrestored',restored)
    loadArtwork(source).then(art=>{
      if(disposed) return
      current=createScene(el,source,defaults,art,clock.current,false,false)
      setScene(current)
    }).catch(e=>{if(!disposed)setError(String(e))})
    return ()=>{
      disposed=true
      el.removeEventListener('webglcontextlost',lost)
      el.removeEventListener('webglcontextrestored',restored)
      current?.destroy()
      setScene(undefined)
    }
  },[target,source,defaults,generation,error])
  useEffect(()=>{if(!target)setError('')},[target])

  useLayoutEffect(()=>{
    const el=canvas.current, box=viewport.current
    if (!target || !el || !box || (!scene && !error)) return
    const doc=target.ownerDocument,host=doc.defaultView!
    const time=clock.current,animate=!!scene && textures && animated && playing
    scene?.setAnimated(animated && textures,playing)
    let frame=0,dirty=true,next=0
    let left=0,top=0,right=0,bottom=0
    let settled=0
    scene?.update(map)
    function draw(now:number){
      frame=0
      if(!box || !el || host.closed || doc.hidden) return
      if(animate){
        frame=host.requestAnimationFrame(draw)
        if(!dirty && now+1<next)return
        // Match the 30 Hz animation banks without delaying brush or pan events.
        const interval=1000/30
        if(now+1>=next) next=(now-next>interval ? now : next)+interval
        time.tick(now,speed)
      }
      dirty=false
      const margin= Math.ceil(128/size)
      const w=Math.min(map.width,Math.ceil(box.clientWidth/size)+margin*2)
      const h=Math.min(map.height,Math.ceil(box.clientHeight/size)+margin*2)
      const x=Math.max(0,Math.min(map.width-w,Math.floor(box.scrollLeft/size)-margin))
      const y=Math.max(0,Math.min(map.height-h,Math.floor(box.scrollTop/size)-margin))
      const ratio=Math.min(2,host.devicePixelRatio)
      const world=el.parentElement!
      const eyeX=(box.scrollLeft+box.clientWidth/2-world.offsetLeft)/size
      const eyeY=(box.scrollTop+box.clientHeight/2-world.offsetTop)/size
      // Let the compositor scroll the existing pixels between animation samples.
      // Reserve room for another fast fling step before exposing a canvas edge.
      left=x ? world.offsetLeft+x*size+48 : -Infinity
      top=y ? world.offsetTop+y*size+48 : -Infinity
      right=x+w<map.width ? world.offsetLeft+(x+w)*size-box.clientWidth-48 : Infinity
      bottom=y+h<map.height ? world.offsetTop+(y+h)*size-box.clientHeight-48 : Infinity
      el.style.left=x*size+'px'
      el.style.top=y*size+'px'
      el.style.width=w*size+'px'
      el.style.height=h*size+'px'
      const width=Math.round(w*size*ratio),height=Math.round(h*size*ratio)
      if(el.width!==width)el.width=width
      if(el.height!==height)el.height=height
      if(scene){
        // The overscan canvas snaps to cells. Parallax follows the actual
        // viewport centre, including centred margins when the map fits.
        scene.draw(x,y,w,h,size*ratio,grid,textures,false,eyeX,eyeY,box.clientHeight/size,box.clientWidth/size,false,'world')
      }else {
        const ctx=el.getContext('2d')!
        ctx.setTransform(ratio,0,0,ratio,0,0)
        for(let r=0;r<h;r++) for(let c=0;c<w;c++){
          ctx.fillStyle=colors[map.cells[(r+y)*map.width+x+c]][1]
          ctx.fillRect(c*size,r*size,size,size)
        }
      }
      el.dataset.render=scene && textures?'world':'colors'
    }
    function schedule(){
      dirty=true
      if(!frame && !host.closed && !doc.hidden) frame=host.requestAnimationFrame(draw)
    }
    function scroll(){
      if(scene && textures && !animate){
        host.clearTimeout(settled)
        settled=host.setTimeout(schedule,80)
      }
      if(!box || dirty)return
      const x=box.scrollLeft,y=box.scrollTop
      if(x<left || x>right || y<top || y>bottom)schedule()
    }
    function stop(){
      if(frame && !host.closed) host.cancelAnimationFrame(frame)
      frame=0
      time.suspend()
    }
    function visibility(){if(doc.hidden)stop();else schedule()}
    const observer=new ResizeObserver(schedule)
    observer.observe(box)
    doc.addEventListener('visibilitychange',visibility)
    box.addEventListener('scroll',scroll)
    el.addEventListener('redraw',schedule)
    el.addEventListener('paint',schedule)
    draw(host.performance.now())
    return ()=>{
      stop()
      observer.disconnect()
      doc.removeEventListener('visibilitychange',visibility)
      box.removeEventListener('scroll',scroll)
      host.clearTimeout(settled)
      el.removeEventListener('redraw',schedule)
      el.removeEventListener('paint',schedule)
    }
  },[target,scene,error,map,size,grid,colors,textures,animated,playing,speed])
  const loading=!scene && !error
  return {canvas,viewport,active,textures,setTextures,loading,scene,error,playing,setPlaying,speed,setSpeed,
    message:error?'已切换至色块视图 · '+error:loading?'正在加载地形纹理与建筑…':''}
}
