import assert from 'node:assert/strict'
import {makeTerrainSave} from '../saveFixture.mjs'
import {withStudioPage} from './studio.mjs'

function panTemplate(width,height) {
  const cells=[]
  for (let y=0;y<height;y++) for (let x=0;x<width;x++)
    cells.push(`- element: SandStone\n  location_x: ${x}\n  location_y: ${y}`)
  return ['info:','  size:',`    X: ${width}`,`    Y: ${height}`,'  min:','    X: 0','    Y: 0','cells:',...cells].join('\n')+'\n'
}

const read = view => view.evaluate(el=>({
  left:el.scrollLeft, top:el.scrollTop,
  maxLeft:el.scrollWidth-el.clientWidth, maxTop:el.scrollHeight-el.clientHeight,
}))

async function center(view) {
  await view.evaluate(el=>{
    el.scrollLeft=Math.round((el.scrollWidth-el.clientWidth)/2)
    el.scrollTop=Math.round((el.scrollHeight-el.clientHeight)/2)
  })
  return read(view)
}

async function holdPan(page,view,key,ms,shift=false) {
  const before=await read(view)
  if (shift) await page.keyboard.down('Shift')
  await page.keyboard.down(key)
  await page.waitForTimeout(ms)
  await page.keyboard.up(key)
  if (shift) await page.keyboard.up('Shift')
  const after=await read(view)
  return {before,after,dx:after.left-before.left,dy:after.top-before.top}
}

async function panBy(page,view,key,ms,shift,dx,dy) {
  const move=await holdPan(page,view,key,ms,shift)
  assert.ok(Math.abs(dx ? move.dx*dx : move.dy*dy)>35,`${key}: expected movement ${JSON.stringify(move)}`)
  assert.equal(dx ? move.dy : move.dx,0,`${key}: moved on the other axis`)
  assert.ok(Math.abs(dx ? move.dx : move.dy)<520,`${key}: unexpected jump ${JSON.stringify(move)}`)
}

async function settle(page,view) {
  let previous=await read(view)
  let quietSince=Date.now()
  const deadline=Date.now()+6000
  while (Date.now()<deadline) {
    await page.waitForTimeout(60)
    const next=await read(view)
    // A busy renderer can stall rAF for a frame; only a long quiet stretch is settled.
    if (Math.abs(next.left-previous.left)>.5 || Math.abs(next.top-previous.top)>.5) quietSince=Date.now()
    previous=next
    if (Date.now()-quietSince>700) return next
  }
  throw Error('viewport did not settle')
}

async function fling(page,view,{steps,pause,x=0,y=0},button='right') {
  const box=await view.boundingBox()
  const startX=box.x+box.width/2, startY=box.y+box.height/2
  await center(view)
  await page.mouse.move(startX,startY)
  await page.mouse.down({button})
  for (let i=1;i<=steps;i++) {
    await page.mouse.move(startX+x*i/steps,startY+y*i/steps)
    await page.waitForTimeout(pause)
  }
  await page.mouse.up({button})
  const released=await read(view)
  return {released,landed:await settle(page,view)}
}

async function flingAfterPause(page,view) {
  const box=await view.boundingBox()
  const startX=box.x+box.width/2, startY=box.y+box.height/2
  await center(view)
  await page.mouse.move(startX,startY)
  await page.mouse.down({button:'right'})
  for (let i=1;i<=8;i++) {
    await page.mouse.move(startX+i*15,startY)
    await page.waitForTimeout(10)
  }
  // Hold still before letting go: there is no throw velocity to carry forward.
  await page.waitForTimeout(200)
  const before=await read(view)
  await page.mouse.up({button:'right'})
  return {before,landed:await settle(page,view)}
}

