// 主角選目標、視野（偵測距離）、對話中停戰的測試（本機 Edge 無頭，先開 dev server：port 5183）
//   node engage-qa.mjs [標籤]
// 檢查：主角站著會自動打隊友在打的怪、不再咬著遠處的怪；換目標只在交戰中的怪之間換；撤退後不會自己跑回去；
//       不會自動走進紅圈；怪物偵測距離變小、隊友不會先引到怪也不會搶先出手；對話中不會被鎖定也不會受傷。
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const [, , label = 'engage'] = process.argv
const OUT = fileURLToPath(new URL(`../../docs/engage-qa/${label}/`, import.meta.url))
mkdirSync(OUT, { recursive: true })
const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(ok ? '✔' : '✘', name, typeof detail === 'string' ? detail : JSON.stringify(detail))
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
const shot = (n) => page.screenshot({ path: OUT + n + '.png' })

await ev(() => {
  localStorage.removeItem('starwish.save.v1')
  const sw = window.__sw
  sw.useGame.getState().setProfile({ classId: 'knight', name: '測試' })
  sw.useGame.getState().startGame()
  for (const c of ['archer', 'mage', 'cleric']) sw.cstate.recruitAlly(c)
  sw.progress.story.step = 'done'
  sw.useGame.setState({ dialog: null })
})
await page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 60000 })
// 測試場地：四周 16 m 都走得通、也不在安全區的空地（舊座標 (15, 15)，用 sw.layout.stretch 換成世界座標）
// （怪放到牆後面主角走不過去、放進安全區怪會直接脫戰，測到的就不是選目標的規則；下面的「場地檢查」會抓出來）
const base = await ev(() => window.__sw.layout.stretch({ x: 15, z: 15 }))
await ev((base) => {
  const sw = window.__sw
  for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
  sw.runtime.path = sw.nav.findPath(sw.runtime.player, base)
}, base)
await page.waitForFunction(() => !window.__sw.runtime.path, null, { timeout: 120000 })
const unreachable = []

/**
 * 重設場面：主角回到固定位置、隊友排在身後，放上指定的怪。
 * foes: { dx, dz, on（誰被鎖定：'hero' / 'ally' / null）, speed, atk, fought, wild }；wild = 一般野怪（有偵測距離、會脫戰）
 */
const setup = async (foes, opt = {}) => {
  const ids = await place(foes, opt)
  const bad = await ev(async (ids) => {
    const sw = window.__sw
    const { inSafeZone } = await import('/src/data/world.ts')
    if (inSafeZone(sw.runtime.player.x, sw.runtime.player.z)) return [['主角在安全區']]
    return ids
      .map((id) => sw.combat.units.find((u) => u.id === id))
      .filter((w) => {
        const p = sw.nav.findPath(sw.runtime.player, w)
        const e = p?.[p.length - 1]
        return !e || Math.hypot(e.x - w.x, e.z - w.z) > 1 || inSafeZone(w.x, w.z)
      })
      .map((w) => [+w.x.toFixed(1), +w.z.toFixed(1)])
  }, ids)
  unreachable.push(...bad)
  return ids
}
const place = (foes, opt) =>
  ev(
    ({ foes, opt, base }) => {
      const sw = window.__sw
      const c = sw.combat
      const h = c.units[0]
      for (const u of c.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6), (u.targetId = null)
      c.projectiles.length = 0
      c.zones.length = 0
      c.hazards.length = 0
      c.retreat = false
      c.leaving = 0
      sw.useGame.setState({ dialog: null })
      const r = sw.runtime
      r.path = null
      r.approach = false
      r.chase = false
      r.queuedSkill = null
      r.player.x = h.x = base.x
      r.player.z = h.z = base.z
      r.player.facing = 0
      h.targetId = null
      let i = 0
      for (const u of c.units) {
        if (u.team !== 'party') continue
        u.alive = true
        u.hp = u.maxHp = 100000
        u.mp = u.maxMp
        u.cooldowns.fill(0)
        u.gcd = 0
        u.atkTimer = 0
        u.stun = 0
        if (u.kind === 'ally') {
          u.x = h.x - 1.5 + i * 1.5
          u.z = h.z + (opt.allyZ ?? -2)
          u.targetId = null
          u.ai.path = null
          i++
        }
      }
      const ally = c.units.find((u) => u.kind === 'ally')
      // 要測「對話中」就在放怪的同一個畫面開對話：晚一個畫面，靠得近的怪就已經先鎖定了
      if (opt.talk) sw.useGame.getState().openDialog({ speaker: '測試', lines: ['一', '二', '三'], index: 0 })
      return foes.map((f, n) => {
        const w = sw.cstate.spawnEnemy({ name: '假怪' + (n + 1), color: '#999', species: f.species ?? 'slime', x: h.x + f.dx, z: h.z + f.dz, level: 3, tag: 'wild' })
        w.hp = w.maxHp = 1e7
        w.atk = f.atk ?? 0
        w.moveSpeed = f.speed ?? 0
        w.respawns = f.wild !== false
        w.respawnTime = 1e9
        w.special = 1e9
        w.homeX = w.x
        w.homeZ = w.z
        // 不閒逛：野怪平常會在原地附近走動（最遠 2.2 m），會自己走出或走進偵測距離，結果就不準了
        w.ai.wander = 1e9
        w.ai.wx = w.x
        w.ai.wz = w.z
        w.targetId = f.on === 'hero' ? h.id : f.on === 'ally' ? ally.id : null
        w.fought = !!f.fought
        return w.id
      })
    },
    { foes, opt, base },
  )
