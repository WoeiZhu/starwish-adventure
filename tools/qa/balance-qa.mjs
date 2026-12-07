// 怪物平衡量測（本機 Edge 無頭，先開 dev server：port 5183）
//   node balance-qa.mjs [標籤]
// 同一支隊伍、同等級，依序打各種族的營地（3 隻），每種打 RUNS 場，比較擊敗秒數與隊伍受到的傷害。
// 主角會自動上前、自動普攻，技能好了就放（模擬一般玩家，不會主動閃避）。
// 量測用「全隊受到的傷害 ÷ 全隊最大生命」，隊員血量鎖在不會倒下，才能公平比較。
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const [, , label = 'balance'] = process.argv
const OUT = fileURLToPath(new URL(`../../docs/balance-qa/${label}/`, import.meta.url))
mkdirSync(OUT, { recursive: true })
const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const RUNS = Number(process.env.RUNS ?? 3)
const LEVEL = Number(process.env.LEVEL ?? 9)
const COUNT = Number(process.env.COUNT ?? 3)
const HERO = process.env.HERO ?? 'knight'
const LIMIT = 90
const SPECIES = (process.env.SPECIES ?? 'slime,goblin,wolf,mushroom,boar,bat,lizard,crab').split(',')

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })

/** 開一個新頁面，把隊伍帶到空地 */
async function open() {
  const page = await (await browser.newContext({ viewport: { width: 800, height: 450 } })).newPage()
  await page.goto(URL_, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 60000 })
  await page.evaluate(({ LEVEL, HERO }) => {
    localStorage.removeItem('starwish.save.v1')
    const sw = window.__sw
    const g = sw.useGame.getState()
    g.setProfile({ classId: HERO, name: '測試' })
    g.startGame()
    g.setQuality?.('saver')
    for (const c of Object.keys(sw.progress.members)) sw.progress.members[c].level = LEVEL
    for (const c of ['knight', 'archer', 'mage', 'cleric']) if (c !== HERO) sw.cstate.recruitAlly(c)
    sw.progress.story.step = 'done'
    sw.useGame.setState({ dialog: null })
    sw.cstate.refreshParty()
  }, { LEVEL, HERO })
  await page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 60000 })
  await page.evaluate(() => {
    const sw = window.__sw
    for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
    // 草原空地（舊座標 (15, 15)，用 sw.layout.stretch 換成世界座標）；世界拉開後路程變長，逾時放寬
    sw.runtime.path = sw.nav.findPath(sw.runtime.player, sw.layout.stretch({ x: 15, z: 15 }))
  })
  await page.waitForFunction(() => !window.__sw.runtime.path, null, { timeout: 120000 })
  return page
}

