// 霧隱古堡 Boss 新招式與狂暴的測試（本機 Edge 無頭，先開 dev server：port 5183，或用 QA_URL 指定）
//   node castle-moves-qa.mjs
// 用程式直接推進戰鬥（updateCombat），結果固定、不受畫面幀率影響。設計見 docs/castle-boss-moves.md。
// 檢查：紅圈顯示上限、每隻 Boss 一般／狂暴各至少 3 招且預兆至少 1 秒、魔像三階段、
//       擴散波、安全圈、追蹤圈、火痕、吸血、護盾、縮殼與殼爆、旗手、破招、自爆蝠、隊友躲圈。
import { chromium } from 'playwright-core'

const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok })
  console.log(ok ? '✔' : '✘', name, typeof detail === 'string' ? detail : JSON.stringify(detail))
}
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage()
const errs = []
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message))
page.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
const ev = (f, a) => page.evaluate(f, a)
const ready = () => page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 90000 })

await page.goto(URL_, { waitUntil: 'load' })
await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 60000 })
await ev(() => {
  for (const k of Object.keys(localStorage)) if (k.startsWith('starwish.save')) localStorage.removeItem(k)
  const sw = window.__sw
  const g = sw.useGame.getState()
  g.setProfile({ classId: 'knight', name: '測試' })
  g.startGame()
  g.setQuality('saver')
  for (const c of Object.keys(sw.progress.members)) sw.progress.members[c].level = 10
  for (const c of ['archer', 'mage', 'cleric']) sw.cstate.recruitAlly(c)
  sw.progress.story.step = 'done'
  sw.cstate.refreshParty()
  sw.useGame.setState({ dialog: null })
})
await ready()
await ev(() => window.__sw.travel.goCastle())
await ready()
await page.waitForTimeout(800)

// 測試工具：直接推進戰鬥、把某隻 Boss 放到隊伍旁邊
await ev(async () => {
  const sw = window.__sw
  const c = sw.combat
  const boss = await import('/src/game/combat/castleBoss.ts')
  const actions = await import('/src/game/combat/actions.ts')
  const party = () => c.units.filter((u) => u.team === 'party')
  const T = {
    boss,
    actions,
    step(sec, each) {
      const n = Math.round(sec * 60)
      for (let i = 0; i < n; i++) {
        sw.sim.updateCombat(1 / 60)
        if (each) each()
      }
    },
    heal() {
      for (const u of party()) {
        u.alive = true
        u.hp = u.maxHp
      }
    },
    prep(id, frac = 1) {
      const p = sw.progress
      c.units = c.units.filter((u) => !u.castle)
      for (const k of ['hazards', 'projectiles', 'zones']) c[k].length = 0
      p.castle.beaten = sw.castleData.CASTLE_BOSSES.map((b) => b.id).filter((x) => x !== id)
      const def = sw.castleData.CASTLE_BOSSES.find((b) => b.id === id)
      const b = sw.cstate.spawnCastleBoss(def, 10 + def.bonus)
      const at = { x: def.x + (id === 'golem' ? 6 : def.x > 0 ? -4 : 4), z: def.z + (id === 'golem' ? 0 : 3) }
      sw.runtime.player.x = at.x
      sw.runtime.player.z = at.z
      sw.runtime.path = null
      sw.cstate.placeParty(at, Math.PI)
      T.heal()
      for (const u of party()) Object.assign(u, { stun: 0, invuln: 0, targetId: null })
      b.hp = b.maxHp * frac
      b.targetId = 'hero'
      b.fought = true
      b.special = 0
      return b
    },
    /** 跑一段時間，記下出過的招、最短預兆（追蹤圈看固定後的秒數）、同時最多幾個圈、平均出招間隔 */
    moves(b, sec, frac) {
      const seen = new Set()
      const names = new Set()
      const times = []
      let minTel = 9
      let maxHz = 0
      let combo = b.combo
      T.step(sec, () => {
        T.heal()
        if (frac !== undefined && b.alive) b.hp = b.maxHp * frac
        if (b.combo !== combo) {
          combo = b.combo
          names.add(b.move)
          times.push(c.time)
        }
        for (const z of c.hazards)
          if (!seen.has(z)) {
            seen.add(z)
            if (z.shape !== 'safe') minTel = Math.min(minTel, z.follow ? (z.lockAt ?? 0) : z.total)
          }
        maxHz = Math.max(maxHz, c.hazards.length)
      })
      const gaps = times.slice(1).map((t, i) => t - times[i])
      return {
        names: [...names],
        minTel: +minTel.toFixed(2),
        maxHz,
        gap: gaps.length ? +(gaps.reduce((a, x) => a + x, 0) / gaps.length).toFixed(2) : null,
        enraged: b.enraged,
        phase: b.phase,
      }
    },
  }
  window.__T = T
})

