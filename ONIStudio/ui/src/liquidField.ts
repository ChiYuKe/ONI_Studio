// The SIM texture stores surface height in B, and depth below the free surface
// at each cell centre in A. Zero in A means no contributing liquid column.
export function liquidHeight(mass:number){
  return Math.floor(255*Math.pow(Math.min(1,Math.max(0,mass/1000)),.45))
}

// R/G are solid/liquid occupancy (gas is the remainder). B marks only liquid
// exposed from above. A is coverage, independent of the material amount in SIM.
export function updateLiquidMask(mask:Uint8Array,cells:Uint8Array,palette:Uint8Array,width:number,
  left:number,top:number,right:number,bottom:number){
  for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
    const i=(y*width+x)*4,phase=palette[cells[i]*4+3]
    mask[i]=phase===3?255:0
    mask[i+1]=phase===2?255:0
    const covered=y>0 && palette[cells[i-4*width]*4+3]>=2
    mask[i+2]=phase===2 && !covered?255:0
    mask[i+3]=phase===2?(covered?255:cells[i+2]):0
  }
}

export function updateDepth(cells:Uint8Array, palette:Uint8Array, width:number,
  left:number, top:number, right:number, bottom:number){
  const stride=width*4
  const phase=(p:number)=>palette[cells[p]*4+3]
  for(let x=left;x<=right;x++){
    for(let y=top;y<=bottom;y++){
      const p=y*stride+x*4
      let q=p
      // Carry the surface into the air above it for continuous interpolation.
      if(phase(q)!==2)q+=stride
      if(q>=cells.length || phase(q)!==2){cells[p+3]=0;continue}
      let depth=(p-q)/stride-.5
      while(q>=stride && phase(q-stride)===2 && depth<6){
        depth++
        q-=stride
      }
      depth+=q>=stride && phase(q-stride)===3?1:cells[q+2]/255
      cells[p+3]=Math.min(255,Math.round(49+32*depth))
    }
  }
}
