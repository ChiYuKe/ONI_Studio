// Headless WebView adapter test. Run after npm run build; pass playwright-core's module path if not installed locally.
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const {chromium} = require(process.argv[2] ? resolve(process.argv[2]) : 'playwright-core')
const browser = await chromium.launch({channel:'chrome',headless:true})
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror',console.error)
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://studio.test') return route.abort()
    return route.fulfill({path:fileURLToPath(new URL('./dist'+url.pathname,import.meta.url))})
  })
  await page.addInitScript(()=>{
    const bridge = new EventTarget()
    window.chrome.webview = bridge
    window.replies = []
    bridge.postMessage = message => {
      if (message.Action === 'liveReply') replies.push(JSON.parse(JSON.stringify(message)))
      if (message.Action === 'liveAttach') send({liveAttached:true})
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
} finally { await browser.close() }