// ───────── 一、紅圈顯示上限 ─────────
let r = await ev(async () => {
  const { prep } = window.__T
  const c = window.__sw.combat
  const b = prep('boar')
  // 等畫面更新的這兩幀，遊戲本身的迴圈也在跑：先讓豬王不能出招，免得多出圈
  Object.assign(b, { stun: 99, special: 99 })
  for (let i = 0; i < 40; i++) c.hazards.push({ owner: b, x: b.x + (i % 8), z: b.z + Math.floor(i / 8), radius: 0.4, delay: 9, total: 9, power: 0 })
  await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)))
  let shown = 0
  window.__sw.scene.traverse((o) => {
    if (o.userData?.hazard && o.visible) shown++
  })
  c.hazards.length = 0
  return { shown }
})
check('紅圈同時 40 個也全部畫得出來（原本上限 12）', r.shown === 40, r)

// ───────── 二、每隻 Boss 的招式 ─────────
for (const id of ['boar', 'bat', 'crab', 'crystal', 'lizard']) {
  r = await ev((id) => {
    const T = window.__T
    const normal = T.moves(T.prep(id), 40, 1)
    const angry = T.moves(T.prep(id, 0.45), 40, 0.45)
    return { normal, angry, fresh: angry.names.filter((n) => !normal.names.includes(n)) }
  }, id)
  check(`${id}：一般至少 3 招、預兆至少 1 秒`, r.normal.names.length >= 3 && r.normal.minTel >= 0.99, r.normal)
  // 規格的 3.5～4.5 秒是招式設定的冷卻（蓄力期間不倒數），實際出招到出招約 4.5～6 秒，比一般階段密
  check(`${id}：狂暴後至少 3 招、有新招、預兆至少 1 秒、出招比一般階段密（實際 ≤ 6.2 秒）`, r.angry.enraged && r.angry.names.length >= 3 && r.fresh.length > 0 && r.angry.minTel >= 0.99 && r.angry.gap <= 6.2 && r.angry.gap < r.normal.gap, { normalGap: r.normal.gap, ...r.angry })
}
r = await ev(() => {
  const T = window.__T
  const p0 = T.moves(T.prep('golem'), 40, 1)
  const p1 = T.moves(T.prep('golem', 0.6), 50, 0.6)
  const p2 = T.moves(T.prep('golem', 0.3), 40, 0.3)
  return { p0, p1, p2 }
})
check('魔像 66% 以上：三招輪流、沒有狂暴', r.p0.names.length >= 3 && !r.p0.enraged && r.p0.phase === 0 && r.p0.minTel >= 0.99, r.p0)
check('魔像 66%～33%：進第二階段，加入光束與追蹤落石（落石環保留、十字變米字），沒有狂暴', r.p1.phase === 1 && !r.p1.enraged && ['beam', 'track', 'rocks', 'cross8'].every((n) => r.p1.names.includes(n)) && r.p1.minTel >= 0.99, r.p1)
check('魔像 33% 以下：狂暴、連招，同時最多 64 個圈，實際出招間隔 ≤ 6.2 秒', r.p2.enraged && r.p2.names.length >= 2 && r.p2.minTel >= 0.99 && r.p2.maxHz <= 64 && r.p2.gap <= 6.2, r.p2)

// ───────── 三、新的圈 ─────────
r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('boar')
  b.stun = 99
  const h = c.units[0]
  // 每幀把血補滿、數這一幀有沒有掉血（血量有上限，不能用「先灌很多血」的方法）
  const run = (invuln) => {
    c.hazards.length = 0
    T.heal()
    h.invuln = invuln ? 5 : 0
    c.hazards.push({ owner: b, x: b.x, z: b.z, radius: 9, delay: 1, total: 1, power: 1.6, shape: 'wave', speed: 9 })
    let hits = 0
    T.step(2.2, () => {
      if (h.hp < h.maxHp) hits++
      h.hp = h.maxHp
      h.invuln = invuln ? 5 : 0
    })
    return hits
  }
  const d = Math.hypot(h.x - b.x, h.z - b.z)
  return { d: +d.toFixed(1), hits: run(false), dodged: run(true), left: c.hazards.length }
})
check('擴散波：波前經過時打中一次；翻滾無敵可以穿過；擴散完就消失', r.d < 9 && r.hits === 1 && r.dodged === 0 && r.left === 0, r)

