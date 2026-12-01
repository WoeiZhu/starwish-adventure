// 霧隱古堡 Boss 的實戰量測（先開 dev server：port 5183）
//   node castle-balance.mjs [標籤]　　環境變數：LEVEL（預設 10）、HERO、GEAR（裝備品質 0～4，預設 2 稀有）、DODGE（0 = 完全不躲）
// 完整打完每一隻：隊伍穿同等級裝備、技能點點完；主角會放技能、喝藥水、走出紅圈；不鎖血，真的會倒下。
// 每隻打一場；主角倒下就算輸。看勝負、秒數、隊友倒下次數。
import { chromium } from 'playwright-core'

const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const LEVEL = Number(process.env.LEVEL ?? 10)
const HERO = process.env.HERO ?? 'knight'
const GEAR = Number(process.env.GEAR ?? 2)
const DODGE = process.env.DODGE !== '0'
const LIMIT = 300

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
async function open() {
  const page = await (await browser.newContext({ viewport: { width: 640, height: 360 } })).newPage()
  await page.goto(URL_, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 60000 })
  await page.evaluate(
    async ({ LEVEL, HERO, GEAR }) => {
      const sw = window.__sw
      const { TREES } = await import('/src/data/skilltree.ts')
      const g = sw.useGame.getState()
      g.setProfile({ classId: HERO, name: '測試' })
      g.startGame()
      g.setQuality('saver')
      const p = sw.progress
      for (const c of Object.keys(p.members)) p.members[c].level = LEVEL
      const party = [HERO, ...['knight', 'archer', 'mage', 'cleric'].filter((c) => c !== HERO)]
      for (const c of party.slice(1)) sw.cstate.recruitAlly(c)
      p.story.step = 'done'
      for (const c of party) {
        // 技能點全部點完：由上往下，三系平均
        for (let guard = 0; guard < 200 && sw.prog.pointsLeft(c) > 0; guard++) {
          const open = TREES[c].filter((n) => !sw.prog.nodeBlock(c, n)).sort((a, b) => (p.members[c].nodes[a.id] ?? 0) - (p.members[c].nodes[b.id] ?? 0))
          if (!open.length || !sw.prog.addRank(c, open[0])) break
        }
        for (const slot of ['weapon', 'armor', 'accessory']) {
          const it = sw.items.makeItem(slot, LEVEL, GEAR, c)
          p.inventory.push(it)
          sw.prog.equip(c, it)
        }
        p.potions = 5
      }
      sw.cstate.refreshParty()
      sw.useGame.setState({ dialog: null })
    },
    { LEVEL, HERO, GEAR },
  )
  const ready = () => page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 90000 })
  await ready()
  await page.evaluate(() => window.__sw.travel.goCastle())
  await ready()
  await page.waitForTimeout(1000)
  return page
}

