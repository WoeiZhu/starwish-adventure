// 練等節奏估算（設計 6.3：每個新區域練等約 1.5～2 小時）。本機 Edge 無頭，先開 dev server，或用 QA_URL 指定。
//   node pace-qa.mjs
//   環境變數：RUNS（每種怪打幾場，預設 10）、SKILLS=1（技能點也點滿；預設不點）
// 練等節奏靠升級曲線（progress.ts 的 expToNext，15 級起乘倍率）而不是怪物經驗：怪物經驗 16 + 12·L 不打折，
// 所以打低級怪不會比打新區域的怪更划算（檢查「經驗單調」與「刷山谷不會比高原快」）。
// 方法：
//   1. 每個新區域取中間等級（高原 18、荒原 26、海岸 35、巨樹 45）：戰士加弓手、法師、牧師，全員設成該等級，
//      三格裝備都用 makeItem(該等級、稀有品質)（等於 rollItem 抽到稀有）；
//   2. 該區三種一般怪（frontier.ts 的非精英營地物種）各打 RUNS 場，直接推進 sim.updateCombat(1/60)，量平均擊殺秒數 TTK
//      （怪物從 SIGHT.normal 公尺外朝隊伍衝過來開始算，到倒下為止）；
//   3. 對照組：LV.6 隊伍（同樣的裝備規則）打 LV.6 森林哥布林；
//   4. 預估時數 = Σ_{L=區域最低..區域最高−1} ⌈expToNext(L) ÷ enemyStats(L).exp⌉ × (TTK + 8 秒) ÷ 3600（expToNext 是新曲線）；
//   5. 刷山谷：主角 LV.18 隊伍打山谷 LV.14 一般怪量 TTK，和打高原一般怪比「每升一級要幾分鐘」（同樣的 TTK + 8 秒模型）。
// 戰鬥是真的：隊友 AI、技能、怪物 AI 都走 updateCombat；主角站定普攻、技能好了就放（和 balance-qa 一樣），隊伍血量低於四成就補滿（只量擊殺時間）。
// 每場開打前把 Math.random 換成固定種子的亂數（暴擊、掉落、AI 隨機），所以同一份程式碼連跑兩次的數字完全一樣。
// 每項檢查印一行 ✔／✘；最後一行 `pace-qa: <通過>/<總數>`，有失敗時 exit code 1。
import { chromium } from 'playwright-core'

const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const RUNS = Number(process.env.RUNS ?? 10)
const SKILLS = process.env.SKILLS === '1'
const BAND_TTK = [0.6, 1.6]
const BAND_HOURS = [1.5, 2]
const SETTLE = 8 // 每場之間走路、拾取、找下一群的秒數（設計規定的固定值）
const REGIONS = [
  { id: 'highland', name: '星見高原', mid: 18 },
  { id: 'wasteland', name: '古堡荒原', mid: 26 },
  { id: 'coast', name: '星砂海岸', mid: 35 },
  { id: 'worldtree', name: '世界巨樹', mid: 45 },
]

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok })
  console.log(ok ? '✔' : '✘', name, typeof detail === 'string' ? detail : JSON.stringify(detail))
}

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const page = await (await browser.newContext({ viewport: { width: 640, height: 360 } })).newPage()
const errs = []
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message))
page.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
await page.goto(URL_, { waitUntil: 'load' })
await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 60000 })
await page.evaluate(() => {
  for (const k of Object.keys(localStorage)) if (k.startsWith('starwish.save')) localStorage.removeItem(k)
  const sw = window.__sw
  const g = sw.useGame.getState()
  g.setProfile({ classId: 'knight', name: '測試' })
  g.startGame()
  g.setQuality('saver')
  sw.progress.story.step = 'done'
  sw.useGame.setState({ dialog: null })
})
await page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 90000 })

