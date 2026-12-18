// Run after npm run build with playwright-core and Chrome available.
// Every request is intercepted. This test never connects to an installation.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import path from 'node:path'

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1500, height: 990 } })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const user = { id: 99, username: 'test', role: 'super_admin', auth_method: 'manual',
      is_active: 1, is_admin: true, session_expiry: '2099-01-01T00:00:00Z' }
    let posts = 0, fail = false, saveFail = false
    const db = { host: 'mysql.example.test', port: 3306, database: 'lmeve2', username: 'app',
      password: '***', passwordSet: true, configured: true, revision: 'version1' }

    await page.route('**/*', route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.hostname !== 'localhost') return route.fulfill({ body: '' })
      const p = url.pathname
      if (!p.startsWith('/api/')) {
        return route.fulfill({ path: path.resolve('dist', p === '/' ? 'index.html' : p.slice(1)) })
      }
      const respond = json => route.fulfill({ json })
      if (p.endsWith('/session.php')) return respond({ ok: true, authenticated: true, user })
      if (p.endsWith('/readiness.php')) return respond({ ready: true, database: 'online', databaseConfigured: true })
      if (p !== '/api/settings.php') return respond({ ok: true, rows: [] })
      if (request.method() === 'POST') {
        posts++
        const { database } = request.postDataJSON()
        assert.equal(database.revision, db.revision)
        if (saveFail) return respond({ ok: false, error: 'Cannot connect to MySQL' })
        Object.assign(db, database, { revision: 'version2' })
      }
      if (fail) return respond({ ok: false, error: 'MySQL connect failed' })
      return respond({ ok: true, settings: { database: db } })
    })

    const button=name=>page.getByRole('button',{name,exact:true}).first()
    const host=page.locator('#dbHost')
    await page.goto('http://localhost/')
    await button('Settings').click()
    await button('Connectivity').click()
    await page.waitForFunction(()=>document.querySelector('#dbHost')?.value==='mysql.example.test')
    await button('Data Sync').click()
    await host.waitFor({state:'hidden'})
    fail=true
    await button('Connectivity').click()
    assert.equal(await host.inputValue(),'mysql.example.test')
    await button('Reload saved settings').click()
    await page.getByText(/last confirmed settings/).waitFor()
    assert.equal(await host.inputValue(),'mysql.example.test')
    assert.equal(posts,0)
    assert.equal(await button('Save').isDisabled(),true)
    fail=false
    await button('Retry').click()
    await page.getByText(/last confirmed settings/).waitFor({state:'hidden'})
    await host.fill('other-db')
    await button('Data Sync').click()
    await button('Connectivity').click()
    assert.equal(await host.inputValue(),'other-db')
    await page.getByText(/Unsaved changes/).waitFor()
    assert.equal(posts,0)
    saveFail=true
    await button('Save').click()
    await page.getByText(/Save was not confirmed/).waitFor()
    assert.equal(db.host,'mysql.example.test')
    await button('Discard changes').click()
    await page.waitForFunction(()=>document.querySelector('#dbHost')?.value==='mysql.example.test')
    saveFail=false
    await host.fill('new-db')
    await button('Save').click()
    await page.getByText(/Saved connection · new-db/).waitFor()
    await button('Data Sync').click()
    await button('Connectivity').click()
    assert.equal(await host.inputValue(),'new-db')
    assert.equal(posts,2)
    fail=true
    await page.reload()
    await button('Connectivity').click()
    await button('Retry').waitFor()
    assert.equal(await host.count(),0)
    fail=false
    await button('Retry').click()
    await host.waitFor()
    assert.equal(await host.inputValue(),'new-db')
    assert.deepEqual(errors,[])
    console.log('PASS Connectivity navigation, retry, discard, save and failed responses')
  } finally {
    await browser.close()
  }
}

run().catch(error => { console.error(error); process.exitCode = 1 })
