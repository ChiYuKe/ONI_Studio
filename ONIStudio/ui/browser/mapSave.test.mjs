import assert from 'node:assert/strict'
import {makeClockSave} from '../saveFixture.mjs'
import {openSave} from '../src/oniSave.ts'
import {withStudioPage} from './studio.mjs'

await withStudioPage(async page=>{
  // Keep the save menu and the mass input visible without scrolling between them.
  await page.setViewportSize({width:1440,height:1100})
  const file = makeClockSave()
  await page.addInitScript(data=>{
    window.chrome.webview = Object.assign(new EventTarget(),{postMessage(message){
      if (typeof message==='string' && message.startsWith('map')) window.state=message
    }})
    window.recoveryOpens = 0
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function(name,...args) {
      if (name==='oni-studio-recovery') window.recoveryOpens++
      return open.call(this,name,...args)
    }
    const original = new Blob([new Uint8Array(data)])
    window.disk = original
    window.writes = 0
    function handle(copy) {
      let staged
      return {
        name:copy ? 'Test-edited.sav' : 'Test.sav',
        requestPermission:async()=>window.mode==='deny' ? 'denied' : 'granted',
        getFile:async()=>copy ? window.copy : window.disk,
        createWritable:async()=>({
          async write(blob) {
            staged = blob
            if (window.mode==='slow') await new Promise(resolve=>{window.resumeWrite=resolve})
            if (window.mode==='external') window.disk = new Blob(['external'])
          },
          async close() {
            window.writes++
            if (window.mode==='corrupt') staged = new Blob(['corrupt'])
            if (copy) window.copy=staged
            else window.disk=staged
          },
          async abort() { staged=undefined }
        })
      }
    }
    window.showOpenFilePicker = async()=>{
      if (window.mode==='cancel') throw new DOMException('cancelled','AbortError')
      return [handle(false)]
    }
    window.showDirectoryPicker = async()=>({
      name:'memory',
      async getFileHandle(name,options) {
        if (!options?.create) throw new DOMException('new','NotFoundError')
        window.copy = new Blob()
        return handle(true)
      }
    })
  },Array.from(file))
  await page.goto('https://studio.test/index.html')
  // An upgraded profile may still contain map records. The map editor must ignore them.
  await page.evaluate(()=>new Promise((resolve,reject)=>{
    const request = indexedDB.open('oni-studio-recovery',1)
    request.onupgradeneeded = ()=>request.result.createObjectStore('records',{keyPath:'id'})
    request.onerror = ()=>reject(request.error)
    request.onsuccess = ()=>{
      const db = request.result
      const tx = db.transaction('records','readwrite')
      for (const kind of ['map','backup']) {
        tx.objectStore('records').put({id:kind,kind,name:'Test.sav',time:Date.now(),data:window.disk})
      }
      tx.oncomplete = ()=>resolve()
      tx.onabort = ()=>reject(tx.error)
      db.close()
    }
  }))
  await page.reload()
  await page.locator('#sidebar').getByRole('button',{name:'地图编辑'}).click()
  assert.equal(await page.getByRole('button',{name:/恢复存档/}).count(),0)
  await page.locator('input[accept*=".sav"]').setInputFiles({name:'Test.sav',mimeType:'application/octet-stream',buffer:file})
  const cycle = page.getByLabel('周期',{exact:true})
  const button = name=>page.getByRole('button',{name,exact:true})
  const status = page.locator('.statusbar')
  async function save(overwrite,mode) {
    await page.evaluate(value=>{window.mode=value; window.resumeWrite=null},mode)
    await button('保存').click()
    await page.getByRole('menuitem',{name:overwrite?'覆盖保存':'保存副本'}).click()
    if (overwrite) {
      assert.match(await page.locator('.map-overwrite[open]').innerText(),/不会自动备份/)
      await button('确认覆盖').click()
    }
  }
  async function readOutput(overwrite) {
    const bytes = await page.evaluate(async original=>
      Array.from(new Uint8Array(await (original ? window.disk : window.copy).arrayBuffer())),overwrite)
    return openSave(new Blob([new Uint8Array(bytes)]),[-1870043872])
  }

  for (const [mode,message] of [['cancel','保存已取消'],['deny','未获得写入权限']]) {
    await save(true,mode)
    await status.filter({hasText:message}).waitFor()
    assert.equal(await page.evaluate(()=>window.writes),0)
  }
  for (const overwrite of [false,true]) {
    await cycle.fill('42')
    await save(overwrite,'slow')
    await page.waitForFunction(()=>!!window.resumeWrite)
    assert.ok(await button('保存').isDisabled())
    assert.equal(await page.evaluate(()=>window.state),'mapWriting')
    await cycle.fill('43')
    await page.evaluate(()=>window.resumeWrite())
    await status.filter({hasText:'后续修改尚未保存'}).waitFor()
    assert.equal((await readOutput(overwrite)).info.cycles,42)
    assert.equal(await cycle.inputValue(),'43')
  }

  await page.waitForFunction(()=>window.state==='mapDirty')
  await button('返回').click()
  const sidebar = page.locator('#sidebar')
  await sidebar.getByRole('button',{name:'日志'}).click()
  await sidebar.getByRole('button',{name:'地图编辑'}).click()
  assert.equal(await cycle.inputValue(),'43')
  await page.keyboard.press('Control+z')
  assert.equal(await cycle.inputValue(),'42')
  await page.waitForFunction(()=>window.state==='mapClean')
  await page.keyboard.press('Control+y')
  assert.equal(await cycle.inputValue(),'43')
  const applyMass = async mass=>{
    await page.getByLabel('每格质量 (kg)').fill(String(mass))
    await button('应用到 2 格').click()
  }
  await applyMass(5)
  const mass = page.locator('.resource-detail b').first()
  assert.equal(await mass.textContent(),'5 kg')
  await button('撤销').click()
  assert.equal(await mass.textContent(),'0 kg')
  assert.equal(await cycle.inputValue(),'43')
  await button('重做').click()
  assert.equal(await mass.textContent(),'5 kg')
  await button('撤销').click()
  await applyMass(7)
  assert.ok(await button('重做').isDisabled())
  await save(false,'normal')
  await status.filter({hasText:'已校验，请在游戏中加载'}).waitFor()
  assert.doesNotMatch(await status.innerText(),/后续修改尚未保存/)
  await page.waitForFunction(()=>window.state==='mapClean')
  const output = await readOutput(false)
  assert.equal(output.info.cycles,43)
  assert.equal(output.inspect(0).mass,7)
  await save(false,'corrupt')
  await status.filter({hasText:'写入校验失败'}).waitFor()
  await save(true,'external')
  await status.filter({hasText:'文件已变更'}).waitFor()
  assert.equal(await page.evaluate(()=>window.disk.text()),'external')
  await cycle.fill('55')
  await page.waitForFunction(()=>window.state==='mapDirty')
  // Give the former 4-second autosave interval time to fire.
  await page.waitForTimeout(4500)
  assert.equal(await page.evaluate(()=>window.recoveryOpens),0)
  await page.reload()
  await sidebar.getByRole('button',{name:'地图编辑'}).click()
  await page.getByRole('button',{name:'打开存档或模板'}).waitFor()
  assert.equal(await page.getByRole('button',{name:/恢复存档/}).count(),0)
  assert.equal(await page.evaluate(()=>window.recoveryOpens),0)
  console.log('Map edits and manual saves leave the recovery store untouched')
  console.log('Map history, save snapshots, cancellation, permissions, external edits and write verification OK')
})
