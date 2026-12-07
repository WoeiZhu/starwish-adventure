// 霧隱古堡（Boss 挑戰）測試（本機 Edge 無頭，先開 dev server：port 5183）
//   node castle-qa.mjs [標籤]
// 檢查：第一章後才有傳送門、實際走過去互動進入；場地、碰撞、尋路、安全區；Boss 配置與最終 Boss 的出現條件；
//       每日獎勵（第一次必得、同一天不再給、隔天再給、背包滿了先保管再補發）；倒下回入口；存讀檔；
//       神話裝備不會在野外出現、特殊效果與套裝；威嚇可以打斷；離開後野外恢復正常。
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const [, , label = 'castle'] = process.argv
const OUT = fileURLToPath(new URL(`../../docs/castle-qa/${label}/`, import.meta.url))
mkdirSync(OUT, { recursive: true })
const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(ok ? '✔' : '✘', name, typeof detail === 'string' ? detail : JSON.stringify(detail))
}
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
const errs = []
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message))
page.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
const ev = (f, a) => page.evaluate(f, a)
const wait = (ms) => page.waitForTimeout(ms)
const shot = (n) => page.screenshot({ path: OUT + n + '.png' })
const ready = () => page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 90000 })

await page.goto(URL_, { waitUntil: 'load' })
await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 60000 })
await ev(() => {
  for (const k of Object.keys(localStorage)) if (k.startsWith('starwish.save')) localStorage.removeItem(k)
  const sw = window.__sw
  sw.useGame.getState().setProfile({ classId: 'knight', name: '測試' })
  sw.useGame.getState().startGame()
})
await ready()

// ───────── 一、開放條件與進入 ─────────
let r = await ev(() => window.__sw.story.interactables().some((i) => i.id === 'castle-portal'))
check('第一章完成前：村子裡沒有傳送門', !r)
r = await ev(() => {
  const sw = window.__sw
  for (const c of Object.keys(sw.progress.members)) sw.progress.members[c].level = 10
  for (const c of ['archer', 'mage', 'cleric']) sw.cstate.recruitAlly(c)
  sw.progress.story.step = 'done'
  sw.cstate.refreshParty()
  sw.useGame.setState({ dialog: null })
  const p = sw.castleData.CASTLE_PORTAL
  const path = sw.nav.findPath(sw.runtime.player, p.ret)
  const end = path?.[path.length - 1]
  return { has: sw.story.interactables().some((i) => i.id === 'castle-portal'), retFree: !sw.nav.isBlockedAt(p.ret.x, p.ret.z), reach: !!end && Math.hypot(end.x - p.ret.x, end.z - p.ret.z) < 0.6 }
})
check('第一章完成後：傳送門出現，走得到、返回位置沒有被擋住', r.has && r.retFree && r.reach, r)
await ev(() => void (window.__sw.runtime.path = window.__sw.nav.findPath(window.__sw.runtime.player, window.__sw.castleData.CASTLE_PORTAL.ret)))
await page.waitForFunction(() => !window.__sw.runtime.path, null, { timeout: 30000 })
await wait(500)
await shot('1_portal')
// 再走近一點，用 F 鍵互動（真的按鍵）
await ev(() => {
  const sw = window.__sw
  const p = sw.castleData.CASTLE_PORTAL
  sw.runtime.path = sw.nav.findPath(sw.runtime.player, { x: p.x - 1, z: p.z + 1 })
})
await page.waitForFunction(() => !window.__sw.runtime.path, null, { timeout: 30000 })
await wait(500)
const near = await ev(() => window.__sw.runtime.nearId)
for (let i = 0; i < 3; i++) {
  await page.keyboard.press('f')
  await wait(350)
}
const choices = await ev(() => window.__sw.useGame.getState().dialog?.choices?.map((c) => c.label) ?? [])
check('走到傳送門旁按 F：出現進入城堡的選項', near === 'castle-portal' && choices[0] === '進入霧隱古堡', { near, choices })
const wild = await ev(() => window.__sw.combat.units.filter((u) => u.team === 'enemy').length)
await ev(() => window.__sw.useGame.getState().choose(0))
await page.waitForFunction(() => window.__sw.mapState.id === 'mistveil-castle', null, { timeout: 10000 })
const t0 = Date.now()
await ready()
await wait(3500)
const stats = await ev(() => ({ ...window.__sw.castleStats, calls: window.__sw.gl.info.render.calls, tris: window.__sw.gl.info.render.triangles }))
check('選「進入」後切到城堡並載入完成', (await ev(() => window.__sw.useGame.getState().mapId)) === 'mistveil-castle', { loadMs: Date.now() - t0 - 3500, ...stats })
check('環境模型面數在 35 萬以下（原始 v002 是 220 萬）', stats.triangles > 100000 && stats.triangles < 350000, stats)
await shot('2_bridge')

