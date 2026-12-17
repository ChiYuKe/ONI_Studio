export function makeClockSave() {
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
  const simLength=29+4*3*36
  const sim=Buffer.concat([int(5),Buffer.from('world'),Buffer.alloc(7),int(simLength),
    Buffer.from('SIMSAVE\0'),int(15),int(4),int(3),Buffer.alloc(simLength-20)])
  // Two interior cells of algae, in a one-cell simulation border.
  for (const cell of [5,6]) sim.writeInt32LE(-1870043872,20+29+cell*16)
  return Buffer.concat([int(0),int(header.length),int(0),int(0),header,int(1),template,sim,group])
}
