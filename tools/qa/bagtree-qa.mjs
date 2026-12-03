// 背包的武器模型圖示、技能樹的 ＋／－／套用 測試（本機 Edge 無頭，先開 dev server：port 5183）
//   node bagtree-qa.mjs [標籤]
// 背包：武器格、裝備欄、詳情都用模型小圖（防具、飾品維持手繪）；18 張圖都存在；圖載入失敗時退回手繪
// 技能樹：＋／－ 只改草稿、套用才寫入；取消、全部收回；解鎖條件（等級、前一格、點數）；
//         收回要先收下一格；切換分頁／成員保留草稿、關閉選單捨棄；存檔；非法配點被擋；手機版面
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const [, , label = 'bagtree'] = process.argv
const OUT = fileURLToPath(new URL(`../../docs/bagtree-qa/${label}/`, import.meta.url))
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
page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errs.push(m.text()))
await page.goto(URL_, { waitUntil: 'load' })
await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 30000 })
const ev = (f, a) => page.evaluate(f, a)
const wait = (ms) => page.waitForTimeout(ms)
const shot = (n) => page.screenshot({ path: OUT + n + '.png' })

// 新局：法師主角 LV10（9 點技能點）＋ 弓手、聖者隊友
await ev(() => {
  localStorage.removeItem('starwish.save.v1')
  const sw = window.__sw
  sw.useGame.getState().setCamMode('explore')
  sw.useGame.getState().setProfile({ classId: 'mage', name: '測試' })
  sw.useGame.getState().startGame()
  sw.cstate.recruitAlly('archer')
  sw.cstate.recruitAlly('cleric')
  for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
  sw.useGame.setState({ dialog: null })
})
await page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 60000 })
await ev(() => {
  const sw = window.__sw
  const { progress, prog, items } = sw
  progress.members.mage.level = 10
  progress.members.archer.level = 10
  progress.inventory.length = 0
  const mk = (slot, lv, q, cls) => {
    const it = items.makeItem(slot, lv, q, cls)
    progress.inventory.push(it)
    return it
  }
  prog.equip('mage', mk('weapon', 10, 2, 'mage'))
  prog.equip('mage', mk('armor', 8, 1))
  mk('weapon', 3, 1, 'mage')
  mk('weapon', 14, 3, 'mage')
  mk('weapon', 26, 4, 'mage')
  mk('weapon', 5, 1, 'archer')
  mk('weapon', 5, 1, 'knight')
  mk('weapon', 5, 1, 'cleric')
  mk('weapon', 5, 1, 'assassin')
  mk('weapon', 5, 1, 'apothecary')
  mk('armor', 6, 2)
  mk('accessory', 6, 2)
  sw.useGame.getState().openMenu('bag')
})
await wait(1200)

// ───────────── 一、背包：武器模型圖示 ─────────────
const bag = await ev(() => {
  const tiles = [...document.querySelectorAll('.tile')]
  const models = [...document.querySelectorAll('.tile img.ico-model')]
  const svgTiles = [...document.querySelectorAll('.tile svg.ico')]
  return {
    tiles: tiles.length,
    models: models.length,
    loaded: models.filter((i) => i.complete && i.naturalWidth > 0).length,
    srcs: [...new Set(models.map((i) => i.getAttribute('src')?.split('/').pop()))],
    svgs: svgTiles.length,
    slotModel: document.querySelectorAll('.slot img.ico-model').length,
    slotSvg: document.querySelectorAll('.slot svg.ico').length,
  }
})
check('背包的武器格都用模型小圖，而且圖有載入', bag.models >= 8 && bag.loaded === bag.models, JSON.stringify({ models: bag.models, loaded: bag.loaded }))
check('依武器階級用不同的圖（法師 1～3 階三種）', ['staff-01.webp', 'staff-02.webp', 'staff-03.webp'].every((f) => bag.srcs.includes(f)), bag.srcs.join(','))
check('雙刀、藥使、弓、劍、聖杖也有各自的圖', ['assassin-1.webp', 'apothecary-1.webp', 'bow-01.webp', 'sword-01.webp', 'wand-01.webp'].every((f) => bag.srcs.includes(f)), bag.srcs.join(','))
check('防具、飾品維持手繪圖示', bag.svgs >= 2, `svg ${bag.svgs}`)
check('裝備欄的武器也是模型小圖，防具是手繪', bag.slotModel >= 1 && bag.slotSvg >= 1, JSON.stringify({ model: bag.slotModel, svg: bag.slotSvg }))
await shot('1_bag')