// ───────── 二、場地 ─────────
r = await ev(() => {
  const sw = window.__sw
  const { CASTLE_BOSSES, CASTLE_SPAWN, CASTLE_STELE } = sw.castleData
  const to = (p) => {
    const path = sw.nav.findPath(CASTLE_SPAWN, p)
    const e = path?.[path.length - 1]
    return !!e && Math.hypot(e.x - p.x, e.z - p.z) < 0.8
  }
  return {
    spawnFree: !sw.nav.isBlockedAt(CASTLE_SPAWN.x, CASTLE_SPAWN.z),
    bosses: CASTLE_BOSSES.filter((b) => sw.nav.isBlockedAt(b.x, b.z) || !to(b)).map((b) => b.id),
    stele: to({ x: CASTLE_STELE.x + 0.6, z: CASTLE_STELE.z + 1 }),
    blocked: [
      [0, -10],
      [0, -20],
      [0, 4],
      [-20, 32],
      [6, 45],
      [23, 16],
      [25, -25],
    ].filter(([x, z]) => !sw.nav.isBlockedAt(x, z)),
    gap: Math.min(...CASTLE_BOSSES.flatMap((a, i) => CASTLE_BOSSES.slice(i + 1).filter((b) => !a.final && !b.final).map((b) => Math.hypot(a.x - b.x, a.z - b.z)))),
  }
})
check('落點、石碑、六隻 Boss 的位置都走得到', r.spawnFree && r.stele && r.bosses.length === 0, r)
check('階梯、主堡、噴泉、城牆、橋外、商店、兵營都不能走進去', r.blocked.length === 0, r.blocked)
check('一般 Boss 之間至少隔 15 m（視野 7 m，不會一次引來兩隻）', r.gap >= 15, r.gap.toFixed(1))

r = await ev(() => {
  const sw = window.__sw
  const c = sw.combat
  return {
    bosses: c.units.filter((u) => u.castle).map((u) => ({ id: u.castle, lv: u.level, tier: u.tier })),
    wild: c.units.filter((u) => u.team === 'enemy' && !u.castle).length,
    stashed: sw.cstate.stashedUnits().length,
    hero: c.units[0].level,
    quest: sw.story.questInfo(),
    target: sw.story.questTarget(),
  }
})
check('一開始有五隻 Boss，最終 Boss 還沒出現；野外的怪都收起來了', r.bosses.length === 5 && !r.bosses.some((b) => b.id === 'golem') && r.wild === 0 && r.stashed === wild, r)
check('任務欄列出五隻 Boss 與今天的獎勵，箭頭指向 Boss', r.quest.lines.length === 5 && r.quest.lines.every((l) => l.includes('有專屬裝備')) && !!r.target, r.quest)

// 庭院座標和村子重疊：庭院裡要能戰鬥，石橋才是安全區
r = await ev(() => {
  // 用遊戲正在用的那一份模組（另外 import 會拿到不同的副本，地圖狀態不一樣）
  const { safeAt } = window.__sw.maps
  return { plaza: safeAt(0, -4), west: safeAt(-12, -1), bridge: safeAt(0, 40) }
})
check('庭院不是安全區（座標和村子重疊也不會誤判），石橋是安全區', !r.plaza && !r.west && r.bridge, r)

// 走進庭院（真的用路徑走），確認可以通過城門
await ev(() => void (window.__sw.runtime.path = window.__sw.nav.findPath(window.__sw.runtime.player, { x: 0, z: 24 })))
await page.waitForFunction(() => !window.__sw.runtime.path, null, { timeout: 30000 })
r = await ev(() => ({ x: +window.__sw.runtime.player.x.toFixed(1), z: +window.__sw.runtime.player.z.toFixed(1) }))
check('從石橋走過城門，進到庭院', Math.hypot(r.x, r.z - 24) < 1, r)
await wait(1500)
await shot('3_courtyard')

/** 把隊伍移到指定位置並補滿 */
const moveTo = (x, z) =>
  ev(
    ({ x, z }) => {
      const sw = window.__sw
      const r = sw.runtime
      r.path = null
      r.approach = r.chase = false
      r.queuedSkill = null
      r.player.x = x
      r.player.z = z
      sw.combat.units[0].targetId = null
      sw.cstate.placeParty({ x, z }, Math.PI)
      for (const u of sw.combat.units)
        if (u.team === 'party') {
          u.alive = true
          u.hp = u.maxHp
          u.stun = 0
        }
    },
    { x, z },
  )
/** 場上的 Boss 全部回到原位、滿血、還沒發現人，出招順序從頭開始；手下、紅圈、飛行中的攻擊都清掉 */
const resetBosses = () =>
  ev(() => {
    const c = window.__sw.combat
    c.units = c.units.filter((u) => u.castle !== 'minion')
    for (const k of ['hazards', 'projectiles', 'zones']) c[k].length = 0
    for (const u of c.units) {
      if (!u.castle) continue
      Object.assign(u, { x: u.homeX, z: u.homeZ, hp: u.maxHp, targetId: null, special: 1, combo: 0, castT: 0, castKind: '', dashT: 0, stun: 0, fought: false, awake: 0, poisonTime: 0 })
      u.ai.returning = false
    }
  })
