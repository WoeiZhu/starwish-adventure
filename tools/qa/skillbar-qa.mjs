// 技能鍵（圓形、弧形排列、圖示、說明）測試：本機 Edge 無頭，先開 dev server（port 5183）
//   node skillbar-qa.mjs [標籤]
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const [, , label = 'skillbar'] = process.argv
const OUT = fileURLToPath(new URL(`../../docs/skillbar-qa/${label}/`, import.meta.url))
mkdirSync(OUT, { recursive: true })
const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(ok ? '✔' : '✘', name, detail)
}
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })

const VIEWS = [
  { id: 'desktop', w: 1280, h: 720, touch: false },
  { id: 'phone', w: 844, h: 390, touch: true },
  { id: 'phone-small', w: 667, h: 375, touch: true },
]

for (const v of VIEWS) {
  const ctx = await browser.newContext({ viewport: { width: v.w, height: v.h }, deviceScaleFactor: v.touch ? 2 : 1, isMobile: v.touch, hasTouch: v.touch })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
  await page.goto(URL_, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 30000 })
  const ev = (f, a) => page.evaluate(f, a)
  const wait = (ms) => page.waitForTimeout(ms)
  const ready = () => page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 60000 })

  for (const cls of ['knight', 'mage', 'cleric']) {
    await ev((cls) => {
      localStorage.removeItem('starwish.save.v1')
      const sw = window.__sw
      sw.useGame.getState().setProfile({ classId: cls, name: '測試' })
      sw.useGame.getState().startGame()
      sw.progress.story.step = 'done'
      sw.useGame.setState({ dialog: null })
    }, cls)
    await ready()
    await ev(() => {
      const sw = window.__sw
      const q = sw.layout.stretch({ x: 0, z: 22 }) // 舊座標 (0, 22) 換成世界座標
      sw.runtime.player.x = q.x
      sw.runtime.player.z = q.z
      for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
      sw.combat.units[0].cooldowns[0] = 2
    })
    await wait(1800)
    const info = await ev(() => {
      const els = [...document.querySelectorAll('.skillbar .skill')]
      const rects = els.map((e) => {
        const r = e.getBoundingClientRect()
        return { cls: e.className, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), br: getComputedStyle(e).borderRadius, svg: !!e.querySelector('svg.skill-glyph') }
      })
      return { n: els.length, rects, vw: innerWidth, vh: innerHeight }
    })
    const circles = info.rects.every((r) => r.w === r.h && parseFloat(r.br) >= r.w / 2 - 1)
    check(`[${v.id}/${cls}] 技能鍵都是圓形且有圖示`, info.n >= 6 && circles && info.rects.every((r) => r.svg), JSON.stringify(info.rects.map((r) => [r.w, r.h])))
    const inside = info.rects.every((r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= info.vw && r.y + r.h <= info.vh)
    check(`[${v.id}/${cls}] 技能鍵都在畫面內`, inside, JSON.stringify(info.rects.map((r) => [r.x, r.y])))
    // 不重疊
    let overlap = 0
    for (let i = 0; i < info.rects.length; i++)
      for (let j = i + 1; j < info.rects.length; j++) {
        const a = info.rects[i]
        const b = info.rects[j]
        const d = Math.hypot(a.x + a.w / 2 - (b.x + b.w / 2), a.y + a.h / 2 - (b.y + b.h / 2))
        if (d < (a.w + b.w) / 2 - 1) overlap++
      }
    check(`[${v.id}/${cls}] 技能鍵彼此不重疊`, overlap === 0, `overlap=${overlap}`)
    if (cls === 'knight') {
      const atk = await ev(() => document.querySelectorAll('.skillbar .skill.atk').length)
      const sup = await ev(() => document.querySelectorAll('.skillbar .skill.sup').length)
      check(`[${v.id}] 戰士：1 個攻擊（劍）、其餘是輔助圖案`, atk === 1 && sup >= 5, `atk=${atk} sup=${sup}`)
    }
    await page.screenshot({ path: OUT + `${v.id}_${cls}.png` })
  }

  // 技能說明
  await ev(() => {
    const sw = window.__sw
    sw.useGame.getState().setProfile({ classId: 'mage', name: '測試' })
  })
  if (v.touch) {
    const box = await page.locator('.skillbar .skill').first().boundingBox()
    // 長按約 0.6 秒：顯示說明、而且不施放
    const mpBefore = await ev(() => window.__sw.combat.units[0].mp)
    await page.touchscreen.tap(0, 0).catch(() => {})
    const client = await page.context().newCDPSession(page)
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await wait(650)
    const tipShown = await ev(() => !!document.querySelector('.skill-tip'))
    await page.screenshot({ path: OUT + `${v.id}_tip.png` })
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await wait(200)
    const mpAfter = await ev(() => window.__sw.combat.units[0].mp)
    check(`[${v.id}] 長按技能鍵：顯示說明`, tipShown)
    check(`[${v.id}] 長按不會施放技能（MP 沒少）`, mpAfter >= mpBefore - 0.5, `${mpBefore} → ${mpAfter}`)
  } else {
    await page.locator('.skillbar .skill').nth(3).hover()
    await wait(250)
    const txt = await ev(() => document.querySelector('.skill-tip')?.textContent ?? null)
    check(`[${v.id}] 滑鼠移到技能：顯示說明（名稱、冷卻、效果）`, !!txt && txt.includes('隕石風暴') && txt.includes('冷卻') && txt.includes('攻擊力傷害'), txt ?? 'null')
    await page.screenshot({ path: OUT + `${v.id}_tip.png` })
  }

  // 選單的技能列表有說明
  await ev(() => window.__sw.useGame.getState().openMenu('party'))
  await wait(500)
  const rows = await ev(() => [...document.querySelectorAll('.skill-row')].map((r) => r.textContent))
  check(`[${v.id}] 選單的技能列表有每個技能的說明`, rows.length === 4 && rows.every((t) => t.length > 30), JSON.stringify(rows).slice(0, 160))
  await page.screenshot({ path: OUT + `${v.id}_menu.png` })
  check(`[${v.id}] 主控台沒有錯誤`, errs.length === 0, errs.slice(0, 3).join(' | '))
  await ctx.close()
}

await browser.close()
const bad = results.filter((r) => !r.ok)
console.log(`結果：${results.length - bad.length}/${results.length} 通過`)
process.exit(bad.length ? 1 : 0)