// 點一把武器：詳情的大圖也用模型
await page.locator('.tile img.ico-model').first().click()
await wait(300)
const det = await ev(() => ({
  big: document.querySelectorAll('.tile.big img.ico-model').length,
  loaded: [...document.querySelectorAll('.tile.big img.ico-model')].every((i) => i.complete && i.naturalWidth > 0),
}))
check('詳情的圖示也是模型小圖', det.big === 1 && det.loaded, JSON.stringify(det))
const pv = await ev(() => {
  const el = document.querySelector('.det-model')
  const img = el?.querySelector('img')
  return { has: !!el, loaded: !!img && img.complete && img.naturalWidth > 0, h: img && Math.round(img.getBoundingClientRect().height), cap: el?.querySelector('figcaption')?.textContent }
})
check('詳情有武器外觀大圖（至少 100 px 高），附外觀名稱與階級', pv.has && pv.loaded && pv.h >= 100 && /外觀：.+第 [123] 階/.test(pv.cap ?? ''), JSON.stringify(pv))
await shot('1b_detail')
// 防具的詳情沒有武器外觀圖
await page.locator('.tile svg.ico').first().click()
await wait(250)
check('防具、飾品的詳情不顯示武器外觀圖', (await page.locator('.det-model').count()) === 0)
await page.locator('.tile img.ico-model').first().click()
await wait(250)

// 18 張武器圖＋3 張盾牌圖都存在
const files = await ev(async () => {
  const ids = []
  for (const t of [1, 2, 3]) ids.push(`sword-0${t}`, `bow-0${t}`, `staff-0${t}`, `wand-0${t}`, `assassin-${t}`, `apothecary-${t}`, `shield-${t}`)
  const out = []
  for (const id of ids) {
    const r = await fetch(`/ui/weapon-icons/${id}.webp`)
    const b = await r.blob()
    out.push([id, r.status, b.type, b.size])
  }
  return out
})
check('21 張圖都能下載（WebP、每張小於 30 KB）', files.every(([, s, t, n]) => s === 200 && t === 'image/webp' && n > 1000 && n < 30000), files.filter(([, s, t, n]) => !(s === 200 && t === 'image/webp' && n < 30000)).join(';'))

// 圖載入失敗：退回手繪圖示
await page.route('**/ui/weapon-icons/**', (r) => r.abort())
await ev(() => {
  const sw = window.__sw
  sw.useGame.getState().closeMenu()
})
await wait(200)
await ev(() => window.__sw.useGame.getState().openMenu('bag'))
await wait(900)
const fb = await ev(() => ({ model: document.querySelectorAll('.tile img.ico-model').length, svg: document.querySelectorAll('.tile svg.ico').length }))
check('圖片載不到時退回手繪圖示（不會出現破圖）', fb.model === 0 && fb.svg >= 8, JSON.stringify(fb))
await shot('1c_fallback')
await page.unroute('**/ui/weapon-icons/**')
await ev(() => window.__sw.useGame.getState().closeMenu())

// ───────────── 二、技能樹 ─────────────
const J = (f, a) => ev(f, a)
const state = () =>
  J(() => {
    const sw = window.__sw
    const m = sw.progress.members.mage
    return {
      applied: { ...m.nodes },
      left: sw.prog.pointsLeft('mage'),
      shown: document.querySelector('.tree-head b')?.textContent,
      dirty: !!document.querySelector('.tree-dirty'),
      applyDisabled: document.querySelector('.tree-actions .btn-primary')?.disabled,
      cancelDisabled: [...document.querySelectorAll('.tree-actions .btn')].find((b) => b.textContent.includes('取消'))?.disabled,
    }
  })
const plus = (name) => page.getByRole('button', { name: `投入 1 點到「${name}」` })
const minus = (name) => page.getByRole('button', { name: `收回「${name}」1 點` })
const rankOf = async (name) => (await page.locator('.node', { hasText: name }).first().locator('.rk-val').textContent())?.trim()
const btn = (t) => page.locator('.tree-actions .btn', { hasText: t })

