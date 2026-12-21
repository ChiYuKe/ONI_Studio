import {flowRadius,pressureByte,updateGasField} from './gasField'
import {vertex,terrain,sprite,liquid} from './terrainShaders'
import {liquidHeight,updateDepth,updateLiquidMask} from './liquidField'
import {meshDecor} from './meshDecor'
import {loopKey,loopOffset} from './terrainLoops'
import {loadIdle,type IdleSet} from './terrainIdle'
import {plantKey,plantPlacements} from './terrainPlants'
import {geyserOffset,isGeyser,motionKey,motionPlacements,overviewGeysers} from './terrainMotion'
import {orientedRect,foundationCells,meshDecorationTiles,plannedPlacements,tiles} from './terrainFoundations'
import {aboveLiquid,isLooseItem,spriteLayer} from './terrainLayers'
import {objectOverlay,overlays,type Overlay} from './terrainOverlay'
import {connectionMask} from './terrainNetworks'
import type {Placement} from './scenery'
import {idleRuns,hasWaterCaustics,liquidHeat,scrollSpeeds,skyDaylight,TerrainClock} from './terrainPlayback'
import palette from './oniPalette.json'
import type {openSave} from './oniSave'
import type {Terrain} from './terrain'

export type TerrainSource = Pick<Awaited<ReturnType<typeof openSave>>, 'map' | 'inspect' | 'readWorld' | 'cycleSeconds'>
const waste=palette.findIndex(row=>row[2]===-232430636)
type Art={material:Record<string,number>,background:number,objects:Record<string,number[]>}
// Sprites baked for prefabs the legacy atlas never covered: ores, seeds,
// pipes and the plants whose art only ships as a KAnim.
type Extra=Record<string,number[]>
const doorFrames={sealed:0,closed:1,open:2,locked:3}
async function bitmap(name:string,ext='webp',folder='terrain') {
  const image=new Image()
  image.src=`./${folder}/${name}.${ext}`
  await image.decode()
  return image
}
type UnityData={
  colors:number[][],masks:number[][][],perm:number[],
  materials:Record<string,[number,number,number,number[][]]>
}
function loadAtlas(){
  return Promise.all([fetch('./terrain/index.json').then(r=>r.json() as Promise<Art>),bitmap('rock'),bitmap('objects'),
    fetch('./terrain/unity.json').then(r=>r.json() as Promise<UnityData>),bitmap('masks','png'),bitmap('steam'),bitmap('liquids'),
    bitmap('pod','png').catch(()=>null),bitmap('mesh','png').catch(()=>null),Promise.all(['space_00','space_01','space_02','space_day_00','space_day_01','space_day_02'].map(name=>bitmap(name))),
    bitmap('poiDoor','png').catch(()=>null),bitmap('shine'),
    fetch('./terrain/shine.json').then(r=>r.json() as Promise<Record<string,number[]>>),
    bitmap('artifacts'),fetch('./terrain/artifacts.json').then(r=>r.json() as Promise<Record<string,number>>),
    bitmap('entities'),fetch('./terrain/entities.json').then(r=>r.json() as Promise<Extra>),
    bitmap('crudeOil'),bitmap('metalSpec'),bitmap('metalNormal'),bitmap('uranium')])
}
let images:ReturnType<typeof loadAtlas>|undefined
type VistaLayer={rect:number[],box:number[],uv:number[],motion:number[]}
async function loadVistas(){
  const [image,data]=await Promise.all([bitmap('vistas'),
    fetch('./terrain/vistas.json').then(r=>r.json() as Promise<Record<string,VistaLayer[]>>)])
  const offsets=new Map<string,number>(),values:number[]=[]
  for(const [tag,layers] of Object.entries(data)){
    offsets.set(tag,values.length/4)
    values.push(layers.length,0,0,0)
    for(const {rect,box,uv,motion} of layers) values.push(...rect,...box,...uv,...motion)
  }
  if(values.length>128*4)throw Error('Vista 图层超出着色器容量')
  return {image,offsets,values:new Float32Array(values)}
}
let vistas:Promise<Awaited<ReturnType<typeof loadVistas>>|undefined>|undefined
export async function loadArtwork(source:TerrainSource){
  images??=loadAtlas().catch(error=>{images=undefined;throw error})
  const needed=source.readWorld().objects.some(o=>o.tag.endsWith('vista'))
  if(needed) vistas??=loadVistas().catch(error=>{
    vistas=undefined
    console.warn('Vista 图层加载失败，使用静态背景',error)
    return undefined
  })
  const [base,backdrops]=await Promise.all([images,needed?vistas:undefined])
  return [...base,backdrops] as const
}

