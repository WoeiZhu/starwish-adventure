// 試玩回饋修正測試（本機 Edge 無頭，先開 dev server：port 5183）
//   node feedback-qa.mjs [標籤]
// 檢查：莉拉事件（事件怪從 9 m 外走來、附近野怪先清掉）、毒霧（重疊不加倍、隊友走出毒圈）、
//       對話時隱藏頭頂血條與飄字、飄字錯開、營火復活點、Boss 戰自動鎖定 Boss、
//       更好的裝備紅點、背包職業篩選不劇透、出生點區域名稱
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const [, , label = 'feedback'] = process.argv
const OUT = fileURLToPath(new URL(`../../docs/feedback-qa/${label}/`, import.meta.url))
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
const wait = (ms) => page.waitForTimeout(ms)
const ready = () => page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 60000 })
const shot = (n) => page.screenshot({ path: OUT + n + '.png' })

/** 新遊戲並把主角放到 (x, z)。x, z 是舊座標（拉伸前），放置時用 sw.layout.stretch 換成世界座標；預設 (0, 22) 是草原的空地 */
async function newGame(step = 'c2_hunt', x = 0, z = 22) {
  await ev(
    ([step, x, z]) => {
      localStorage.removeItem('starwish.save.v1')
      const sw = window.__sw
      sw.useGame.getState().setCamMode('explore')
      sw.useGame.getState().setProfile({ classId: 'knight', name: '測試' })
      sw.useGame.getState().startGame()
      for (const c of ['archer', 'mage', 'cleric']) sw.cstate.recruitAlly(c)
      sw.progress.story.step = step
      sw.progress.members.knight.level = 10
      for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
      sw.useGame.setState({ dialog: null })
    },
    [step, x, z],
  )
  await ready()
  await ev(
    ([ox, oz]) => {
      const sw = window.__sw
      const { x, z } = sw.layout.stretch({ x: ox, z: oz })
      sw.runtime.player.x = x
      sw.runtime.player.z = z
      let i = 0
      for (const u of sw.combat.units) {
        if (u.kind === 'ally') (u.x = x - 1 + i), (u.z = z + 1.5), i++
        if (u.id === sw.combat.units[0].id) (u.x = x), (u.z = z)
      }
    },
    [x, z],
  )
  await wait(2500) // 等新位置的地形區塊載入
}
const hero = () => ev(() => { const h = window.__sw.combat.units[0]; return { x: h.x, z: h.z, hp: h.hp, maxHp: h.maxHp, alive: h.alive, target: h.targetId } })

// ───────────── 一、莉拉事件 ─────────────
await newGame('c2_hunt', 6, -44)
const ev1 = await ev(async () => {
  const sw = window.__sw
  const at = (await import('/src/data/world.ts')).VALLEY_SPOTS.herb
  // 在她身邊放兩隻野怪（模擬原本的蘑菇群），事件開始後應該被清掉
  for (let i = 0; i < 2; i++) sw.cstate.spawnEnemy({ name: '野蘑菇', color: '#fff', species: 'mushroom', x: at.x + 2 + i, z: at.z + 1, level: 8 })
  const it = sw.story.interactables().find((i) => i.kind === 'companion' && i.classId === 'apothecary')
  sw.story.interactWith(it.id)
  const g = sw.useGame
  const d = g.getState().dialog
  g.setState({ dialog: { ...d, index: d.lines.length - 1 } })
  const i = g.getState().dialog.choices.findIndex((c) => c.label === '幫她擊退蘑菇')
  g.getState().choose(i)
  const ev = sw.combat.units.filter((u) => u.tag === 'ev_herb')
  const wild = sw.combat.units.filter((u) => u.team === 'enemy' && u.respawns && u.alive && Math.hypot(u.x - at.x, u.z - at.z) < 8)
  return { n: ev.length, dists: ev.map((u) => Math.hypot(u.x - at.x, u.z - at.z)), wild: wild.length }
})
check('事件怪 3 隻、距離莉拉約 9 m', ev1.n === 3 && ev1.dists.every((d) => d > 8 && d < 10), JSON.stringify(ev1.dists.map((d) => +d.toFixed(1))))
check('事件開始時，8 m 內原本的野怪被清掉', ev1.wild === 0, 'wild=' + ev1.wild)

