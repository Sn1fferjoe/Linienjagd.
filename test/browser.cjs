// Optional Playwright end-to-end check for the December Winnipeg schedule.
// Usage: node test/browser.cjs https://your-deployed-worker
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
async function run() {
  const base = process.argv[2] || 'http://127.0.0.1:8787'
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    proxy: process.env.BROWSER_PROXY ? { server: process.env.BROWSER_PROXY } : undefined,
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 820, height: 1180 },
      hasTouch: true,
      isMobile: true,
      reducedMotion: 'reduce',
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(() => {
      window.deltas = []
      let last = null
      function frame(t) {
        if (last != null) window.deltas.push(t - last)
        last = t
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    })
    await page.goto(base + '/?challenge=winnipeg', { waitUntil: 'domcontentloaded' })
    assert.equal(await page.inputValue('#date'), '2026-12-29')
    assert.equal(await page.inputValue('#time'), '06:00')
    assert.equal(await page.inputValue('#buffer'), '3')
    await page.waitForSelector('.station')
    console.log(
      'First contentful paint (ms)',
      await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime),
    )
    const start = Date.now()
    await page.tap('#go')
    await page.waitForSelector('#score', { timeout: 90000 })
    console.log('Time to results (ms)', Date.now() - start)
    console.log(
      'Browser',
      await page.evaluate(() => {
        const d = window.deltas.slice().sort((a, b) => a - b)
        return {
          frames: d.length,
          p95FrameMs: d[Math.floor(0.95 * d.length)],
          over50ms: d.filter((x) => x > 50).length,
          tiles: document.querySelectorAll('.leaflet-tile-loaded').length,
          width: document.documentElement.scrollWidth,
        }
      }),
    )
    const save = page.waitForEvent('download')
    await page.tap('#export')
    const result = JSON.parse(fs.readFileSync(await (await save).path()))
    if (process.env.REPORT_FILE) fs.writeFileSync(process.env.REPORT_FILE, JSON.stringify(result))
    const { itinerary: i, options: o } = result
    assert.equal(o.from, '20245')
    assert.equal(o.ms, 8000)
    assert.equal(o.estimate, false)
    assert.equal(o.speed, 4)
    assert.equal(i.total, 72)
    assert.equal(i.coverage + i.missing.length, 72)
    let prev = o.start,
      pos = o.from
    const seen = new Set()
    for (const [k, r] of i.rides.entries()) {
      assert.equal(r.from.id, pos)
      assert.notEqual(r.from.id, r.to.id)
      assert.ok(r.dep >= prev + (k ? 180 : 0))
      assert.ok(r.arr >= r.dep && r.arr <= o.start + o.duration)
      assert.ok(r.sequence[1] > r.sequence[0])
      assert.ok(!/^(10[1-9]|11[0-2])$/.test(r.line))
      seen.add(r.route)
      assert.equal(r.coverage, seen.size)
      prev = r.arr
      pos = r.to.id
    }
    assert.equal(seen.size, i.coverage)
    console.log(
      'Verified',
      seen.size,
      'of',
      i.total,
      'lines',
      i.rides.length,
      'rides',
      i.rides.filter((r) => r.path?.length).length,
      'shapes',
      i.duration,
      'seconds',
      i.missing,
    )
    console.log(
      'Import (ms)',
      result.meta.importMs,
      await page.locator('#report p').first().textContent(),
    )
    await page.locator('.leg').nth(1).tap()
    assert.match(await page.innerText('#mapText'), /Ride 2/)
    await page.tap('#fitBtn')
    assert.match(await page.innerText('#mapText'), /Full journey/)
    if ((await page.locator('#choice option').count()) > 1) {
      await page.selectOption('#choice', { index: 1 })
      assert.equal(await page.inputValue('#choice'), '1')
    }
    await page.tap('#back')
    await page.fill('#city', 'Ora')
    await page.locator('#list [role=option]').filter({ hasText: 'Oranienburg' }).first().waitFor()
    console.log(
      'Oranienburg API (ms)',
      await page.evaluate(() =>
        Math.round(
          performance.getEntriesByType('resource').find((x) => x.name.includes('/api/cities?q=Ora'))
            ?.duration,
        ),
      ),
    )
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
