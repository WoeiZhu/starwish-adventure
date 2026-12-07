// 劇情路徑測試：第一、二章的每個步驟，任務箭頭都指到對的區域、從出生點走得到，事件怪生成的位置都站得住。
// 本機 Edge 無頭，先開 dev server，或用 QA_URL 指定
//   node story-qa.mjs
// 每個步驟（talk、hunt、recruit、boss、done、c2_scout、c2_hunt、c2_crystal、c2_boss、c2_done）都在全新的遊戲裡做：
//   1. 設定步驟後 questTarget() 落在預期的區域（c2_done 之後沒有任務箭頭，要回傳 null）；
//   2. 從出生點用尋路（nav.findPath）走得到任務目標（路徑終點離目標 ≤ 4 m）；
//   3. 該步驟會生成的事件怪（招募夥伴的埋伏、祭壇的史萊姆王、藥師的蘑菇、暗殺者的狼群、星晶魔靈、苔蘚靈鹿）
//      照遊戲真正的流程生成（站到從出生點走過去的最後 2.5 m、開對話、選第一個選項），每隻都不在碰撞裡、在預期的區域、尋路走得到；
//      事件開始後，任務箭頭還是落在預期的區域。
// 事件怪的位置有的跟主角站的方向有關（藥師的蘑菇從 9 m 外朝主角走來），所以主角站在「真的會走過去的那一側」。
// 每項檢查印一行 ✔／✘；最後一行 `story-qa: <通過>/<總數>`，有失敗時 exit code 1。
// 模組一律用 window.__sw 上遊戲自己的那一份（dev server 熱更新後直接 import 會拿到另一份）。
import { chromium } from 'playwright-core'

const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok })
  console.log(ok ? '✔' : '✘', name, typeof detail === 'string' ? detail : JSON.stringify(detail))
}

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const errs = []

// step：任務步驟；regions：questTarget 預期落在的區域（null = 沒有箭頭）；recruited：先招募幾位第一章夥伴；events：這個步驟會生成的事件怪
const STEPS = [
  { step: 'talk', regions: ['village'], recruited: 0, events: [] },
  { step: 'hunt', regions: ['meadow'], recruited: 0, events: [] },
  { step: 'recruit', regions: ['meadow'], recruited: 0, events: ['meadow', 'forest'] },
  { step: 'boss', regions: ['ruins'], recruited: 3, events: ['boss'] },
  { step: 'done', regions: ['village'], recruited: 3, events: [] },
  { step: 'c2_scout', regions: ['valley'], recruited: 3, events: [] },
  // 山谷入口的北境林道有一個狼營（p1），離出生點最近的狼在那裡（最終審查 I2 修好後，從出生點與草原、森林各個起點量都是林道，沒有山谷），所以從出生點只收林道。
  // starts：不在出生點的起點。箭頭不能指進關著的新區域（關卡後面的怪走不到）：目標要在舊六區、從那個起點走得到。
  // 山谷深處 (-20,-90) 那個起點是真的會指到山谷狼的情況，所以起點檢查收舊六區，不寫死單一區域
  { step: 'c2_hunt', regions: ['northwoods'], recruited: 3, events: ['herb'], starts: [[50, 50], [57, 10], [-57, 20], [-50, 30], [-20, -90]] },
  { step: 'c2_crystal', regions: ['valley'], recruited: 3, events: ['shadow', 'grove'] },
  { step: 'c2_boss', regions: ['valley'], recruited: 3, events: ['spring'] },
  { step: 'c2_done', regions: null, recruited: 3, events: [] },
]