r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('crystal')
  b.stun = 99
  const h = c.units[0]
  const run = (inside) => {
    c.hazards.length = 0
    T.heal()
    const s = inside ? { x: h.x, z: h.z, r: 2 } : { x: h.x + 5, z: h.z + 5, r: 2 }
    c.hazards.push({ owner: b, x: b.x, z: b.z, radius: 14, delay: 1, total: 1, power: 2.6, shape: 'pulse', safes: [s] })
    let loss = 0
    T.step(1.2, () => {
      for (const u of c.units) if (u.kind === 'ally') u.stun = 1
      loss += h.maxHp - h.hp
      h.hp = h.maxHp
    })
    return Math.round(loss)
  }
  return { safe: run(true), hurt: run(false) }
})
check('晶核脈衝：站在綠圈裡不受傷，綠圈外受傷', r.safe === 0 && r.hurt > 0, r)

r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const sw = window.__sw
  const b = T.prep('bat')
  b.stun = 99
  const h = c.units[0]
  c.hazards.length = 0
  c.hazards.push({ owner: b, x: h.x, z: h.z, radius: 2.6, delay: 3, total: 3, power: 2, follow: h, lockAt: 1 })
  const z = c.hazards[0]
  const x0 = h.x
  T.step(1.6, () => {
    sw.runtime.player.x = x0 + 3
  })
  const followed = Math.hypot(z.x - h.x, z.z - h.z)
  T.step(0.8)
  const lockX = z.x
  T.step(0.4, () => {
    sw.runtime.player.x = x0 + 8
  })
  return { followed: +followed.toFixed(2), moved: +(z.x - lockX).toFixed(2) }
})
check('回音標記：固定前跟著目標，倒數剩 1 秒後固定不動', r.followed < 0.6 && Math.abs(r.moved) < 0.01, r)

// ───────── 四、各 Boss 的招牌機制 ─────────
r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('boar', 0.45)
  let fire = 0
  T.step(20, () => {
    T.heal()
    b.hp = b.maxHp * 0.45
    fire = Math.max(fire, c.hazards.filter((z) => z.linger !== undefined && z.owner === b).length)
  })
  return { enraged: b.enraged, fire }
})
check('豬王狂暴：衝過的路留下火痕（持續傷害）', r.enraged && r.fire >= 3, r)

r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('bat', 0.45)
  T.step(0.5, T.heal)
  const mins = c.units.filter((u) => u.castle === 'minion' && u.alive && u.link?.kind === 'leech' && u.link.to === b.id)
  b.hp = b.maxHp * 0.3
  const before = b.hp
  T.boss.castleTick(b, 1)
  const gain = (b.hp - before) / b.maxHp
  for (const m of mins) Object.assign(m, { alive: false, hp: 0 })
  const before2 = b.hp
  T.boss.castleTick(b, 1)
  return { leech: mins.length, gain: +gain.toFixed(4), after: +((b.hp - before2) / b.maxHp).toFixed(4) }
})
check('夜翼狂暴：吸血蝠每隻每秒替領主回 0.4%，打倒後就停', r.leech >= 2 && Math.abs(r.gain - 0.004 * r.leech) < 0.001 && r.after === 0, r)

r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('crystal', 0.45)
  T.step(0.5, T.heal)
  const mins = c.units.filter((u) => u.castle === 'minion' && u.alive && u.link?.kind === 'guard')
  const on = T.boss.damageTakenMul(b)
  for (const m of mins) Object.assign(m, { alive: false, hp: 0 })
  return { guard: mins.length, on, off: T.boss.damageTakenMul(b) }
})
check('魔核狂暴：碎靈連線時魔核受到的傷害 ×0.8，碎靈都倒下就恢復', r.guard >= 2 && r.on === 0.8 && r.off === 1, r)