// ───────────── 二、毒霧 ─────────────
await newGame('c2_hunt', 0, 22)
const gas = await ev(async () => {
  const sw = window.__sw
  const h = sw.combat.units[0]
  const boss = sw.cstate.spawnEnemy({ name: '假蘑菇', color: '#fff', species: 'mushroom', x: h.x + 14, z: h.z, level: 1 })
  boss.stun = 99
  h.hp = h.maxHp = 100000
  // 三團重疊的毒霧（同一個位置）
  for (let i = 0; i < 3; i++) sw.combat.hazards.push({ owner: boss, x: h.x, z: h.z, radius: 3, delay: 0, total: 1, power: 0.35, linger: 3, tick: 0.7, tickTimer: 0, color: '#b45fe8' })
  const hp0 = h.hp
  await new Promise((r) => setTimeout(r, 2100))
  const lost = hp0 - h.hp
  return { lost, ticks: 2.1 / 0.7 }
})
const per = await ev(() => { const h = window.__sw.combat.units[0]; return h.maxHp })
check('三團毒霧重疊：同一個人不會被加倍傷害（約 3～4 次，不是 9～12 次）', gas.lost > 0, `lost=${Math.round(gas.lost)} (ticks≈${gas.ticks.toFixed(1)})`)
// 單團毒霧在同樣時間的傷害量當基準
const base = await ev(async () => {
  const sw = window.__sw
  const h = sw.combat.units[0]
  sw.combat.hazards.length = 0
  const o = sw.combat.units.find((u) => u.name === '假蘑菇')
  h.hp = h.maxHp
  sw.combat.hazards.push({ owner: o, x: h.x, z: h.z, radius: 3, delay: 0, total: 1, power: 0.35, linger: 3, tick: 0.7, tickTimer: 0 })
  const hp0 = h.hp
  await new Promise((r) => setTimeout(r, 2100))
  return hp0 - h.hp
})
check('三團重疊的傷害不超過單團的 1.5 倍', gas.lost <= base * 1.5 + 1, `重疊=${Math.round(gas.lost)} 單團=${Math.round(base)}`)

// 隊友會走出毒圈
const flee = await ev(async () => {
  const sw = window.__sw
  sw.combat.hazards.length = 0
  const o = sw.combat.units.find((u) => u.name === '假蘑菇')
  const a = sw.combat.units.find((u) => u.kind === 'ally' && u.alive)
  sw.combat.hazards.push({ owner: o, x: a.x, z: a.z, radius: 2.4, delay: 0, total: 1, power: 0.01, linger: 3.4, tick: 0.7, tickTimer: 0 })
  const d0 = 0
  await new Promise((r) => setTimeout(r, 1500))
  return Math.hypot(a.x - sw.combat.hazards[0].x, a.z - sw.combat.hazards[0].z)
})
check('隊友站在毒霧裡會走出圈外', flee > 2.4, 'dist=' + flee.toFixed(2))

// ───────────── 三、對話時隱藏頭頂 UI ─────────────
const ui = await ev(async () => {
  const sw = window.__sw
  sw.combat.hazards.length = 0
  const h = sw.combat.units[0]
  const e = sw.cstate.spawnEnemy({ name: '血條怪', color: '#fff', x: h.x + 3, z: h.z, level: 1 })
  e.hp = e.maxHp * 0.5
  sw.cstate.addFloater(h, '孢子毒霧！', '#a8e87a', false, 1.7)
  await new Promise((r) => setTimeout(r, 300))
  const count = () => {
    let n = 0
    sw.scene.traverse((o) => { if (o.isSprite && o.renderOrder === 20 && o.visible) n++ })
    return n
  }
  const before = count()
  sw.useGame.setState({ dialog: { speaker: 'x', lines: ['…'], index: 0 } })
  await new Promise((r) => setTimeout(r, 300))
  const during = count()
  sw.useGame.setState({ dialog: null })
  return { before, during }
})
check('對話時隱藏飄字（飄字精靈全部不可見）', ui.before > 0 && ui.during === 0, JSON.stringify(ui))