// 頁面內的共用函式（轉成字串送進頁面；不能引用外面的變數）
const LIB = `
  const sw = window.__sw
  const c = sw.combat
  const p = sw.progress
  const CLASSES = ['knight', 'archer', 'mage', 'cleric']
  const mulberry = (a) => () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  // 全員設成 level、裝備 = 該等級的稀有品質三件；skills = true 時技能點也點滿
  const setupParty = (level, skills, TREES) => {
    for (const k of CLASSES) {
      if (k !== 'knight') sw.cstate.recruitAlly(k)
    }
    p.inventory.length = 0
    for (const k of CLASSES) {
      const m = p.members[k]
      m.level = level
      m.exp = 0
      m.nodes = {}
      m.equip = {}
      if (skills) {
        for (let guard = 0; guard < 300 && sw.prog.pointsLeft(k) > 0; guard++) {
          const open = TREES[k].filter((n) => !sw.prog.nodeBlock(k, n)).sort((a, b) => (m.nodes[a.id] ?? 0) - (m.nodes[b.id] ?? 0))
          if (!open.length || !sw.prog.addRank(k, open[0])) break
        }
      }
      for (const slot of ['weapon', 'armor', 'accessory']) {
        const it = sw.items.makeItem(slot, level, 2, k)
        p.inventory.push(it)
        sw.prog.equip(k, it)
      }
    }
    p.potions = 0
    sw.cstate.refreshParty()
    for (const u of c.units) if (u.team === 'party') (u.alive = true), sw.cstate.applyStats(u, true)
  }
  const clearField = () => {
    for (const u of c.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6), (u.targetId = null)
    for (const k of ['projectiles', 'zones', 'hazards', 'drops']) c[k].length = 0
    c.retreat = false
    c.leaving = 0
    const r = sw.runtime
    r.path = null
    r.approach = r.chase = false
    r.queuedSkill = null
  }
`

/** 在頁面內打 runs 場：一隻 species、level 級的一般怪 vs 同等級隊伍。回傳每場的擊殺秒數、隊伍受傷比例、怪物數值 */
async function fights(species, level, runs, partyLevel = level) {
  return page.evaluate(
    async ({ LIB, species, level, runs, SKILLS, partyLevel }) => {
      const run = new Function('SKILLS', 'species', 'level', 'runs', 'TREES', 'seedBase', 'startDist', 'partyLevel',`${LIB}
        const out = []
        const realRandom = Math.random
        try {
          for (let i = 0; i < runs; i++) {
            Math.random = mulberry(seedBase + i * 7919)
            clearField()
            const h = c.units[0]
            setupParty(partyLevel, SKILLS, TREES)
            const base = sw.layout.stretch({ x: 15, z: 10 }) // 草原空地（舊座標 (15, 10)）
            sw.runtime.player.x = h.x = base.x
            sw.runtime.player.z = h.z = base.z
            h.targetId = null
            const party = c.units.filter((u) => u.team === 'party')
            party.forEach((u, k) => {
              u.alive = true
              u.hp = u.maxHp
              u.mp = u.maxMp
              u.cooldowns.fill(0)
              u.gcd = u.stun = u.atkTimer = 0
              u.buffs.length = 0
              if (u.kind === 'ally') {
                u.x = h.x - 2 + k
                u.z = h.z - 2
                u.targetId = null
              }
            })
            const e = sw.cstate.spawnEnemy({ name: '測', color: '#999', species, x: h.x, z: h.z + startDist, level, tag: 'wild' })
            const maxHp = party.reduce((n, u) => n + u.maxHp, 0)
            let taken = 0
            let last = party.map((u) => u.hp)
            const t0 = c.time
            while (c.time - t0 < 150 && e.alive) {
              sw.sim.updateCombat(1 / 60)
              party.forEach((u, k) => {
                if (u.hp < last[k]) taken += last[k] - u.hp
                if (u.hp < u.maxHp * 0.4) u.hp = u.maxHp
                u.alive = true
                last[k] = u.hp
              })
              c.drops.length = 0
              // 每 0.5 秒（從開打算起）把技能按一輪；用開打後的時間算，才不會被遊戲原本跑到幾秒影響
              if ((c.time - t0) % 0.5 < 1 / 60) for (const k of [3, 2, 1, 0]) sw.sim.heroCast(k)
            }
            out.push({ ttk: +(c.time - t0).toFixed(2), dead: !e.alive, taken: +((taken / maxHp) * 100).toFixed(0), hp: e.maxHp, atk: e.atk })
          }
        } finally {
          Math.random = realRandom
          clearField()
        }
        return out`)
      const { TREES } = await import('/src/data/skilltree.ts')
      const { SIGHT } = await import('/src/data/enemies.ts')
      // 開打距離 = 一般怪發現隊伍的距離（SIGHT.normal）：真人在這個距離被怪盯上，接著站定普攻，所以不另外算走過去的時間
      return run(SKILLS, species, level, runs, TREES, 20260101 + level * 131 + species.length * 17, SIGHT.normal, partyLevel)
    },
    { LIB, species, level, runs, SKILLS, partyLevel },
  )
}