await ev(() => window.__sw.useGame.getState().openMenu('tree'))
await wait(500)
let s = await state()
check('一開始：可用點 9，沒有變更，套用與取消都不能按', s.shown === '9' && !s.dirty && s.applyDisabled && s.cancelDisabled, JSON.stringify(s))
await shot('2_tree')

await plus('火球').click()
await plus('火球').click()
await plus('魔力覺醒強化').click()
s = await state()
check('按 ＋ 只改草稿：顯示 2/5、1/5、剩 6 點，存檔裡的配點沒變', (await rankOf('火球')) === '2/5' && (await rankOf('魔力覺醒強化')) === '1/5' && s.shown === '6' && Object.keys(s.applied).length === 0, JSON.stringify(s))
check('有未套用的變更提示，套用與取消可以按', s.dirty && s.applyDisabled === false && s.cancelDisabled === false)
check('改過的格子標出「已套用：0/5」', (await page.locator('.node.changed .node-was').count()) === 2)
await shot('2b_draft')

await minus('魔力覺醒強化').click()
await minus('火球').click()
await minus('火球').click()
s = await state()
check('－ 收回到跟已套用一樣，變更提示消失', !s.dirty && s.shown === '9' && s.applyDisabled, JSON.stringify(s))

await plus('火球').click()
await plus('火球').click()
await plus('火球').click()
await btn('取消變更').click()
s = await state()
check('取消變更：回到已套用的配點', (await rankOf('火球')) === '0/5' && s.shown === '9' && !s.dirty)

// 套用
await plus('火球').click()
await plus('火球').click()
await plus('冰霜衝擊').click()
await plus('魔力覺醒強化').click()
const atkBefore = await J(() => window.__sw.prog.computeStats('mage').mods.power[0])
await btn('套用').click()
await wait(300)
s = await state()
const atkAfter = await J(() => window.__sw.prog.computeStats('mage').mods.power[0])
check('套用：配點寫進存檔、剩 5 點、提示消失', s.applied['mage_0_0'] === 2 && s.applied['mage_0_1'] === 1 && s.applied['mage_1_0'] === 1 && s.shown === '5' && !s.dirty, JSON.stringify(s))
check('套用後技能威力真的變了（火球 +20%）', atkAfter > atkBefore, `${atkBefore} → ${atkAfter}`)
const saved = await J(() => JSON.parse(localStorage.getItem('starwish.save.v1') ?? '{}'))
check('套用後立刻存檔', JSON.stringify(saved).includes('"mage_0_0":2'))
const toast = await J(() => document.body.innerText.includes('已套用技能配點'))
check('套用後有提示', toast)

// 不必重置就能改：收回已套用的
await minus('火球').click()
await plus('魔力湧泉').click()
s = await state()
check('已套用的配點也能直接 －，點數退回再投到別處（不用重置）', (await rankOf('火球')) === '1/5' && (await rankOf('魔力湧泉')) === '1/5' && s.shown === '5' && s.dirty, JSON.stringify(s))
await btn('套用').click()
await wait(200)
s = await state()
check('套用後存檔跟著變', s.applied['mage_0_0'] === 1 && s.applied['mage_1_1'] === 1 && s.shown === '5', JSON.stringify(s))

// 解鎖條件（法師 LV.10；目前已套用：火球 1、冰霜衝擊 1、魔力覺醒強化 1、魔力湧泉 1）
check('前一格有點數、等級夠：寒冰擴散（需要 LV.8）可以 ＋', !(await plus('寒冰擴散').isDisabled()))
check('等級不夠的格子不能 ＋（元素精通需要 LV.15）', await plus('元素精通').isDisabled(), `LV.${await J(() => window.__sw.progress.members.mage.level)}`)
check('前一格沒點數的格子不能 ＋（縮短冷卻需要先學魔力湧泉＋LV.10：已學湧泉，所以可以；持續時間提升需要 LV.16 不行）', !(await plus('縮短冷卻').isDisabled()) && (await plus('持續時間提升').isDisabled()))

