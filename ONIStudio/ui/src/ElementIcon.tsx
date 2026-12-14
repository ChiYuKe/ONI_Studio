import iconFiles from './oniIcons.json'

// ONI Save Lab's native object icons, keyed by the full signed SimHash.
const icons:Record<number,string> = iconFiles

export function ElementIcon({id,color}:{id:number,color:string}) {
  const file = icons[id]
  if (!file) return <i className="element-fallback" aria-hidden style={{backgroundColor:color}}/>
  const url = './element-icons/'+file+'.webp'
  // Shared liquid bottles and gas canisters have a neutral fill.
  if (file===icons[1836671383] || file===icons[-1528777920]) {
    const image = 'url('+url+')'
    return <i className="element-icon" aria-hidden style={{backgroundImage:image,maskImage:image,backgroundColor:color}}/>
  }
  return <img className="element-icon" src={url} alt="" draggable={false}/>
}