const avg = (a) => a.reduce((n, x) => n + x, 0) / a.length
const r1 = (v) => Math.round(v * 10) / 10
const r3 = (v) => Math.round(v * 1000) / 1000

// ── 資料：每區的區間、三種一般怪、升級曲線與怪物經驗（純函式，直接從模組算） ──
const data = await page.evaluate(async ({ regions }) => {
  const [RS, REG, FR, W, E, P] = await Promise.all([
    import('/src/data/regionShapes.ts'),
    import('/src/data/regions.ts'),
    import('/src/data/frontier.ts'),
    import('/src/data/world.ts'),
    import('/src/data/enemies.ts'),
    import('/src/game/progress.ts'),
  ])
  // 14 級以下的舊公式（改之前的 expToNext，原樣抄進來）
  const oldNeed = (L) => Math.round(30 * Math.pow(L, 1.45) + 20)
  const out = { regions: [], needMatch14: true, expUp: [], valleySpecies: [], valleyHighest: 0 }
  for (let L = 1; L <= 14; L++) if (P.expToNext(L) !== oldNeed(L)) out.needMatch14 = false
  for (let L = 11; L <= 50; L++) if (!(E.enemyStats(L).exp >= E.enemyStats(L - 1).exp)) out.expUp.push(L)
  for (const r of regions) {
    const [lo, hi] = REG.REGIONS[r.id].levels
    const species = [...new Set(FR.FRONTIER_CAMPS.filter((c) => c.tier !== 'elite' && RS.regionAt(c.x, c.z) === r.id).map((c) => c.species))]
    // 每個等級要打幾隻一般怪（取上整）
    const rows = []
    for (let L = lo; L <= hi - 1; L++) rows.push({ L, mul: P.expToNext(L) / oldNeed(L), exp: E.enemyStats(L).exp, need: P.expToNext(L), kills: Math.ceil(P.expToNext(L) / E.enemyStats(L).exp) })
    out.regions.push({ ...r, lo, hi, species, rows })
  }
  // 山谷的一般怪（非精英營地）；刷怪的人會挑最高級的那批，所以用山谷最高等級 14 級來量
  const valley = W.CAMPS.filter((c) => c.tier !== 'elite' && RS.regionAt(c.x, c.z) === 'valley')
  out.valleySpecies = [...new Set(valley.map((c) => c.species))]
  out.valleyHighest = REG.REGIONS.valley.levels[1]
  out.need18 = P.expToNext(18)
  out.exp14 = E.enemyStats(14).exp
  out.exp18 = E.enemyStats(18).exp
  return out
}, { regions: REGIONS })

// ── 量測：對照組與四個區域 ──
// 對照組是所有倍數的分母，多打幾場把偶爾的短局平均掉
const control = await fights('goblin', 6, RUNS * 3)
const ctrlTtk = avg(control.map((x) => x.ttk))
const ctrlDead = control.every((x) => x.dead)
console.log(`對照組 LV.6 森林哥布林（${SKILLS ? '技能點點滿' : '技能點未點'}、稀有裝備）：TTK ${r1(ctrlTtk)} 秒（${control.map((x) => x.ttk).join('／')}），生命 ${control[0].hp}、攻擊 ${control[0].atk}，隊伍受傷 ${r1(avg(control.map((x) => x.taken)))}%`)

