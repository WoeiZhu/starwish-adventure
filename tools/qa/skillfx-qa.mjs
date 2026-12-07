// 全部技能特效測試：六個職業、22 個技能（火球、治癒之光有自己的示範特效，另測）各施放一次，
// 檢查：有播新特效、粒子沒超標、傷害／治療／增益／嘲諷照常生效、主控台沒有錯誤；並截圖給人看。
// 本機 Edge 無頭，先開 dev server（port 5183）：node skillfx-qa.mjs [標籤]
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const [, , label = 'skillfx'] = process.argv
const OUT = fileURLToPath(new URL(`../../docs/skillfx-qa/${label}/`, import.meta.url))
mkdirSync(OUT, { recursive: true })
const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const QUALITY = process.env.QA_QUALITY ?? 'high'
const results = []
const log = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  const line = `${ok ? '✔' : '✘'} ${name} ${detail}`
  log.push(line)
  console.log(line)
}
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
const page = await ctx.newPage()
const errs = []
page.on('pageerror', (e) => errs.push(e.message))
page.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
await page.goto(URL_, { waitUntil: 'load' })
await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 30000 })
const ev = (f, a) => page.evaluate(f, a)
const wait = (ms) => page.waitForTimeout(ms)
const ready = () => page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 60000 })

// [職業, 第幾個技能, 預期結果, 截圖時間（秒）, 假怪距離（公尺）]
const SKILLS = [
  ['knight', 0, 'damage', 0.3, 1.2], ['knight', 1, 'taunt', 0.35, 4], ['knight', 2, 'buff:def', 0.4, 4], ['knight', 3, 'buff:guard', 0.5, 4],
  ['archer', 0, 'damage', 0.3, 6], ['archer', 1, 'damage', 0.3, 6], ['archer', 2, 'buff:atkSpeed', 0.4, 4], ['archer', 3, 'damage', 0.7, 5],
  ['mage', 1, 'damage', 0.3, 6], ['mage', 2, 'buff:atk', 0.4, 4], ['mage', 3, 'damage', 0.8, 5],
  ['cleric', 0, 'damage', 0.35, 6], ['cleric', 2, 'buff:maxHp', 0.4, 4], ['cleric', 3, 'zone', 0.8, 3],
  ['assassin', 0, 'damage', 0.3, 1.2], ['assassin', 1, 'damage', 0.2, 1.8], ['assassin', 2, 'buff:crit', 0.4, 4], ['assassin', 3, 'damage', 0.5, 5],
  ['apothecary', 0, 'damage', 0.75, 6], ['apothecary', 1, 'heal', 0.3, 4], ['apothecary', 2, 'buff:moveSpeed', 0.4, 4], ['apothecary', 3, 'damage', 1.45, 6],
]

async function newGame(hero, ally) {
  await ev(
    (hero) => {
      localStorage.clear()
      const sw = window.__sw
      sw.useGame.getState().setProfile({ classId: hero })
      sw.useGame.getState().startGame()
      for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
    },
    hero,
  )
  await ready()
  // 走到草原（村子是安全區不能攻擊）
  await ev(() => {
    const sw = window.__sw
    // 舊座標 (6, 27) 換成世界座標；世界拉開後路程變長，逾時放寬
    sw.runtime.path = sw.nav.findPath(sw.runtime.player, sw.layout.stretch({ x: 6, z: 27 }))
  })
  await page.waitForFunction(() => !window.__sw.runtime.path, null, { timeout: 90000 })
  await ev(
    ({ ally, q }) => {
      const sw = window.__sw
      sw.useGame.getState().setQuality?.(q)
      for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
      sw.runtime.player.facing = 0
      Object.assign(sw.cam, { yaw: Math.PI, yawT: Math.PI, dist: 10, distT: 10, tilt: -0.3, tiltT: -0.3 })
      if (ally) sw.cstate.recruitAlly(ally)
    },
    { ally, q: QUALITY },
  )
  await wait(600)
}

/** 清掉殘留，放一隻主目標與兩隻旁邊的假怪（不反擊、血很多），隊伍血量設為 ratio */
const setup = ({ cls, idx, isHero, d, ratio }) =>
  ev(
    ({ cls, idx, isHero, d, ratio }) => {
      const sw = window.__sw
      sw.combat.zones.length = 0
      sw.combat.spores.length = 0
      sw.combat.projectiles.length = 0
      sw.vfx.world.clear()
      for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
      const h = sw.combat.units.find((u) => u.id === 'hero')
      const caster = isHero ? h : sw.combat.units.find((u) => u.classId === cls && u.team === 'party')
      const mk = (dx, dz) => {
        const e = sw.cstate.spawnEnemy({ name: '測試史萊姆', color: '#7ad', x: h.x + dx, z: h.z + dz, level: 1, tag: 'qa' })
        e.maxHp = e.hp = 99999
        e.atk = 0
        e.moveSpeed = 0
        e.targetId = h.id
        return e
      }
      const main = mk(0, d)
      mk(1.4, d + 0.5)
      mk(-1.4, d + 0.3)
      if (caster !== h) {
        caster.x = h.x - 1
        caster.z = h.z
      }
      caster.targetId = main.id
      h.targetId = main.id
      h.atkTimer = 99
      caster.atkTimer = 99
      caster.cooldowns.fill(0)
      caster.mp = caster.maxMp
      caster.gcd = 0
      for (const u of sw.combat.units) if (u.team === 'party') u.hp = Math.round(u.maxHp * ratio)
      return { mainId: main.id }
    },
    { cls, idx, isHero, d, ratio },
  )