const fight = (page, id) =>
  page.evaluate(
    async ({ id, LIMIT, DODGE, LEVEL }) => {
      const sw = window.__sw
      const c = sw.combat
      const p = sw.progress
      const h = c.units[0]
      // 固定等級（不因為前一場的經驗變強）
      for (const k of Object.keys(p.members)) Object.assign(p.members[k], { level: LEVEL, exp: 0 })
      p.potions = 5
      c.potionCd = 0
      // 這一隻要在場上（最終 Boss 需要其他都打倒），其餘先收起來
      c.units = c.units.filter((u) => !u.castle)
      for (const k of ['hazards', 'projectiles', 'zones']) c[k].length = 0
      p.castle.beaten = sw.castleData.CASTLE_BOSSES.map((b) => b.id).filter((x) => x !== id)
      const def = sw.castleData.CASTLE_BOSSES.find((b) => b.id === id)
      const boss = sw.cstate.spawnCastleBoss(def, LEVEL + def.bonus)
      const side = def.x > 0 ? -1 : 1
      const at = { x: def.x + (id === 'golem' ? 9 : side * 5), z: def.z + (id === 'golem' ? 0 : 5) }
      const r = sw.runtime
      r.path = null
      r.approach = r.chase = false
      r.player.x = at.x
      r.player.z = at.z
      h.alive = true
      c.heroDown = 0
      sw.cstate.placeParty(at, Math.PI)
      for (const u of c.units)
        if (u.team === 'party') {
          u.alive = true
          sw.cstate.applyStats(u, true)
          Object.assign(u, { stun: 0, gcd: 0, atkTimer: 0, targetId: null, deadTime: 0, invuln: 0 })
          u.cooldowns.fill(0)
        }
      const t0 = c.time
      let last = t0
      let cast = 0
      let downs = 0
      let potions = 0
      let heroLow = 1
      let escaping = false
      const alive = new Map(c.units.filter((u) => u.team === 'party').map((u) => [u.id, true]))
      boss.targetId = h.id
      let idle = 0
      while (c.time - t0 < LIMIT && boss.alive && h.alive && idle < 5) {
        await new Promise((res) => requestAnimationFrame(res))
        const dt = c.time - last
        last = c.time
        idle = boss.targetId === null ? idle + dt : 0
        heroLow = Math.min(heroLow, h.hp / h.maxHp)
        for (const u of c.units)
          if (u.team === 'party') {
            if (alive.get(u.id) && !u.alive) downs++
            alive.set(u.id, u.alive)
          }
        if (h.hp < h.maxHp * 0.45 && p.potions > 0 && c.potionCd <= 0) {
          p.potions--
          c.potionCd = 8
          potions++
          h.hp = Math.min(h.maxHp, h.hp + h.maxHp * 0.45)
        }
        // 一般玩家的反應：看到紅圈約 0.45 秒後走出去（不翻滾）
        const danger = DODGE && c.hazards.find((z) => z.owner.alive && z.total - z.delay > 0.45 && Math.hypot(h.x - z.x, h.z - z.z) < z.radius + 0.5)
        if (danger && !escaping) {
          const d = Math.hypot(h.x - danger.x, h.z - danger.z)
          let best = null
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * Math.PI * 2
            for (const rad of [2, 3.5, 5]) {
              const q = { x: h.x + Math.cos(a) * rad, z: h.z + Math.sin(a) * rad }
              if (sw.nav.isBlockedAt(q.x, q.z)) continue
              if (c.hazards.some((z) => Math.hypot(q.x - z.x, q.z - z.z) < z.radius + 0.6)) continue
              const cost = rad + Math.hypot(q.x - boss.homeX, q.z - boss.homeZ) * 0.5
              if (!best || cost < best.cost) best = { ...q, cost }
            }
          }
          if (best && d >= 0) {
            r.approach = r.chase = false
            r.path = [{ x: best.x, z: best.z }]
            escaping = true
          }
        }
        if (escaping && !r.path) escaping = false
        cast -= dt
        if (cast <= 0 && !escaping) {
          cast = 0.6
          for (const k of [3, 2, 1, 0]) sw.sim.heroCast(k)
        }
      }
      const out = {
        boss: id,
        lv: boss.level,
        hp: boss.maxHp,
        atk: boss.atk,
        result: !boss.alive ? '勝' : !h.alive ? '敗' : idle >= 5 ? '脫戰' : '超時',
        sec: +(c.time - t0).toFixed(0),
        left: Math.max(0, Math.round((boss.hp / boss.maxHp) * 100)),
        downs,
        potions,
        // 超時的時候，看隊伍和 Boss 卡在什麼狀態
        ...(boss.alive && h.alive ? { stuck: { hero: [+h.x.toFixed(1), +h.z.toFixed(1)], boss: [+boss.x.toFixed(1), +boss.z.toFixed(1)], bossTarget: boss.targetId, heroTarget: h.targetId, retreat: c.retreat, escaping, path: !!r.path, hazards: c.hazards.length } } : {}),
        heroLow: Math.round(heroLow * 100),
      }
      c.units = c.units.filter((u) => !u.castle)
      c.hazards.length = 0
      return out
    },
    { id, LIMIT, DODGE, LEVEL },
  )

const ids = (process.env.BOSS ?? 'boar,bat,crab,crystal,lizard,golem').split(',')
const rows = []
const pages = Math.min(Number(process.env.PAGES ?? 2), ids.length)
await Promise.all(
  Array.from({ length: pages }, async (_, w) => {
    const page = await open()
    for (const id of ids.filter((_, i) => i % pages === w)) {
      const t = Date.now()
      const row = await fight(page, id)
      rows.push(row)
      // 每場都印出實際花的秒數：分得出是打太久，還是分頁真的當掉
      if (process.env.VERBOSE) console.log(`${id} ${row.result} 遊戲 ${row.sec}s／實際 ${Math.round((Date.now() - t) / 1000)}s`, JSON.stringify(row))
    }
  }),
)
rows.sort((a, b) => ids.indexOf(a.boss) - ids.indexOf(b.boss))
console.log(`主角 ${HERO}、LV.${LEVEL}、裝備品質 ${GEAR}、${DODGE ? '會走出紅圈' : '完全不躲'}；downs = 隊友倒下次數、heroLow = 主角最低血量 %、left = Boss 剩餘血量 %`)
console.table(rows)
await browser.close()
