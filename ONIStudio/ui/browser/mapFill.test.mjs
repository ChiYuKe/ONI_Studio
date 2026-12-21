import assert from 'node:assert/strict'
import {makeTerrainSave} from '../saveFixture.mjs'
import {withStudioPage} from './studio.mjs'

const countOf = (page,label)=>page.evaluate(label=>{
  const row=[...document.querySelectorAll('.map-table tbody tr')]
    .find(row=>row.querySelector('td button')?.textContent?.trim()===label)
  return row ? Number(row.querySelectorAll('td')[2].textContent.replace(/,/g,'')) : 0
},label)

await withStudioPage(async page=>{
  await page.setViewportSize({width:1440,height:1100})
  await page.addInitScript(()=>{ window.chrome={webview:Object.assign(new EventTarget(),{postMessage(){}})} })
  await page.goto('https://studio.test/index.html')
  await page.locator('#sidebar').getByRole('button',{name:'地图编辑'}).click()
  await page.locator('input[accept*=".sav"]').setInputFiles({
    // Raw element id of Vacuum; the palette index 0 is resolved by openSave.
    name:'Fill.sav',mimeType:'application/octet-stream',buffer:makeTerrainSave(40,20,758759285),
  })
  const openTerrain=page.getByRole('button',{name:'编辑地形'})
  await openTerrain.waitFor()
  const waiting=page.waitForEvent('popup')
  await openTerrain.click()
  const popup=await waiting
  const view=popup.locator('.terrain-view')
  await view.waitFor()
  await popup.waitForFunction(()=>{
    const box=document.querySelector('.terrain-view'), world=document.querySelector('.terrain-world')
    if (!box||!world) return false
    const fit=Math.max(1,Math.floor(Math.min((box.clientWidth-24)/40,(box.clientHeight-24)/20)))
    return Math.round(parseFloat(world.style.width)/40)>=fit && fit>1
  })
  await popup.waitForFunction(()=>document.querySelector('.terrain-view canvas[aria-label="地形画布"]')?.dataset.render)
  const mode=popup.getByRole('group',{name:'显示模式'})
  const playback=popup.getByRole('group',{name:'动效预览'})
  const still=mode.getByRole('button',{name:'静帧'})
  assert.equal(await still.getAttribute('aria-pressed'),'true')
  assert.equal(await playback.count(),0)
  await mode.getByRole('button',{name:'动画'}).click()
  await playback.getByRole('button',{name:'暂停动效'}).click()
  assert.equal(await still.getAttribute('aria-pressed'),'false')
  await playback.getByRole('button',{name:'2×'}).click()
  assert.ok(await playback.getByRole('button',{name:'暂停动效'}).isVisible())
  await still.click()
  assert.equal(await playback.count(),0)
  assert.equal(await page.evaluate(()=>localStorage.getItem('studio.terrain.mode')),'still')
  const overlays=popup.getByRole('group',{name:'图层概览'})
  const tiles=overlays.getByRole('button',{name:'地砖'})
  await tiles.click()
  assert.equal(await popup.locator('.terrain-overlay-empty').innerText(),'当前地图没有地砖')
  await tiles.click()
  assert.equal(await overlays.getByRole('button',{name:'全部'}).getAttribute('aria-pressed'),'true')
  const world=await popup.locator('.terrain-world').boundingBox()
  assert.ok(world,'terrain map is laid out')
  const cell=(x,y)=>[world.x+(x+.5)*world.width/40,world.y+(y+.5)*world.height/20]

  // Build a rectangular brick enclosure through the editor's build tool.
  await popup.locator('.build-categories').getByRole('button',{name:'基地',exact:true}).click()
  await popup.locator('.plan-items').getByRole('button',{name:'砖块',exact:true}).click()
  for (const y of [4,11]) for (let x=8;x<=17;x++) {
    const [px,py]=cell(x,y)
    await popup.mouse.click(px,py)
  }
  for (let y=5;y<=10;y++) for (const x of [8,17]) {
    const [px,py]=cell(x,y)
    await popup.mouse.click(px,py)
  }

  // Fill the enclosed 8×6 interior with oxygen. The bricks must keep it inside.
  await tiles.click()
  assert.equal(await popup.locator('.terrain-overlay-empty').count(),0)
  await overlays.getByRole('button',{name:'全部'}).click()
  await popup.locator('.terrain-tools').getByRole('button',{name:'填充',exact:true}).click()
  await popup.getByRole('button',{name:'地形材料',exact:true}).click()
  const search=popup.getByRole('searchbox',{name:'搜索地形材料'})
  await search.fill('氧气')
  await popup.locator('.terrain-palette').getByRole('button',{name:'氧气',exact:true}).click()

  // The fill preview already stops at the bricks: it highlights only the 48 interior cells.
  const [fillX,fillY]=cell(12,8)
  await popup.mouse.move(fillX,fillY)
  await popup.waitForFunction(()=>{
    const canvas=document.querySelector('.terrain-world canvas[aria-hidden="true"]')
    if (!canvas) return false
    const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data
    let highlighted=0
    for (let i=3;i<data.length;i+=4) if (data[i]) highlighted++
    return highlighted===48
  })

  // A brick cell cannot be used as the fill start.
  const [wallX,wallY]=cell(12,4)
  await popup.mouse.click(wallX,wallY)
  await popup.locator('.terrain-status-message').filter({hasText:'砖块或建筑地基占据该格'}).waitFor()
  assert.equal(await countOf(page,'氧气'),0,'clicking a brick does not fill anything')

  await popup.mouse.click(fillX,fillY)
  await page.waitForFunction(()=>{
    const row=[...document.querySelectorAll('.map-table tbody tr')]
      .find(row=>row.querySelector('td button')?.textContent?.trim()==='氧气')
    return row?.querySelectorAll('td')[2].textContent.replace(/,/g,'')==='48'
  }).catch(async error=>{
    const rows=await page.locator('.map-table tbody tr').allTextContents()
    throw new Error('oxygen did not stop at the brick wall; rows: '+JSON.stringify(rows),{cause:error})
  })
  assert.equal(await countOf(page,'氧气'),48,'only the enclosed interior is filled')
  assert.equal(await countOf(page,'真空'),752,'the brick ring and the outside stay vacuum')

  // Selection is read-only and includes buildings added in this session.
  await popup.keyboard.press('Escape')
  await popup.mouse.click(wallX,wallY)
  const details=popup.getByRole('complementary',{name:'对象详情'})
  await details.waitFor({timeout:3000})
  assert.equal(await details.locator('strong').innerText(),'砖块')
  await popup.mouse.move(fillX,fillY)
  assert.equal(await popup.locator('.object-selection').count(),1)
  await popup.mouse.click(fillX,fillY)
  await details.waitFor({state:'hidden',timeout:3000})
  assert.equal(await countOf(page,'氧气'),48)
  console.log('Fill stops at editor-built brick walls, refuses blocked starts, and leaves the outside vacuum')
})