/** 真的用傷害打倒一隻 Boss（走正式的 damage → kill → 獎勵流程）。隊伍要在庭院裡：站在石橋（安全區）打不到怪 */
const slay = (id) =>
  ev(async (id) => {
    const sw = window.__sw
    const h = sw.combat.units[0]
    const b = sw.combat.units.find((u) => u.castle === id && u.alive)
    if (!b) return null
    // 在庭院南側（離每隻 Boss 都超過 7 m）出手
    h.x = sw.runtime.player.x = 0
    h.z = sw.runtime.player.z = 26
    b.invuln = 0
    const before = { gold: sw.progress.gold, exp: sw.progress.members.knight.exp + sw.progress.members.knight.level * 1e6, items: sw.progress.inventory.length, drops: sw.combat.drops.length }
    b.hp = 1
    b.def = 0
    sw.actions.damage(h, b, 1)
    await new Promise((res) => setTimeout(res, 300))
    const got = sw.progress.inventory.slice(before.items)
    return {
      alive: b.alive,
      gold: sw.progress.gold - before.gold,
      expUp: sw.progress.members.knight.exp + sw.progress.members.knight.level * 1e6 > before.exp,
      got: got.map((i) => ({ name: i.name, q: i.quality, unique: i.unique, lv: i.level, slot: i.slot, classId: i.classId })),
      drops: sw.combat.drops.length - before.drops,
      claimed: sw.progress.castle.claimed[id],
      today: sw.castle.today(),
      beaten: [...sw.progress.castle.beaten],
      saved: JSON.parse(localStorage.getItem('starwish.save.v1')).castle,
    }
  }, id)

// ───────── 三、Boss 戰與招式（讓隊伍真的打一段，確認每隻都會出招） ─────────
for (const id of ['boar', 'bat', 'crab', 'crystal', 'lizard']) {
  const b = await ev((id) => {
    const b = window.__sw.castleData.CASTLE_BOSSES.find((x) => x.id === id)
    return { x: b.x, z: b.z }
  }, id)
  await resetBosses()
  await moveTo(b.x + (b.x < 0 ? 4 : -4), b.z + 2)
  r = await ev(async (id) => {
    const sw = window.__sw
    const c = sw.combat
    const b = c.units.find((u) => u.castle === id)
    const seen = new Set()
    const labels = new Set()
    let minDelay = 9
    const t0 = c.time
    let far = 0
    while (c.time - t0 < 15) {
      await new Promise((res) => requestAnimationFrame(res))
      for (const u of c.units) if (u.team === 'party') (u.hp = u.maxHp), (u.alive = true)
      for (const z of c.hazards)
        if (z.owner === b && !seen.has(z)) {
          seen.add(z)
          minDelay = Math.min(minDelay, z.total)
        }
      if (b.combo) labels.add(b.combo)
      far = Math.max(far, Math.hypot(b.x - b.homeX, b.z - b.homeZ))
    }
    return { far: +far.toFixed(1), engaged: b.targetId !== null, dmg: b.maxHp - Math.round(b.hp), hazards: seen.size, minDelay: +minDelay.toFixed(2), moves: labels.size, others: c.units.filter((u) => u.castle && u.castle !== id && u.castle !== 'minion' && u.targetId !== null).map((u) => u.castle) }
  }, id)
  check(`${id}：會發現隊伍、會出招（紅圈至少 1 秒預兆），隊伍打得到牠，不會離開地盤、不會引來別隻`, r.far < 12 && r.engaged && r.dmg > 0 && r.hazards > 0 && r.minDelay >= 1 && r.others.length === 0, r)
  await shot(`4_boss_${id}`)
  if (id === 'lizard') {
    // 威嚇：暈眩打斷就不會召來援軍；沒打斷就會
    r = await ev(async () => {
      const sw = window.__sw
      const c = sw.combat
      const b = c.units.find((u) => u.castle === 'lizard')
      const roar = async (interrupt) => {
        c.units = c.units.filter((u) => u.castle !== 'minion')
        Object.assign(b, { stun: 0, castT: 0, castKind: '', dashT: 0, special: 0, combo: 1, hp: b.maxHp, enraged: false })
        const t0 = c.time
        while (b.castKind !== 'roar' && c.time - t0 < 6) await new Promise((res) => requestAnimationFrame(res))
        const started = b.castKind === 'roar'
        const clip = b.actionClip
        if (interrupt) b.stun = 1
        const t1 = c.time
        while (c.time - t1 < 2.6) {
          await new Promise((res) => requestAnimationFrame(res))
          for (const u of c.units) if (u.team === 'party') (u.hp = u.maxHp), (u.alive = true)
        }
        return { started, clip, minions: c.units.filter((u) => u.castle === 'minion' && u.alive).length }
      }
      return { cut: await roar(true), full: await roar(false) }
    })
    check('督軍威嚇：播放 Threaten 動作；暈眩打斷就沒有援軍，沒打斷會召來援軍', r.cut.started && r.cut.clip === 'Threaten' && r.cut.minions === 0 && r.full.started && r.full.minions > 0, r)
    await shot('4b_lizard_minions')
  }
  if (id === 'boar') {
    // 狂暴：召喚手下；走遠後回到原位、補滿血；倒下回到石橋
    r = await ev(async () => {
      const sw = window.__sw
      const c = sw.combat
      const b = c.units.find((u) => u.castle === 'boar')
      b.hp = b.maxHp * 0.4
      const t0 = c.time
      while (!b.enraged && c.time - t0 < 6) {
        await new Promise((res) => requestAnimationFrame(res))
        for (const u of c.units) if (u.team === 'party') (u.hp = u.maxHp), (u.alive = true)
      }
      const minions = c.units.filter((u) => u.castle === 'minion').length
      const max = b.maxHp
      const h = c.units[0]
      h.hp = 1
      sw.actions.kill(h)
      const t1 = c.time
      while ((!h.alive || c.time - t1 < 3.5) && c.time - t1 < 8) await new Promise((res) => requestAnimationFrame(res))
      const at = { x: +sw.runtime.player.x.toFixed(1), z: +sw.runtime.player.z.toFixed(1) }
      const t2 = c.time
      while (c.time - t2 < 10) await new Promise((res) => requestAnimationFrame(res))
      return { enraged: minions > 0, minions, at, map: sw.mapState.id, left: c.units.filter((u) => u.castle === 'minion').length, hp: b.hp / b.maxHp, sameMax: b.maxHp === max, home: +Math.hypot(b.x - b.homeX, b.z - b.homeZ).toFixed(1), target: b.targetId }
    })
    check('半血狂暴會召喚手下；主角倒下後回到石橋（還在城堡），手下收掉、Boss 回到原位並補滿血', r.enraged && r.map === 'mistveil-castle' && Math.abs(r.at.z - 40) < 2 && r.left === 0 && r.hp > 0.99 && r.sameMax && r.home < 1.5 && r.target === null, r)
  }
}