r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('crab', 0.45)
  let shell = null
  T.step(40, () => {
    T.heal()
    if (b.alive) b.hp = b.maxHp * 0.45
    if (!shell && b.shellT > 0) shell = { mul: T.boss.damageTakenMul(b), burst: c.hazards.filter((z) => z.owner === b && z.radius >= 5).map((z) => +z.delay.toFixed(2)) }
  })
  // 縮殼中被打倒：殼爆不能再傷人
  const b2 = T.prep('crab', 0.45)
  const h = c.units[0]
  // 打倒時也把手下清掉，之後主角掉的血只可能來自巨蟹留下的圈
  let dead = false
  let loss = 0
  T.step(40, () => {
    if (dead) loss += h.maxHp - h.hp
    T.heal()
    if (b2.alive && b2.shellT > 0 && !dead) {
      dead = true
      for (const u of c.units) if (u === b2 || u.castle === 'minion') Object.assign(u, { hp: 0, alive: false })
    } else if (b2.alive) b2.hp = b2.maxHp * 0.45
  })
  return { shell, deadLoss: dead ? Math.round(loss) : null }
})
check('巨蟹狂暴：縮殼時受到的傷害 ×0.2，結束時有半徑 5、至少 1 秒預兆的殼爆', r.shell && r.shell.mul === 0.2 && r.shell.burst.some((d) => d >= 0.99), r)
check('巨蟹在縮殼中被打倒：殼爆不會再傷人', r.deadLoss === 0, r)

r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('lizard', 0.45)
  T.step(0.5, T.heal)
  const banner = c.units.filter((u) => u.castle === 'minion' && u.alive && u.link?.kind === 'banner')
  const on = T.actions.atkOf(b) / b.atk
  for (const m of banner) Object.assign(m, { alive: false, hp: 0 })
  return { banner: banner.length, on: +on.toFixed(2), off: +(T.actions.atkOf(b) / b.atk).toFixed(2) }
})
check('督軍狂暴：旗手活著時攻擊 ×1.2，倒下就恢復', r.banner === 1 && r.on === 1.2 && r.off === 1, r)

r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('lizard')
  Object.assign(b, { combo: 1, special: 0 })
  let started = false
  let stun = 0
  T.step(3, () => {
    T.heal()
    if (!started && b.castKind === 'roar') {
      started = true
      const h = c.units[0]
      for (let i = 0; i < 40 && b.castKind === 'roar'; i++) T.actions.damage(h, b, 3)
      stun = b.stun // 破招當下的暈眩（跑完 3 秒時已經倒數完）
    }
  })
  return { started, stun: +stun.toFixed(2), kind: b.castKind, minions: c.units.filter((u) => u.castle === 'minion' && u.alive).length }
})
check('督軍威嚇：1.8 秒內打掉 8% 生命就破招，暈眩、沒有援軍', r.started && r.kind === '' && r.minions === 0 && r.stun > 0, r)

r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('golem', 0.3)
  T.step(0.5, T.heal)
  const bats = c.units.filter((u) => u.castle === 'minion' && u.alive && u.bomber)
  const h = c.units[0]
  const m = bats[0]
  if (!m) return { bats: 0 }
  b.stun = 99
  for (const o of bats.slice(1)) Object.assign(o, { alive: false, hp: 0 })
  m.x = h.x + 1
  m.z = h.z
  let fuse = null
  let gone = null
  T.step(3, () => {
    T.heal()
    const z = c.hazards.find((q) => q.owner === m)
    if (z && fuse === null) fuse = z.total
    if (gone === null && !m.alive) gone = c.time
  })
  return { bats: bats.length, fuse, gone: gone !== null }
})
check('魔像狂暴：自爆蝠靠近隊員後至少 1 秒才爆，爆完就消失', r.bats >= 2 && r.fuse >= 0.99 && r.gone, r)

// ───────── 五、隊友躲圈 ─────────
r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('crab')
  b.stun = 99
  const a = c.units.find((u) => u.kind === 'ally')
  c.hazards.length = 0
  c.hazards.push({ owner: b, x: a.x, z: a.z, radius: 2, delay: 1.2, total: 1.2, power: 1.5 })
  const z = c.hazards[0]
  T.step(1.1, T.heal)
  return { out: +(Math.hypot(a.x - z.x, a.z - z.z) - 2).toFixed(2) }
})
check('隊友：城堡 Boss 的紅圈生效前會走出圈外', r.out > 0, r)