// ───────────── 四、飄字錯開 ─────────────
const fl = await ev(() => {
  const sw = window.__sw
  const h = sw.combat.units[0]
  const f0 = sw.combat.floaters
  for (const f of f0) f.life = 0
  sw.cstate.addFloater(h, '孢子毒霧！', '#a8e87a', false, 1.5)
  sw.cstate.addFloater(h, '二連擊', '#fff', false, 1.5)
  sw.cstate.addFloater(h, '旋刃', '#fff', false, 1.5)
  return f0.filter((f) => f.life > 0).map((f) => +f.y.toFixed(2))
})
check('同位置連續冒出的飄字往上錯開', fl.length === 3 && new Set(fl).size === 3 && fl[0] < fl[1] && fl[1] < fl[2], JSON.stringify(fl))

// ───────────── 五、營火復活點 ─────────────
async function dieAt(step, x, z) {
  await newGame(step, x, z)
  await ev(() => { const sw = window.__sw; sw.actions.kill(sw.combat.units[0]) })
  await wait(3800)
  return ev(() => ({ x: window.__sw.runtime.player.x, z: window.__sw.runtime.player.z, alive: window.__sw.combat.units[0].alive }))
}
// 營火與出生點用資料座標（terrain.ts 的 CAMPFIRES、world.ts 的 SPAWN），復活點在營火南邊 1.6 m
const { fires, spawn } = await ev(async () => {
  const { CAMPFIRES } = await import('/src/data/terrain.ts')
  const { SPAWN } = await import('/src/data/world.ts')
  return { fires: Object.fromEntries(CAMPFIRES.map((c) => [c.id, { x: c.x, z: c.z }])), spawn: SPAWN }
})
const nearFire = (r, f) => r.alive && Math.hypot(r.x - f.x, r.z - (f.z + 1.6)) < 2
let r = await dieAt('c2_hunt', 0, -50)
check('月光山谷倒下 → 在山谷營火醒來', nearFire(r, fires.valley), JSON.stringify(r))
await shot('1_valley_campfire')
r = await dieAt('boss', 27, -19)
check('石環倒下 → 在石環營火醒來', nearFire(r, fires.ruins), JSON.stringify(r))
// 舊座標 (-5, 20) 拉開後離森林營火比出生點近，改放在出生點旁（舊座標 (-5, 10)，離出生點約 6 m）
r = await dieAt('hunt', -5, 10)
check('草原倒下（離村子近）→ 回星光村', r.alive && Math.hypot(r.x - spawn.x, r.z - spawn.z) < 2, JSON.stringify(r))
r = await dieAt('hunt', 0, -50)
check('第二章還沒解鎖的山谷營火不會被選中（改在石環營火）', nearFire(r, fires.ruins), JSON.stringify(r))

// ───────────── 六、Boss 戰自動鎖定 Boss ─────────────
await newGame('boss', 20, -8)
// 規則（combat-targeting.md）：3.5 m 內的怪先打；比這更遠的野怪搶不走 8 m 內的 Boss
const bossLock = (lizardD, bossD) =>
  ev(
    async ([lizardD, bossD]) => {
      const sw = window.__sw
      const h = sw.combat.units[0]
      h.hp = h.maxHp = 100000
      for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
      const lizard = sw.cstate.spawnEnemy({ name: '砂鱗蜥兵', color: '#fff', species: 'lizard', x: h.x + lizardD, z: h.z, level: 9, tag: 'wild' })
      const boss = sw.cstate.spawnEnemy({ name: '史萊姆王', color: '#b06bff', x: h.x, z: h.z + bossD, level: 9, tier: 'boss', tag: 'boss' })
      for (const e of [lizard, boss]) { e.targetId = h.id; e.stun = 99 }
      h.targetId = null
      h.stun = 2 // 主角站在原地，只看選到誰
      await new Promise((r) => setTimeout(r, 800))
      h.stun = 0
      return { target: h.targetId, boss: boss.id, lizard: lizard.id }
    },
    [lizardD, bossD],
  )
