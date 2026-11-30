// 進遊戲前畫面（多角色存檔）測試。本機 Edge 無頭，先開 dev server（port 5183）：node titleslots-qa.mjs [標籤]
// 檢查：全新遊戲選職業開局；玩過後預設最後一次玩的角色（含重新整理）；創新人物另開存檔且舊角色還在；
//       切換角色、角色已滿、刪除（兩段確認）、取消創建；舊的單一存檔自動成為第 1 個角色；桌機與手機橫拿版面。
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const [, , label = 'titleslots'] = process.argv
const OUT = fileURLToPath(new URL(`../../docs/titleslots-qa/${label}/`, import.meta.url))
mkdirSync(OUT, { recursive: true })
const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(ok ? '✔' : '✘', name, detail)
}
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
const page = await ctx.newPage()
const errs = []
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message))
page.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
const ev = (f, a) => page.evaluate(f, a)
const wait = (ms) => page.waitForTimeout(ms)
const shot = (n) => page.screenshot({ path: OUT + n + '.png' })
const boot = async () => {
  await page.goto(URL_, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 30000 })
  await wait(400)
}
const ready = () => page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 60000 })
const btn = (text) => page.locator('.title button', { hasText: text }).first()
const has = async (text) => (await page.locator('.title button', { hasText: text }).count()) > 0
const state = () =>
  ev(() => {
    const s = window.__sw.useGame.getState()
    return { phase: s.phase, cls: s.hero.classId, name: s.hero.name, slot: s.slot, saves: s.saves.map((x) => `${x.slot}:${x.name}:${x.classId}`) }
  })
const ls = (k) => ev((k) => localStorage.getItem(k) !== null, k)
const backToTitle = async () => {
  await ev(() => window.__sw.useGame.getState().backToTitle())
  await wait(500)
}
/** 在創建畫面選職業、改名字、開始 */
async function create(clsName, name) {
  await page.locator('.class-card', { hasText: clsName }).click()
  await page.fill('#hero-name', name)
  await btn('開始冒險').click()
  await page.waitForFunction(() => window.__sw.useGame.getState().phase === 'playing', null, { timeout: 30000 })
  await ready()
  await wait(500)
}

// ───────── 一、全新遊戲：可選職業 ─────────
await boot()
await ev(() => localStorage.clear())
await page.reload({ waitUntil: 'load' })
await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 30000 })
await wait(500)
check('全新遊戲：顯示創建畫面（有四個職業、開始冒險）', (await page.locator('.class-card').count()) === 4 && (await has('開始冒險')))
check('全新遊戲：沒有「繼續冒險」「創新人物」', !(await has('繼續冒險')) && !(await has('創新人物')))
await shot('1_new_game_create')
await create('法師', '甲')
let s = await state()
check('選法師開局：以法師進入遊戲', s.phase === 'playing' && s.cls === 'mage' && s.name === '甲' && s.slot === 1, JSON.stringify(s))
check('存在第 1 欄（沿用原本的存檔鍵）', await ls('starwish.save.v1'))

// ───────── 二、玩過：預設最後一次玩的角色 ─────────
await backToTitle()
s = await state()
check('回到標題：預設就是剛玩的角色（法師・甲），預覽職業跟著', s.cls === 'mage' && s.name === '甲', JSON.stringify(s))
check('回到標題：顯示「繼續冒險」與「＋ 創新人物」', (await has('繼續冒險')) && (await has('創新人物')))
check('回到標題：不再顯示職業選擇', (await page.locator('.class-card').count()) === 0)
const card = await page.locator('.hero-card').innerText()
check('角色卡有名字、職業、等級', card.includes('甲') && card.includes('法師') && /LV\.\d+/.test(card), card.replace(/\n/g, ' '))
await shot('2_welcome_back')

await page.reload({ waitUntil: 'load' })
await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 30000 })
await wait(500)
s = await state()
check('重新整理頁面後：預設仍是最後玩的角色（法師・甲）', s.cls === 'mage' && s.name === '甲' && (await has('繼續冒險')), JSON.stringify(s))

// ───────── 三、取消創建 ─────────
await btn('創新人物').click()
await wait(300)
check('按「創新人物」：出現創建畫面與返回鈕', (await page.locator('.class-card').count()) === 4 && (await has('返回')))
check('創新人物：名字重設為預設、有「不影響舊角色」提示', (await page.inputValue('#hero-name')) === '小星' && (await page.locator('.create-note').count()) > 0)
await shot('3_create_second')
await btn('返回').click()
await wait(300)
s = await state()
check('按返回：回到原角色（法師・甲），沒有新增存檔', s.cls === 'mage' && s.name === '甲' && s.saves.length === 1, JSON.stringify(s))