const fight = (page, species) =>
  page.evaluate(
    async ({ species, LEVEL, COUNT, LIMIT }) => {
      const sw = window.__sw
      const c = sw.combat
      const h = c.units[0]
      for (const u of c.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6), (u.targetId = null)
      for (const k of ['projectiles', 'zones', 'hazards', 'drops']) c[k].length = 0
      c.retreat = false
      c.leaving = 0
      const r = sw.runtime
      r.path = null
      r.approach = r.chase = false
      r.queuedSkill = null
      const base = sw.layout.stretch({ x: 15, z: 10 }) // 舊座標 (15, 10)
      r.player.x = h.x = base.x
      r.player.z = h.z = base.z
      h.targetId = null
      sw.cstate.refreshParty()
      const party = c.units.filter((u) => u.team === 'party')
      party.forEach((u, i) => {
        u.alive = true
        u.hp = u.maxHp
        u.mp = u.maxMp
        u.cooldowns.fill(0)
        u.gcd = u.stun = u.atkTimer = 0
        if (u.kind === 'ally') {
          u.x = h.x - 2 + i
          u.z = h.z - 2
          u.targetId = null
        }
      })
      const foes = Array.from({ length: COUNT }, (_, i) => {
        const a = (i / COUNT) * Math.PI * 2
        const w = sw.cstate.spawnEnemy({ name: '測', color: '#999', species, x: h.x + Math.cos(a) * 1.9, z: h.z + 7 + Math.sin(a) * 1.9, level: LEVEL, tag: 'wild' })
        // 野外營地的怪：會脫戰、血量依隊伍人數調整；先當成已經開打，量的是戰鬥本身
        w.respawns = true
        w.respawnTime = 1e9
        w.homeX = w.x
        w.homeZ = w.z
        w.fought = true
        return w
      })
      const hp0 = foes.reduce((n, e) => n + e.maxHp, 0)
      const maxHp = party.reduce((n, u) => n + u.maxHp, 0)
      let taken = 0
      let heroTaken = 0
      let gasTime = 0
      let last = party.map((u) => u.hp)
      const t0 = c.time
      let lastT = t0
      // 怪物全部倒下，或剩下的都脫戰回家 3 秒（真人會走回去打，自動測試不會）就結束
      let idle = 0
      while (c.time - t0 < LIMIT && foes.some((e) => e.alive) && idle < 3) {
        await new Promise((res) => requestAnimationFrame(res))
        const dt = c.time - lastT
        lastT = c.time
        idle = foes.some((e) => e.alive && e.targetId !== null) ? 0 : idle + dt
        if (c.hazards.some((z) => z.linger !== undefined)) gasTime += dt
        party.forEach((u, i) => {
          if (u.hp < last[i]) {
            taken += last[i] - u.hp
            if (u === h) heroTaken += last[i] - u.hp
          }
          // 不會倒下：低於四成就補滿（只影響量測，不影響傷害數字）
          if (u.hp < u.maxHp * 0.4) u.hp = u.maxHp
          u.alive = true
          last[i] = u.hp
        })
        c.drops.length = 0
        if (c.time % 0.5 < dt) for (const k of [3, 2, 1, 0]) sw.sim.heroCast(k)
      }
      // 沒打完的場次：記下剩下的怪與隊伍位置，查是不是打不到
      const stuck = foes
        .filter((e) => e.alive)
        .map((e) => ({
          hp: +((e.hp / e.maxHp) * 100).toFixed(0),
          at: [+e.x.toFixed(1), +e.z.toFixed(1)],
          home: [+e.homeX.toFixed(1), +e.homeZ.toFixed(1)],
          target: e.targetId,
          returning: e.ai.returning,
          party: party.map((u) => `${u.id}:${Math.hypot(u.x - e.x, u.z - e.z).toFixed(1)}m→${u.targetId}`),
          retreat: c.retreat,
          approach: r.approach,
          path: r.path && r.path.length,
        }))
      return {
        stuck,
        time: +(c.time - t0 - idle).toFixed(1),
        left: foes.filter((e) => e.alive).length,
        foeHp: hp0,
        foeAtk: foes[0].atk,
        taken: +((taken / maxHp) * 100).toFixed(0),
        heroTaken: +((heroTaken / h.maxHp) * 100).toFixed(0),
        gas: +((gasTime / (c.time - t0)) * 100).toFixed(0),
      }
    },
    { species, LEVEL, COUNT, LIMIT },
  )

const rows = []
await Promise.all(
  [0, 1].map(async (w) => {
    const page = await open()
    for (const sp of SPECIES.filter((_, i) => i % 2 === w)) {
      const out = []
      for (let i = 0; i < RUNS; i++) out.push(await fight(page, sp))
      for (const x of out) if (x.stuck.length) console.log('沒打完', sp, JSON.stringify(x.stuck))
      const avg = (k) => +(out.reduce((n, x) => n + x[k], 0) / out.length).toFixed(1)
      rows.push({ species: sp, time: avg('time'), left: avg('left'), taken: avg('taken'), heroTaken: avg('heroTaken'), gas: avg('gas'), foeHp: out[0].foeHp, foeAtk: out[0].foeAtk })
    }
  }),
)
rows.sort((a, b) => SPECIES.indexOf(a.species) - SPECIES.indexOf(b.species))
console.log(`主角 ${HERO}、LV.${LEVEL}、${COUNT} 隻、每種 ${RUNS} 場；time = 戰鬥秒數（上限 ${LIMIT}）、left = 脫戰或沒打完的隻數、taken = 全隊受傷佔總生命 %、gas = 場上有毒霧的時間 %`)
console.table(rows)
writeFileSync(OUT + 'balance.json', JSON.stringify({ hero: HERO, level: LEVEL, count: COUNT, runs: RUNS, rows }, null, 1))
await browser.close()
