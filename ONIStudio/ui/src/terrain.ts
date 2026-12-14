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
export type Terrain = {version:1, width:number, height:number, cells:number[], parameters?:ParametersByCell}

// Mark cells as they enter the queue so even large open regions are visited once.
export function fill(map:Terrain, start:number, value:number) {
  const {width,cells} = map
  const old = cells[start]
  if (old === value) return
  const queue = [start]
  cells[start] = value
  function visit(i:number) {
    if (cells[i] !== old) return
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
  const {width,cells} = map
  const x = from % width, y = Math.floor(from/width)
  const dx = to % width-x, dy = Math.floor(to/width)-y
  const steps = Math.max(1, Math.abs(dx), Math.abs(dy))
  for (let i=0;i<=steps;i++) {
    const cell = Math.round(y+dy*i/steps)*width+Math.round(x+dx*i/steps)
    cells[cell] = value
    paint?.(cell)
  }
}

