import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const {chromium} = require(process.argv[2] ? resolve(process.argv[2]) : 'playwright-core')

// Wait for a committed draft, not for a particular autosave timer tick.
export async function waitForDraft(page,kind) {
  const since = await page.evaluate(()=>Date.now())
  const deadline = Date.now()+12000
  const committed = ()=>page.evaluate(({kind,since})=>new Promise((resolve,reject)=>{
    const request = indexedDB.open('oni-studio-recovery')
    request.onerror = ()=>reject(request.error)
    request.onsuccess = ()=>{
      const db = request.result
      const tx = db.transaction('records')
      const rows = tx.objectStore('records').getAll()
      tx.oncomplete = ()=>resolve(rows.result.some(row=>row.kind===kind && row.time>=since))
      tx.onabort = ()=>reject(tx.error)
      db.close()
    }
  }),{kind,since})
  while (!await committed()) {
    assert.ok(Date.now()<deadline,'Missing fresh '+kind+' draft')
    await page.waitForTimeout(200)
  }
}

export async function withStudioPage(run) {
  const browser = await chromium.launch({channel:'chrome',headless:true})
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror',error=>errors.push(error.message))
    // The context also covers the terrain editor popup opened from the page.
    await page.context().route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin !== 'https://studio.test') return route.abort()
      return route.fulfill({path:fileURLToPath(new URL('../dist'+url.pathname,import.meta.url))})
    })
    await run(page)
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
}
