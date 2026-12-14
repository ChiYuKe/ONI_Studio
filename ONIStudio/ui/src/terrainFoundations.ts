import type {Placement} from './scenery'

export const tiles:Record<string,string>={tile:'solid',tilepoi:'poi',meshtile:'mesh',glasstile:'glass',carpettile:'carpet',
  metaltile:'metal',bunkertile:'bunker',insulationtile:'insulated',insulatedtile:'insulated',mouldingtile:'moulding',
  plastictile:'plastic',woodtile:'wood',rubbertile:'rubber',snowtile:'snow'}

// SceneLayer.TileMain also includes buildings drawn from KAnim rather than the block atlas.
export const tileMain=new Set(['manualpressuredoor','pressuredoor','insulateddoor','bunkerdoor','poidoorinternal',
  'farmtile','widefarmtile','storagetile'])

const footprints:Record<string,[number,number]>={
  // Only the middle column of the 3x4 manipulator is solid (MakeBaseSolid).
  gravitascreaturemanipulator:[1,4],
  poibunkerexteriordoor:[1,2],poifacilitydoor:[2,3],poidlc2showroomdoor:[2,3],
  manualpressuredoor:[1,2],pressuredoor:[1,2],insulateddoor:[1,2],poidoorinternal:[1,2],bunkerdoor:[4,1],
  farmtile:[1,1],widefarmtile:[3,1],storagetile:[1,1]
}

// Equivalent to Grid.RenderedByWorld=false. Keep the SIM material for water and the colour view.
export function foundationCells(objects:Placement[],width:number,height:number){
  const mask=new Uint8Array(width*height)
  for(const {tag,x,row,orientation} of objects){
    const size=tiles[tag]?[1,1]:footprints[tag]
    if(!size)continue
    const [w,h]=size,baseX=Math.floor(x),baseY=Math.floor(row)
    // Saved position is the bottom pivot cell. Even widths extend one cell farther right.
    for(let i=0;i<w;i++)for(let j=0;j<h;j++){
      const dx=i-Math.floor((w-1)/2),dy=-j
      let col=baseX+dx,y=baseY+dy
      if(orientation===1){col=baseX-dy;y=baseY+dx}
      if(orientation===2){col=baseX-dx;y=baseY-dy}
      if(orientation===3){col=baseX+dy;y=baseY-dx}
      if(col>=0 && col<width && y>=0 && y<height)mask[y*width+col]=1
    }
  }
  return mask
}
