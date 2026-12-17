// Headless WebView adapter test. Run after npm run build; pass playwright-core's module path if not installed locally.
import assert from 'node:assert/strict'
import {waitForDraft,withStudioPage} from './browser/studio.mjs'

await withStudioPage(async page=>{
  await page.addInitScript(()=>{
    const bridge = new EventTarget()
    window.chrome.webview = bridge
    window.replies = []
    bridge.postMessage = message => {
      if (message.Action === 'liveReply') replies.push(JSON.parse(JSON.stringify(message)))
      if (message.Action === 'liveAttach') send({liveAttached:true})
      if (message.Action === 'prepareRecovery') queueMicrotask(()=>send({recoveryWorkspace:'new-copy'}))
      if (message.Action === 'saveScml') {
        window.savedWorkspace = message.workspaceId
        queueMicrotask(()=>send({scmlSaved:true}))
      }
    }
    window.send = data => bridge.dispatchEvent(new MessageEvent('message',{data}))
  })
  await page.goto('https://studio.test/index.html?advanced')
  await page.getByText('允许 MCP 实时编辑',{exact:true}).first().click()
  await page.getByText(/MCP 已连接/).first().waitFor()
  const draft = {name:'demo',workspaceId:'demo1',animation:'idle',fps:24,frames:48,layers:[],palette:[],additional:[]}
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const stage = page.locator('.stage')
  async function checkPreview() {
    assert.equal(await stage.getByText('没有可绘制的图层').count(),0,'Preview retained empty project bounds')
    await page.waitForFunction(()=>{
      const canvas = document.querySelector('.stage canvas[data-frame="1"]')
      return canvas?.width && canvas.height && canvas.getContext('2d').getImageData(
        Math.floor(canvas.width/2),Math.floor(canvas.height/2),1,1).data[3] > 0
    })
  }
  for (let i=0;i<5;i++) {
    if (i===1) draft.palette = [{name:'test',png,keys:[],hidden:false}]
    if (i===2) { draft.layers=draft.palette; draft.palette=[] }
    if (i===3) draft.layers[0].keys = [{frame:0,x:0,y:0,angle:0,scale:100,opacity:100,interpolation:'linear'}]
    if (i===4) draft.layers.push({name:'tip',png,keys:[],hidden:false,parent:'test',pivotX:-0.5,pivotY:0})
    for (const next of [null,draft]) {
      await page.evaluate(m=>send(m),{liveRequest:'r'+i,next})
      await page.waitForFunction(()=>replies.length)
      const msg = await page.evaluate(()=>replies.shift())
      assert.equal(msg.error,undefined)
      if (next) assert.deepEqual(msg.draft.layers,draft.layers)
    }
    if (i>=2) await checkPreview()
  }
  for (let i=0;i<3;i++) await page.keyboard.press('Control+z')
  await stage.locator('.scml-add-first').waitFor()
  await page.keyboard.press('Control+y')
  await checkPreview()
  console.log('Live editor creation, import, layer, keyframe, preview and undo/redo OK')

  // Cross the MCP transaction in both directions after undoing local edits.
  const pair = {...draft,additional:[{...draft,animation:'wave',frames:12}]}
  for (const next of [null,pair]) {
    await page.evaluate(m=>send(m),{liveRequest:'pair',next})
    await page.waitForFunction(()=>replies.length)
    assert.equal((await page.evaluate(()=>replies.shift())).error,undefined)
  }
  const rows = page.locator('.editor-animations section button')
  const frame = page.getByLabel('跳转到帧')
  async function checkHistory(names,active,dirty,position=1) {
    assert.deepEqual(await rows.locator('span').allTextContents(),names)
    assert.equal(await page.locator('.editor-animations [aria-current=true] span').textContent(),active)
    assert.equal(await frame.inputValue(),String(position))
    assert.equal((await page.locator('.editor-caption').textContent()).includes('*'),dirty)
  }
  await page.keyboard.press('Control+s')
  await page.locator('.editor-caption:not(:has-text("*"))').waitFor()
  await checkHistory(['idle','wave'],'idle',false)
  await rows.first().press('Delete')
  await checkHistory(['wave'],'wave',true)
  await frame.fill('6')
  await frame.press('Enter')
  await rows.first().press('F2')
  const name = page.getByLabel('动画名称',{exact:true})
  await name.fill('jump')
  await name.press('Enter')
  await checkHistory(['jump'],'jump',true,6)
  await page.keyboard.press('Control+z')
  await checkHistory(['wave'],'wave',true,6)
  await page.keyboard.press('Control+z')
  await checkHistory(['idle','wave'],'idle',false)
  await page.keyboard.press('Control+z')
  await checkHistory(['idle'],'idle',true)
  await page.keyboard.press('Control+y')
  await checkHistory(['idle','wave'],'idle',false)
  await page.keyboard.press('Control+y')
  await checkHistory(['wave'],'wave',true)
  await page.keyboard.press('Control+Shift+z')
  await checkHistory(['jump'],'jump',true)
  console.log('Mixed MCP, deletion and clip history OK')
  await waitForDraft(page,'scml')
  await page.reload()
  await page.getByRole('button',{name:/恢复动画草稿/}).click()
  await page.getByRole('button',{name:/自动草稿 · demo/}).click()
  await rows.first().waitFor()
  await checkHistory(['jump'],'jump',true)
  await checkPreview()
  await page.keyboard.press('Control+s')
  await page.waitForFunction(()=>window.savedWorkspace==='new-copy')
  await checkHistory(['jump'],'jump',false)
  console.log('Animation draft restored into an independent project OK')

  await page.reload()
  await page.locator('input[accept*=".json"]').setInputFiles({
    name:'sample.png',mimeType:'image/png',buffer:Buffer.from(png.split(',')[1],'base64')
  })
  await rows.first().press('F2')
  await name.fill('restored')
  await name.press('Enter')
  await waitForDraft(page,'project')
  await page.reload()
  await page.getByRole('button',{name:/恢复动画草稿/}).click()
  await page.getByRole('button',{name:/自动草稿 · sample/}).click()
  await rows.first().waitFor()
  await checkHistory(['restored'],'restored',true)
  await checkPreview()
  console.log('PNG project recovery with embedded texture OK')
})