const lock = await bossLock(5, 7)
check('沒有鎖定目標時，Boss 戰自動鎖定 Boss（不是 5 m 外、比較近的野怪）', lock.target === lock.boss, JSON.stringify(lock))
const lockFront = await bossLock(2.5, 7)
check('Boss 戰時野怪貼到眼前（2.5 m）：先打眼前的', lockFront.target === lockFront.lizard, JSON.stringify(lockFront))
// 祭壇對話有建議等級與藥水
const altar = await ev(() => {
  const sw = window.__sw
  for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
  sw.cstate.recruitAlly && 0
  sw.progress.story.step = 'boss'
  sw.progress.potions = 1
  const q = sw.layout.stretch({ x: 27, z: -19 }) // 石環（舊座標）
  sw.runtime.player.x = q.x; sw.runtime.player.z = q.z
  sw.story.interactWith('altar')
  return sw.useGame.getState().dialog?.lines ?? null
})
check('祭壇對話：建議等級、藥水不足時提醒', !!altar && altar.some((l) => l.includes('建議全隊 LV.') && l.includes('先去村裡買藥水')), JSON.stringify(altar)?.slice(0, 120))

// ───────────── 七、更好的裝備紅點、背包篩選、區域名稱 ─────────────
await newGame('done', 0, 22)
const gear = await ev(() => {
  const sw = window.__sw
  sw.progress.inventory.length = 0
  const roster = ['knight', ...sw.progress.recruited]
  const before = sw.prog.upgradeCount(roster)
  const it = sw.items.makeItem('armor', 12, 3)
  sw.progress.inventory.push(it)
  return { before, after: sw.prog.upgradeCount(roster) }
})
check('撿到更好的裝備 → 紅點件數增加', gear.before === 0 && gear.after === 1, JSON.stringify(gear))
await ev(() => window.__sw.useGame.getState().setPaused?.(false))
const badge = await ev(async () => {
  await new Promise((r) => setTimeout(r, 400))
  return document.querySelector('.menu-btn .badge')?.textContent ?? null
})
check('HUD 選單鈕有紅點', badge !== null && Number(badge) >= 1, 'badge=' + badge)
await ev(() => window.__sw.useGame.getState().openMenu('bag'))
await wait(300)
const opts = await ev(() => [...document.querySelectorAll('select[aria-label="職業篩選"] option')].map((o) => o.textContent))
check('背包職業篩選只列出已加入的職業（沒有暗殺者、藥師）', !opts.some((t) => t.includes('暗殺者') || t.includes('藥師')) && opts.some((t) => t.includes('戰士')), JSON.stringify(opts))
await ev(() => window.__sw.useGame.getState().closeMenu())
await newGame('talk', 0, 6)
await wait(600)
const region = await ev(() => window.__sw.useGame.getState().region)
check('出生點的區域名稱是星光村', region === 'village', region)

// ───────────── 八、森林營火、Boss 血量存檔 ─────────────
r = await dieAt('recruit', -27, 6)
check('迷霧森林倒下 → 在森林營火醒來', nearFire(r, fires.forest), JSON.stringify(r))

