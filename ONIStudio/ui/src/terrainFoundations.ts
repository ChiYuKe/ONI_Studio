import type {Placement} from './scenery'

export const tiles:Record<string,string>={tile:'solid',tilepoi:'poi',meshtile:'mesh',glasstile:'glass',carpettile:'carpet',
  metaltile:'metal',bunkertile:'bunker',insulationtile:'insulated',insulatedtile:'insulated',mouldingtile:'moulding',
  plastictile:'plastic',woodtile:'wood',rubbertile:'rubber',snowtile:'snow',gaspermeablemembrane:'gasmembrane',
  rocketwalltile:'rocket_wall_int',rocketenvelopewindowtile:'glass'}

// The gas-permeable membrane shares the mesh tile's decorative top connector.
export const meshDecorationTiles=new Set(['meshtile','gaspermeablemembrane'])

const footprints:Record<string,[number,number]>={
  // Only the middle column of the 3x4 manipulator is solid (MakeBaseSolid).
  gravitascreaturemanipulator:[1,4],
  poibunkerexteriordoor:[1,2],poifacilitydoor:[2,3],poidlc2showroomdoor:[2,3],
  manualpressuredoor:[1,2],pressuredoor:[1,2],insulateddoor:[1,2],poidoorinternal:[1,2],bunkerdoor:[4,1],
  farmtile:[1,1],widefarmtile:[3,1],storagetile:[1,1],hydroponicfarm:[1,1],floorswitch:[1,1],
  rocketinteriorgasinputport:[1,1],rocketinteriorgasoutputport:[1,1],
  rocketinteriorliquidinputport:[1,1],rocketinteriorliquidoutputport:[1,1]
}

// Equivalent to Grid.RenderedByWorld=false. Keep the SIM material for water and the colour view.
export function foundationCells(objects:Placement[],width:number,height:number){
  const mask=new Uint8Array(width*height)
  for(const object of objects){
    const size=tiles[object.tag]?[1,1]:footprints[object.tag]
    if(size)visitFootprint(object,size[0],size[1],width,height,i=>{mask[i]=1})
  }
  return mask
}

export type FoundationBuilding={tag:string,i:number,orientation?:number}

/** Editor-added buildings use a cell pivot; masks and the renderer both need save-space placements. */
export function plannedPlacements(buildings:readonly FoundationBuilding[],width:number):Placement[] {
  return buildings.map(({tag,i,orientation=0})=>({tag:tag.toLowerCase(),x:i%width+.5,row:Math.floor(i/width)+.99,orientation}))
}

/** Tile-like cells already in the save plus bricks added in the editor. */
export function tileFoundationCells(objects:readonly Placement[],buildings:readonly FoundationBuilding[],width:number,height:number){
  return foundationCells([...objects,...plannedPlacements(buildings,width)],width,height)
}

// Bounds relative to the centre of the pivot cell, in screen coordinates.
export function orientedRect(x:number,y:number,w:number,h:number,orientation=0){
  switch(orientation){
    case 1:return [-y-h,x,h,w]
    case 2:return [-x-w,-y-h,w,h]
    case 3:return [y,-x-w,h,w]
    case 5:return [-x-w,y,w,h]
    case 6:return [x,-y-h,w,h]
    default:return [x,y,w,h]
  }
}

export function visitFootprint({x,row,orientation}:Placement,w:number,h:number,width:number,height:number,visit:(i:number)=>void){
  const baseX=Math.floor(x),baseY=Math.floor(row)
  // Saved position is the bottom pivot cell. Even widths extend one cell farther right.
  for(let i=0;i<w;i++)for(let j=0;j<h;j++){
    const dx=i-Math.floor((w-1)/2),dy=-j
    let col=baseX+dx,y=baseY+dy
    if(orientation===1){col=baseX-dy;y=baseY+dx}
    if(orientation===2){col=baseX-dx;y=baseY-dy}
    if(orientation===3){col=baseX+dy;y=baseY-dx}
    if(orientation===5)col=baseX-dx
    if(orientation===6)y=baseY-dy
    if(col>=0 && col<width && y>=0 && y<height)visit(y*width+col)
  }
}