/** 取樣：主角的目標、與每隻怪的距離、每隻怪的掉血量 */
const look = (ids) =>
  ev((ids) => {
    const sw = window.__sw
    const h = sw.combat.units[0]
    const f = ids.map((id) => sw.combat.units.find((u) => u.id === id))
    return {
      target: ids.indexOf(h.targetId),
      d: f.map((w) => +Math.hypot(w.x - h.x, w.z - h.z).toFixed(1)),
      dmg: f.map((w) => w.maxHp - w.hp),
      on: f.map((w) => w.targetId),
      approach: sw.runtime.approach,
      chase: sw.runtime.chase,
      retreat: sw.combat.retreat,
    }
  }, ids)

// ───────── 一、主角會打隊友正在打的怪 ─────────
let ids = await setup([{ dx: 0, dz: 6.5, on: 'ally', fought: true }])
await wait(3500)
let r = await look(ids)
check('隊友在打 6.5 m 外的怪：主角站著會自己跑過去打', r.target === 0 && r.d[0] < 2.6, r)
await shot('1_auto_engage')

// 原本鎖定遠處還沒開打的怪（自動鎖定，不是正在追）→ 改打隊友在打的
ids = await setup([{ dx: 0, dz: 11 }, { dx: 3, dz: 4, on: 'ally', fought: true }])
await ev((id) => void (window.__sw.combat.units[0].targetId = id), ids[0])
await wait(3000)
r = await look(ids)
check('原本鎖定遠處沒開打的怪：改成打隊友正在打的那隻', r.target === 1 && r.d[1] < 2.6 && r.on[0] === null, r)

// 兩隻都在交戰：打不到遠的，就打眼前的
ids = await setup([{ dx: 0, dz: 9, on: 'hero', fought: true }, { dx: 1.2, dz: 1.2, on: 'ally', fought: true }])
await ev((id) => void (window.__sw.combat.units[0].targetId = id), ids[0])
await wait(1500)
r = await look(ids)
check('遠近兩隻都在交戰：改打眼前打得到的', r.target === 1, r)

// 首領在遠處、小怪在眼前
ids = await setup([{ dx: 0, dz: 9.5, on: 'hero', fought: true }, { dx: 1.2, dz: 1.2, on: 'hero', fought: true }])
await ev((id) => void (window.__sw.combat.units.find((u) => u.id === id).tier = 'boss'), ids[0])
await wait(1500)
r = await look(ids)
check('首領還在 9 m 外：先打眼前的小怪', r.target === 1, r)

// 怪被隊友打退、剛好超過界線：目標不能在小怪和首領之間來回跳
ids = await setup([{ dx: 2.5, dz: 0, on: 'hero', fought: true }, { dx: 0, dz: 7, on: 'hero', fought: true }])
r = await ev(async (ids) => {
  const sw = window.__sw
  const h = sw.combat.units[0]
  const [w, boss] = ids.map((id) => sw.combat.units.find((u) => u.id === id))
  boss.tier = 'boss'
  for (const u of sw.combat.units) if (u.team === 'party') u.stun = 5 // 全隊不動，由測試控制距離
  await new Promise((res) => setTimeout(res, 300))
  const seq = []
  for (const x of [2.5, 3.6, 3.3, 4.2, 5.2, 3.4]) {
    w.x = h.x + x
    await new Promise((res) => setTimeout(res, 150))
    seq.push(ids.indexOf(h.targetId))
  }
  w.x = h.x + 6.5 // 真的離很遠了：才換成首領
  await new Promise((res) => setTimeout(res, 150))
  const far = ids.indexOf(h.targetId)
  boss.z = h.z + 8.8 // 首領被打退到界線外一點：不換回小怪
  await new Promise((res) => setTimeout(res, 150))
  return { seq, far, bossPushed: ids.indexOf(h.targetId) }
}, ids)
check('怪被打退一小段：目標不會在小怪和首領之間來回跳', r.seq.every((x) => x === 0) && r.far === 1 && r.bossPushed === 1, r)
await ev(() => window.__sw.combat.units.forEach((u) => (u.stun = 0)))