// 鏡頭：站在每隻 Boss 前面（南、東、西三個方向）時，鏡頭要在城牆裡，而且離主角夠遠，看得到 Boss
await resetBosses()
await ev(() => window.__sw.useGame.getState().setCamMode('explore'))
const camBad = []
let camMin = 99
/** 主角頭部到鏡頭的視線有沒有穿過城牆（牆高 8.2 m）。鏡頭可能高過牆頂，所以要檢查整條線，不能只看鏡頭位置 */
const throughWall = (h, c) => {
  for (let i = 1; i <= 80; i++) {
    const t = i / 80
    const x = h.x + (c.x - h.x) * t
    const y = 1 + (c.y - 1) * t
    const z = h.z + (c.z - h.z) * t
    if (y > 8.2) return false
    if (Math.abs(x) > 34.1 || z < -30.1 || (z > 30.1 && z < 31.9 && Math.abs(x) > 7.3)) return true
  }
  return false
}
// 先確認這個檢查抓得到原本的問題：站在舊的豬王南邊 (-12.5, 25.5)，用同樣的鏡頭距離與角度往南拉
const exploreCam = async () => {
  await moveTo(0, 14)
  await ev(() => window.__sw.useGame.getState().resetCamera())
  await wait(2500)
  return ev(() => {
    const { camera, runtime } = window.__sw
    return { d: Math.hypot(camera.position.x - runtime.player.x, camera.position.z - runtime.player.z), y: camera.position.y }
  })
}
const free = await exploreCam()
check(
  '視線檢查抓得到原本的問題（舊的豬王位置，鏡頭不受阻時視線會穿過南牆）',
  throughWall({ x: -12.5, z: 25.5 }, { x: -12.5, y: free.y, z: 25.5 + free.d }) && !throughWall({ x: 0, z: 14 }, { x: 0, y: free.y, z: 14 + free.d }),
  { free: { d: +free.d.toFixed(1), y: +free.y.toFixed(1) } },
)
for (const b of await ev(() => window.__sw.castleData.CASTLE_BOSSES.map((b) => ({ id: b.id, x: b.x, z: b.z })))) {
  for (const [dx, dz] of [
    [0, 4.5],
    [4.5, 1.5],
    [-4.5, 1.5],
  ]) {
    const spot = await ev(({ x, z }) => !window.__sw.nav.isBlockedAt(x, z), { x: b.x + dx, z: b.z + dz })
    if (!spot) continue
    await ev(() => {
      const c = window.__sw.combat
      c.hush = 99 // 只看鏡頭，不開打
      for (const u of c.units) if (u.castle) u.targetId = null
    })
    await moveTo(b.x + dx, b.z + dz)
    await ev(() => window.__sw.useGame.getState().resetCamera())
    await wait(1900)
    const c = await ev(() => {
      const { camera, runtime } = window.__sw
      const p = camera.position
      return { x: p.x, y: p.y, z: p.z, d: Math.hypot(p.x - runtime.player.x, p.y - 1, p.z - runtime.player.z) }
    })
    camMin = Math.min(camMin, c.d)
    if (throughWall({ x: b.x + dx, z: b.z + dz }, c) || c.d < 6) camBad.push({ id: b.id, dx, dz, cam: [+c.x.toFixed(1), +c.y.toFixed(1), +c.z.toFixed(1)], d: +c.d.toFixed(1) })
  }
}
await ev(() => {
  window.__sw.combat.hush = 0
  window.__sw.useGame.getState().setCamMode('immersive')
})
check('打每隻 Boss 時，主角到鏡頭的視線都不會穿過城牆，而且離主角 6 m 以上', camBad.length === 0, { min: +camMin.toFixed(1), camBad })

// ───────── 四、每日獎勵 ─────────
await resetBosses()
await moveTo(0, 40)
await wait(300)
// 石橋是安全區：站在這裡打不到 Boss
r = await ev(() => {
  const sw = window.__sw
  const b = sw.combat.units.find((u) => u.castle === 'boar')
  const hp = b.hp
  sw.actions.damage(sw.combat.units[0], b, 1)
  return b.hp === hp
})
check('站在石橋（安全區）打不到 Boss', r)
r = await slay('boar')
check('第一次打倒：必得神話專屬裝備，直接進背包，也有經驗和金幣，地上沒有掉東西', r && !r.alive && r.got.length === 1 && r.got[0].q === 5 && r.got[0].unique === 'boar' && r.gold > 0 && r.expUp && r.drops === 0, r)
check('領取紀錄、擊倒進度和裝備在同一次存檔裡', r.saved.claimed.boar === r.today && r.saved.beaten.includes('boar'), r.saved)

