import type { GeyserChanges } from './geyserEdit'
import { resetPainted, type Terrain } from './terrain.ts'

export type MapSnapshot = {
  map:Terrain
  cycle?:number
  entities:Map<number,string>
  geysers:GeyserChanges
}
type History = {steps:MapSnapshot[]; index:number}
type Change = Partial<MapSnapshot> | 'undo' | 'redo'
const undoLimit = 20

export function mapHistory(state:History,change:Change):History {
  const {steps,index} = state
  if (change==='undo') return index ? {steps,index:index-1} : state
  if (change==='redo') return index+1<steps.length ? {steps,index:index+1} : state
  const current = steps[index]
  if (Object.entries(change).every(([key,value])=>current[key as keyof MapSnapshot]===value)) return state
  // Unchanged fields share references, including the terrain grid.
  const next = {...current,...change}
  if (change.map) next.map = resetPainted(current.map,change.map)
  const previous = steps.slice(Math.max(0,index+1-undoLimit),index+1)
  return {steps:[...previous,next],index:previous.length}
}