// GroundRenderer.GetStaticRandom samples 2D simplex at integer Unity world coordinates.
function variant(x:number,y:number,perm:number[]){
  const f=(x+y)*.3660254038,i=Math.floor(x+f),j=Math.floor(y+f)
  const g=.2113248654,u=x-i+(i+j)*g,v=y-j+(i+j)*g
  function corner(a:number,b:number,dx:number,dy:number){
    const t=.5-a*a-b*b
    if(t<=0)return 0
    const h=perm[(i+dx+perm[(j+dy)&255])&255]%12
    const dot=h<4?((h&1)?-a:a)+((h&2)?-b:b):((h&1)?-1:1)*(h<8?a:b)
    return t*t*t*t*dot
  }
  const mid=u>v?corner(u-1+g,v+g,1,0):corner(u+g,v-1+g,0,1)
  return Math.min(255,Math.max(0,Math.floor(128+8960*(corner(u,v,0,0)+mid+corner(u-1+2*g,v-1+2*g,1,1)))))
}

function instances(source:TerrainSource,objects:Placement[],assets:Awaited<ReturnType<typeof loadArtwork>>,frames?:IdleSet) {
  const [art,,image,unity,,,,podImage,mesh,,poiDoor,,,,artifactSlots,extraImage,extra,,,,,backdrops]=assets
  const list:number[]=[],width=source.map.width
  const faces:number[]=[],decor:number[]=[]
  const noise=(x:number,y:number)=>variant(x,y,unity.perm)/255
  const blocks=new Map<number,string>()
  // Utility networks draw one whole-cell anim per connection mask, so they need
  // their own occupancy set (UtilityNetworkManager.GetNeighboursAsConnections).
  const cells=new Map<string,Set<number>>()
  for (const o of objects) {
    if(tiles[o.tag]) blocks.set(Math.floor(o.row)*width+Math.floor(o.x),o.tag)
    if(extra[o.tag+'#0']){
      let set=cells.get(o.tag)
      if(!set) cells.set(o.tag,set=new Set())
      set.add(Math.floor(o.row)*width+Math.floor(o.x))
    }
  }
  let dupe=0
  for (const o of [...objects].sort((a,b)=>spriteLayer(a)-spriteLayer(b))) {
    const tile=tiles[o.tag]
    const target=aboveLiquid(o)?faces:list
    const poses=frames?.visible.has(o)?frames.poses:undefined
    const plant=o.renderPlant,motion=o.renderMotion
    const parts=plant?plant.parts.map(p=>poses?.get(plantKey(plant.tag,p)))
      :motion?[poses?.get(motionKey(motion.tag,motion.part))]:[poses?.get(o.tag)]
    let dx=geyserOffset(o.tag)
    if(poses && !parts.some(Boolean)){
      const key=loopKey(o)
      if(key){
        parts.push(poses.get(key))
        dx=loopOffset(o.tag)
      }
    }
    for(const pose of parts){
      if(!pose)continue
      const {left,top,w,h,page,count,fps}=pose
      const offset=Math.floor(noise(Math.floor(o.x),Math.floor(o.row))*count)
      const [px,py,sx,sy]=orientedRect(left+dx,top+.5,w,h,o.orientation)
      target.push(o.x+px,o.row+py-.5,sx,sy,page,count,fps,offset,o.orientation,-pose.grid)
    }
    // The fallback atlas already contains a complete canopy, once per trunk.
    // A geyser's animation may still be loading (or may have failed); its baked
    // static frame keeps the vent visible instead of leaving a hole in the map.
    if(parts.some(Boolean) || o.tag==='foresttreebranch' || o.tag==='seatreebranch')continue
    if(o.tag==='headquarters' && o.facade==='permit_hqbase_aquatic' && podImage){
      list.push(o.x-1.75,o.row-4.25,4.5,4.5,0,0,1,1,0,3)
      continue
    }
    if((tile==='mesh' || tile==='gasmembrane') && mesh){
      const x=Math.floor(o.x),y=Math.floor(o.row)
      const same=(dx:number,dy:number)=>Number(x+dx>=0 && x+dx<width && meshDecorationTiles.has(blocks.get((y+dy)*width+x+dx)??''))
      const mask=same(-1,0)+2*same(1,0)+4*same(0,-1)+8*same(0,1)+16*same(-1,-1)+32*same(1,-1)+64*same(-1,1)+128*same(1,1)
      const sameBase=(dx:number,dy:number)=>Number(x+dx>=0 && x+dx<width && blocks.get((y+dy)*width+x+dx)===o.tag)
      const baseMask=sameBase(-1,0)+2*sameBase(1,0)+4*sameBase(0,-1)+8*sameBase(0,1)
      meshDecor(o.x,o.row,mask,noise,source.map.height,tile==='mesh',baseMask).forEach(([u,v,w,h,dx,dy,sx,sy],i)=>{
        const base=tile==='mesh'&&i===0,target=base?faces:decor
        target.push(o.x+dx,o.row+dy,sx,sy,(u+.5)/mesh.width,(v+.5)/mesh.height,(w-1)/mesh.width,(h-1)/mesh.height,0,base?4:5)
      })
      if(tile==='mesh')continue
    }
    if(o.tag==='poibunkerexteriordoor' && poiDoor){
      const frame=doorFrames[o.doorPose??'sealed']
      list.push(o.x-1,o.row-2.5,2,3,frame/4,0,.25,1,o.orientation,6)
      continue
    }
    if(cells.has(o.tag)){
      const x=Math.floor(o.x),y=Math.floor(o.row),set=cells.get(o.tag)!
      // KAnimGraphTileVisualizer stores the real L/R/U/D mask. Neighbour
      // presence only approximates it: different conduit tiers connect to each
      // other, and ports/bridges connect without another cell of the same tag.
      const mask=typeof o.connections==='number'?o.connections&15:connectionMask(x,y,width,cell=>set.has(cell))
      const cell=extra[o.tag+'#'+mask]
      if(!Array.isArray(cell)) continue
      const [cu,cv,cw,ch,cx,cy,csx,csy]=cell
      target.push(o.x+cx,o.row+cy,csx,csy,(cu+.5)/extraImage.width,(cv+.5)/extraImage.height,
        (cw-1)/extraImage.width,(ch-1)/extraImage.height,o.orientation,8)
      continue
    }
    const tag=o.tag==='poibunkerexteriordoor'?'poidoorinternal':o.tag
    // Bionic duplicants are assembled from the same body/accessory layers as
    // organic dupes. The map keeps the four generic silhouettes as its dupe
    // fallback instead of hiding every BionicMinion in a colony.
    const dupeTag=o.tag==='minion'||o.tag==='bionicminion'
    const legacy=art.objects[tile?'tiles_'+tile:dupeTag?'minion'+(1+dupe++%4):tag]
    // A state-specific sprite overrides the generic legacy frame.
    const baked=o.bakedKey?extra[o.bakedKey]:!Array.isArray(legacy) && !tile?extra[o.tag]:undefined
    const r=baked??legacy
    if(!Array.isArray(r)) continue
    const sheet=baked?extraImage:image
    let [u,v,w,h,x,y,sx,sy]=r
    const vista=backdrops?.offsets.get(o.tag)
    if(vista!==undefined){
      // tex carries local coordinates relative to the visualizer centre.
      list.push(o.x+x,o.row+y,sx,sy,x,y+5,sx,sy,0,9+vista)
      continue
    }
    if(tile){
      const i=Math.floor(o.row)*width+Math.floor(o.x)
      const same=(offset:number)=>Number(blocks.get(i+offset)===o.tag)
      const l=same(-1),right=same(1),up=same(-width),down=same(width)
      u+=4+104*(down+2*right)+16*l
      v+=4+104*(l+2*up)+16*up
      w=96-16*(l+right);h=96-16*(up+down)
      x=-.5-.25*(1-l);y=-1-.25*(1-up);sx=w/64;sy=h/64
    }else if(o.orientation){
      const [rx,ry,rw,rh]=orientedRect(x,y+.5,sx,sy,o.orientation)
      x=rx;y=ry-.5;sx=rw;sy=rh
    }
    // Block tiles already carry connected bevels; only metal tiles add the
    // game's separate specular layer. Extra per-tile tint/highlight would band.
    const kind=baked?8:tile==='metal'?1:o.tag==='headquarters'?2:0
    target.push(o.x+x,o.row+y,sx,sy,(u+.5)/sheet.width,(v+.5)/sheet.height,(w-1)/sheet.width,(h-1)/sheet.height,
      o.orientation,kind)
    const slot=o.displayItem && artifactSlots[o.displayItem]
    if(typeof slot==='number'){
      // Both pedestal configs use a 1.2-cell lift. The baked pivot is (2,3) in a 4-cell tile.
      list.push(o.x-2,o.row-1.2-3,4,4,(slot%8)/8,Math.floor(slot/8)/9,1/8,1/9,0,7)
    }
  }
  return {objects:new Float32Array(list),foreground:new Float32Array(faces.concat(decor))}
}