// ───────── 二、換目標 ─────────
const cycle = () => ev(() => window.__sw.sim.cycleTarget())
ids = await setup([{ dx: 0, dz: 3.8 + 1 }, { dx: 4, dz: 5, on: 'ally', fought: true }, { dx: -3, dz: 7, on: 'ally', fought: true }])
const hasCycle = await ev(() => typeof window.__sw.sim.cycleTarget === 'function')
check('測試掛鉤：cycleTarget 可以呼叫', hasCycle)
// 固定主角，只看選到誰（暈眩時不會移動）
await ev(() => void (window.__sw.combat.units[0].stun = 99))
const picks = []
for (let i = 0; i < 4; i++) {
  await cycle()
  picks.push((await look(ids)).target)
  await wait(120)
}
check('有怪在交戰：換目標只在交戰中的怪之間輪流，不選還沒開打的', picks.join() === '1,2,1,2' , picks)
await ev(() => void (window.__sw.combat.units[0].stun = 0))

ids = await setup([{ dx: 0, dz: 5 }, { dx: 2, dz: 8 }, { dx: 0, dz: 15 }])
await ev(() => void (window.__sw.combat.units[0].stun = 99))
await wait(3100) // 換目標的記憶只留 3 秒
const picks2 = []
for (let i = 0; i < 4; i++) {
  await cycle()
  picks2.push((await look(ids)).target)
  await wait(120)
}
check('都還沒開打：只在附近的怪之間輪流，15 m 外的不會被選到', picks2.join() === '0,1,0,1', picks2)
await ev(() => void (window.__sw.combat.units[0].stun = 0))

ids = await setup([{ dx: 0, dz: 15 }])
await cycle()
r = await look(ids)
check('只有 15 m 外的怪：換目標不會鎖定', r.target === -1, r)

// 玩家自己選的（正在追）不會被自動換掉
ids = await setup([{ dx: 0, dz: 9 }, { dx: 5, dz: 3, on: 'ally', fought: true }])
await ev((id) => {
  const sw = window.__sw
  sw.combat.units[0].targetId = id
  sw.runtime.chase = true
  sw.runtime.approach = true
}, ids[0])
await wait(3000)
r = await look(ids)
check('玩家自己點選的怪：照樣追過去，不會被自動換掉', r.target === 0 && r.d[0] < 2.6 && r.dmg[0] > 0, r)

// ───────── 三、按技能時的自動選擇 ─────────
ids = await setup([{ dx: 0, dz: 4 }, { dx: 3, dz: 6.5, on: 'ally', fought: true }])
r = await ev((ids) => {
  const sw = window.__sw
  const h = sw.combat.units[0]
  h.targetId = null
  sw.sim.heroCast(0)
  return ids.indexOf(h.targetId)
}, ids)
check('沒有目標就按技能：選交戰中的怪，不選旁邊還沒開打的', r === 1, String(r))

// ───────── 四、撤退與危險區 ─────────
ids = await setup([{ dx: 0, dz: 3.5, on: 'hero', fought: true }])
const ret = await ev(
  async ({ ids, base }) => {
    const sw = window.__sw
    const h = sw.combat.units[0]
    const w = sw.combat.units.find((u) => u.id === ids[0])
    for (const u of sw.combat.units) if (u.kind === 'ally') u.stun = 9 // 隊友先別動手，免得假怪被打退
    // 走到離怪 7 m 左右的地方停下（還在自動上前的 8 m 內）；跟點地面一樣先取消自動接近
    sw.runtime.approach = false
    sw.runtime.path = sw.nav.findPath(sw.runtime.player, { x: base.x, z: base.z - 3 })
    await new Promise((res) => {
      const t0 = performance.now()
      const tick = () => (!sw.runtime.path || performance.now() - t0 > 6000 ? res() : setTimeout(tick, 50))
      tick()
    })
    const retreat = sw.combat.retreat
    const d0 = Math.hypot(w.x - h.x, w.z - h.z)
    await new Promise((res) => setTimeout(res, 2500))
    return { retreat, d0: +d0.toFixed(1), d1: +Math.hypot(w.x - h.x, w.z - h.z).toFixed(1) }
  },
  { ids, base },
)
check('撤退後停下來：主角不會自己跑回去打', ret.retreat && ret.d0 < 8 && Math.abs(ret.d1 - ret.d0) < 0.3, ret)

