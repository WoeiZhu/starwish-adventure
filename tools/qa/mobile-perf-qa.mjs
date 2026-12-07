// 手機耗電測試（本機 Edge 無頭，先開 dev server，或用 QA_URL 指定）：node mobile-perf-qa.mjs
// 手機模擬（390x844、DPR 3、觸控，預設省電畫質）與電腦（960x540、預設高畫質）各開一局，站在大地圖量 4 秒：
//   - 每秒實際渲染幾次（省電畫質限 30 fps；電腦不限）
//   - 每幀 draw calls，以及陰影 pass 裡區塊（樹、星晶、蘑菇）各畫了幾次
//   - 區塊的影子還在（陰影 pass 有畫到只投影的合併網格）
// 每項檢查印一行 ✔／✘；最後一行 `mobile-perf-qa: <通過>/<總數>`，有失敗時 exit code 1。
import { chromium } from 'playwright-core'

const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok })
  console.log(ok ? '✔' : '✘', name, typeof detail === 'string' ? detail : JSON.stringify(detail))
}

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
const DESKTOP = { viewport: { width: 960, height: 540 } }

async function run(device) {
  const ctx = await browser.newContext(device)
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message))
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Performance.enable')
  const taskSec = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value
  await page.goto(URL_, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 60000 })
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('starwish.')) localStorage.removeItem(k)
    const sw = window.__sw
    const g = sw.useGame.getState()
    g.setProfile({ classId: 'knight', name: '測試' })
    g.startGame()
    sw.progress.story.step = 'done'
    sw.useGame.setState({ dialog: null })
  })
  await page.waitForFunction(() => window.__sw.gl && !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 90000 })
  await page.waitForTimeout(3000)
  const cpu0 = await taskSec()
  const t0 = Date.now()
  const r = await page.evaluate(async () => {
    const sw = window.__sw
    const gl = sw.gl
    const inChunk = (o) => {
      for (let n = o; n; n = n.parent) if ((n.name || '').startsWith('chunk ')) return true
      return false
    }
    // 1) 4 秒內 render 幾次、每幀 calls
    let renders = 0
    const calls = []
    const orig = gl.render.bind(gl)
    gl.render = (s, c) => {
      orig(s, c)
      renders++
      calls.push(gl.info.render.calls)
    }
    const t0 = performance.now()
    await new Promise((r) => setTimeout(r, 4000))
    const el = (performance.now() - t0) / 1000
    // 2) 追一個完整的 render：陰影 pass（正交相機）裡區塊畫了幾次、合併的影子網格有沒有畫到
    const shadow = { chunkCalls: 0, proxyCalls: 0, proxyTris: 0, treeCasters: 0 }
    const origDraw = gl.renderBufferDirect.bind(gl)
    let tracing = false
    gl.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
      if (tracing && camera.isOrthographicCamera && inChunk(object)) {
        shadow.chunkCalls++
        if (object.name === 'chunk-shadow') {
          shadow.proxyCalls++
          shadow.proxyTris += (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3
        }
      }
      return origDraw(camera, scene, geometry, material, object, group)
    }
    await new Promise((done) => {
      gl.render = (s, c) => {
        tracing = true
        orig(s, c)
        tracing = false
        gl.render = orig
        done()
      }
    })
    gl.renderBufferDirect = origDraw
    sw.scene.traverse((o) => {
      if (o.isMesh && !o.isInstancedMesh && o.castShadow && o.name !== 'chunk-shadow' && inChunk(o)) shadow.treeCasters++
    })
    const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0
    return {
      quality: sw.useGame.getState().quality,
      coarse: matchMedia('(pointer: coarse)').matches,
      rendersHz: Math.round(renders / el),
      calls: med(calls),
      shadow,
    }
  })
  r.cpuBusy = Math.round(((await taskSec()) - cpu0) / ((Date.now() - t0) / 1000) * 100) + '%'
  r.errors = errs
  // QA_SHOT=<路徑前綴>：另存截圖（<前綴>-phone.png／-desktop.png），用來比對影子改前改後
  if (process.env.QA_SHOT) await page.screenshot({ path: `${process.env.QA_SHOT}-${device.isMobile ? 'phone' : 'desktop'}.png` })
  await ctx.close()
  return r
}

const phone = await run(PHONE)
console.log('手機', JSON.stringify(phone))
check('手機：預設是省電畫質（觸控裝置）', phone.coarse && phone.quality === 'saver', phone.quality)
check('手機省電：每秒渲染 ≤ 32 次（限 30 fps）', phone.rendersHz <= 32, `${phone.rendersHz} 次/秒`)
check('手機省電：每幀 draw calls ≤ 300', phone.calls <= 300, `${phone.calls}`)
check('區塊的樹、星晶、蘑菇本身不再各自投影', phone.shadow.treeCasters === 0, phone.shadow)
check('區塊的影子還在：陰影 pass 畫了合併的影子網格', phone.shadow.proxyCalls > 0 && phone.shadow.proxyTris > 0, phone.shadow)
check('陰影 pass 裡區塊的 draw calls ≤ 80', phone.shadow.chunkCalls <= 80, phone.shadow)
check('手機：沒有錯誤', phone.errors.length === 0, phone.errors.slice(0, 3))

const desk = await run(DESKTOP)
console.log('電腦', JSON.stringify(desk))
check('電腦：預設高畫質', !desk.coarse && desk.quality === 'high', desk.quality)
check('電腦高畫質：不限幀率（每秒渲染 ≥ 50 次）', desk.rendersHz >= 50, `${desk.rendersHz} 次/秒`)
check('電腦：區塊影子一樣用合併網格', desk.shadow.treeCasters === 0 && desk.shadow.proxyCalls > 0, desk.shadow)
check('電腦：沒有錯誤', desk.errors.length === 0, desk.errors.slice(0, 3))

await browser.close()
const pass = results.filter((r) => r.ok).length
console.log(`mobile-perf-qa: ${pass}/${results.length}`)
process.exit(pass === results.length ? 0 : 1)