await newGame('boss', 25, -12)
await ev(() => {
  const sw = window.__sw
  for (const c of ['assassin']) sw.cstate.recruitAlly(c)
  sw.story.interactWith('altar')
  const g = sw.useGame
  const d = g.getState().dialog
  g.setState({ dialog: { ...d, index: d.lines.length - 1 } })
  g.getState().choose(g.getState().dialog.choices.findIndex((c) => c.label === '啟動祭壇'))
})
await wait(400)
const hp1 = await ev(() => {
  const sw = window.__sw
  const b = sw.combat.units.find((u) => u.tag === 'boss')
  b.hp = Math.round(b.maxHp * 0.4)
  b.stun = 99
  sw.useGame.getState().saveGame()
  return JSON.parse(localStorage.getItem('starwish.save.v1')).bossHp
})
check('存檔記下 Boss 血量比例（約 40%）', hp1?.boss > 0.35 && hp1.boss < 0.45, JSON.stringify(hp1))
await page.reload({ waitUntil: 'load' })
await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 30000 })
await ev(() => window.__sw.useGame.getState().continueGame())
await ready()
await wait(2500)
const hp2 = await ev(() => {
  const sw = window.__sw
  for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
  for (const c of ['archer', 'mage', 'cleric', 'assassin']) if (!sw.progress.recruited.includes(c)) sw.cstate.recruitAlly(c)
  const q = sw.layout.stretch({ x: 25, z: -12 }) // 石環旁（舊座標）
  sw.runtime.player.x = q.x
  sw.runtime.player.z = q.z
  sw.story.interactWith('altar')
  const g = sw.useGame
  const d = g.getState().dialog
  g.setState({ dialog: { ...d, index: d.lines.length - 1 } })
  g.getState().choose(g.getState().dialog.choices.findIndex((c) => c.label === '啟動祭壇'))
  const b = sw.combat.units.find((u) => u.tag === 'boss')
  return b && { r: b.hp / b.maxHp, loaded: sw.progress.bossHp }
})
check('重新載入後再啟動祭壇：Boss 血量接續（約 40%）', !!hp2 && hp2.r > 0.35 && hp2.r < 0.45, JSON.stringify(hp2))
await ev(() => {
  const sw = window.__sw
  const b = sw.combat.units.find((u) => u.tag === 'boss')
  sw.actions.kill(b)
})
await wait(200)
const cleared = await ev(() => window.__sw.progress.bossHp.boss)
check('擊敗 Boss 後清除血量記錄', cleared === undefined, String(cleared))

// ───────────── 九、遠程隊友不一直逃、主角鎖定後自動追擊 ─────────────
await newGame('done', 0, 22)
const kite = await ev(async () => {
  const sw = window.__sw
  const hero = sw.combat.units[0]
  hero.hp = hero.maxHp = 100000
  const archer = sw.combat.units.find((u) => u.kind === 'ally' && u.classId === 'archer')
  archer.hp = archer.maxHp = 100000
  const wolf = sw.cstate.spawnEnemy({ name: '測試狼', color: '#999', species: 'wolf', x: archer.x + 1.2, z: archer.z, level: 3, tag: 'wild' })
  wolf.hp = wolf.maxHp = 100000
  wolf.targetId = archer.id
  let still = 0
  let total = 0
  let fled = 0
  let prev = { x: archer.x, z: archer.z }
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 100))
    const d = Math.hypot(archer.x - prev.x, archer.z - prev.z)
    prev = { x: archer.x, z: archer.z }
    total++
    if (d < 0.02) still++
    fled += d
  }
  const dmg = wolf.maxHp - wolf.hp
  wolf.alive = false
  wolf.deadTime = -1e6
  return { still, total, fled: +fled.toFixed(1), dmg }
})
check('遠程隊友被貼身後不會一直逃，站定還手', kite.still >= 20 && kite.dmg > 0, JSON.stringify(kite))