export function createScene(el:HTMLCanvasElement,source:TerrainSource,defaults:(id:number)=>number[],assets:Awaited<ReturnType<typeof loadArtwork>>,playback:TerrainClock,enableOverview=false,startAnimated=true) {
  const still=new TerrainClock()
  let clock=still
  const gl=el.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false})
  if(!gl) throw Error('WebGL 2 不可用')
  const [art,rocks,objects,unity,masks,steam,liquids,podImage,mesh,stars,poiDoor,shine,facets,artifacts,,entityImage,,oilImage,metalSpec,metalNormal,uranium,backdrops]=assets
  const {width,height}=source.map
  const {zones,pod,types,walls,objects:placementsInSave}=source.readWorld()
  const foundations=foundationCells(placementsInSave,width,height)
  const cleanup:(()=>void)[]=[]
  function program(fragment:string) {
    const p=gl!.createProgram()!
    cleanup.push(()=>gl!.deleteProgram(p))
    for(const [type,code] of [[gl!.VERTEX_SHADER,vertex],[gl!.FRAGMENT_SHADER,fragment]] as const){
      const shader=gl!.createShader(type)!
      gl!.shaderSource(shader,code)
      gl!.compileShader(shader)
      gl!.attachShader(p,shader)
      gl!.deleteShader(shader)
      if(!gl!.getShaderParameter(shader,gl!.COMPILE_STATUS)) throw Error(gl!.getShaderInfoLog(shader)!)
    }
    gl!.linkProgram(p)
    if(!gl!.getProgramParameter(p,gl!.LINK_STATUS)) throw Error(gl!.getProgramInfoLog(p)!)
    gl!.useProgram(p)
    const loc=(s:string)=>gl!.getUniformLocation(p,s)
    for(const [i,name] of ['sim','palette','rocks','objectsAtlas','groundMasks','steam','liquids','worldData','podAtlas','meshAtlas','idleAtlas','liquidMask','sceneColor','stars','poiDoorAtlas','shineAtlas','artifactAtlas'].entries()) gl!.uniform1i(loc(name),i)
    gl!.uniform1i(loc('gasField'),17)
    gl!.uniform1i(loc('entityAtlas'),18)
    gl!.uniform1i(loc('vistaAtlas'),19)
    gl!.uniform1i(loc('oilAtlas'),20)
    gl!.uniform1i(loc('metalSpec'),21)
    gl!.uniform1i(loc('metalNormal'),22)
    if(fragment===sprite && backdrops)gl!.uniform4fv(loc('vistaLayers[0]'),backdrops.values)
    gl!.uniform1fv(loc('scrollSpeeds[0]'),scrollSpeeds)
    gl!.uniform1i(loc('background'),art.background)
    gl!.uniform1ui(loc('waste'),waste)
    gl!.uniform1i(loc('objects'),Number(fragment===sprite))
    gl!.uniform2f(loc('pod'),pod?.x??-100,pod?.row??-100)
    return {p,skyView:loc('skyView'),daylight:loc('daylight'),vistaView:loc('vistaView'),camera:loc('camera'),shineView:loc('shineView'),pixels:loc('pixels'),grid:loc('grid'),textured:loc('textured'),seconds:loc('seconds'),gasTime:loc('gasTime')}
  }
  const ground=program(terrain), buildings=program(sprite),water=program(liquid)
  const metalTile=art.objects['tiles_metal']
  if(metalTile){
    gl.useProgram(buildings.p)
    gl.uniform4f(gl.getUniformLocation(buildings.p,'metalRect'),metalTile[0]/objects.width,
      metalTile[1]/objects.height,metalTile[2]/objects.width,metalTile[3]/objects.height)
  }
  const rows=6+unity.colors.length+3
  const lut=new Uint8Array(1024*rows)
  unity.masks.forEach((group,z)=>{
    group.forEach((m,bits)=>lut.set(m,(6+z)*1024+bits*4))
    lut.set(unity.colors[z],(6+z)*1024+64)
  })
  palette.forEach((row,i)=>{
    const n=parseInt(String(row[1]).slice(1),16)
    lut.set([n>>16,(n>>8)&255,n&255,['vacuum','gas','liquid','solid'].indexOf(String(row[3]))],i*4)
    lut[5*1024+i*4+2]=row[2]===-1528777920?0:255 // only oxygen uses gasSteam01
    // Last three rows hold atlas indices/frequency, normal UV transform and shine RGBA.
    const shineData=facets[String(row[2])]
    if(shineData) for(let k=0;k<3;k++) lut.set(shineData.slice(k*4,k*4+4),(rows-3+k)*1024+i*4)
    const m=unity.materials[String(row[2])]
    if(m){
      lut.set([m[0],Math.round(m[1]*4),m[2]],1025+i*4)
      m[3].forEach((rgb,k)=>lut.set(rgb,(2+k)*1024+i*4))
    }
    lut[1024+i*4]=(art.material[String(row[2])]??-1)+1
    lut[5*1024+i*4]=Number(hasWaterCaustics(Number(row[2])))
    lut[5*1024+i*4+1]=Number(row[2]===-878033482) // liquid chlorine
    lut[5*1024+i*4+3]=Number(row[2]===-1412059381) // crude oil shares its slice with petroleum
  })
  lut.set([116,87,120,3],palette.length*4)
  for(const row of [2,3,4])lut.set([166,202,25],row*1024+waste*4)
  const cells=new Uint8Array(width*height*4)
  const gasField=new Uint8Array(cells.length)
  const liquidMask=new Uint8Array(cells.length)
  const worldData=new Uint8Array(width*height*4)
  for(let i=0;i<width*height;i++){
    worldData[i*4]=types[i]
    worldData[i*4+1]=walls[i]
    worldData[i*4+2]=variant(i%width,height-1-Math.floor(i/width),unity.perm)
  }
  const target=gl.TEXTURE_2D
  for(const [unit,image] of [[0,null],[1,null],[2,rocks],[3,objects],[4,masks],[5,steam],[6,liquids],
    [7,null],[8,podImage],[9,mesh],[10,null],[14,poiDoor],[15,shine],[16,artifacts],[18,entityImage],[19,backdrops?.image],[20,oilImage],[21,metalSpec],[22,metalNormal]] as const){
    gl.activeTexture(gl.TEXTURE0+unit)
    const texture=gl.createTexture()
    cleanup.push(()=>gl.deleteTexture(texture))
    gl.bindTexture(target,texture)
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,image?gl.LINEAR_MIPMAP_LINEAR:gl.NEAREST)
    gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,image?gl.LINEAR:gl.NEAREST)
    if(unit>=8 && !image){
      gl.texImage2D(target,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null)
    }else if(image){
      gl.texImage2D(target,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image)
      // Patch the free slot after the biome tiles without recompressing the base atlas.
      if(unit===2){
        const slot=art.material['134298891']
        gl.texSubImage2D(target,0,(slot%16)*256,Math.floor(slot/16)*256,gl.RGBA,gl.UNSIGNED_BYTE,uranium)
      }
      gl.generateMipmap(target)
    } else gl.texImage2D(target,0,gl.RGBA8UI,unit===1?256:width,unit===1?rows:height,0,gl.RGBA_INTEGER,gl.UNSIGNED_BYTE,unit===1?lut:unit===7?worldData:null)
  }
  // Separate array layers let the hardware wrap and filter each sky without
  // sampling the next layer at the edges or in the smaller mip levels.
  const sky=gl.createTexture(),array=gl.TEXTURE_2D_ARRAY
  cleanup.push(()=>gl.deleteTexture(sky))
  gl.activeTexture(gl.TEXTURE13)
  gl.bindTexture(array,sky)
  const side=stars[0].width
  gl.texStorage3D(array,1+Math.floor(Math.log2(side)),gl.RGBA8,side,side,stars.length)
  stars.forEach((image,i)=>gl.texSubImage3D(array,0,0,0,i,side,side,1,gl.RGBA,gl.UNSIGNED_BYTE,image))
  gl.generateMipmap(array)
  // The liquid pass reads one continuous scene across sprite and tile borders.
  const gasTexture=gl.createTexture()
  cleanup.push(()=>gl.deleteTexture(gasTexture))
  const mask=gl.createTexture(),color=gl.createTexture(),scene=gl.createFramebuffer()
  const depth=gl.createRenderbuffer()
  cleanup.push(()=>{gl.deleteFramebuffer(scene);gl.deleteRenderbuffer(depth);gl.deleteTexture(color);gl.deleteTexture(mask)})
  for(const [unit,texture] of [[11,mask],[12,color],[17,gasTexture]] as const){
    gl.activeTexture(gl.TEXTURE0+unit)
    gl.bindTexture(target,texture)
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
    gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
    gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
    if(unit!==12)gl.texStorage2D(target,1,gl.RGBA8,width,height)
  }
  gl.activeTexture(gl.TEXTURE0)
  let sceneWidth=0,sceneHeight=0
  function batch(data:Float32Array){
    const vao=gl!.createVertexArray(),buffer=gl!.createBuffer()
    cleanup.push(()=>{gl!.deleteVertexArray(vao);gl!.deleteBuffer(buffer)})
    gl!.bindVertexArray(vao)
    gl!.bindBuffer(gl!.ARRAY_BUFFER,buffer)
    for(let i=0;i<3;i++){
      gl!.enableVertexAttribArray(i)
      gl!.vertexAttribPointer(i,i===2?2:4,gl!.FLOAT,false,40,16*i)
      gl!.vertexAttribDivisor(i,1)
    }
    gl!.bindVertexArray(null)
    let runs:ReturnType<typeof idleRuns>=[]
    function set(next:Float32Array){
      runs=idleRuns(next)
      gl!.bindBuffer(gl!.ARRAY_BUFFER,buffer)
      gl!.bufferData(gl!.ARRAY_BUFFER,next,gl!.STATIC_DRAW)
    }
    set(data)
    return {set,draw(){
      if(!runs.length)return
      gl!.bindVertexArray(vao)
      gl!.bindBuffer(gl!.ARRAY_BUFFER,buffer)
      for(const {first,count,page} of runs){
        if(page>=0 && idle){
          gl!.activeTexture(gl!.TEXTURE10)
          gl!.bindTexture(gl!.TEXTURE_2D,idle.textures[page])
        }
        // WebGL 2 has no baseInstance parameter. Offset all three attributes
        // together, preserving the exact Z order across texture switches.
        for(let i=0;i<3;i++)gl!.vertexAttribPointer(i,i===2?2:4,gl!.FLOAT,false,40,first*40+16*i)
        gl!.drawArraysInstanced(gl!.TRIANGLE_STRIP,0,4,count)
      }
      gl!.activeTexture(gl!.TEXTURE0)
      gl!.bindVertexArray(null)
    }}
  }
  const placements=motionPlacements(plantPlacements(placementsInSave))
  const vents=enableOverview?overviewGeysers(placements):[]
  const frontVents=vents.length?batch(new Float32Array()):undefined
  const restingVents=vents.length?batch(new Float32Array()):undefined
  const scenery=vents.length?placements.filter(o=>!isGeyser(o.tag)):placements
  type Plans=NonNullable<Terrain['buildings']>
  // SaveLoadRoot positions use the bottom pivot cell, just above its lower edge.
  function planned(items:Plans):Placement[]{
    return plannedPlacements(items,width)
  }
  let additions:Placement[]=[],idle:IdleSet|undefined
  const ghosts=batch(new Float32Array())
  const highlight=batch(new Float32Array())
  const focus=gl.getUniformLocation(buildings.p,'focus')
  const objectsMode=gl.getUniformLocation(buildings.p,'objects')
  let overlay:Overlay='all'
  const accent=new Float32Array(3)
  function updateHighlight(){
    if(overlay==='all')return
    const items=[...scenery,...additions].filter(o=>objectOverlay(o)===overlay)
    const shape=instances(source,items,assets,idle)
    highlight.set(new Float32Array([...shape.objects,...shape.foreground]))
  }
  function setOverlay(next:Overlay){
    if(next===overlay)return
    overlay=next
    const hex=overlays[next][1]
    for(let i=0;i<3;i++)accent[i]=parseInt(hex.slice(1+i*2,3+i*2),16)/255
    updateHighlight()
    el.dispatchEvent(new Event('redraw'))
  }
  const tint=gl.getUniformLocation(buildings.p,'planTint')
  function hasArtwork(name:string){
    const tag=name.toLowerCase(),extra=assets[16]
    return !!(art.objects[tiles[tag]?'tiles_'+tiles[tag]:tag] || extra[tag] || extra[tag+'#0'] || idle?.poses.has(tag))
  }
  function itemBounds({tag,x,row,orientation}:Placement){
    if(!isLooseItem(tag))return
    const rect=art.objects[tag]??assets[16][tag]
    if(!Array.isArray(rect))return
    const [dx,dy,w,h]=orientedRect(rect[4],rect[5]+.5,rect[6],rect[7],orientation)
    return {left:x+dx,top:row+dy-.5,w,h}
  }
  function preview(items:Plans){
    const shape=instances(source,planned(items),assets,idle)
    ghosts.set(new Float32Array([...shape.objects,...shape.foreground]))
    el.dispatchEvent(new Event('redraw'))
  }
  function rebuild(){
    const scene=instances(source,[...scenery,...additions],assets,idle)
    props.set(scene.objects)
    foreground.set(scene.foreground)
    updateHighlight()
  }
  const initial=instances(source,placements,assets)
  const props=batch(initial.objects),foreground=batch(initial.foreground)
  // Scene alpha codes open background (0), inspectable sprites (.5), rock (1).
  gl.blendColor(0,0,0,.5)
  gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.CONSTANT_ALPHA,gl.ONE_MINUS_SRC_ALPHA)
  // Pausing keeps the sampled animation frame. Still mode restores the baked
  // sprites and a fixed environment, without discarding the playback position.
  let loader:ReturnType<typeof loadIdle>|undefined
  function applyPoses(frames?:IdleSet){
    if(idle===frames)return
    idle=frames
    frontVents?.set(instances(source,vents,assets,idle).objects)
    restingVents?.set(instances(source,placements.filter(o=>isGeyser(o.tag)),assets,idle).objects)
    rebuild()
    el.dispatchEvent(new Event('redraw'))
  }
  function setAnimated(enabled:boolean,playing=true){
    loader?.pause(enabled && !playing)
    if(enabled===(clock===playback))return
    clock=enabled?playback:still
    if(enabled)loader??=loadIdle(gl!,el,[...placements,...vents],applyPoses)
    else loader?.release()
  }
  cleanup.push(()=>loader?.destroy())
  setAnimated(startAnimated)
  let previous:Terrain|undefined
  // Collect all brush samples since the previous frame into one texture upload.
  let l=width,r=-1,t=height,b=-1
  function mark(i:number){
    const x=i%width,y=Math.floor(i/width)
    l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)
  }
  function write(map:Terrain,i:number,brush=false){
    const id=map.cells[i]
    const phase=palette[id]?.[3]
    const params=brush && previous?.cells[i]!==id ? undefined : map.parameters
    let mass=0
    if(phase==='gas' || phase==='liquid'){
      const saved=source.map.cells[i]===id?source.inspect(i):undefined
      const fallback=saved?undefined:defaults(id)
      const m=params?.mass?.[i]??NaN
      mass=Number.isNaN(m)?saved?.mass??fallback![1]:m
      if(phase==='liquid'){
        const temp=params?.temperature?.[i]??NaN
        worldData[i*4+3]=liquidHeat(saved?.id??Number(palette[id][2]),Number.isNaN(temp)?saved?.temperature??fallback![0]:temp)
      }
    }
    if(phase==='gas')gasField[4*i]=pressureByte(mass)
    cells[4*i]=id
    cells[4*i+1]=zones[i]
    // SIM.B is free for solids. Only the geology shader consumes the foundation flag.
    const gasMass=Math.max(0,Math.min(255,Math.round(mass*32)))
    cells[4*i+2]=phase==='liquid'?liquidHeight(mass):phase==='gas'?gasMass:foundations[i]
  }
  function upload(x:number,y:number,w:number,h:number){
    gl!.pixelStorei(gl!.UNPACK_ROW_LENGTH,width)
    gl!.texSubImage2D(target,0,x,y,w,h,gl!.RGBA_INTEGER,gl!.UNSIGNED_BYTE,cells,(y*width+x)*4)
    gl!.activeTexture(gl!.TEXTURE7)
    gl!.texSubImage2D(target,0,x,y,w,h,gl!.RGBA_INTEGER,gl!.UNSIGNED_BYTE,worldData,(y*width+x)*4)
    gl!.activeTexture(gl!.TEXTURE0+17)
    gl!.texSubImage2D(target,0,x,y,w,h,gl!.RGBA,gl!.UNSIGNED_BYTE,gasField,(y*width+x)*4)
    gl!.activeTexture(gl!.TEXTURE11)
    gl!.texSubImage2D(target,0,x,y,w,h,gl!.RGBA,gl!.UNSIGNED_BYTE,liquidMask,(y*width+x)*4)
    gl!.activeTexture(gl!.TEXTURE0)
    gl!.pixelStorei(gl!.UNPACK_ROW_LENGTH,0)
  }
  function update(map:Terrain){
    if(previous===map) return
    if(previous?.buildings!==map.buildings){
      additions=planned(map.buildings??[])
      const next=foundationCells([...placementsInSave,...additions],width,height)
      for(let i=0;i<next.length;i++){
        if(next[i]===foundations[i])continue
        foundations[i]=next[i]
        write(map,i)
        mark(i)
      }
      rebuild()
    }
    for(let i=0;i<map.cells.length;i++){
      if(previous && cells[i*4]===map.cells[i] && previous.parameters===map.parameters) continue
      write(map,i)
      mark(i)
    }
    previous=map
  }
  function draw(x:number,y:number,w:number,h:number,px:number,grid:boolean,textured=true,fullMap=false,
    eyeX=x+w/2,eyeY=y+h/2,viewHeight=h,viewWidth=w,overview=false,skyAnchor:'screen'|'world'='screen') {
    if(!fullMap && textured && clock===playback)
      loader?.move(eyeX-viewWidth/2,eyeY-viewHeight/2,viewWidth,viewHeight,px)
    if(r>=l){
      t=Math.max(0,t-1);b=Math.min(height-1,b+7)
      l=Math.max(0,l-flowRadius);r=Math.min(width-1,r+flowRadius)
      t=Math.max(0,t-flowRadius)
      updateGasField(gasField,cells,lut,width,l,t,r,b)
      updateDepth(cells,lut,width,l,t,r,b)
      updateLiquidMask(liquidMask,cells,lut,width,l,t,r,b)
      upload(l,t,r-l+1,b-t+1)
      l=width;r=-1;t=height;b=-1
    }
    gl!.viewport(0,0,el.width,el.height)
    if(textured){
      gl!.bindFramebuffer(gl!.FRAMEBUFFER,scene)
      if(sceneWidth!==el.width || sceneHeight!==el.height){
        sceneWidth=el.width;sceneHeight=el.height
        gl!.activeTexture(gl!.TEXTURE12)
        gl!.texImage2D(target,0,gl!.RGBA8,sceneWidth,sceneHeight,0,gl!.RGBA,gl!.UNSIGNED_BYTE,null)
        gl!.framebufferTexture2D(gl!.FRAMEBUFFER,gl!.COLOR_ATTACHMENT0,target,color,0)
        gl!.bindRenderbuffer(gl!.RENDERBUFFER,depth)
        gl!.renderbufferStorage(gl!.RENDERBUFFER,gl!.DEPTH_COMPONENT16,sceneWidth,sceneHeight)
        gl!.framebufferRenderbuffer(gl!.FRAMEBUFFER,gl!.DEPTH_ATTACHMENT,gl!.RENDERBUFFER,depth)
        gl!.bindRenderbuffer(gl!.RENDERBUFFER,null)
        gl!.activeTexture(gl!.TEXTURE0)
      }
      // The full-screen pass replaces every depth sample with ground (0) or background (1).
      gl!.enable(gl!.DEPTH_TEST)
      gl!.depthFunc(gl!.ALWAYS)
    }
    for (const pass of [ground,buildings,water]) {
      gl!.useProgram(pass.p)
      gl!.uniform4f(pass.camera,x,y,w,h)
      gl!.uniform1f(pass.pixels,px)
      gl!.uniform1f(pass.seconds,clock.seconds)
      gl!.uniform3f(pass.gasTime,clock.gasTime,clock.flow0,clock.flow1)
      gl!.uniform1i(pass.grid,Number(grid && (!textured || pass===water)))
      gl!.uniform1i(pass.textured,Number(textured))
      if(pass===ground){
        if(fullMap)gl!.uniform4f(pass.skyView,width/2,height/2,width,height)
        // A scrolled canvas moves between GPU frames. Keep the same UV at a
        // given world position when the overscan buffer is recentered.
        else if(skyAnchor==='world')gl!.uniform4f(pass.skyView,viewWidth/2,viewHeight/2,viewWidth,viewHeight)
        else gl!.uniform4f(pass.skyView,eyeX,eyeY,viewWidth,viewHeight)
        gl!.uniform1f(pass.daylight,skyDaylight(source.cycleSeconds+clock.seconds))
        // Export tiles share one camera in upward-positive world coordinates.
        if(fullMap) gl!.uniform4f(pass.shineView,width/2,height/2,width,height)
        else gl!.uniform4f(pass.shineView,eyeX,height-eyeY,viewWidth,viewHeight)
        gl!.disable(gl!.BLEND)
        gl!.drawArrays(gl!.TRIANGLE_STRIP,0,4)
        if(!textured) break
      }else if(pass===buildings){
        // Tile coordinates use the top edge as their vertical origin.
        if(fullMap)gl!.uniform4f(pass.shineView,width/2,-height/2,width,height)
        else gl!.uniform4f(pass.shineView,eyeX,-eyeY,viewWidth,viewHeight)
        // Sprites at .5 share the terrain silhouette but retain their own blend order.
        gl!.depthFunc(gl!.LESS)
        gl!.depthMask(false)
        gl!.enable(gl!.BLEND)
        // Wide overview cameras can put the eye hundreds of cells away.
        // Fade to the same centred pose as PNG export before layers leave the mask.
        gl!.uniform3f(pass.vistaView,eyeX,eyeY,fullMap?0:Math.min(1,40/viewHeight)**2)
        if(!overview)restingVents?.draw()
        props.draw()
        gl!.depthMask(true)
        gl!.disable(gl!.DEPTH_TEST)
      }else{
        gl!.bindFramebuffer(gl!.FRAMEBUFFER,null)
        gl!.disable(gl!.BLEND)
        gl!.drawArrays(gl!.TRIANGLE_STRIP,0,4)
        gl!.useProgram(buildings.p)
        gl!.uniform1i(buildings.grid,Number(grid))
        gl!.enable(gl!.BLEND)
        foreground.draw()
        if(overview)frontVents?.draw()
        if(!fullMap && !overview){
          if(overlay!=='all'){
            // Composite above water and tile faces so buried utilities stay visible.
            gl!.uniform1i(objectsMode,0)
            gl!.uniform4f(focus,accent[0],accent[1],accent[2],overlay==='wall'?-2:-1)
            gl!.drawArrays(gl!.TRIANGLE_STRIP,0,4)
            gl!.uniform1i(objectsMode,1)
            gl!.uniform4f(focus,accent[0],accent[1],accent[2],1)
            highlight.draw()
            gl!.uniform4f(focus,0,0,0,0)
          }
          gl!.uniform1i(tint,1)
          ghosts.draw()
          gl!.uniform1i(tint,0)
        }
      }
    }
  }
  return {el,pod,draw,update,preview,hasArtwork,itemBounds,setAnimated,setOverlay,paint(map:Terrain,i:number){
    write(map,i,true)
    mark(i)
  },destroy(){for(const dispose of cleanup) dispose()}}
}
export type Scene=ReturnType<typeof createScene>