ids = await setup([{ dx: 0, dz: 6, on: 'hero', fought: true }])
await ev((id) => {
  const sw = window.__sw
  const w = sw.combat.units.find((u) => u.id === id)
  // 隊友先別動手：假怪不會走路，會被打得一直往後退
  for (const u of sw.combat.units) if (u.kind === 'ally') u.stun = 5
  sw.combat.hazards.push({ owner: w, x: w.x, z: w.z - 2, radius: 2, delay: 2.5, total: 2.5, power: 0 })
}, ids[0])
await wait(1800)
const before = await look(ids)
await wait(3000)
const after = await look(ids)
check('前面有紅圈：先不走進去；紅圈結束才上前', before.d[0] > 5.5 && after.d[0] < 2.6, { before: before.d, after: after.d })

// ───────── 五、視野（偵測距離） ─────────
for (const [d, seen] of [
  [4.2, false],
  [3, true],
]) {
  ids = await setup([{ dx: 0, dz: d }])
  await ev(() => void (window.__sw.combat.hush = 0))
  await wait(700)
  r = await look(ids)
  check(`普通怪離主角 ${d} m：${seen ? '會' : '不會'}發現隊伍`, (r.on[0] !== null) === seen, r)
}
// 隊友在怪旁邊 2.8 m（主角 6 m）：隊友不會替主角引怪
ids = await setup([{ dx: 0, dz: 8 }])
r = await ev(async (ids) => {
  const sw = window.__sw
  const w = sw.combat.units.find((u) => u.id === ids[0])
  const a = sw.combat.units.find((u) => u.kind === 'ally')
  let hit = false
  for (let i = 0; i < 20; i++) {
    a.x = w.x
    a.z = w.z - 2.8 // 每次都放回怪旁邊（隊友會想走回主角身邊）
    await new Promise((res) => setTimeout(res, 50))
    if (w.targetId !== null) hit = true
  }
  return { hit, d: +Math.hypot(a.x - w.x, a.z - w.z).toFixed(1) }
}, ids)
check('隊友離怪 2.8 m（主角較遠）：怪不會被隊友引來', !r.hit, r)

// ───────── 六、第一下留給主角 ─────────
// 玩家主動去打還沒開打的怪：主角打到之前，隊友（弓箭手、法師射程更遠）不能先出手
ids = await setup([{ dx: 0, dz: 9.5 }])
r = await ev(async (ids) => {
  const sw = window.__sw
  const h = sw.combat.units[0]
  const w = sw.combat.units.find((u) => u.id === ids[0])
  sw.sim.cycleTarget()
  let first = null
  const t0 = performance.now()
  while (performance.now() - t0 < 5000 && !first) {
    await new Promise((res) => requestAnimationFrame(res))
    if (w.hp < w.maxHp) first = { heroAnim: +h.attackAnim.toFixed(2), d: +Math.hypot(w.x - h.x, w.z - h.z).toFixed(1), allyShots: sw.combat.projectiles.filter((p) => p.owner.kind === 'ally').length }
  }
  const hp1 = w.hp
  await new Promise((res) => setTimeout(res, 2500))
  return { first, later: hp1 - w.hp, allies: sw.combat.units.filter((u) => u.kind === 'ally' && u.targetId === w.id).length }
}, ids)
check('主角去打怪：第一下是主角打的，隊友沒有搶先', !!r.first && r.first.heroAnim > 0 && r.first.d < 2.6 && r.first.allyShots === 0, r)
check('主角打到之後：隊友全部加入', r.allies === 3 && r.later > 0, r)