// ───────── 四、創新人物：另開存檔，舊角色還在 ─────────
await btn('創新人物').click()
await wait(200)
await create('戰士', '乙')
s = await state()
check('創新人物：以戰士進入遊戲、寫進第 2 欄', s.phase === 'playing' && s.cls === 'knight' && s.name === '乙' && s.slot === 2, JSON.stringify(s))
check('舊角色（法師・甲）的存檔還在、第 2 欄也有存檔', (await ls('starwish.save.v1')) && (await ls('starwish.save.v1.s2')))
const slot1 = await ev(() => JSON.parse(localStorage.getItem('starwish.save.v1')).profile)
check('第 1 欄仍是法師・甲', slot1.classId === 'mage' && slot1.name === '甲', JSON.stringify(slot1))

// ───────── 五、預設最後玩的、切換角色 ─────────
await backToTitle()
s = await state()
check('回到標題：預設是最後玩的（戰士・乙）', s.cls === 'knight' && s.name === '乙' && s.slot === 2, JSON.stringify(s))
check('有兩個角色：顯示「我的角色」清單', (await page.locator('.slot-chip').count()) === 2)
await shot('4_two_characters')
await page.locator('.slot-chip', { hasText: '甲' }).click()
await wait(300)
s = await state()
check('點清單的「甲」：切換成法師・甲（預覽職業跟著換）', s.cls === 'mage' && s.name === '甲' && s.slot === 1, JSON.stringify(s))
await btn('繼續冒險').click()
await page.waitForFunction(() => window.__sw.useGame.getState().phase === 'playing', null, { timeout: 30000 })
await ready()
await wait(500)
s = await state()
const prog = await ev(() => window.__sw.combat.units[0].classId)
check('繼續冒險：以法師・甲進入遊戲', s.cls === 'mage' && s.name === '甲' && prog === 'mage', JSON.stringify({ s, prog }))
await ev(() => window.__sw.useGame.getState().saveGame())
await page.reload({ waitUntil: 'load' })
await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 30000 })
await wait(500)
s = await state()
check('最後玩的改成甲之後重新整理：預設變成法師・甲', s.cls === 'mage' && s.name === '甲' && s.slot === 1, JSON.stringify(s))

// ───────── 六、角色已滿、刪除 ─────────
await btn('創新人物').click()
await wait(200)
await create('弓箭手', '丙')
await backToTitle()
s = await state()
check('第三個角色：共三個存檔', s.saves.length === 3, JSON.stringify(s.saves))
const disabled = await page.locator('.title button', { hasText: '創新人物' }).isDisabled()
check('角色已滿：「創新人物」停用並說明原因', disabled && (await page.locator('.create-note', { hasText: '已滿' }).count()) > 0)
await shot('5_full')
await btn('刪除此角色').click()
await wait(200)
check('刪除要二次確認（先出現「確定刪除」）', (await has('確定刪除')) && s.saves.length === 3)
await btn('不刪了').click()
await wait(200)
check('按「不刪了」：角色還在', (await state()).saves.length === 3)
await btn('刪除此角色').click()
await btn('確定刪除').click()
await wait(300)
s = await state()
check('確定刪除：少一個角色，改選最近玩的另一個', s.saves.length === 2 && !s.saves.some((x) => x.includes('丙')), JSON.stringify(s))
check('刪除後可以再創新人物', !(await page.locator('.title button', { hasText: '創新人物' }).isDisabled()))

// ───────── 七、舊的單一存檔自動成為第 1 個角色 ─────────
await ev(() => {
  const raw = localStorage.getItem('starwish.save.v1')
  localStorage.clear()
  localStorage.setItem('starwish.save.v1', raw)
})
await page.reload({ waitUntil: 'load' })
await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 30000 })
await wait(500)
s = await state()
check('只有舊的單一存檔：自動成為第 1 個角色、直接可繼續', s.saves.length === 1 && s.slot === 1 && (await has('繼續冒險')), JSON.stringify(s))

// ───────── 八、版面：桌機與手機橫拿 ─────────
const fits = () =>
  ev(() => {
    const r = document.querySelector('.title .create')?.getBoundingClientRect()
    return r && { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: innerWidth, h: innerHeight, scroll: document.querySelector('.title .create').scrollHeight > document.querySelector('.title .create').clientHeight + 1 }
  })
for (const v of [
  { id: 'desktop', w: 1280, h: 720 },
  { id: 'phone', w: 667, h: 375 },
]) {
  await page.setViewportSize({ width: v.w, height: v.h })
  await wait(300)
  const a = await fits()
  check(`[${v.id}] 歡迎回來面板在畫面內`, !!a && a.l >= 0 && a.t >= 0 && a.r <= a.w && a.b <= a.h, JSON.stringify(a))
  await shot(`6_${v.id}_welcome`)
  await btn('創新人物').click()
  await wait(300)
  const b = await fits()
  check(`[${v.id}] 創建面板在畫面內（超出時可捲動）`, !!b && b.l >= 0 && b.t >= 0 && b.r <= b.w && b.b <= b.h, JSON.stringify(b))
  await shot(`7_${v.id}_create`)
  await btn('返回').click()
  await wait(200)
}

check('主控台沒有錯誤', errs.length === 0, errs.slice(0, 3).join(' | '))
const failed = results.filter((x) => !x.ok)
console.log(`結果：${results.length - failed.length}/${results.length} 通過`)
await browser.close()
process.exit(failed.length ? 1 : 0)