// ───────── 六、審查後補的檢查 ─────────
r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('lizard', 0.45)
  T.step(0.5, T.heal)
  const h = c.units[0]
  const banner = c.units.filter((u) => u.castle === 'minion' && u.alive && u.link?.kind === 'banner')
  T.actions.enemyShot(b, h, 1, '#fff')
  const on = b.atkTimer / b.interval
  for (const m of banner) Object.assign(m, { alive: false, hp: 0 })
  T.actions.enemyShot(b, h, 1, '#fff')
  const off = b.atkTimer / b.interval
  c.projectiles.length = 0
  return { banner: banner.length, on: +on.toFixed(3), off: +off.toFixed(3) }
})
check('督軍狂暴：旗手活著時射擊間隔 ÷1.1（督軍是遠程），倒下就恢復', r.banner === 1 && Math.abs(r.on - 1 / 1.1) < 0.01 && r.off === 1, r)

// 脫戰回滿血：Boss 回到初始狀態（魔像回第一階段、手下的連線解除）
r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const leash = (b) => {
    Object.assign(b, { targetId: null, fought: false, x: b.homeX, z: b.homeZ })
    b.ai.returning = false
    T.step(6, () => {
      c.hush = 9
      b.targetId = null
      for (const u of c.units) if (u.team === 'party' || u.castle === 'minion') u.stun = 1
    })
    c.hush = 0
  }
  const g = T.prep('golem', 0.6)
  T.step(0.3, T.heal)
  const before = g.phase
  leash(g)
  const golem = { before, after: g.phase, hp: +(g.hp / g.maxHp).toFixed(2) }
  const b = T.prep('crystal', 0.45)
  T.step(0.5, T.heal)
  const guards = c.units.filter((u) => u.castle === 'minion' && u.alive && u.link?.kind === 'guard').length
  leash(b)
  return { golem, guards, enraged: b.enraged, mul: T.boss.damageTakenMul(b), links: c.units.filter((u) => u.link).length }
})
check('魔像在第二階段脫戰、回滿血後，回到第一階段', r.golem.before === 1 && r.golem.after === 0 && r.golem.hp >= 0.98, r.golem)
check('魔核狂暴後脫戰、回滿血：碎靈的連線解除，不再減傷', r.guards >= 2 && !r.enraged && r.mul === 1 && r.links === 0, r)

// 隊友站在一串裂地上：要走到所有圈外，不能在兩圈之間來回彈
r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('crab')
  b.stun = 99
  const allies = c.units.filter((u) => u.kind === 'ally')
  // 三種擺法：在第 2 圈裡偏一點、剛好站在第 2 圈圈心、十字地裂的交叉點
  const layouts = {
    line: (a) => [0, 1, 2, 3, 4].map((k) => ({ x: a.x - 2.2 + 2.4 * k, z: a.z, k })),
    center: (a) => [0, 1, 2, 3, 4].map((k) => ({ x: a.x - 2.4 + 2.4 * k, z: a.z, k })),
    cross: (a) => [-2, -1, 1, 2].flatMap((k) => [{ x: a.x + 2.4 * k, z: a.z, k: Math.abs(k) }, { x: a.x, z: a.z + 2.4 * k, k: Math.abs(k) }]).concat([{ x: a.x, z: a.z, k: 0 }]),
  }
  const out = {}
  for (const [name, lay] of Object.entries(layouts))
    for (const a of allies) {
      T.heal()
      c.hazards.length = 0
      for (const p of lay(a)) c.hazards.push({ owner: b, x: p.x, z: p.z, radius: 1.8, delay: 1.1 + p.k * 0.12, total: 1.1 + p.k * 0.12, power: 1.5 })
      let hits = 0
      T.step(2, () => {
        if (a.hp < a.maxHp) hits++
        T.heal()
        b.stun = 99
      })
      out[`${name}:${a.classId}`] = hits
    }
  return { hits: Object.values(out).reduce((s, x) => s + x, 0), out }
})
check('隊友：站在一串連續的紅圈上（偏一點、圈心、十字交叉），也能在生效前走到所有圈外', r.hits === 0, r)