// 怪物先發現隊伍但還沒出手：隊友等一下；有人被打到就馬上反擊
ids = await setup([{ dx: 0, dz: 3, speed: 0 }])
await ev(() => {
  const sw = window.__sw
  sw.combat.hush = 0
  sw.combat.units[0].stun = 99 // 主角先不動，只看隊友
})
r = await ev(async (ids) => {
  const sw = window.__sw
  const w = sw.combat.units.find((u) => u.id === ids[0])
  await new Promise((res) => setTimeout(res, 1200))
  const early = { dmg: w.maxHp - w.hp, on: w.targetId, awake: +(w.awake ?? -1).toFixed(1) }
  await new Promise((res) => setTimeout(res, 3500))
  return { early, late: w.maxHp - w.hp }
}, ids)
check('怪物發現隊伍、還沒出手：隊友先不動手', r.early.on !== null && r.early.dmg === 0, r)
check('過了 2 秒主角還沒出手：隊友會自己開打（不會一直站著）', r.late > 0, r)
await ev(() => void (window.__sw.combat.units[0].stun = 0))

ids = await setup([{ dx: 0, dz: 9.5, on: 'ally' }, { dx: 0.5, dz: 14, on: null }])
r = await ev(async (ids) => {
  const sw = window.__sw
  const h = sw.combat.units[0]
  h.stun = 99
  const w = sw.combat.units.find((u) => u.id === ids[0])
  w.fought = true // 已經打到隊友
  h.targetId = ids[1]
  sw.runtime.chase = true // 玩家追著另一隻還沒開打的怪
  await new Promise((res) => setTimeout(res, 3000))
  h.stun = 0
  return { dmgFight: w.maxHp - w.hp, dmgIdle: sw.combat.units.find((u) => u.id === ids[1]).maxHp - sw.combat.units.find((u) => u.id === ids[1]).hp }
}, ids)
check('主角鎖定沒開打的遠怪時：隊友照樣反擊正在打隊伍的怪，也不會先惹遠怪', r.dmgFight > 0 && r.dmgIdle === 0, r)

// ───────── 七、對話中 ─────────
const openDialog = () => ev(() => window.__sw.useGame.getState().openDialog({ speaker: '測試', lines: ['一', '二', '三'], index: 0 }))
ids = await setup([{ dx: 0, dz: 2.5, speed: 3, atk: 500 }], { talk: true })
await wait(2500)
r = await look(ids)
let hp = await ev(() => window.__sw.combat.units.filter((u) => u.team === 'party').every((u) => u.hp === u.maxHp))
check('對話中：2.5 m 外的怪不會鎖定任何人、隊伍沒受傷、隊友也沒出手', r.on[0] === null && hp && r.dmg[0] === 0, r)
await shot('2_dialog_safe')
await ev(() => window.__sw.useGame.getState().closeDialog())
await wait(700)
r = await look(ids)
check('對話剛結束：還有一點緩衝，不會馬上被鎖定', r.on[0] === null, r)
await wait(1600)
r = await look(ids)
check('緩衝結束後：靠太近的怪恢復正常偵測', r.on[0] !== null, r)

// 交戰中開啟對話：怪停手、雙方都不受傷；結束後繼續打
ids = await setup([{ dx: 0, dz: 1.6, speed: 3, atk: 500, on: 'hero', fought: true, wild: false }])
await wait(1500)
await openDialog()
await wait(900) // 等已經飛出去的攻擊落地
r = await ev(async (ids) => {
  const sw = window.__sw
  const w = sw.combat.units.find((u) => u.id === ids[0])
  const party = sw.combat.units.filter((u) => u.team === 'party')
  sw.combat.hazards.push({ owner: w, x: party[0].x, z: party[0].z, radius: 3, delay: 0.5, total: 0.5, power: 5 })
  const hp0 = party.reduce((n, u) => n + u.hp, 0)
  const w0 = w.hp
  await new Promise((res) => setTimeout(res, 2500))
  const out = { lost: hp0 - party.reduce((n, u) => n + u.hp, 0), dealt: w0 - w.hp, hazards: sw.combat.hazards.length, on: w.targetId }
  sw.combat.hazards.length = 0
  return out
}, ids)
check('交戰中開啟對話：雙方停手、紅圈暫停、怪物原地等', r.lost <= 0 && r.dealt === 0 && r.hazards === 1 && r.on !== null, r)
await ev(() => window.__sw.useGame.getState().closeDialog())
const d0 = (await look(ids)).dmg[0]
await wait(2500)
check('對話結束：戰鬥繼續', (await look(ids)).dmg[0] > d0)

check('場地檢查：所有假怪都放在走得到、不是安全區的地方', unreachable.length === 0, unreachable)
check('主控台沒有錯誤', errs.length === 0, errs.slice(0, 3).join(' | '))
const failed = results.filter((x) => !x.ok)
console.log(`結果：${results.length - failed.length}/${results.length} 通過`)
await browser.close()
process.exit(failed.length ? 1 : 0)