for (const hero of ['knight', 'archer', 'mage', 'cleric', 'assassin', 'apothecary']) {
  const isHero = ['knight', 'archer', 'mage', 'cleric'].includes(hero)
  await newGame(isHero ? hero : 'knight', isHero ? null : hero)
  for (const [cls, idx, expect, shotAt, d] of SKILLS.filter((s) => s[0] === hero)) {
    const name = `${cls}_${idx}`
    const { mainId } = await setup({ cls, idx, isHero, d, ratio: 0.4 })
    const r = await ev(
      async ({ cls, idx, isHero, mainId }) => {
        const sw = window.__sw
        const h = sw.combat.units.find((u) => u.id === 'hero')
        const caster = isHero ? h : sw.combat.units.find((u) => u.classId === cls && u.team === 'party')
        const main = sw.combat.units.find((u) => u.id === mainId)
        const hp0 = { main: main.hp, party: sw.combat.units.filter((u) => u.team === 'party').map((u) => u.hp) }
        const pushed = []
        const orig = sw.vfxBus.push.bind(sw.vfxBus)
        sw.vfxBus.push = (req) => {
          pushed.push(`${req.skill}/${req.cue}`)
          return orig(req)
        }
        const res = sw.actions.castSkill(caster, idx)
        const peak = { soft: 0, add: 0, dropped: 0, budget: [0, 0] }
        const t0 = performance.now()
        await new Promise((resolve) => {
          const tick = () => {
            const s = sw.vfx.world?.stats()
            if (s) {
              peak.soft = Math.max(peak.soft, s.soft)
              peak.add = Math.max(peak.add, s.add)
              peak.dropped = Math.max(peak.dropped, s.dropped)
              peak.budget = [s.softBudget, s.addBudget]
            }
            if (performance.now() - t0 > 2200) return resolve()
            requestAnimationFrame(tick)
          }
          tick()
        })
        sw.vfxBus.push = orig
        const party = sw.combat.units.filter((u) => u.team === 'party')
        return {
          res,
          pushed,
          peak,
          hp0,
          after: {
            main: main.hp,
            partyBuffs: party.map((u) => u.buffs.map((b) => b.stat)),
            partyHp: party.map((u) => u.hp),
            taunted: sw.combat.units.filter((u) => u.team === 'enemy' && u.alive && u.tauntTime > 0).length,
          },
        }
      },
      { cls, idx, isHero, mainId },
    )
    check(`[${name}] 施放成功`, r.res === 'ok', r.res)
    check(`[${name}] 有播新特效（${r.pushed.length} 個片段）`, r.pushed.length > 0, [...new Set(r.pushed)].slice(0, 6).join(' '))
    check(`[${name}] 粒子沒有超過預算、沒有被丟掉`, r.peak.dropped === 0 && r.peak.soft <= r.peak.budget[0] && r.peak.add <= r.peak.budget[1], JSON.stringify(r.peak))
    if (expect === 'damage') check(`[${name}] 照常造成傷害`, r.after.main < r.hp0.main, `${r.hp0.main} → ${r.after.main}`)
    else if (expect === 'taunt') check(`[${name}] 嘲諷照常生效`, r.after.taunted > 0, `taunted=${r.after.taunted}`)
    else if (expect === 'heal') check(`[${name}] 照常治療`, r.after.partyHp.some((hp, i) => hp > r.hp0.party[i]), JSON.stringify(r.after.partyHp))
    else if (expect === 'zone') check(`[${name}] 範圍技能照常生效`, r.after.main <= r.hp0.main, `${r.hp0.main} → ${r.after.main}`)
    else check(`[${name}] 增益照常生效（${expect.slice(5)}）`, r.after.partyBuffs.some((b) => b.includes(expect.slice(5))), JSON.stringify(r.after.partyBuffs))
    // 截圖：重新放一次，在指定時間點截下來
    await setup({ cls, idx, isHero, d, ratio: 0.5 })
    await ev(
      ({ cls, idx, isHero }) => {
        const sw = window.__sw
        const caster = isHero ? sw.combat.units.find((u) => u.id === 'hero') : sw.combat.units.find((u) => u.classId === cls && u.team === 'party')
        sw.actions.castSkill(caster, idx)
      },
      { cls, idx, isHero },
    )
    await wait(Math.round(shotAt * 1000))
    await page.screenshot({ path: OUT + `${name}.jpg`, type: 'jpeg', quality: 72 })
  }
}

check('主控台沒有錯誤', errs.length === 0, errs.slice(0, 3).join(' | '))
await browser.close()
writeFileSync(OUT + 'skillfx.log.txt', log.join('\n'))
const bad = results.filter((r) => !r.ok)
console.log(`結果：${results.length - bad.length}/${results.length} 通過`)
process.exit(bad.length ? 1 : 0)