const table = []
for (const reg of data.regions) {
  const perKind = []
  for (const sp of reg.species) {
    const f = await fights(sp, reg.mid, RUNS)
    perKind.push({ species: sp, ttk: avg(f.map((x) => x.ttk)), allDead: f.every((x) => x.dead), taken: avg(f.map((x) => x.taken)), hp: f[0].hp, atk: f[0].atk })
  }
  const ttk = avg(perKind.map((k) => k.ttk))
  const hours = (reg.rows.reduce((n, x) => n + x.kills, 0) * (ttk + SETTLE)) / 3600
  const kills = reg.rows.reduce((n, x) => n + x.kills, 0)
  table.push({ ...reg, perKind, ttk, ratio: ttk / ctrlTtk, hours, kills })
  console.log(
    `${reg.name} 中間 LV.${reg.mid}：` + perKind.map((k) => `${k.species} ${r1(k.ttk)}s（受傷 ${r1(k.taken)}%）`).join('、') + `；平均 TTK ${r1(ttk)} 秒＝對照 ${r3(ttk / ctrlTtk)} 倍；共 ${kills} 隻、預估 ${r3(hours)} 小時`,
  )
}

// 刷山谷：主角 LV.18 的隊伍打山谷 LV.14 一般怪（用高原中間級 18 當主角等級），和打高原 LV.18 一般怪比較
const valleyKinds = []
for (const sp of data.valleySpecies) {
  const f = await fights(sp, data.valleyHighest, RUNS, 18)
  valleyKinds.push({ species: sp, ttk: avg(f.map((x) => x.ttk)), allDead: f.every((x) => x.dead) })
}
const valleyTtk = avg(valleyKinds.map((k) => k.ttk))
const highland = table[0]
const killsValley = Math.ceil(data.need18 / data.exp14)
const killsHighland = Math.ceil(data.need18 / data.exp18)
const minValley = (killsValley * (valleyTtk + SETTLE)) / 60
const minHighland = (killsHighland * (highland.ttk + SETTLE)) / 60
console.log(
  `刷山谷（主角 LV.18、山谷 LV.${data.valleyHighest} ${data.valleySpecies.join('／')}）：` + valleyKinds.map((k) => `${k.species} ${r1(k.ttk)}s`).join('、') + `；平均 TTK ${r1(valleyTtk)} 秒、升一級要 ${killsValley} 隻＝${r1(minValley)} 分鐘；` + `高原 LV.18 TTK ${r1(highland.ttk)} 秒、升一級要 ${killsHighland} 隻＝${r1(minHighland)} 分鐘`,
)

// ── 檢查 ──
check('升級所需經驗：14 級以下和舊公式 round(30·L^1.45 + 20) 逐級相同', data.needMatch14)
check('一般怪的經驗（LV.10→50）逐級不減', data.expUp.length === 0, data.expUp)
check('刷山谷不會比打高原快：主角 LV.18 升一級，山谷 LV.14 一般怪花的分鐘數 ≥ 高原 LV.18 一般怪', valleyKinds.every((k) => k.allDead) && minValley >= minHighland, { valley: { ttk: r1(valleyTtk), kills: killsValley, min: r1(minValley) }, highland: { ttk: r1(highland.ttk), kills: killsHighland, min: r1(minHighland) } })
check('對照組與每區的怪都在時限內被打倒', ctrlDead && table.every((t) => t.perKind.every((k) => k.allDead)), table.map((t) => [t.id, t.perKind.map((k) => k.allDead)]))
for (const t of table) {
  check(`${t.name} 有三種一般怪`, t.species.length === 3, t.species)
  check(`${t.name} TTK ${r1(t.ttk)} 秒＝對照 ${r3(t.ratio)} 倍，在 ${BAND_TTK[0]}～${BAND_TTK[1]} 倍內`, t.ratio >= BAND_TTK[0] && t.ratio <= BAND_TTK[1])
}
for (const t of table) {
  check(`${t.name} 預估練等 ${r3(t.hours)} 小時（LV.${t.lo}→${t.hi}，${t.kills} 隻），在 ${BAND_HOURS[0]}～${BAND_HOURS[1]} 小時內`, t.hours >= BAND_HOURS[0] && t.hours <= BAND_HOURS[1], t.rows.map((x) => [x.L, r3(x.mul), x.kills]))
}

