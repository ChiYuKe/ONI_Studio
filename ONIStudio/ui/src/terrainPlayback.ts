// TimeOfDay.UpdateSunlightIntensity: daylight occupies 7/8 of a 600 s cycle.
export function skyDaylight(seconds:number){
  const t=seconds%600
  return t<525?Math.sin(Math.PI*t/525):0
}

// Physical pixels per cell include device scale. Quantize zoom and pan
// independently so a small camera change can reuse the same textures.
export function idleWindow(x:number,y:number,w:number,h:number,px:number){
  const density=[8,12,16,24,32,48,56,64,80,96,128].find(n=>n>=px*1.3)??128
  return {left:Math.floor(x/8)*8-6,top:Math.floor(y/8)*8-6,
    right:Math.ceil((x+w)/8)*8+6,bottom:Math.ceil((y+h)/8)*8+6,density}
}

export type IdleWindow=ReturnType<typeof idleWindow>

// A rectangular frame avoids paying for a square around a long machine.
// Pack rows and columns separately so wide clips keep all available frames.
// Under pressure reduce temporal samples evenly, preserving the loop period.
export function idlePages(clips:{box:{width:number,height:number},frames:number}[],density:number,limit:number){
  const maxEdge=Math.min(2560,limit)
  const plans=clips.map(({box,frames})=>{
    const scale=Math.min(density*.005,(Math.min(640,maxEdge)-8)/Math.max(box.width,box.height))
    const padded=(extent:number)=>Math.max(16,Math.ceil((extent*scale+8)/8)*8)
    const w=padded(box.width),h=padded(box.height)
    const cols=Math.floor(maxEdge/w),rows=Math.floor(maxEdge/h)
    const count=Math.min(frames,cols*rows)
    // Prefer the most compact layout, breaking ties by its longest edge.
    let grid=1,best=Infinity
    for(let c=Math.ceil(count/rows);c<=Math.min(count,cols);c++){
      const r=Math.ceil(count/c),cost=c*r+Math.max(c*w,r*h)/(maxEdge+1)
      if(cost<best){best=cost;grid=c}
    }
    return {w,h,scale,grid,rows:Math.ceil(count/grid),count,bytes:w*h*5.25}
  })
  // RGBA8 with two mip levels. Avoid freezing a multi-frame clip if the
  // viewport becomes crowded; distribute samples across the full cycle.
  const budget=128*1024*1024
  let bytes=plans.reduce((n,p)=>n+p.grid*p.rows*p.bytes,0)
  while(bytes>budget){
    let largest
    for(const p of plans){
      if(p.count<=4)continue
      if(!largest || p.grid*p.rows*p.bytes>largest.grid*largest.rows*largest.bytes)largest=p
    }
    if(!largest)break
    if(largest.grid>largest.rows){
      bytes-=largest.rows*largest.bytes
      largest.grid--
    }else{
      bytes-=largest.grid*largest.bytes
      largest.rows--
    }
    largest.count=largest.grid*largest.rows
  }
  return plans
}

// Animated instances carry a page number in the first UV slot. The GPU
// samples from frame zero within that page. Static sprites between two clips
// can share a draw call with either, but must never be reordered.
export function idleRuns(data:Float32Array){
  const runs:{first:number,count:number,page:number}[]=[]
  let page=-1,first=0
  for(let i=0;i<data.length;i+=10){
    if(data[i+9]>=0)continue
    const next=data[i+4]
    data[i+4]=0
    if(page>=0 && page!==next){
      runs.push({first,count:i/10-first,page})
      first=i/10
    }
    page=next
  }
  if(data.length)runs.push({first,count:data.length/10-first,page})
  return runs
}

// Keep the last displayed sample while paused, even across camera and map changes.
export class TerrainClock {
  seconds=0
  gasTime=.1
  flow0=0
  flow1=0
  private last?:number

  suspend(){this.last=undefined}
  tick(now:number,speed:number){
    if(!speed){this.suspend();return}
    const dt=this.last===undefined?0:Math.max(0,now-this.last)/1000
    this.last=now
    this.seconds+=dt*speed
    // FlowOffsetRenderer advances more slowly than Unity's scaled time at high speed.
    const before=this.gasTime
    const rate=speed/4+.5
    this.gasTime+=dt*rate
    // FlowOffsetRenderer resets the two planes half a cycle apart. Integrate
    // scaled game seconds since each reset, including partial frames.
    const advance=(age:number,offset:number)=>{
      const reset=Math.floor((this.gasTime+offset)/4)*4-offset
      return reset>before?(this.gasTime-reset)*speed/rate:age+dt*speed
    }
    this.flow0=advance(this.flow0,0)
    this.flow1=advance(this.flow1,2)
  }
}

// LiquidShaderProperties.TextureScrollSpeed, indexed from SubstanceTexture.Magma.
export const scrollSpeeds=[.02,.02,.02,.02,.02,.02,.01,-.01,-.02,-.02,-.02]

// Water and Salt Water have usesCaustics enabled. Brine shares the salt
// crystal texture, but doesn't project the blue light pattern.
export function hasWaterCaustics(hash:number){
  return hash===1836671383 || hash===1911997537
}

// Low/high transition temperatures in kelvin from StreamingAssets/elements/liquid.
// Use SimHash rather than the translated display name, which can be ambiguous.
const thresholds:Record<string,[number,number]>={
  '-324547888':[250.65,375.9],'-2044124200':[247.65,379.9],'-878033482':[172.17,238.55],
  '-1412059381':[233,673],1832607973:[252.5,392.5],'-1526513293':[216.6,225],
  '-714505017':[265,721],'-1934139602':[0,4.22],'-751997156':[14,21],371787440:[90.55,111.65],
  '-1908044868':[54.36,90.19],1323821489:[317.3,553.6],'-645698215':[85,231],
  '-1108652427':[388.35,610.15],59201595:[256.65,353.15],1646675187:[256.65,353.15],
  '-1075911705':[1683,2630],1732126099:[234.3,629.9],'-1637472877':[933.45,2743.15],
  505665536:[3825,5100],2128494380:[1357,2834],'-1312713527':[1400,2630],
  '-1083496621':[1337,3129],502659099:[1808,3023],'-333255194':[1768,3200],
  '-1558864561':[600.65,2022.15],1499134368:[2750,5017],'-422045879':[1073,1738],
  1459013976:[1357,4100],'-509585641':[3695,6203],1937473860:[406,4405],1157157570:[223,812],
  '-232430636':[300,800],'-486269331':[216,812],1244532348:[293.15,398.15],'-746800379':[293.15,398.15],
  1911997537:[265.65,372.84],878488353:[190.65,433.15],'-123825053':[2,710],'-1683093854':[242.5,753],
  1836671383:[272.5,372.5],874674022:[252.5,353.15],'-87974045':[159.1,351.5],660593444:[14,21],
  '-20315850':[240,348.15],'-1121662089':[263.15,453.15],1318135165:[459,503.15],2079148957:[1728,3003],
  '-1214831670':[2719,4403],'-2108601198':[272.5,372.5],1618409177:[263.15,363.15],813320439:[692.88,1180]
}
export function liquidHeat(hash:number,kelvin:number){
  const range=thresholds[hash]
  if(!range || !Number.isFinite(kelvin))return 128
  const [lo,hi]=range
  return Math.round(255*Math.min(1,Math.max(0,(kelvin-lo)/(hi-lo))))
}
