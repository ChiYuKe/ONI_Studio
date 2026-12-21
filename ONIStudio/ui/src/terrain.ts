export type ParametersByCell = {temperature?:Float32Array, mass?:Float32Array}

// NaN means the saved value (or the painted material default) is retained.
export function changeParameters(map:Terrain, indices:number[], patch:{temperature?:number,mass?:number}) {
  const parameters = {...map.parameters}
  for (const field of ['mass','temperature'] as const) {
    const value = patch[field]
    if (value===undefined) continue
    if (!Number.isFinite(Math.fround(value)) || value<0) throw Error('参数超出范围')
    const values = parameters[field]?.slice() ?? new Float32Array(map.cells.length).fill(NaN)
    for (const i of indices) values[i] = value
    parameters[field] = values
  }
  return {...map,parameters}
}

export function resetPainted(previous:Terrain,next:Terrain) {
  if (!previous.parameters || next.cells===previous.cells) return next
  const parameters = {...previous.parameters}
  for (const field of ['mass','temperature'] as const) {
    const values = parameters[field]?.slice()
    if (!values) continue
    next.cells.forEach((id,i)=>{ if (id!==previous.cells[i]) values[i]=NaN })
    parameters[field] = values
  }
  return {...next,parameters}
}
export type Terrain = {version:1, width:number, height:number, cells:number[], parameters?:ParametersByCell, buildings?:{tag:string,i:number,element?:number,orientation?:number}[]}

// Mark cells as they enter the queue so even large open regions are visited once.
export function fill(map:Terrain, start:number, value:number, blocked?:Uint8Array|null) {
  const {width,cells} = map
  const old = cells[start]
  if (old === value) return
  if (blocked?.[start]) return
  const queue = [start]
  cells[start] = value
  function visit(i:number) {
    if (cells[i] !== old || blocked?.[i]) return
    cells[i] = value
    queue.push(i)
  }
  for (const i of queue) {
    if (i % width) visit(i-1)
    if (i % width !== width-1) visit(i+1)
    visit(i-width)
    visit(i+width)
  }
}

export function stroke(map:Terrain, from:number, to:number, value:number, paint?:(i:number) => void) {
  visitLine(map.width,from,to,cell=>{
    map.cells[cell]=value
    paint?.(cell)
  })
}

function visitLine(width:number,from:number,to:number,visit:(cell:number)=>void){
  const x = from % width, y = Math.floor(from/width)
  const dx = to % width-x, dy = Math.floor(to/width)-y
  const steps = Math.max(1, Math.abs(dx), Math.abs(dy))
  for (let i=0;i<=steps;i++) {
    const cell = Math.round(y+dy*i/steps)*width+Math.round(x+dx*i/steps)
    visit(cell)
  }
}


// Repeated samples, backtracking and wide buildings must not stamp the same cells twice.
export function buildPath(width:number,points:readonly number[],end:number,w:number,h:number,straight:boolean){
  if(end<0)return []
  if(!points.length)return [end]
  const start=points[0]
  if(straight){
    const dx=end%width-start%width,dy=Math.floor(end/width)-Math.floor(start/width)
    const horizontal=Math.abs(dx)>Math.abs(dy)
    const distance=horizontal?dx:dy,step=horizontal?w:h
    return Array.from({length:1+Math.floor(Math.abs(distance)/step)},(_,n)=>
      start+n*step*Math.sign(distance)*(horizontal?1:width))
  }
  const used=new Set<number>(),result:number[]=[]
  function stamp(cell:number){
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(used.has(cell+x-y*width))return
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)used.add(cell+x-y*width)
    result.push(cell)
  }
  for(let i=0;i<points.length;i++)visitLine(width,points[i],points[i+1]??end,stamp)
  return result
}