// ── 真實擊殺：怪物經驗沒有打折（隨等級單調上升），古堡仍是每日遞減 ──
const real = await page.evaluate(async () => {
  const sw = window.__sw
  const [P, E] = await Promise.all([import('/src/game/progress.ts'), import('/src/data/enemies.ts')])
  let now = new Date(2027, 2, 10, 12, 0, 0)
  sw.castle.castleClock.now = () => now
  sw.progress.castle.claimed = {}
  sw.progress.castle.beaten = []
  for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
  const h = sw.combat.units[0]
  const m = sw.progress.members.knight
  const total = () => {
    let t = m.exp
    for (let l = 1; l < m.level; l++) t += P.expToNext(l)
    return t
  }
  const at = () => {
    h.x = sw.runtime.player.x = 20
    h.z = sw.runtime.player.z = 60
  }
  const kill = (b) => {
    at()
    m.level = 10
    m.exp = 0
    const before = total()
    b.invuln = 0
    b.hp = 1
    b.def = 0
    sw.actions.damage(h, b, 1)
    return total() - before
  }
  const out = { normal: {}, castle: {} }
  for (const L of [10, 13, 14, 15, 16, 18, 30, 50]) {
    // 看戰士一個人：每位存活隊員獲得的經驗都是 stats.exp（升級的經驗換算回總量）
    const e = sw.cstate.spawnEnemy({ name: '測', color: '#999', species: 'slime', x: 20, z: 60, level: L, tag: 'wild' })
    out.normal[L] = { got: kill(e), want: E.enemyStats(L).exp }
  }
  // 古堡：Boss 等級 20，第一次全額（12 倍）、第二次 ×0.25（castleExpScale，沒有再乘別的）
  const def = sw.castleData.CASTLE_BOSSES.find((b) => b.id === 'boar')
  const L = 20
  out.castle = { first: kill(sw.cstate.spawnCastleBoss(def, L)), second: kill(sw.cstate.spawnCastleBoss(def, L)), base: E.enemyStats(L).exp * 12 }
  for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
  return out
})
for (const [L, v] of Object.entries(real.normal)) check(`LV.${L} 一般怪實際擊殺經驗 = ${v.want}（沒有打折）`, v.got === v.want, v)
const gots = Object.entries(real.normal).sort((a, b) => a[0] - b[0]).map(([, v]) => v.got)
check('實際擊殺經驗隨怪物等級單調不減（14→15 級沒有倒退）', gots.every((g, i) => i === 0 || g >= gots[i - 1]), gots)
check('古堡 Boss（LV.20）第一次擊殺：全額（基礎 × 12）', real.castle.first === real.castle.base, real.castle)
check('古堡 Boss 第二次擊殺：只剩 25%', Math.abs(real.castle.second - Math.round(real.castle.first * 0.25)) <= 1, real.castle)

check('頁面沒有錯誤訊息', errs.length === 0, errs.slice(0, 5))

console.log('\n區域　　　中間級　TTK(秒)　對照倍數　隻數　預估小時　升級經驗倍率(最低級／中間級／最高級−1)')
for (const t of table) {
  const f = (L) => r3(t.rows.find((x) => x.L === L)?.mul ?? 1)
  console.log(`${t.name}　LV.${t.mid}　${r1(t.ttk)}　${r3(t.ratio)}　${t.kills}　${r3(t.hours)}　${f(t.lo)}／${f(t.mid)}／${f(t.hi - 1)}`)
}
const pass = results.filter((x) => x.ok).length
console.log(`pace-qa: ${pass}/${results.length}`)
await browser.close()
process.exit(pass === results.length ? 0 : 1)