// 背包滿了：先保管，清出空位自動補發
r = await ev(() => {
  const sw = window.__sw
  while (sw.progress.inventory.length < sw.prog.BAG_LIMIT) sw.progress.inventory.push(sw.items.makeItem('armor', 1, 0))
  return sw.progress.inventory.length
})
r = await slay('bat')
const pend = await ev(() => {
  const sw = window.__sw
  const saved = JSON.parse(localStorage.getItem('starwish.save.v1')).castle
  return { pending: sw.progress.castle.pending.map((i) => i.unique), saved: saved.pending.map((i) => i.unique), bag: sw.progress.inventory.length }
})
check('背包滿了：專屬裝備先保管，而且已經存檔（不會消失）', r.got.length === 0 && pend.pending[0] === 'bat' && pend.saved[0] === 'bat' && pend.bag === 40, pend)
// 重新讀檔後仍然在，清出空位就補發
await ev(() => {
  const sw = window.__sw
  sw.useGame.getState().backToTitle()
})
await wait(800)
await ev(() => window.__sw.useGame.getState().continueGame())
await ready()
await wait(800)
r = await ev(() => {
  const sw = window.__sw
  return {
    map: sw.mapState.id,
    z: +sw.runtime.player.z.toFixed(1),
    pending: sw.progress.castle.pending.length,
    bosses: sw.combat.units.filter((u) => u.castle && u.alive).map((u) => u.castle),
    beaten: [...sw.progress.castle.beaten],
  }
})
check('在城堡裡讀檔：從石橋開始，打倒過的 Boss 不會重來，保管的裝備還在', r.map === 'mistveil-castle' && Math.abs(r.z - 40) < 1.5 && r.pending === 1 && r.bosses.length === 3 && !r.bosses.includes('boar') && !r.bosses.includes('bat'), r)
await ev(() => void (window.__sw.progress.inventory = window.__sw.progress.inventory.filter((i) => i.quality > 0)))
await wait(1800)
r = await ev(() => ({ pending: window.__sw.progress.castle.pending.length, has: window.__sw.progress.inventory.filter((i) => i.unique === 'bat').map((i) => i.classId), saved: JSON.parse(localStorage.getItem('starwish.save.v1')).castle.pending.length }))
check('清出空位後自動補發（只發一次），武器給主角的職業', r.pending === 0 && r.saved === 0 && r.has.length === 1 && r.has[0] === 'knight', r)

for (const id of ['crab', 'crystal']) await slay(id)
r = await ev(() => window.__sw.combat.units.some((u) => u.castle === 'golem'))
check('還剩一隻沒打倒：最終 Boss 不會出現', !r)
r = await slay('lizard')
await wait(800)
const golem = await ev(() => {
  const u = window.__sw.combat.units.find((x) => x.castle === 'golem')
  return u && { alive: u.alive, lv: u.level, x: u.x, z: u.z, hero: window.__sw.combat.units[0].level }
})
check('五隻都打倒後，最終 Boss 出現在主堡前', golem?.alive && golem.z < 0 && Math.abs(golem.x) < 1, golem)
await moveTo(6, -2)
r = await ev(async () => {
  const sw = window.__sw
  const c = sw.combat
  const b = c.units.find((u) => u.castle === 'golem')
  const counts = new Set()
  let minDelay = 9
  const t0 = c.time
  while (c.time - t0 < 20) {
    await new Promise((res) => requestAnimationFrame(res))
    for (const u of c.units) if (u.team === 'party') (u.hp = u.maxHp), (u.alive = true)
    const mine = c.hazards.filter((z) => z.owner === b)
    if (mine.length) {
      counts.add(mine.length)
      for (const z of mine) minDelay = Math.min(minDelay, z.total)
    }
  }
  return { combo: b.combo, shapes: [...counts], minDelay, dmg: Math.round(b.maxHp - b.hp) }
})
check('最終 Boss 三種招式輪流出（重擊、十字、外圈），都有 1 秒以上的預兆', r.combo >= 3 && r.shapes.some((n) => n >= 12) && r.minDelay >= 1 && r.dmg > 0, r)
await shot('5_golem')
await resetBosses()
r = await slay('golem')
check('打倒最終 Boss：得到星核武器，挑戰完成', r.got.length === 1 && r.got[0].unique === 'golem' && r.got[0].slot === 'weapon' && r.beaten.length === 6, r)
check('最終 Boss 的專屬武器是隊伍用得到的職業', ['knight', 'archer', 'mage', 'cleric'].includes(r.got[0]?.classId), r.got)

// 重新挑戰：同一天不再給，隔天才給
r = await ev(() => {
  window.__sw.castle.restartCastle()
  return window.__sw.combat.units.filter((u) => u.castle && u.alive).length
})
check('石碑「重新開始」：五隻 Boss 重新出現', r === 5, String(r))
r = await slay('boar')
check('同一天再打倒：只有經驗和金幣，沒有專屬裝備', r.got.length === 0 && r.gold > 0 && r.expUp && r.drops === 0, r)
r = await ev(() => window.__sw.story.questInfo())
check('任務欄標出今天已領', r.lines.every((l) => l.includes('今日已領')), r.lines)
await ev(() => {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  window.__sw.castle.castleClock.now = () => d
  window.__sw.castle.restartCastle()
})
r = await slay('boar')
check('隔天第一次打倒：又能拿到專屬裝備', r.got.length === 1 && r.got[0].unique === 'boar' && r.claimed === r.today, r)
r = await ev(() => {
  const list = window.__sw.progress.inventory.filter((i) => i.unique)
  return { uids: new Set(list.map((i) => i.uid)).size, n: list.length }
})
check('所有專屬裝備的編號都不重複', r.uids === r.n && r.n >= 7, r)

