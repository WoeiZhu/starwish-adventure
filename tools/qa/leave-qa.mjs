// 主角離開戰鬥、隊友跟著走的測試（本機 Edge 無頭，先開 dev server：port 5183）
//   node leave-qa.mjs [標籤]
// 檢查：站著打時隊友出手；主角走開後隊友停火並跟上；往怪物跑時隊友不收手；短暫翻滾不算離開
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const [, , label = 'leave'] = process.argv
const OUT = fileURLToPath(new URL(`../../docs/leave-qa/${label}/`, import.meta.url))
mkdirSync(OUT, { recursive: true })
const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(ok ? '✔' : '✘', name, detail)
}
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
const errs = []
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message))
page.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
await page.goto(URL_, { waitUntil: 'load' })
await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 30000 })
const ev = (f, a) => page.evaluate(f, a)
const ready = () => page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 60000 })
const shot = (n) => page.screenshot({ path: OUT + n + '.png' })

async function newGame() {
  await ev(() => {
    localStorage.removeItem('starwish.save.v1')
    const sw = window.__sw
    sw.useGame.getState().setProfile({ classId: 'knight', name: '測試' })
    sw.useGame.getState().startGame()
    for (const c of ['archer', 'mage', 'cleric']) sw.cstate.recruitAlly(c)
    sw.progress.story.step = 'done'
    for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
    sw.useGame.setState({ dialog: null })
  })
  await ready()
  await ev(() => {
    const sw = window.__sw
    sw.runtime.path = sw.nav.findPath(sw.runtime.player, { x: 6, z: 27 })
  })
  await page.waitForFunction(() => !window.__sw.runtime.path, null, { timeout: 40000 })
}

/** 在主角前方放一隻不會動、不還手、血很多的假怪，主角鎖定它；隊友站在主角旁 */
const setup = () =>
  ev(() => {
    const sw = window.__sw
    const h = sw.combat.units[0]
    for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
    sw.combat.projectiles.length = 0
    sw.runtime.path = null
    sw.runtime.approach = false
    sw.runtime.chase = false
    sw.runtime.player.facing = 0
    let i = 0
    for (const u of sw.combat.units) {
      if (u.team !== 'party') continue
      u.hp = u.maxHp = 100000
      u.mp = u.maxMp
      u.cooldowns.fill(0)
      u.gcd = 0
      if (u.kind === 'ally') (u.x = h.x - 1.5 + i * 1.5), (u.z = h.z - 1), i++
    }
    const w = sw.cstate.spawnEnemy({ name: '假怪', color: '#999', species: 'wolf', x: h.x, z: h.z + 5, level: 3, tag: 'wild' })
    w.hp = w.maxHp = 1e7
    w.atk = 0
    w.moveSpeed = 0
    w.targetId = h.id
    h.targetId = w.id
    return w.id
  })

await newGame()

// ───────── 一、站著打：隊友出手 ─────────
let wid = await setup()
const stand = await ev(async (wid) => {
  const sw = window.__sw
  const w = sw.combat.units.find((u) => u.id === wid)
  await new Promise((r) => setTimeout(r, 3500))
  return { dmg: w.maxHp - w.hp, leaving: sw.combat.leaving }
}, wid)
check('主角站著打：怪物持續受傷、不算離開', stand.dmg > 0 && stand.leaving === 0, JSON.stringify(stand))

