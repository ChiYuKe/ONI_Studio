// TimeOfDay.UpdateSunlightIntensity: daylight occupies 7/8 of a 600 s cycle.
export function skyDaylight(seconds:number){
  const t=seconds%600
  return t<525?Math.sin(Math.PI*t/525):0
}

// Keep the old 16 × 336 pixel edge budget. Share rows across clips and
// trade resolution for capacity only when the requested frames need it.
export function idleLayout(frames:number,maxTextureSize:number){
  const grid=Math.ceil(Math.sqrt(frames))
  const tile=Math.min(336,Math.floor(Math.min(5376,maxTextureSize)/grid/8)*8)
  if(!grid || tile<16)throw Error('待机动画图集尺寸无效')
  return {grid,tile,edge:grid*tile}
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