// ───────── 五、神話裝備的效果 ─────────
r = await ev(() => {
  const { items } = window.__sw
  let mythic = 0
  for (let i = 0; i < 20000; i++) {
    const it = items.rollItem(20, ['knight'])
    if (it.quality === 5 || it.unique) mythic++
  }
  return mythic
})
check('野外掉落抽 20000 次：沒有任何神話或專屬裝備', r === 0, String(r))

r = await ev(() => {
  const sw = window.__sw
  const { makeUnique } = sw.castleGear
  const p = sw.progress
  const wear = (ids) => {
    p.members.knight.equip = {}
    p.inventory = p.inventory.filter((i) => !i.test)
    for (const id of ids) {
      const it = Object.assign(makeUnique(id, 10, 'knight'), { test: true })
      p.inventory.push(it)
      sw.prog.equip('knight', it)
    }
    return sw.prog.computeStats('knight')
  }
  const none = wear([])
  const h1 = wear(['bat'])
  const h2 = wear(['bat', 'boar'])
  const h3 = wear(['bat', 'boar', 'crystal'])
  const b1 = wear(['golem'])
  const b2 = wear(['golem', 'crab'])
  const b3 = wear(['golem', 'crab', 'lizard'])
  const atkOf = (s, ids) => s.atk
  const mythic = makeUnique('bat', 20, 'knight').stats.atk
  const legend = sw.items.makeItem('weapon', 20, 4, 'knight').stats.atk
  // 三件套攻擊力 +15% 乘在含裝備的總值上：拿掉套裝後的基底就能反推
  const flat = ['bat', 'boar', 'crystal'].reduce((n, id) => n + (makeUnique(id, 10, 'knight').stats.atk ?? 0), 0)
  p.inventory = p.inventory.filter((i) => !i.test)
  p.members.knight.equip = {}
  return {
    crit: [h1.gear.crit, h2.gear.crit, h3.gear.crit],
    atkPct: [h2.gear.atkPct, h3.gear.atkPct],
    atkRatio: +(atkOf(h3) / (none.atk + flat)).toFixed(2),
    hpPct: [b1.gear.hpPct, b2.gear.hpPct],
    guard: [b1.gear.guard, b2.gear.guard, +b3.gear.guard.toFixed(2)],
    regen: [b2.gear.regen, b3.gear.regen],
    power: b1.mods.power.map((x) => +x.toFixed(2)),
    base: none.gear,
    mythic,
    legend,
  }
})
check('夜獵套裝：2 件暴擊 +8%，3 件再加攻擊 +15%', r.crit[0] === 0 && r.crit[1] === 0.08 && r.atkPct[0] === 0 && r.atkPct[1] === 0.15 && Math.abs(r.atkRatio - 1.15) < 0.02, r)
check('磐岩套裝：2 件生命 +12%，3 件再減傷 10% 並回血；星核技能威力 +12%', r.hpPct[0] === 0 && r.hpPct[1] === 0.12 && r.guard[1] === 0.1 && r.guard[2] === 0.2 && r.regen[0] === 0 && r.regen[1] === 0.01 && r.power[0] >= 1.12, r)
check('神話武器比同等級的傳說強；沒穿的時候沒有任何效果', r.mythic > r.legend && Object.values(r.base).every((v) => v === 0), { mythic: r.mythic, legend: r.legend })