async function runStep(cfg) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message))
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
  await page.goto(URL_, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 60000 })
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('starwish.')) localStorage.removeItem(k)
    const sw = window.__sw
    const g = sw.useGame.getState()
    g.setProfile({ classId: 'knight', name: '測試' })
    g.startGame()
    g.setQuality('saver')
    sw.useGame.setState({ dialog: null })
  })
  await page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 90000 })
  const r = await page.evaluate(({ cfg }) => {
    const sw = window.__sw
    const RS = sw.shapes
    const W = sw.worldData
    const out = { step: cfg.step }
    const SPAWN = { x: W.SPAWN.x, z: W.SPAWN.z }
    const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
    const regionOf = (p) => RS.regionAtStrict(p.x, p.z)
    const placeParty = (p) => {
      sw.runtime.player.x = p.x
      sw.runtime.player.z = p.z
      sw.runtime.path = null
      for (const u of sw.combat.units) if (u.team === 'party') (u.x = p.x), (u.z = p.z)
    }
    /** 從出生點走過去的路上、離終點 back 公尺的那個點（玩家真的會站的地方） */
    const approach = (spot, back = 2.5) => {
      const path = sw.nav.findPath(SPAWN, spot)
      if (!path) return null
      const pts = [SPAWN, ...path]
      let total = 0
      for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i])
      let want = Math.max(0, total - back)
      for (let i = 1; i < pts.length; i++) {
        const d = dist(pts[i - 1], pts[i])
        if (want <= d || i === pts.length - 1) {
          const t = d > 0 ? Math.min(1, want / d) : 0
          return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t }
        }
        want -= d
      }
      return SPAWN
    }
    /** 從出生點尋路走得到 p：回傳路徑終點離 p 多遠（走不到 = null） */
    const reach = (p) => {
      const path = sw.nav.findPath(SPAWN, p)
      if (!path || !path.length) return null
      return Math.round(dist(path[path.length - 1], p) * 10) / 10
    }

    // 對照組（確認上面用的判斷抓得到壞的位置）：石環的石柱在碰撞裡、世界外的點不屬於任何區域、通往世界外的路不通
    out.control = {
      pillarBlocked: sw.nav.isBlockedAt(W.RUIN_PILLARS[0].x, W.RUIN_PILLARS[0].z),
      outsideRegion: RS.regionAtStrict(0, 1000),
      outsideReach: reach({ x: 0, z: 1000 }),
    }

    // 先招募第一章的夥伴（第二章之後都是四人隊）
    const classId = sw.useGame.getState().hero.classId
    const mates = sw.cstate.companionClasses(classId)
    for (let i = 0; i < cfg.recruited; i++) sw.cstate.recruitAlly(mates[i])
    sw.prog.setStoryStep(cfg.step)
    sw.useGame.setState({ dialog: null })
    placeParty(SPAWN)

    // 1) 任務箭頭的區域；2) 走得到
    const t = sw.story.questTarget()
    out.target = t && [Math.round(t.x * 10) / 10, Math.round(t.z * 10) / 10]
    out.targetRegion = t ? regionOf(t) : null
    out.regionOk = cfg.regions === null ? t === null : !!t && cfg.regions.includes(out.targetRegion)
    out.reachGap = t ? reach(t) : null
    out.reachOk = cfg.regions === null ? true : out.reachGap !== null && out.reachGap <= 4

    // 1b) 不在出生點的起點：主角站在起點時的箭頭，目標在舊六區、從那個起點走得到（等級照 c2_hunt 的實際水準 LV11）
    if (cfg.starts) {
      sw.progress.members[classId].level = 11
      sw.frontier.refreshFrontier()
      const OLD_SIX = ['village', 'meadow', 'forest', 'ruins', 'northwoods', 'valley']
      out.starts = cfg.starts.map(([x, z]) => {
        placeParty({ x, z })
        const q = sw.story.questTarget()
        const path = q ? sw.nav.findPath({ x, z }, q) : null
        const gap = path && path.length ? Math.round(dist(path[path.length - 1], q) * 10) / 10 : null
        const region = q ? regionOf(q) : null
        return { start: [x, z], startRegion: regionOf({ x, z }), target: q && [Math.round(q.x * 10) / 10, Math.round(q.z * 10) / 10], region, ok: !!q && OLD_SIX.includes(region) && gap !== null && gap <= 4, gap }
      })
      placeParty(SPAWN)
    }

    // 3) 事件怪
    const EVENTS = {
      meadow: { spot: W.EVENT_SPOTS.meadow, region: 'meadow', tag: 'ev_meadow', mate: () => mates[0] },
      forest: { spot: W.EVENT_SPOTS.forest, region: 'forest', tag: 'ev_forest', mate: () => mates[1] },
      boss: { spot: W.RUINS, region: 'ruins', tag: 'boss', id: 'altar' },
      herb: { spot: W.VALLEY_SPOTS.herb, region: 'valley', tag: 'ev_herb', id: 'companion-apothecary' },
      shadow: { spot: W.VALLEY_SPOTS.shadow, region: 'valley', tag: 'ev_shadow', id: 'companion-assassin' },
      grove: { spot: W.GROVE, region: 'valley', tag: 'ev_grove', id: 'grove' },
      spring: { spot: W.SPRING, region: 'valley', tag: 'boss2', id: 'spring' },
    }
    out.events = {}
    for (const name of cfg.events) {
      const ev = EVENTS[name]
      const id = ev.id ?? `companion-${ev.mate()}`
      const res = { id }
      try {
        const at = approach(ev.spot)
        if (!at) throw new Error('no path to event spot')
        placeParty(at)
        sw.useGame.setState({ dialog: null })
        sw.story.interactWith(id)
        const dlg = sw.useGame.getState().dialog
        res.dialog = !!dlg
        const pick = dlg && dlg.choices && dlg.choices[0]
        if (pick && !pick.disabled) pick.run()
        sw.useGame.setState({ dialog: null })
        const mobs = sw.combat.units.filter((u) => u.tag === ev.tag)
        res.n = mobs.length
        res.mobs = mobs.map((u) => ({ name: u.name, x: Math.round(u.x * 10) / 10, z: Math.round(u.z * 10) / 10, blocked: sw.nav.isBlockedAt(u.x, u.z), region: regionOf(u), reach: reach(u) }))
        res.ok = mobs.length > 0 && res.mobs.every((m) => !m.blocked && m.region === ev.region && m.reach !== null && m.reach <= 1.5)
        // 事件開始後任務箭頭還在預期的區域（recruit 的箭頭看哪個夥伴先、哪個還沒答應，所以三個事件地點都算）
        const q = sw.story.questTarget()
        // c2_hunt 的 herb 事件：主角站在山谷、身邊就是失控的蘑菇，箭頭指到山谷是對的（從出生點量才是林道）
        const okRegions = cfg.step === 'recruit' ? ['meadow', 'forest', 'ruins'] : cfg.step === 'c2_hunt' ? ['northwoods', 'valley'] : cfg.regions
        res.arrow = q && regionOf(q)
        res.arrowOk = !!q && okRegions.includes(regionOf(q))
        // 清掉這場事件的怪（同步做完，戰鬥邏輯還沒跑到）
        for (let i = sw.combat.units.length - 1; i >= 0; i--) if (sw.combat.units[i].tag === ev.tag) sw.combat.units.splice(i, 1)
      } catch (e) {
        res.error = String(e && e.message ? e.message : e)
        res.ok = false
        res.arrowOk = false
      }
      out.events[name] = res
    }
    return out
  }, { cfg })
  await ctx.close()
  return r
}