await withStudioPage(async page=>{
  await page.setViewportSize({width:1440,height:1100})
  await page.addInitScript(()=>{
    window.chrome={webview:Object.assign(new EventTarget(),{postMessage(){}})}
  })
  await page.goto('https://studio.test/index.html')
  await page.locator('#sidebar').getByRole('button',{name:'地图编辑'}).click()
  await page.locator('input[accept*=".sav"]').setInputFiles({
    name:'Pan.sav',mimeType:'application/octet-stream',buffer:makeTerrainSave(220,120),
  })
  const openTerrain=page.getByRole('button',{name:'编辑地形'})
  await openTerrain.waitFor()
  const waiting=page.waitForEvent('popup')
  await openTerrain.click()
  const popup=await waiting
  const view=popup.locator('.terrain-view')
  await view.waitFor()

  // Wait for the ResizeObserver fit, then zoom until the map overflows both axes.
  await popup.waitForFunction(()=>{
    const box=document.querySelector('.terrain-view'), world=document.querySelector('.terrain-world')
    if (!box||!world) return false
    const fit=Math.max(1,Math.floor(Math.min((box.clientWidth-24)/220,(box.clientHeight-24)/120)))
    return Math.round(parseFloat(world.style.width)/220)>=fit && fit>1
  })
  const zoomIn=popup.getByRole('button',{name:'放大',exact:true})
  for (let i=0;i<8;i++) await zoomIn.click()
  await popup.waitForFunction(()=>{
    const box=document.querySelector('.terrain-view'), world=document.querySelector('.terrain-world')
    if (!box||!world) return false
    return box.scrollWidth>box.clientWidth+120 && box.scrollHeight>box.clientHeight+120
      && box.scrollLeft>0 && box.scrollLeft<box.scrollWidth-box.clientWidth
      && box.scrollTop>0 && box.scrollTop<box.scrollHeight-box.clientHeight
  })

  // Holding a key scrolls every frame instead of waiting for the OS key repeat.
  await center(view)
  const still=await read(view)
  await popup.keyboard.down('ArrowRight')
  await popup.waitForTimeout(120)
  const early=await read(view)
  await popup.waitForTimeout(180)
  const held=await read(view)
  await popup.keyboard.up('ArrowRight')
  await popup.waitForTimeout(80)
  const released=await read(view)
  await popup.waitForTimeout(160)
  const stopped=await read(view)
  assert.ok(early.left-still.left>20,`continuous pan starts within a few frames: ${JSON.stringify({still,early})}`)
  assert.ok(held.left-early.left>30,`held key keeps panning between frames: ${JSON.stringify({early,held})}`)
  assert.ok(held.left-still.left<480,`pan speed stays bounded: ${held.left-still.left}`)
  assert.ok(released.left-held.left<50,`key pan stops within a frame of release: ${released.left-held.left}`)
  assert.equal(stopped.left,released.left,'key pan stays still after the key is released')
  assert.equal(stopped.top,still.top)

  // Both letter and arrow keys scroll in every direction; Shift is faster.
  await center(view)
  for (const [key,x,y] of [['ArrowRight',1,0],['KeyD',1,0],['ArrowLeft',-1,0],['a',-1,0],
    ['ArrowDown',0,1],['s',0,1],['ArrowUp',0,-1],['w',0,-1]]) {
    await panBy(popup,view,key,140,false,x,y)
  }
  await center(view)
  const normal=await holdPan(popup,view,'d',250)
  await center(view)
  const fast=await holdPan(popup,view,'d',250,true)
  assert.ok(fast.dx>normal.dx*1.6,`Shift scrolls faster: ${normal.dx} vs ${fast.dx}`)
  await center(view)
  const upFast=await holdPan(popup,view,'ArrowUp',220,true)
  assert.ok(upFast.dy<-60,`Shift + arrow pans vertically: ${upFast.dy}`)

  // Right-button drag keeps coasting after release, and a bigger throw glides further.
  const fastFling=await fling(popup,view,{steps:8,pause:12,x:200})
  const fastGlide=fastFling.released.left-fastFling.landed.left
  assert.ok(fastGlide>30,`right-drag keeps gliding after release: ${JSON.stringify(fastFling)}`)
  assert.equal(fastFling.landed.top,fastFling.released.top,'a horizontal fling does not drift vertically')
  // Same number of steps and pacing, but much less travel: a weaker throw.
  const slowFling=await fling(popup,view,{steps:8,pause:10,x:40})
  const slowGlide=slowFling.released.left-slowFling.landed.left
  assert.ok(slowGlide>=0,`a weak throw never reverses: ${JSON.stringify(slowFling)}`)
  assert.ok(fastGlide>slowGlide*1.5,`a harder throw glides further: fast ${fastGlide} vs slow ${slowGlide}`)
  const stoppedFling=await flingAfterPause(popup,view)
  assert.equal(stoppedFling.landed.left,stoppedFling.before.left,'a drag held still before release has no momentum')

  // Keyboard and new pointer input take control back from the coasting viewport.
  await center(view)
  await popup.mouse.move((await view.boundingBox()).x+300,(await view.boundingBox()).y+200)
  await popup.mouse.down({button:'right'})
  for (let i=1;i<=8;i++) {
    await popup.mouse.move((await view.boundingBox()).x+300+i*15,(await view.boundingBox()).y+200)
    await popup.waitForTimeout(12)
  }
  await popup.mouse.up({button:'right'})
  const beforeKey=await read(view)
  await popup.keyboard.down('ArrowRight')
  await popup.waitForTimeout(220)
  await popup.keyboard.up('ArrowRight')
  const afterKey=await read(view)
  assert.ok(afterKey.left-beforeKey.left>40,'keyboard input interrupts the glide')
  const settledAfterKey=await settle(popup,view)
  assert.ok(Math.abs(settledAfterKey.left-afterKey.left)<120,`keyboard input stops the glide: ${JSON.stringify({afterKey,settledAfterKey})}`)

  const parked=await read(view)
  await popup.keyboard.press('q')
  assert.deepEqual(await read(view),parked,'unrelated keys do not pan')

  // WASD belongs to the search box while the material palette is open.
  await popup.getByRole('button',{name:'地形材料'}).click()
  const search=popup.getByRole('searchbox',{name:'搜索地形材料'})
  await search.waitFor()
  await search.click()
  await popup.keyboard.type('wasd')
  assert.equal(await search.inputValue(),'wasd')
  await popup.keyboard.down('d')
  await popup.waitForTimeout(200)
  await popup.keyboard.up('d')
  assert.deepEqual(await read(view),parked,'typing in the material search does not pan')
  await popup.keyboard.press('Escape')
  await search.waitFor({state:'hidden'})

  // The help dialog owns the arrow keys while it is modal.
  await popup.getByRole('button',{name:'帮助'}).click()
  await popup.getByRole('button',{name:'地形编辑说明'}).click()
  const dialog=popup.getByRole('dialog',{name:'地形编辑说明'})
  await dialog.waitFor()
  for (const key of ['ArrowRight','w','s','a','d']) {
    await popup.keyboard.down(key)
    await popup.waitForTimeout(180)
    await popup.keyboard.up(key)
  }
  assert.deepEqual(await read(view),parked,'keys inside the dialog do not pan')
  await dialog.getByRole('button',{name:'知道了'}).click()
  await dialog.waitFor({state:'hidden'})
  assert.equal(await popup.evaluate(()=>Boolean(document.activeElement?.closest?.('dialog'))),false,'closing help releases focus trapped in the dialog')
  await center(view)
  await panBy(popup,view,'ArrowRight',180,false,1,0)

  await popup.close()
  await page.locator('input[accept*=".yaml"]').setInputFiles({
    name:'Pan.yaml',mimeType:'application/yaml',buffer:Buffer.from(panTemplate(200,120)),
  })
  const template=page.locator('.template')
  const templateView=template.locator('.terrain-view')
  await templateView.waitFor()
  await page.waitForFunction(()=>{
    const box=document.querySelector('.template .terrain-view'), world=document.querySelector('.template .terrain-world')
    if (!box||!world) return false
    const fit=Math.max(1,Math.floor(Math.min((box.clientWidth-24)/200,(box.clientHeight-24)/120)))
    return Math.round(parseFloat(world.style.width)/200)>=fit && fit>1
  })
  const templateZoom=template.getByRole('button',{name:'放大',exact:true})
  for (let i=0;i<8;i++) await templateZoom.click()
  await page.waitForFunction(()=>{
    const box=document.querySelector('.template .terrain-view'), world=document.querySelector('.template .terrain-world')
    if (!box||!world) return false
    return box.scrollWidth>box.clientWidth+120 && box.scrollHeight>box.clientHeight+120
  })
  // Button zoom keeps the template at the top-left; centre it to exercise every direction.
  await center(templateView)
  await panBy(page,templateView,'ArrowLeft',160,false,-1,0)
  await panBy(page,templateView,'KeyD',160,false,1,0)
  await panBy(page,templateView,'ArrowUp',160,false,0,-1)
  await panBy(page,templateView,'s',160,false,0,1)
  await panBy(page,templateView,'a',200,true,-1,0)
  const templateFling=await fling(page,templateView,{steps:8,pause:12,x:120},'middle')
  assert.ok(templateFling.released.left-templateFling.landed.left>30,
    `template middle-drag glides after release: ${JSON.stringify(templateFling)}`)

  console.log('Terrain editor and template map: smooth keyboard pan, Shift speed-up, drag fling inertia, and no pan while typing or in dialogs')
})