// 實際傷害：吸血、減傷、反彈、低血加傷、暴擊傷害
r = await ev(() => {
  const sw = window.__sw
  const { NO_FX } = sw.castleGear
  const h = sw.combat.units[0]
  const e = sw.combat.units.find((u) => u.castle && u.alive)
  h.x = sw.runtime.player.x = 0
  h.z = sw.runtime.player.z = 26
  const save = { gear: h.gear, hp: h.hp, maxHp: h.maxHp, crit: h.crit, def: h.def, eHp: e.hp, eMax: e.maxHp, eAtk: e.atk, eDef: e.def, t: e.targetId, atk: h.atk }
  Object.assign(h, { maxHp: 1e6, hp: 1e6, crit: 0, def: 0, atk: 1000, invuln: 0 })
  Object.assign(e, { maxHp: 1e9, hp: 1e9, atk: 1000, def: 0 })
  // 多打幾次取平均（傷害有 ±10% 浮動）
  const hit = (fx, opt = {}) => {
    h.gear = { ...NO_FX, ...fx }
    let sum = 0
    for (let i = 0; i < 400; i++) {
      h.hp = opt.hp ?? 5e5 + 1
      h.crit = opt.crit ?? 0
      const a = e.hp
      sw.actions.damage(h, e, 1)
      sum += a - e.hp
    }
    return sum / 400
  }
  const take = (fx) => {
    h.gear = { ...NO_FX, ...fx }
    let sum = 0
    let back = 0
    for (let i = 0; i < 400; i++) {
      h.hp = 1e6
      const a = e.hp
      sw.actions.damage(e, h, 1)
      sum += 1e6 - h.hp
      back += a - e.hp
    }
    return { sum: sum / 400, back: back / 400 }
  }
  const base = hit({})
  const low = hit({ lowHp: 0.15 }, { hp: 4e5 })
  const high = hit({ lowHp: 0.15 }, { hp: 9e5 })
  // 暴擊率上限 90%，基準也用同樣的暴擊率比較
  const c0 = hit({}, { crit: 0.9 })
  const c1 = hit({ critDmg: 0.25 }, { crit: 0.9 })
  h.gear = { ...NO_FX, lifesteal: 0.04 }
  h.hp = 5e5
  const a = e.hp
  sw.actions.damage(h, e, 1)
  const heal = (h.hp - 5e5) / (a - e.hp)
  const t0 = take({})
  const t1 = take({ guard: 0.1 })
  const t2 = take({ reflect: 0.15 })
  // 反彈不會打倒怪物
  e.hp = 5
  h.gear = { ...NO_FX, reflect: 0.15 }
  h.hp = 1e6
  sw.actions.damage(e, h, 1)
  const survive = e.alive && e.hp >= 1
  Object.assign(h, { gear: save.gear, hp: save.hp, maxHp: save.maxHp, crit: save.crit, def: save.def, atk: save.atk })
  Object.assign(e, { hp: save.eHp, maxHp: save.eMax, atk: save.eAtk, def: save.eDef, targetId: save.t })
  return { low: +(low / base).toFixed(3), high: +(high / base).toFixed(3), crit: +(c1 / c0).toFixed(3), heal: +heal.toFixed(3), guard: +(t1.sum / t0.sum).toFixed(3), reflect: +(t2.back / t2.sum).toFixed(3), noReflect: t0.back, survive }
})
check('實際傷害：低血加傷 15%、滿血不加；暴擊傷害提高；吸血 4%', Math.abs(r.low - 1.15) < 0.03 && Math.abs(r.high - 1) < 0.03 && r.crit > 1.11 && r.crit < 1.18 && Math.abs(r.heal - 0.04) < 0.002, r)
check('實際傷害：減傷 10%；反彈 15% 而且不會打倒怪物', Math.abs(r.guard - 0.9) < 0.03 && Math.abs(r.reflect - 0.15) < 0.01 && r.noReflect === 0 && r.survive, r)

// 賣東西：專屬裝備不會被自動挑選；背包說明
await ev(() => {
  const sw = window.__sw
  for (const id of ['bat', 'boar', 'crystal']) sw.prog.equip('knight', sw.progress.inventory.find((i) => i.unique === id))
  sw.cstate.refreshParty()
  sw.useGame.getState().openMenu('bag')
})
await wait(700)
const tile = page.locator('.tile.q5').first()
await tile.click()
await wait(500)
const uniq = await page.locator('.uniq').first().innerText().catch(() => '')
check('背包點開專屬裝備：看得到特殊效果和套裝件數', /套裝/.test(uniq) && /2 件/.test(uniq) && /3 件/.test(uniq), uniq.replace(/\n/g, ' | '))
await shot('6_bag')
await ev(() => window.__sw.useGame.getState().closeMenu())

r = await ev(() => {
  const sw = window.__sw
  const at = (castle, level) => {
    const def = sw.castleData.CASTLE_BOSSES.find((b) => b.id === 'crab')
    const u = castle ? sw.cstate.spawnCastleBoss(def, level) : sw.cstate.spawnEnemy({ name: '測', color: '#fff', species: 'crab', tier: 'boss', x: 0, z: 0, level, tag: 'test' })
    const out = { hp: u.maxHp, atk: u.atk }
    sw.combat.units = sw.combat.units.filter((x) => x !== u)
    return out
  }
  return { c12: at(true, 12), c32: at(true, 32), c52: at(true, 52), w12: at(false, 12), w32: at(false, 32) }
})
// 世界擴張 Task 5：野外怪物也改用同一條直線曲線（enemyStats），所以野外 32 級／12 級的比例和城堡一樣（以前這裡斷言野外仍是複利、> 20 倍）
// 世界擴張 Task 9：野外的生命斜率改成每級 +3.5%（練等節奏，見 data/enemies.ts 的 ENEMY_GROWTH），20 級差約 1.7 倍血；城堡維持 +7.8%（2.56 倍）；攻擊兩邊都是 2.24 倍
check(
  '高等級是直線成長：城堡 20 級差約 2.6 倍血、2.2 倍攻擊（CASTLE_GROWTH）；野外同樣 2.2 倍攻擊、血量斜率較低約 1.7 倍（ENEMY_GROWTH）',
  Math.abs(r.c32.hp / r.c12.hp - 2.56) < 0.03 && Math.abs(r.c32.atk / r.c12.atk - 2.24) < 0.04 && r.c52.hp / r.c12.hp < 4.3 && Math.abs(r.w32.hp / r.w12.hp - 1.7) < 0.03 && Math.abs(r.w32.atk / r.w12.atk - 2.24) < 0.04,
  r,
)