// ───────── 二、主角往怪物反方向走開：隊友停火、跟上 ─────────
wid = await setup()
await shot('1_before_leave')
const leave = await ev(async (wid) => {
  const sw = window.__sw
  const h = sw.combat.units[0]
  const w = sw.combat.units.find((u) => u.id === wid)
  const allies = sw.combat.units.filter((u) => u.kind === 'ally')
  sw.runtime.path = sw.nav.findPath(sw.runtime.player, { x: h.x, z: h.z - 16 })
  const hasPath = !!sw.runtime.path
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  await sleep(1400) // 起步 + 0.5 秒「離開」判定 + 飛行中的彈道落地
  const hp0 = w.hp
  let maxLeaving = 0
  const targets = []
  for (let i = 0; i < 20; i++) {
    await sleep(100)
    maxLeaving = Math.max(maxLeaving, sw.combat.leaving)
    targets.push(allies.filter((a) => a.targetId).length)
  }
  const dmgWhileLeaving = hp0 - w.hp
  const stillWalking = !!sw.runtime.path
  await sleep(4000)
  const far = Math.max(...allies.map((a) => Math.hypot(a.x - h.x, a.z - h.z)))
  return { hasPath, stillWalking, dmgWhileLeaving, maxLeaving: +maxLeaving.toFixed(2), withTarget: Math.max(...targets), far: +far.toFixed(1), heroToWolf: +Math.hypot(w.x - h.x, w.z - h.z).toFixed(1) }
}, wid)
check('主角走開：隊友不再攻擊怪物', leave.hasPath && leave.dmgWhileLeaving === 0 && leave.withTarget === 0, JSON.stringify(leave))
check('主角走開：隊友跟在主角身邊（不留在怪物旁）', leave.far < 5 && leave.heroToWolf > 12, JSON.stringify(leave))
await shot('2_after_leave')

// ───────── 三、走開後再回頭站定：隊友恢復出手 ─────────
const back = await ev(async (wid) => {
  const sw = window.__sw
  const h = sw.combat.units[0]
  const w = sw.combat.units.find((u) => u.id === wid)
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  // 走到怪物 9 m 內站定（隊友射程內），再鎖定
  sw.runtime.path = sw.nav.findPath(sw.runtime.player, { x: w.x, z: w.z - 8 })
  await new Promise((resolve) => {
    const t0 = performance.now()
    const tick = () => (!sw.runtime.path || performance.now() - t0 > 20000 ? resolve() : setTimeout(tick, 100))
    tick()
  })
  h.targetId = w.id
  const hp0 = w.hp
  await sleep(3500)
  return { dmg: hp0 - w.hp, leaving: sw.combat.leaving }
}, wid)
check('回到怪物旁站定後：隊友恢復出手', back.dmg > 0 && back.leaving === 0, JSON.stringify(back))

// ───────── 四、往怪物方向跑（追擊）：不算離開 ─────────
wid = await setup()
const run = await ev(async (wid) => {
  const sw = window.__sw
  const h = sw.combat.units[0]
  const w = sw.combat.units.find((u) => u.id === wid)
  // 拉開 12 m 再往怪物跑
  w.z = h.z + 13
  sw.runtime.path = sw.nav.findPath(sw.runtime.player, { x: h.x, z: h.z + 6 })
  let maxLeaving = 0
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 100))
    maxLeaving = Math.max(maxLeaving, sw.combat.leaving)
  }
  return { maxLeaving: +maxLeaving.toFixed(2), moving: h.speed > 0.8 }
}, wid)
check('主角往怪物跑：不算離開（隊友照常準備戰鬥）', run.moving && run.maxLeaving === 0, JSON.stringify(run))

// ───────── 五、沒有目標只是走路：隊友照常跟隨，不會出手 ─────────
wid = await setup()
const free = await ev(async (wid) => {
  const sw = window.__sw
  const h = sw.combat.units[0]
  const w = sw.combat.units.find((u) => u.id === wid)
  w.targetId = null // 怪物沒在打人、主角也沒目標
  h.targetId = null
  w.z = h.z + 40
  sw.runtime.path = sw.nav.findPath(sw.runtime.player, { x: h.x + 6, z: h.z - 4 })
  await new Promise((r) => setTimeout(r, 6000))
  const allies = sw.combat.units.filter((u) => u.kind === 'ally')
  return { dmg: w.maxHp - w.hp, far: +Math.max(...allies.map((a) => Math.hypot(a.x - h.x, a.z - h.z))).toFixed(1) }
}, wid)
check('沒有戰鬥只是走路：隊友跟著走、沒有出手', free.dmg === 0 && free.far < 5, JSON.stringify(free))

check('主控台沒有錯誤', errs.length === 0, errs.slice(0, 3).join(' | '))
const failed = results.filter((x) => !x.ok)
console.log(`結果：${results.length - failed.length}/${results.length} 通過`)
await browser.close()
process.exit(failed.length ? 1 : 0)