// 收回順序：同一分支下一格有點時，不能把這格收到 0
// 冰霜衝擊 1 點＋寒冰擴散 1 點 → 冰霜衝擊不能收到 0
await plus('寒冰擴散').click()
const blockedDown = await minus('冰霜衝擊').isDisabled()
check('寒冰擴散有點數時，冰霜衝擊（1 點）不能收回', blockedDown)
await minus('寒冰擴散').click()
check('先收回寒冰擴散後，冰霜衝擊就能收回', !(await minus('冰霜衝擊').isDisabled()))

// 點數用完時 ＋ 不能按
await ev(() => {
  const sw = window.__sw
  sw.progress.members.mage.nodes = {}
})
await ev(() => window.__sw.useGame.getState().openMenu('bag'))
await wait(100)
await ev(() => window.__sw.useGame.getState().openMenu('tree'))
await wait(300)
for (const n of ['火球', '火球', '火球', '火球', '火球', '冰霜衝擊', '冰霜衝擊', '冰霜衝擊', '冰霜衝擊']) await plus(n).click()
s = await state()
check('9 點都投完：剩 0 點，所有 ＋ 都不能按', s.shown === '0' && (await page.locator('.rk-btn.plus:not(:disabled)').count()) === 0, JSON.stringify({ shown: s.shown }))
await shot('2c_all_spent')

// 切換分頁、成員：草稿保留
await ev(() => window.__sw.useGame.getState().openMenu('party'))
await wait(200)
await ev(() => window.__sw.useGame.getState().openMenu('tree'))
await wait(300)
check('切到別的分頁再回來，草稿還在', (await rankOf('火球')) === '5/5' && (await state()).dirty)
await page.locator('.ms-member', { hasText: '弓箭手' }).click()
await wait(200)
const archerDirty = await J(() => !!document.querySelector('.tree-dirty'))
check('換成另一位成員：看到的是他自己的配點（沒有變更）', !archerDirty)
await page.locator('.ms-member').first().click()
await wait(200)
check('換回來：法師的草稿還在', (await rankOf('火球')) === '5/5')

// 關閉選單：草稿捨棄
await ev(() => window.__sw.useGame.getState().closeMenu())
await wait(300)
const toast2 = await J(() => document.body.innerText.includes('還沒按「套用」'))
check('關閉選單時提醒沒套用的變更已捨棄', toast2)
await ev(() => window.__sw.useGame.getState().openMenu('tree'))
await wait(400)
s = await state()
check('重新打開：沒套用的變更不見，配點是存檔的樣子', !s.dirty && Object.keys(s.applied).length === 0 && s.shown === '9', JSON.stringify(s))

// 全部收回
await plus('火球').click()
await plus('火球').click()
await btn('套用').click()
await wait(200)
await btn('全部收回').click()
s = await state()
check('全部收回只改草稿，要套用才生效', s.shown === '9' && s.dirty && s.applied['mage_0_0'] === 2, JSON.stringify(s))
await btn('取消變更').click()
check('全部收回後可以取消', (await rankOf('火球')) === '2/5')
await btn('全部收回').click()
await btn('套用').click()
await wait(200)
s = await state()
check('全部收回＋套用：點數全部退回', Object.keys(s.applied).length === 0 && s.shown === '9', JSON.stringify(s))

// 非法配點被擋
const bad = await J(() => {
  const { prog, progress } = window.__sw
  const before = JSON.stringify(progress.members.mage.nodes)
  const r = [
    prog.applyRanks('mage', { mage_0_0: 5, mage_0_1: 5 }), // 10 點 > 9
    prog.applyRanks('mage', { mage_0_2: 1 }), // 沒學上一格
    prog.applyRanks('mage', { mage_0_3: 1, mage_0_2: 1, mage_0_1: 1, mage_0_0: 1 }), // 元素精通 LV.15
    prog.applyRanks('mage', { mage_0_0: 6 }), // 超過上限
    prog.applyRanks('mage', { nope: 1 }), // 不存在的節點
    prog.applyRanks('mage', { mage_0_0: -1 }),
    prog.applyRanks('mage', { mage_0_0: 1.5 }),
  ]
  return { r, same: before === JSON.stringify(progress.members.mage.nodes) }
})
check('非法配點（超點數、跳格、等級不足、超上限、不存在、負數、小數）都被擋，存檔不變', bad.r.every((x) => x === false) && bad.same, JSON.stringify(bad))
const okApply = await J(() => window.__sw.prog.applyRanks('mage', { mage_0_0: 3, mage_0_1: 2 }))
check('合法配點可以套用', okApply === true)
await ev(() => (window.__sw.progress.members.mage.nodes = {}))