for (const cfg of STEPS) {
  let r
  try {
    r = await runStep(cfg)
  } catch (e) {
    check(`${cfg.step}：步驟測試未中斷`, false, String(e && e.stack ? e.stack : e))
    continue
  }
  if (cfg.step === 'talk') {
    const c = r.control
    check('對照組：石柱算碰撞、世界外不屬於任何區域、走到世界外的路被夾回邊界（終點離目標很遠）', c.pillarBlocked === true && c.outsideRegion === null && (c.outsideReach === null || c.outsideReach > 50), c)
  }
  const want = cfg.regions === null ? '沒有箭頭' : cfg.regions.join('／')
  check(`${cfg.step}：任務箭頭落在預期的區域（${want}）`, r.regionOk, { target: r.target, region: r.targetRegion })
  if (cfg.regions !== null) check(`${cfg.step}：從出生點用尋路走得到任務目標（終點離目標 ≤ 4 m）`, r.reachOk, { gap: r.reachGap })
  if (cfg.starts) check(`${cfg.step}：從不在出生點的起點（${cfg.starts.map((s) => `(${s})`).join('、')}）箭頭都指到舊六區、走得到（不指進關著的新區域）`, r.starts.length === cfg.starts.length && r.starts.every((s) => s.ok), r.starts)
  for (const name of cfg.events) {
    const e = r.events[name]
    check(`${cfg.step}：事件「${name}」的怪全部在可走的位置、預期的區域、從出生點走得到`, e.ok, e.error ? e : { n: e.n, mobs: e.mobs })
    check(`${cfg.step}：事件「${name}」開始後任務箭頭仍在預期的區域`, e.arrowOk, { arrow: e.arrow })
  }
}
if (errs.length) console.log('console 錯誤（不算檢查）:', errs.slice(0, 5))
await browser.close()
const pass = results.filter((x) => x.ok).length
console.log(`story-qa: ${pass}/${results.length}`)
process.exit(pass === results.length ? 0 : 1)