// 豬王倒下：地上的火痕跟著消失，不會再燒人
r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const sw = window.__sw
  const b = T.prep('boar', 0.45)
  const h = c.units[0]
  // 一看到燒起來的火痕就停（之後再推進，火會先燒完）
  let fire = null
  for (let i = 0; i < 200 && !fire; i++) {
    T.step(0.1, () => {
      T.heal()
      if (b.alive) b.hp = b.maxHp * 0.45
    })
    fire = c.hazards.find((z) => z.owner === b && z.linger !== undefined && z.delay <= 0 && z.linger > 3) ?? null
  }
  if (!fire) return { fire: false }
  const atKill = { linger: +fire.linger.toFixed(2), total: c.hazards.length }
  for (const u of c.units) if (u.castle) Object.assign(u, { alive: false, hp: 0 })
  let loss = 0
  T.step(0.1)
  atKill.afterTick = c.hazards.length
  atKill.still = c.hazards.includes(fire)
  T.step(1.4, () => {
    sw.runtime.player.x = h.x = fire.x
    sw.runtime.player.z = h.z = fire.z
    loss += h.maxHp - h.hp
    h.hp = h.maxHp
  })
  return { fire: true, atKill, left: c.hazards.filter((z) => z.owner === b).length, loss: Math.round(loss) }
})
check('豬王倒下後，火痕立刻消失、不再傷人', r.fire && r.left === 0 && r.loss === 0, r)

// 連線的手下（碎靈、旗手都是遠程）被貼身時不後退：不然近戰追不到、戰鬥拖很久
r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const sw = window.__sw
  const b = T.prep('crystal', 0.45)
  T.step(0.5, T.heal)
  b.stun = 99
  const m = c.units.find((u) => u.castle === 'minion' && u.alive && u.link?.kind === 'guard')
  if (!m) return { guard: false }
  const h = c.units[0]
  const x0 = m.x
  const z0 = m.z
  // 主角固定站在碎靈旁 1.6 m（不要每幀跟著碎靈移，不然碰撞推擠會累積）
  const hx = m.x + 1.6
  const hz = m.z
  T.step(1.2, () => {
    T.heal()
    sw.runtime.player.x = h.x = hx
    sw.runtime.player.z = h.z = hz
    for (const u of c.units) if (u.team === 'party') u.stun = 1
  })
  // 後退 = 離主角越來越遠；其他小移動（推擠、轉向）不算
  return { guard: true, ranged: m.ranged, moved: +Math.hypot(m.x - x0, m.z - z0).toFixed(2), away: +(Math.hypot(m.x - hx, m.z - hz) - Math.hypot(x0 - hx, z0 - hz)).toFixed(2) }
})
check('魔核的碎靈（遠程、有連線）被貼身時不會後退', r.guard && r.away < 0.3, r)

// 連線的手下只有一般手下一半的生命：設計上是「快點打掉」的目標，不是要磨很久
r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('crystal')
  b.stun = 99
  T.boss.callMinions(b, 1)
  const plain = c.units.find((u) => u.castle === 'minion' && u.alive && !u.link)
  b.enraged = true
  T.boss.callMinions(b, 1)
  const linked = c.units.find((u) => u.castle === 'minion' && u.alive && u.link)
  if (!plain || !linked) return { plain: !!plain, linked: !!linked }
  return { ratio: +(linked.maxHp / plain.maxHp).toFixed(2), full: linked.hp === linked.maxHp }
})
check('連線的手下（吸血蝠、碎靈、旗手）生命是一般手下的一半、出場時滿血', r.ratio === 0.5 && r.full, r)

// 星晶連擊：外圈落下後，至少還有 1.2 秒從中央走出去
r = await ev(() => {
  const T = window.__T
  const c = window.__sw.combat
  const b = T.prep('crystal', 0.45)
  T.step(0.3, T.heal)
  c.hazards.length = 0
  Object.assign(b, { combo: 0, special: 0, castT: 0, stun: 0 })
  let got = null
  T.step(3, () => {
    T.heal()
    if (!got && b.move === 'ringfall') got = c.hazards.filter((z) => z.owner === b).map((z) => z.total)
  })
  if (!got) return { ringfall: false }
  return { ringfall: true, window: +(Math.max(...got) - Math.min(...got)).toFixed(2) }
})
check('魔核星晶連擊：外圈落下後至少 1.2 秒才落中央', r.ringfall && r.window >= 1.2, r)

check('沒有頁面錯誤', errs.length === 0, errs.slice(0, 5))
const bad = results.filter((x) => !x.ok).length
console.log(`\n${results.length - bad}/${results.length} 通過`)
await browser.close()
process.exit(bad ? 1 : 0)
