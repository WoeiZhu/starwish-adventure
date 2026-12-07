// 手機 HUD 版面測試：任務卡展開、箭頭、訊息列、技能鍵彼此不重疊；本機 Edge 無頭，先開 dev server（port 5183）
//   node hudlayout-qa.mjs [標籤]
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const [, , label = 'hudlayout'] = process.argv
const OUT = fileURLToPath(new URL(`../../docs/hudlayout-qa/${label}/`, import.meta.url))
mkdirSync(OUT, { recursive: true })
const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(ok ? '✔' : '✘', name, detail)
}
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })

const VIEWS = [
  { id: 'phone', w: 844, h: 390, touch: true },
  { id: 'phone-small', w: 667, h: 375, touch: true },
  { id: 'phone-big', w: 932, h: 430, touch: true },
  { id: 'desktop', w: 1280, h: 720, touch: false },
]
const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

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
  await ev(() => {
    localStorage.removeItem('starwish.save.v1')
    const sw = window.__sw
    sw.useGame.getState().setProfile({ classId: 'knight', name: '測試' })
    sw.useGame.getState().startGame()
    sw.useGame.setState({ dialog: null })
  })
  await page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 60000 })
  await ev(() => {
    const sw = window.__sw
    for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
    // 站到石碑旁，讓互動按鈕（例如「調查「月光石碑」」）出現
    const it = sw.story.interactables?.().find((i) => i.name === '月光石碑')
    if (it) (sw.runtime.player.x = it.x), (sw.runtime.player.z = it.z + 1.6)
  })
  // 石碑離出生點很遠，傳送過去之後要等它所在的區塊載入完：互動物件只有所在區塊載入了才會放進清單，
  // 沒等的話互動按鈕有時來不及出現（世界拉開之後常發生，不是版面的問題）。
  // 任務步驟等載完才設：任務卡在任務更新時展開、幾秒後收起，先設的話等待期間就收起來了
  await page.waitForFunction(() => {
    const sw = window.__sw
    const it = sw.story.interactables?.().find((i) => i.name === '月光石碑')
    return !it || sw.stream.isLoaded(it.x, it.z)
  }, null, { timeout: 30000 })
  await ev(() => {
    const sw = window.__sw
    sw.progress.story.step = 'c2_hunt'
    // 放一則長訊息，確認訊息列不橫跨畫面
    sw.cstate.addFeed('新夥伴出現：莉拉——山谷中央的蘑菇群附近有人呼救，跟著綠色箭頭走', '#7dffb0')
  })
  await wait(1200)
  // 任務卡有展開
  const open = await ev(() => !!document.querySelector('.quest-chip.open'))
  const rects = await ev(() => {
    const q = (s) => [...document.querySelectorAll(s)].map((e) => {
      const r = e.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height, vis: r.width > 0 && r.height > 0 }
    })
    return {
      skills: q('.skillbar .skill'),
      stick: q('.stick-base, .stick-zone .stick-base'),
      chip: q('.quest-chip'),
      ql: q('.quest-chip .ql'),
      arrows: q('.quest-arrow:not([hidden])'),
      mini: q('.minimap'),
      feed: q('.feed'),
      hint: q('.hud .hint'),
      hintText: document.querySelector('.hud .hint')?.textContent ?? '',
      hintOnTop: (() => {
        const e = document.querySelector('.hud .hint-btn')
        if (!e) return null
        const r = e.getBoundingClientRect()
        return [0.1, 0.5, 0.9].every((k) => e.contains(document.elementFromPoint(r.x + r.width * k, r.y + r.height / 2)))
      })(),
      boss: q('.hud-boss, .hud-tc'),
      vw: innerWidth,
      vh: innerHeight,
    }
  })
  check(`[${v.id}] 任務卡展開中`, open && rects.ql.length === 1)
  await page.screenshot({ path: OUT + `${v.id}_open.png` })
  if (v.touch) {
    const quest = [...rects.chip, ...rects.ql, ...rects.arrows].filter((r) => r.vis)
    const bad = []
    for (const q of quest) for (const s of rects.skills) if (hit(q, s)) bad.push([Math.round(q.x), Math.round(q.y), Math.round(s.x), Math.round(s.y)])
    check(`[${v.id}] 任務卡／箭頭不壓到技能鍵`, bad.length === 0, JSON.stringify(bad.slice(0, 3)))
    const hint = rects.hint[0]
    check(`[${v.id}] 互動按鈕有出現，整顆都按得到（沒被搖桿或其他東西擋住）`, !!hint && rects.hintOnTop === true, rects.hintText)
    const over = hint ? [...quest, ...rects.skills, ...rects.mini, ...rects.feed.filter((r) => r.vis), ...rects.stick].filter((r) => r.vis && hit(hint, r)) : []
    check(
      `[${v.id}] 互動按鈕不蓋住任務說明、技能鍵、小地圖、訊息列、搖桿圈，也在畫面內`,
      !!hint && over.length === 0 && hint.x >= 0 && hint.y >= 0 && hint.x + hint.w <= rects.vw && hint.y + hint.h <= rects.vh,
      JSON.stringify({ hint: hint && [hint.x, hint.y, hint.w, hint.h].map(Math.round), over: over.map((r) => [r.x, r.y, r.w, r.h].map(Math.round)) }),
    )
    const badMini = quest.filter((q) => rects.mini.some((m) => hit(q, m)))
    check(`[${v.id}] 任務卡／箭頭不壓到小地圖`, badMini.length === 0)
    const inside = quest.every((q) => q.x >= 0 && q.y >= 0 && q.x + q.w <= rects.vw && q.y + q.h <= rects.vh)
    check(`[${v.id}] 任務卡／箭頭都在畫面內`, inside, JSON.stringify(quest.map((q) => [Math.round(q.x), Math.round(q.y), Math.round(q.w)])))
    const f = rects.feed[0]
    check(`[${v.id}] 訊息列寬度不超過畫面 40%`, !f || f.w <= rects.vw * 0.4 + 2, f ? `w=${Math.round(f.w)}` : '')
  }
  // 自動收起
  await wait(v.touch ? 6500 : 9500)
  const closed = await ev(() => !document.querySelector('.quest-chip.open'))
  check(`[${v.id}] 任務說明會自動收起`, closed)
  await page.screenshot({ path: OUT + `${v.id}_closed.png` })
  // 點一下標題可以再展開
  await page.locator('.quest-chip').click()
  await wait(200)
  check(`[${v.id}] 點任務標題可以再展開`, await ev(() => !!document.querySelector('.quest-chip.open')))
  check(`[${v.id}] 主控台沒有錯誤`, errs.length === 0, errs.slice(0, 3).join(' | '))
  await ctx.close()
}

await browser.close()
const bad = results.filter((r) => !r.ok)
console.log(`結果：${results.length - bad.length}/${results.length} 通過`)
process.exit(bad.length ? 1 : 0)