await newGame('done', 0, 22)
const chase = await ev(async () => {
  const sw = window.__sw
  const hero = sw.combat.units[0]
  hero.hp = hero.maxHp = 100000
  for (const u of sw.combat.units) if (u.kind === 'ally') (u.alive = false)
  const a = sw.cstate.spawnEnemy({ name: '近怪', color: '#999', species: 'wolf', x: hero.x, z: hero.z - 6, level: 3, tag: 'wild' })
  const b = sw.cstate.spawnEnemy({ name: '遠怪', color: '#999', species: 'wolf', x: hero.x + 7, z: hero.z - 5, level: 3, tag: 'wild' })
  for (const e of [a, b]) { e.hp = e.maxHp = 100000; e.stun = 99 }
  hero.targetId = a.id
  return { a: a.id, b: b.id }
})
const chase2 = await ev(async () => {
  const sw = window.__sw
  const hero = sw.combat.units[0]
  const [a, b] = sw.combat.units.filter((u) => u.team === 'enemy' && u.alive && u.name.endsWith('怪'))
  hero.targetId = a.id
  sw.runtime.chase = true // 已經在追近的那隻，再按一次才會換到下一隻
  sw.sim.cycleTarget() // 近 → 遠（兩隻都在 10 m 內）
  const locked = hero.targetId
  const t = sw.combat.units.find((u) => u.id === locked)
  const d0 = Math.hypot(t.x - hero.x, t.z - hero.z)
  await new Promise((r) => setTimeout(r, 4000))
  const d1 = Math.hypot(t.x - hero.x, t.z - hero.z)
  return { switched: locked !== a.id, d0: +d0.toFixed(1), d1: +d1.toFixed(1), dmg: t.maxHp - t.hp, range: hero.range }
})
check('Tab 換目標後，主角自動跑過去攻擊（不用手動走）', chase2.switched && chase2.d1 < chase2.range + 1.5 && chase2.dmg > 0, JSON.stringify(chase2))

// ───────────── 十、第二章新夥伴的提示 ─────────────
await newGame('c2_scout', 0, 6)
const valley = await ev(async () => (await import('/src/data/world.ts')).VALLEY_SPOTS)
const side0 = await ev(() => window.__sw.story.sideTarget())
check('第二章石碑之前：還沒有新夥伴箭頭', side0 === null, JSON.stringify(side0))
const unlock = await ev(async () => {
  const sw = window.__sw
  sw.progress.story.step = 'done'
  sw.story.interactWith('stele')
  const g = sw.useGame
  const lines = g.getState().dialog?.lines ?? []
  const d = g.getState().dialog
  // 把對話跳到最後再關閉，觸發 onEnd
  for (let i = 0; i < 12 && g.getState().dialog; i++) g.getState().advanceDialog()
  await new Promise((r) => setTimeout(r, 300))
  return { hint: lines.some((l) => l.includes('綠色箭頭')), step: sw.progress.story.step, toast: g.getState().toast?.text ?? null, side: sw.story.sideTarget() }
})
check('調查石碑：對話提到新夥伴與綠色箭頭', unlock.hint, JSON.stringify(unlock))
check('調查石碑後：跳出新夥伴出現的提示、副箭頭指向藥師', unlock.step === 'c2_hunt' && !!unlock.toast && unlock.toast.includes('新夥伴') && unlock.side?.name && Math.abs(unlock.side.x - valley.herb.x) < 0.1 && Math.abs(unlock.side.z - valley.herb.z) < 0.1, JSON.stringify(unlock))
const arrow = await ev(async () => {
  const { SPAWN } = await import('/src/data/world.ts')
  window.__sw.runtime.player.x = SPAWN.x
  window.__sw.runtime.player.z = SPAWN.z
  await new Promise((r) => setTimeout(r, 400))
  const el = document.querySelector('.quest-arrow.side')
  return el ? { hidden: el.hidden, text: el.textContent } : null
})
check('HUD 顯示綠色的新夥伴箭頭（含名字與距離）', !!arrow && arrow.hidden === false && /\d+ m/.test(arrow.text), JSON.stringify(arrow))
await ev(() => window.__sw.cstate.recruitAlly('apothecary'))
const side2 = await ev(() => { window.__sw.progress.story.step = 'c2_crystal'; return window.__sw.story.sideTarget() })
check('藥師加入後，箭頭改指向暗殺者（山谷西側）', !!side2 && Math.abs(side2.x - valley.shadow.x) < 0.1 && Math.abs(side2.z - valley.shadow.z) < 0.1, JSON.stringify(side2))
await shot('2_new_mate_arrow')

check('主控台沒有錯誤', errs.length === 0, errs.slice(0, 3).join(' | '))
const failed = results.filter((x) => !x.ok)
console.log(`結果：${results.length - failed.length}/${results.length} 通過`)
await browser.close()
process.exit(failed.length ? 1 : 0)