// 舊的 addRank／nodeBlock 用法不變（平衡測試工具在用）：直接加一點
const legacy = await J(() => {
  const { prog, progress } = window.__sw
  progress.members.mage.nodes = {}
  const node = { id: 'mage_0_0', branch: 0, row: 0, maxRank: 5, reqLevel: 1 }
  const before = prog.nodeBlock('mage', node)
  const added = prog.addRank('mage', node)
  const after = progress.members.mage.nodes.mage_0_0
  progress.members.mage.nodes = {}
  return { before, added, after }
})
check('原本的 nodeBlock／addRank 還能用', legacy.before === null && legacy.added === true && legacy.after === 1, JSON.stringify(legacy))

// ───────────── 三、手機橫拿 ─────────────
await ev(() => window.__sw.useGame.getState().closeMenu())
const mctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true })
const mp = await mctx.newPage()
mp.on('pageerror', (e) => errs.push('MOBILE PAGEERROR ' + e.message))
await mp.goto(URL_, { waitUntil: 'load' })
await mp.waitForFunction(() => window.__sw?.useGame, null, { timeout: 30000 })
await mp.evaluate(() => {
  localStorage.removeItem('starwish.save.v1')
  const sw = window.__sw
  sw.useGame.getState().setProfile({ classId: 'mage', name: '手機' })
  sw.useGame.getState().startGame()
  for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
  sw.useGame.setState({ dialog: null })
})
await mp.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 60000 })
await mp.evaluate(() => {
  const sw = window.__sw
  sw.progress.members.mage.level = 10
  const it = sw.items.makeItem('weapon', 14, 3, 'mage')
  sw.progress.inventory.push(it)
  sw.useGame.getState().openMenu('tree')
})
await mp.waitForTimeout(800)
const mob = await mp.evaluate(() => {
  const b = document.querySelector('.rk-btn')?.getBoundingClientRect()
  const body = document.querySelector('.ms-body')
  const head = document.querySelector('.tree-head')?.getBoundingClientRect()
  const ap = [...document.querySelectorAll('.tree-actions .btn')].map((x) => x.getBoundingClientRect())
  return { btn: b && [Math.round(b.width), Math.round(b.height)], overflowX: body.scrollWidth > body.clientWidth + 1, apply: ap.map((r) => [Math.round(r.width), Math.round(r.height), Math.round(r.right)]), vw: innerWidth, headRight: head && Math.round(head.right) }
})
check('手機：＋／－ 夠大（至少 36 px）、按鈕沒有超出畫面', mob.btn && mob.btn[0] >= 36 && mob.btn[1] >= 36 && !mob.overflowX && mob.apply.every((a) => a[2] <= mob.vw), JSON.stringify(mob))
await mp.screenshot({ path: OUT + '3_phone_tree.png' })
await mp.evaluate(() => window.__sw.useGame.getState().openMenu('bag'))
await mp.waitForTimeout(700)
const mbag = await mp.evaluate(() => ({ models: document.querySelectorAll('.tile img.ico-model').length, loaded: [...document.querySelectorAll('.tile img.ico-model')].filter((i) => i.naturalWidth > 0).length }))
check('手機：背包也用模型圖示', mbag.models >= 1 && mbag.loaded === mbag.models, JSON.stringify(mbag))
await mp.screenshot({ path: OUT + '3b_phone_bag.png' })
await mctx.close()

check('主控台沒有錯誤', errs.length === 0, errs.slice(0, 3).join(' | '))
const fail = results.filter((r) => !r.ok)
console.log(`\n結果：${results.length - fail.length}/${results.length} 通過`)
for (const f of fail) console.log('✘', f.name, f.detail)
await browser.close()
process.exit(fail.length ? 1 : 0)
