// PropertyTextures.UpdatePressure and Grid.PressureIndexer. The world prefab
// sets 0..200 kPa and a visibility floor for a positive trace of gas.
export function pressureByte(mass:number){
  return mass>0?Math.floor(255*Math.min(1,Math.max(.15,mass*101.3/200))):0
}

// Klei/Flow receives velocity from the live simulation. A save only supplies
// masses. Smooth the estimated gradient along a layer, never across rock.
export const flowRadius=2
export function updateGasField(out:Uint8Array,cells:Uint8Array,lut:Uint8Array,width:number,
  left:number,top:number,right:number,bottom:number){
  const stride=width*4
  const phase=(i:number)=>i<0 || i>=cells.length?0:lut[cells[i]*4+3]
  const mass=(i:number,center:number)=>phase(i)===1?cells[i+2]:center
  const encode=(delta:number)=>128+Math.round(127*Math.tanh(delta/84))
  function gradient(i:number,x:number,vertical:boolean){
    const step=vertical?stride:4
    const along=vertical?4:stride
    function difference(j:number){
      const m=cells[j+2]
      const lo=vertical || x>0?mass(j-step,m):m
      const hi=vertical || x+1<width?mass(j+step,m):m
      return vertical?hi-lo:lo-hi
    }
    let weight=flowRadius+1,sum=difference(i)*weight
    for(let direction=-1;direction<=1;direction+=2){
      for(let n=1;n<=flowRadius;n++){
        const col=x+n*direction,j=i+n*direction*along
        if((vertical && (col<0 || col>=width)) || phase(j)!==1)break
        const w=flowRadius+1-n
        weight+=w
        sum+=difference(j)*w
      }
    }
    return encode(sum/weight)
  }
  for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
    const i=(y*width+x)*4
    const gas=phase(i)===1
    const above=phase(i)===2 && phase(i-stride)===1
    // A surface liquid inherits pressure from the gas directly above it.
    out[i]=gas?out[i]:above?out[i-stride]:0
    out[i+1]=lut[5*1024+cells[i]*4+2]
    out[i+2]=gas?gradient(i,x,false):128
    out[i+3]=gas?gradient(i,x,true):128
  }
}