// ───────── 六、存檔防呆、離開 ─────────
r = await ev(() => {
  const sw = window.__sw
  sw.useGame.getState().saveGame()
  const key = 'starwish.save.v1'
  const good = localStorage.getItem(key)
  const d = JSON.parse(good)
  const own = d.inventory.find((i) => i.unique)
  // 壞資料：不存在的 Boss、亂寫的日期、品質超出範圍的待領裝備、背包裡已經有的裝備
  d.castle = { beaten: ['boar', 'dragon', 'boar'], claimed: { boar: 'yesterday', bat: '2026-12-01', x: '2026-12-01' }, pending: [{ ...own, uid: 'bad', quality: 9 }, own, null, { uid: 'n', unique: '__proto__', slot: 'armor', quality: 5, stats: {} }] }
  localStorage.setItem(key, JSON.stringify(d))
  const bad = sw.save.readSave(1)?.castle
  delete d.castle
  localStorage.setItem(key, JSON.stringify(d))
  const old = sw.save.readSave(1)?.castle
  localStorage.setItem(key, good)
  return { bad, old }
})
check('存檔防呆：不存在的 Boss、錯的日期、壞掉或重複的待領裝備都會被丟掉', JSON.stringify(r.bad) === JSON.stringify({ beaten: ['boar'], claimed: { bat: '2026-12-01' }, pending: [] }), r.bad)
check('舊存檔（沒有城堡資料）讀得進來', JSON.stringify(r.old) === JSON.stringify({ beaten: [], claimed: {}, pending: [] }), r.old)

await moveTo(0, 42)
await wait(1700)
await ev(() => void (window.__sw.runtime.path = window.__sw.nav.findPath(window.__sw.runtime.player, { x: 0, z: 47.6 })))
await page.waitForFunction(() => window.__sw.mapState.id === 'overworld', null, { timeout: 15000 }).catch(() => {})
await ready()
await wait(1500)
r = await ev(() => {
  const sw = window.__sw
  const p = sw.castleData.CASTLE_PORTAL.ret
  return {
    map: sw.mapState.id,
    d: +Math.hypot(sw.runtime.player.x - p.x, sw.runtime.player.z - p.z).toFixed(1),
    castle: sw.combat.units.filter((u) => u.castle).length,
    wild: sw.combat.units.filter((u) => u.team === 'enemy').length,
    stash: sw.cstate.stashedUnits().length,
    geo: sw.gl.info.memory.geometries,
    tex: sw.gl.info.memory.textures,
  }
})
check('走到石橋盡頭：回到村子的傳送門前，城堡的怪沒有跟出來，野外的怪都回來了', r.map === 'overworld' && r.d < 1.5 && r.castle === 0 && r.wild >= wild && r.stash === 0, { ...r, wildBefore: wild })
await shot('7_back')

// 再進出一次：記憶體不會一直增加
const mem = []
for (let i = 0; i < 2; i++) {
  await wait(1700)
  await ev(() => window.__sw.travel.goCastle())
  await ready()
  await wait(1500)
  const inside = await ev(() => ({ geo: window.__sw.gl.info.memory.geometries, tex: window.__sw.gl.info.memory.textures }))
  await ev(() => {
    const sw = window.__sw
    sw.travel.enterMap('overworld', { ...sw.castleData.CASTLE_PORTAL.ret })
  })
  await ready()
  await wait(1500)
  mem.push({ inside, out: await ev(() => ({ geo: window.__sw.gl.info.memory.geometries, tex: window.__sw.gl.info.memory.textures })) })
}
check('反覆進出：模型與貼圖有釋放，不會越積越多', mem[1].out.geo <= mem[0].out.geo + 15 && mem[1].out.tex <= mem[0].out.tex + 4 && mem[1].inside.tex <= mem[0].inside.tex + 4, mem)

// ───────── 七、手機橫拿 ─────────
const phone = await (await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 14) Mobile' })).newPage()
phone.on('pageerror', (e) => errs.push('PHONE ' + e.message))
phone.on('console', (m) => m.type() === 'error' && errs.push('PHONE ' + m.text()))
await phone.goto(URL_, { waitUntil: 'load' })
await phone.waitForFunction(() => window.__sw?.useGame, null, { timeout: 60000 })
await phone.evaluate(() => {
  const sw = window.__sw
  sw.useGame.getState().setProfile({ classId: 'mage', name: '測試' })
  sw.useGame.getState().startGame()
  for (const c of ['archer', 'knight', 'cleric']) sw.cstate.recruitAlly(c)
  sw.progress.story.step = 'done'
  sw.useGame.setState({ dialog: null })
})
await phone.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 60000 })
await phone.evaluate(() => window.__sw.travel.goCastle())
await phone.waitForFunction(() => !window.__sw.mapState.loading, null, { timeout: 90000 })
await phone.waitForTimeout(4500)
r = await phone.evaluate(() => ({
  skills: document.querySelectorAll('.skillbar button').length,
  minimap: !!document.querySelector('.minimap'),
  overflow: document.documentElement.scrollWidth > innerWidth,
  map: window.__sw.useGame.getState().mapId,
}))
check('手機橫拿：城堡裡有技能鍵、沒有野外小地圖、畫面不會左右捲動', r.map === 'mistveil-castle' && r.skills >= 4 && !r.minimap && !r.overflow, r)
await phone.evaluate(() => void (window.__sw.runtime.path = window.__sw.nav.findPath(window.__sw.runtime.player, { x: 0, z: 25 })))
await phone.waitForFunction(() => !window.__sw.runtime.path, null, { timeout: 30000 })
await phone.waitForTimeout(1500)
await phone.screenshot({ path: OUT + '8_phone.png' })

check('主控台沒有錯誤', errs.length === 0, errs.slice(0, 4).join(' | '))
const failed = results.filter((x) => !x.ok)
console.log(`結果：${results.length - failed.length}/${results.length} 通過`)
await browser.close()
process.exit(failed.length ? 1 : 0)
