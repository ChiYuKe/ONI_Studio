import catalog from './terrainLoops.json' with {type:'json'}
import definitions from './terrainObjects.json' with {type:'json'}
import type {Bank} from './animation'
import type {Placement} from './scenery'

const loops=new Map(Object.entries(catalog))
const even=new Set(Object.entries(definitions).filter(([,row])=>Number(row[1])%2===0).map(([tag])=>tag))
for(const tag of ['batterysmart','batterymedium','modularlaunchpadportsolid','modularlaunchpadportsolidunloader'])even.add(tag)

export function loopOffset(tag:string){return even.has(tag)?.5:0}
export function hasLoop(tag:string){return loops.has(tag)}

// Operational records cycle totals, not a live simulation. Use the last
// transition when known and the recorded uptime when the timestamps tie.
export function activeDuringCycle(fields:Map<string,unknown>){
  const start=Number(fields.get('activeStartTime')),stop=Number(fields.get('inactiveStartTime'))
  if(Number.isFinite(start) && Number.isFinite(stop) && start!==stop)return start>stop
  return Number(fields.get('activeTime'))>0
}

export function loopKey(o:Placement){
  let tag=o.bakedKey??o.tag
  if(tag==='hijackedheadquarters'){
    if(o.motion?.states.some(state=>state.includes('readyToPrint')))tag+=':ready'
    else if(!o.motion?.states.some(state=>state.includes('interceptLoop')))return
  }
  const key=loops.get(tag)
  if(!key || o.disabled)return
  if(/\/(working|charging|loading|unloading|on)_loop(_one_p)?$/.test(key) && !o.operating)return
  if(o.motion?.states.some(state=>/wilt|dead|dormant|inoperational|broken|entombed/i.test(state)))return
  if(key.endsWith('/idle_full') && o.motion?.states.includes('root.alive.idle'))return
  return o.face?.length?key+'#'+o.face.join(','):key
}

type Sprite=Bank['frames'][number][number]
type Packed={slots:Record<number,string>,swaps:Record<string,number>,boxes:Pick<Sprite,'source'|'rect'>[],banks:Record<string,{fps:number,frames:number[][][]}>}

// Decode only variants requested by the current view.
export async function loadLoopCatalog(){
  const response=await fetch('./terrain/loops.bin')
  if(!response.ok || !response.body)throw Error('动画数据不可用')
  const stream=response.body.pipeThrough(new DecompressionStream('gzip'))
  const {banks,boxes,slots,swaps}:Packed=await new Response(stream).json()
  return (key:string)=>{
    const [bankName,face]=key.split('#')
    const accessories=new Map(face?.split(',').map(name=>[name.split('_')[0],swaps[name]]))
    const {fps,frames}=banks[bankName]
    const bank:Bank={name:key,fps,frames:frames.map(frame=>frame.map(([part,alpha,a,b,c,d,x,y]):Sprite=>({
      ...boxes[accessories.get(slots[part])??part],layer:'',alpha,transform:[a,b,c,d,x,y]
    })))}
    return bank
  }
}
