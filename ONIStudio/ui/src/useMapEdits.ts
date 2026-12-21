import { useReducer } from 'react'
import { mapHistory, type MapSnapshot } from './mapHistory'
import type { Terrain } from './terrain'

export function useMapEdits(initial:Terrain, initialCycle:number|null) {
  const [{steps,index},dispatch] = useReducer(mapHistory,null,()=>({
    steps:[{map:initial,cycle:initialCycle ?? undefined,entities:new Map(),geysers:new Map(),climate:new Map()}],
    index:0
  }))
  function editCycle(value:string) {
    const parsed = Number(value)
    dispatch({cycle:value.trim()==='' || !Number.isFinite(parsed) ? undefined :
      Math.max(0,Math.min(0x7fffffff,Math.trunc(parsed)))})
  }
  return {
    snapshot:steps[index], editCycle,
    commit:(map:Terrain)=>dispatch({map}),
    setEntities:(entities:MapSnapshot['entities'])=>dispatch({entities}),
    setGeysers:(geysers:MapSnapshot['geysers'])=>dispatch({geysers}),
    setClimate:(climate:MapSnapshot['climate'])=>dispatch({climate}),
    undo:index>0 ? ()=>dispatch('undo') : undefined,
    redo:index+1<steps.length ? ()=>dispatch('redo') : undefined
  }
}
