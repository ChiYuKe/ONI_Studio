// Utility networks draw one whole-cell animation per connection mask. The game
// names that animation after the connected sides, in the fixed order L, R, U, D
// (UtilityConnections: Left = 1, Right = 2, Up = 4, Down = 8, "None" when alone).
export const networkPoses=['', 'L', 'R', 'LR', 'U', 'LU', 'RU', 'LRU', 'D', 'LD', 'RD', 'LRD', 'UD', 'LUD', 'RUD', 'LRUD']
  .map(sides=>sides||'None')

export function connectionMask(x:number,y:number,width:number,has:(cell:number)=>boolean){
  if(x<0 || x>=width) return 0
  const same=(dx:number,dy:number)=>Number(has((y+dy)*width+x+dx))
  return same(-1,0)+2*same(1,0)+4*same(0,-1)+8*same(0,1)
}
