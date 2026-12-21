function makeSave(stride, rows) {
  const int=n=>{const b=Buffer.alloc(4);b.writeInt32LE(n);return b}
  const text=s=>Buffer.concat([int(Buffer.byteLength(s)),Buffer.from(s)])
  const block=(...parts)=>{const b=Buffer.concat(parts);return Buffer.concat([int(b.length),b])}
  const header=Buffer.from(JSON.stringify({numberOfCycles:42,numberOfDuplicants:3,baseName:'Test'}))
  // One GameClock template, so the field offsets can be derived from the save directory.
  const names=['frame','time','timeSinceStartOfCycle','cycle','timePlayed']
  const codes=[6,10,10,6,10]
  const template=Buffer.concat([text('GameClock'),int(names.length),int(0),
    ...names.map((name,i)=>Buffer.concat([text(name),Buffer.from([codes[i]])]))])
  const clock=Buffer.concat([int(7),Buffer.alloc(4),Buffer.alloc(4),int(42),Buffer.alloc(4)])
  clock.writeFloatLE(262.5,8)
  const group=Buffer.concat([Buffer.alloc(12),int(1),text('SaveGame'),int(1),
    block(Buffer.alloc(41),int(1),text('GameClock'),block(clock))])
  const simLength=29+stride*rows*36
  const sim=Buffer.concat([int(5),Buffer.from('world'),Buffer.alloc(7),int(simLength),
    Buffer.from('SIMSAVE\0'),int(15),int(stride),int(rows),Buffer.alloc(simLength-20)])
  return {sim,finish:()=>Buffer.concat([int(0),int(header.length),int(0),int(0),header,int(1),template,sim,group])}
}

export function makeClockSave() {
  const save=makeSave(4,3)
  // Two interior cells of algae, in a one-cell simulation border.
  for (const cell of [5,6]) save.sim.writeInt32LE(-1870043872,20+29+cell*16)
  return save.finish()
}

// A valid save whose terrain grid has width × height interior cells, all filled
// with the same element, inside a one-cell simulation border.
export function makeTerrainSave(width,height,fill=-1870043872) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width<1 || height<1 || width>400 || height>400)
    throw Error('invalid terrain size')
  const stride=width+2, rows=height+2
  const save=makeSave(stride,rows)
  for (let row=1;row<=height;row++) for (let column=1;column<=width;column++)
    save.sim.writeInt32LE(fill,20+29+(row*stride+column)*16)
  return save.finish()
}
