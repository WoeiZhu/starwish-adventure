// 世界擴張（docs/world-expansion.md）的主要測試，依區段執行（本機 Edge 無頭，先開 dev server，或用 QA_URL 指定）
//   node world-qa.mjs [區段...]        沒給區段就全跑
// 區段：regions（區域多邊形：星光村內與舊規則一致、可走範圍外框）、stretch（現有六區拉開 ×2：函式、區域、資料座標、星光鎮城門）、
//       save（存檔 v4：1～3 版換算、4 版不換算）、flora-baseline（量舊的全域裝飾密度，只印數字；舊陣列移除後略過）、
//       flora（逐區塊生成的裝飾與碰撞；含開場載入時間）、perf（開場載入時間；十個區域各走 10 秒的 FPS、draw calls，截圖存 docs/world-qa/perf-*.png）、
//       levels（固定等級、enemyStats 曲線、分隔規則 1～2：營地相隔與離邊界）、leash（怪物不追出自己的區域）、
//       castle-exp（古堡經驗每日遞減）、tint（每個物種都能換色；截圖存 docs/world-qa/tint-<物種>.png）、
//       frontier（新四區與緩衝帶的地形骨架：多邊形、海、山脈、地面高度、遠景地標遠近切換；截圖存 docs/world-qa/frontier-*.png）、
//       vista-player（玩家真實鏡頭從舊地圖邊緣看遠景地標：星見塔要看得到，古堡、巨樹只印結果；截圖存 docs/world-qa/vista-*-player.png）、
//       gates（新區域的關卡：第二章＋等級開放、尋路快取、升級／劇情／讀檔刷新、告示牌；含開場載入時間）、
//       content（新四區的營地、精英、首領、寶箱、營火、預留空地；全世界的分隔規則、等級、名字、顏色、體型上限；首領解鎖與寶箱獎勵）、
//       waypoints（傳送石：資料與位置、4 m 解鎖、傳送、復活點；去過的區域；存檔與舊存檔補區域；讀檔當下的關卡）、
//       map（世界地圖：底圖像素上限與繪製時間、區域標籤、霧、首領／寶箱／營火／傳送石的露出條件、小地圖畫得出新區域、
//       縮放拖曳、在真的 MapTab 上點傳送石並確認；截圖存 docs/world-qa/map-*.png）
// 每項檢查印一行 ✔／✘；最後一行 `world-qa: <通過>/<總數>`，有失敗時 exit code 1。
// 測試裡用 `await import('/src/...')` 直接取模組；模組別名：RS = regionShapes、L = layout、T = terrain、W = world、E = enemies、
// FL = world/flora、idx = colliderIndex、CH = world/chunks、F = game/frontier、FR = data/frontier。
// 注意：dev server 熱更新過的檔案，遊戲載入的網址會帶 ?t=…，這裡直接 import 會拿到另一份模組；
// 要改遊戲狀態（進度、關卡、碰撞、尋路、存檔）的檢查一律用 window.__sw 上遊戲自己的那一份（gates 區段）。
// 開場載入時間的基準只有一個（LOAD_BASE = 830 ms，Task 1 在改動前實測的中位數；可用 QA_PERF_BASE 蓋掉），
// flora、gates、perf 三個區段都檢查「中位數不超過基準 + 200 ms」；perf 另外量十個區域各走 10 秒的 FPS。
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok })
  console.log(ok ? '✔' : '✘', name, typeof detail === 'string' ? detail : JSON.stringify(detail))
}
const wanted = process.argv.slice(2)
const want = (s) => wanted.length === 0 || wanted.includes(s)

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const errs = []
const newPage = async () => {
  const page = await (await browser.newContext({ viewport: { width: 960, height: 540 } })).newPage()
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message))
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
  return page
}
const boot = async (page) => {
  await page.goto(URL_, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 60000 })
}

// 開一局遊戲（單人、第一章已完成，結果固定）：levels／leash／castle-exp 要直接推進戰鬥（sim.updateCombat）
const startGame = async (page) => {
  await boot(page)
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
}

/**
 * 點離「自己區域的邊界」多遠（設計 5.3 規則 2）：不算和星光村（安全區）交界的邊，也不算世界外圍（邊的另一側沒有區域）。
 * 沿多邊形的每條邊每 0.25 m 取一個點，看這個點外側一點點屬於哪個區域。回傳最近的邊界點與它外側的區域。
 * 這個函式會轉成字串送進頁面執行（levels、leash 區段用），所以不能引用外面的變數；RS = regionShapes。
 */
function ownEdge(RS, id, x, z) {
  const poly = RS.REGION_SHAPES[id]
  let best = { d: Infinity, px: 0, pz: 0, other: null }
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]
    const b = poly[i]
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    if (len < 1e-9) continue
    const n = Math.max(1, Math.ceil(len / 0.25))
    const nx = -(b.z - a.z) / len
    const nz = (b.x - a.x) / len
    for (let k = 0; k <= n; k++) {
      const px = a.x + ((b.x - a.x) * k) / n
      const pz = a.z + ((b.z - a.z) * k) / n
      let ox = px + nx * 0.05
      let oz = pz + nz * 0.05
      if (RS.regionAtStrict(ox, oz) === id) {
        ox = px - nx * 0.05
        oz = pz - nz * 0.05
      }
      const other = RS.regionAtStrict(ox, oz)
      if (other === null || other === 'village' || other === id) continue
      const d = Math.hypot(x - px, z - pz)
      if (d < best.d) best = { d, px, pz, other }
    }
  }
  return best
}

// ── regions：多邊形版的 regionAt／edgeDist 要和舊規則一致 ──
async function regions() {
  const page = await newPage()
  await boot(page)
  const r = await page.evaluate(async () => {
    let RS, T, G, REG
    try {
      RS = await import('/src/data/regionShapes.ts')
      T = await import('/src/data/terrain.ts')
      G = await import('/src/data/geo.ts')
      REG = await import('/src/data/regions.ts')
    } catch (e) {
      return { error: String(e && e.message ? e.message : e) }
    }
    // 舊規則：從改之前的 regions.ts 原樣抄進來（RIDGE_Z = -27.6）。拉伸之後只有星光村範圍內沒有移動，
    // 所以只比村內的點；村外由 stretch 區段驗證（舊座標換算後所在區域不變）
    const legacy = (x, z) =>
      z < T.riverZ(x) ? 'valley' : x < -17 ? 'forest' : x >= 17 && z < -4 ? 'ruins' : Math.abs(x) < 17 && z < -2 ? (z < -27.6 ? 'northwoods' : 'village') : 'meadow'
    let mismatches = 0
    let compared = 0
    const firstBad = []
    for (let x = -16.75; x <= 16.75; x += 0.5)
      for (let z = -27.35; z <= -2.25; z += 0.5) {
        compared++
        const got = RS.regionAt(x, z)
        if (got !== legacy(x, z)) {
          mismatches++
          if (firstBad.length < 5) firstBad.push([x, z, got, legacy(x, z)])
        }
      }
    // outsideWalk 的公式：舊六區鋪滿 CORE_BOX（拉伸後的 −57～57、−116.4～76），比 x −90～90、z −150～110，每 1 m。
    // 新區域與緩衝帶接在外面之後，只比「離每個新多邊形都比 |舊公式| 再遠 0.5 m」的點（那裡最近的邊界還是 CORE_BOX）
    const WALK = RS.CORE_BOX
    const oldOut = (x, z) => {
      const dx = Math.max(WALK.minX - x, x - WALK.maxX)
      const dz = Math.max(WALK.minZ - z, z - WALK.maxZ)
      return dx > 0 && dz > 0 ? Math.hypot(dx, dz) : Math.max(dx, dz)
    }
    const OLD6 = ['village', 'meadow', 'forest', 'ruins', 'northwoods', 'valley']
    const NEW = Object.keys(RS.REGION_SHAPES).filter((id) => !OLD6.includes(id))
    const nearNew = (x, z) => Math.min(...NEW.map((id) => (G.pointInPolygon(x, z, RS.REGION_SHAPES[id]) ? 0 : G.distToPolygon(x, z, RS.REGION_SHAPES[id]))))
    let maxDiff = 0
    let skipped = 0
    for (let x = -90; x <= 90; x += 1)
      for (let z = -150; z <= 110; z += 1) {
        const o = oldOut(x, z)
        if (nearNew(x, z) <= Math.abs(o) + 0.5) {
          skipped++
          continue
        }
        maxDiff = Math.max(maxDiff, Math.abs(RS.edgeDist(x, z) - o))
      }
    const boxEq = (a, b) => ['minX', 'maxX', 'minZ', 'maxZ'].every((k) => Math.abs(a[k] - b[k]) < 1e-9)
    const ids = REG.REGION_IDS
    return {
      compared,
      mismatches,
      firstBad,
      maxDiff,
      skipped,
      strictOutside: RS.regionAtStrict(0, 90),
      outsideType: typeof RS.regionAt(0, 90),
      boxes: ids.map((id) => [id, boxEq(REG.REGIONS[id].box, G.polyBox(RS.REGION_SHAPES[id]))]),
      nIds: ids.length,
    }
  })
  if (r.error) {
    const d = r.error
    check('regionAt 與舊規則一致（星光村範圍內）', false, d)
    check('edgeDist 與 outsideWalk 公式（CORE_BOX 外框，離新區域夠遠的點）一致', false, d)
    check('世界外 regionAtStrict 為 null', false, d)
    check('世界外 regionAt 仍回傳區域', false, d)
    check('十四區的 box 由多邊形算出', false, d)
  } else {
    check('regionAt 與舊規則一致（星光村範圍內）', r.mismatches === 0, { compared: r.compared, mismatches: r.mismatches, firstBad: r.firstBad })
    check('edgeDist 與 outsideWalk 公式（CORE_BOX 外框，離新區域夠遠的點）一致', r.maxDiff < 0.01, { maxDiff: r.maxDiff, skipped: r.skipped })
    check('世界外 regionAtStrict 為 null', r.strictOutside === null, { got: r.strictOutside })
    check('世界外 regionAt 仍回傳區域', r.outsideType === 'string', { type: r.outsideType })
    check('十四區（舊六區＋新四區＋四條緩衝帶）的 box 由多邊形算出', r.nIds === 14 && r.boxes.every(([, ok]) => ok), r.boxes)
  }
  await page.context().close()
}

// ── perf：從 goto 到 window.__sw.useGame 出現的毫秒數，量 5 次取中位數（每次用全新的瀏覽器環境，沒有快取） ──
let perfMedian = null
async function measurePerf() {
  if (perfMedian !== null) return perfMedian
  const times = []
  for (let i = 0; i < 5; i++) {
    const page = await newPage()
    const t0 = Date.now()
    await page.goto(URL_, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 60000 })
    times.push(Date.now() - t0)
    await page.context().close()
  }
  const sorted = [...times].sort((a, b) => a - b)
  perfMedian = sorted[2]
  console.log(`perf: load times ms = ${times.join(', ')}  median = ${perfMedian}`)
  return perfMedian
}
/**
 * 開場載入時間的基準（毫秒）：整份測試共用同一個，flora、gates、perf 三處都讀這裡。
 * 830 = Task 1 在還沒動世界的程式（7323cba 之前）實測的中位數；Task 3 之後量到的 692 是改動途中的量測值，不是基準。
 * 要換基準（換機器、換瀏覽器）用 QA_PERF_BASE 蓋掉。
 */
const LOAD_BASE = Number(process.env.QA_PERF_BASE) || 830
const checkLoad = async () => {
  const median = await measurePerf()
  check(`開場載入時間不超過基準 + 200 ms（基準 ${LOAD_BASE}，中位數 ${median}）`, median <= LOAD_BASE + 200, { median, base: LOAD_BASE })
}

/**
 * perf：開場載入 5 次中位數，加上十個區域各走 10 秒的 FPS（照 castle-qa 的 GPU 參數，1280×720、預設畫質）。
 * 走法：把隊伍放到該區的傳送石旁，等周圍區塊載完，再沿著尋路在區域內來回走（主角無敵，怪物照常出現、追擊）。
 * 預算：各區 FPS ≥ 月光山谷的 0.9 倍。draw calls、三角形、JS 堆積記憶體、區塊數一起印出來，截圖存 docs/world-qa/perf-<區域>.png。
 */
const PERF_WALK_S = 10
const PERF_REGIONS = ['valley', 'village', 'meadow', 'forest', 'ruins', 'northwoods', 'highland', 'wasteland', 'coast', 'worldtree']
async function perf() {
  await checkLoad()
  const OUT = fileURLToPath(new URL('../../docs/world-qa/', import.meta.url))
  mkdirSync(OUT, { recursive: true })
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message))
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
  await boot(page)
  // 第二章完成、主角 LV.50：四個新區域的關卡都開著，區域首領照常出現；畫質用預設（高）
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('starwish.')) localStorage.removeItem(k)
    const sw = window.__sw
    const g = sw.useGame.getState()
    g.setProfile({ classId: 'knight', name: '測試' })
    g.startGame()
    sw.progress.story.step = 'c2_done'
    sw.progress.members.knight.level = 50
    sw.frontier.refreshFrontier()
    sw.useGame.setState({ dialog: null })
    const h = sw.combat.units[0]
    setInterval(() => {
      h.hp = h.maxHp
      h.invuln = 1
    }, 100)
  })
  await page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 90000 })
  const rows = {}
  // 最後再走一次月光山谷（valley#2）：只印出來，看量測期間有沒有飄移，不算檢查
  const order = [...PERF_REGIONS.map((id) => [id, id]), ['valley#2', 'valley']]
  for (const [label, id] of order) {
    const stone = await page.evaluate(async (id) => (await import('/src/data/waypoints.ts')).WAYPOINTS.find((w) => w.region === id), id)
    await teleportView(page, { x: stone.x, z: stone.z })
    const r = await page.evaluate(
      async ({ id, stone, secs }) => {
        const sw = window.__sw
        const p = sw.runtime.player
        const walkable = (x, z) => sw.shapes.regionAtStrict(x, z) === id && !sw.nav.isBlockedAt(x, z)
        // 兩個來回的端點：離石頭 20～60 m、同一區、尋路走得到、路最長的那個（最多 90 m，十秒走得完來回的一段）
        let far = null
        for (let a = 0; a < 24; a++)
          for (const d of [20, 30, 40, 55]) {
            const t = { x: stone.x + Math.cos((a / 24) * Math.PI * 2) * d, z: stone.z + Math.sin((a / 24) * Math.PI * 2) * d }
            if (!walkable(t.x, t.z)) continue
            const path = sw.nav.findPath(stone, t)
            if (!path) continue
            let len = 0
            let q = stone
            for (const n of path) (len += Math.hypot(n.x - q.x, n.z - q.z)), (q = n)
            if (len <= 90 && (!far || len > far.len)) far = { ...t, len }
          }
        if (!far) return { error: 'no walk target', stone }
        const goals = [far, { x: stone.x, z: stone.z }]
        let gi = 0
        const frames = []
        const calls = []
        const tris = []
        let moved = 0
        let last = { x: p.x, z: p.z }
        let unitsAlive = 0
        // 先走 warm 秒不計（第一次進一個區域會編譯著色器、補載區塊），再量 secs 秒
        const warm = 2000
        const t0 = performance.now()
        let prev = t0
        let tm = 0
        await new Promise((done) => {
          const f = (now) => {
            if (now - t0 >= warm) {
              if (!tm) tm = now
              frames.push(now - prev)
              if (frames.length % 15 === 0) {
                calls.push(sw.gl.info.render.calls)
                tris.push(sw.gl.info.render.triangles)
              }
              moved += Math.hypot(p.x - last.x, p.z - last.z)
            }
            prev = now
            last = { x: p.x, z: p.z }
            const goal = goals[gi % 2]
            if (Math.hypot(p.x - goal.x, p.z - goal.z) < 1.5) gi++
            if (!sw.runtime.path) sw.runtime.path = sw.nav.findPath(p, goals[gi % 2])
            if (now - t0 < warm + secs * 1000) requestAnimationFrame(f)
            else done()
          }
          requestAnimationFrame(f)
        })
        const el = (performance.now() - tm) / 1000
        const sorted = [...frames].sort((a, b) => a - b)
        const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
        for (const u of sw.combat.units) if (u.team === 'enemy' && u.alive) unitsAlive++
        const mem = performance.memory
        return {
          fps: Math.round((frames.length / el) * 10) / 10,
          worstMs: Math.round(sorted[sorted.length - 1]),
          over100: frames.filter((m) => m > 100).length,
          p95Ms: Math.round(sorted[Math.floor(sorted.length * 0.95)]),
          calls: med(calls),
          tris: med(tris),
          moved: Math.round(moved),
          units: sw.combat.units.length,
          alive: unitsAlive,
          chunks: sw.stream.stats(),
          heapMB: mem ? Math.round(mem.usedJSHeapSize / 104857.6) / 10 : null,
          region: sw.shapes.regionAtStrict(p.x, p.z),
        }
      },
      { id, stone, secs: PERF_WALK_S },
    )
    if (label === id) await page.screenshot({ path: OUT + `perf-${id}.png` })
    rows[label] = r
    console.log(`perf: ${label}`, JSON.stringify(r))
  }
  await ctx.close()
  const ref = rows.valley.fps
  for (const id of PERF_REGIONS) {
    const r = rows[id]
    if (r.error) {
      check(`${id}：走得了 ${PERF_WALK_S} 秒`, false, r)
      continue
    }
    check(`${id}：真的走了（≥ 20 m）而且一直在自己的區域`, r.moved >= 20 && r.region === id, { moved: r.moved, region: r.region })
    if (id === 'valley') continue
    check(`${id}：走路 FPS ${r.fps} ≥ 月光山谷 ${ref} 的 0.9 倍（${Math.round(ref * 9) / 10}）`, r.fps >= ref * 0.9, { fps: r.fps, ref, calls: r.calls, tris: r.tris })
  }
}

// ── flora-baseline：量舊的全域裝飾陣列，算出每區每 100 m² 的數量（不算檢查，只印數字） ──
// 舊陣列已經從 world.ts 移除；要重跑就把改動前的檔案放回去：
//   git show 7323cba:src/data/world.ts > src/data/_oldWorld.ts      （量完刪掉，不要 commit）
// 密度的分母是「該區內、該種裝飾放得下的面積」（1 m 格點，用 flora.ts 的 fits：扣掉保留區與別種裝飾），
// 各種裝飾留的邊照舊的生成規則（FLORA_MARGINS）。改動前實測的結果（每 100 m²）已填進 regions.ts 各區的 flora。
async function floraBaseline() {
  const page = await newPage()
  await boot(page)
  const r = await page.evaluate(async () => {
    const OLD = await import('/src/data/_oldWorld.ts').catch(() => null)
    if (!OLD) return { gone: true }
    const FL = await import('/src/world/flora.ts')
    const RS = await import('/src/data/regionShapes.ts')
    const REG = await import('/src/data/regions.ts')
    const T = await import('/src/data/terrain.ts')
    const KINDS = ['trees', 'rocks', 'grass', 'flowers', 'ferns', 'crystals', 'shrooms']
    const arrays = { trees: OLD.TREES, rocks: OLD.ROCKS, grass: OLD.GRASS, flowers: OLD.FLOWERS, ferns: OLD.FERNS, crystals: OLD.CRYSTALS, shrooms: OLD.SHROOMS }
    const others = { trees: OLD.TREES, crystals: OLD.CRYSTALS }
    const out = {}
    for (const id of REG.REGION_IDS) {
      const b = REG.REGIONS[id].box
      let area = 0
      const free = Object.fromEntries(KINDS.map((k) => [k, 0]))
      for (let x = Math.floor(b.minX) + 0.5; x < b.maxX; x++)
        for (let z = Math.floor(b.minZ) + 0.5; z < b.maxZ; z++) {
          if (RS.regionAtStrict(x, z) !== id) continue
          area++
          for (const k of KINDS) if (FL.fits(k, x, z, others)) free[k]++
        }
      const row = { area: Math.round(area) }
      for (const k of KINDS) {
        const items = arrays[k].filter((t) => RS.regionAtStrict(t.x, t.z) === id)
        row[k] = { n: items.length, free: Math.round(free[k]), per100: Math.round((items.length / Math.max(1, free[k])) * 1000) / 10 }
      }
      const trees = arrays.trees.filter((t) => RS.regionAtStrict(t.x, t.z) === id)
      row.treeKinds = ['round', 'pine', 'birch'].map((k) => k + ':' + trees.filter((t) => t.kind === k).length).join(' ')
      row.treeColors = [...new Set(trees.map((t) => t.color))].length
      row.petals = [...new Set(arrays.flowers.filter((t) => RS.regionAtStrict(t.x, t.z) === id).map((t) => t.color))].join(',')
      out[id] = row
    }
    // 邊界樹：世界外 6～25 m 的帶（不含城鎮 4 m 內）；面積用 1 m 格點估
    let band = 0
    for (let x = -64.5; x < 64.5; x++)
      for (let z = -99.5; z < 64.5; z++) {
        const e = RS.edgeDist(x, z)
        if (e >= 6 && e <= 25 && T.distToTown(x, z) >= 4) band++
      }
    out.border = { n: OLD.BORDER_TREES.length, area: band, per100: Math.round((OLD.BORDER_TREES.length / band) * 1000) / 10 }
    return out
  })
  if (r.gone) {
    console.log('flora-baseline: 找不到 src/data/_oldWorld.ts（改動前的 world.ts），略過；做法見這個函式上面的說明')
  } else {
    for (const [id, row] of Object.entries(r)) console.log('flora-baseline', id, JSON.stringify(row))
  }
  await page.context().close()
}

// ── flora：逐區塊生成的裝飾與碰撞 ──
async function flora() {
  const page = await newPage()
  await boot(page)
  const r = await page.evaluate(async () => {
    let FL, W, RS, REG, T, idx, CH, NAV
    try {
      FL = await import('/src/world/flora.ts')
      W = await import('/src/data/world.ts')
      RS = await import('/src/data/regionShapes.ts')
      REG = await import('/src/data/regions.ts')
      T = await import('/src/data/terrain.ts')
      idx = await import('/src/world/colliderIndex.ts')
      CH = await import('/src/world/chunks.ts')
      NAV = await import('/src/systems/pathfinding.ts')
    } catch (e) {
      return { error: String(e && e.message ? e.message : e) }
    }
    const out = {}
    const R = CH.CHUNK_RANGE
    const KINDS = ['trees', 'rocks', 'grass', 'flowers', 'ferns', 'crystals', 'shrooms']

    // 1) 同一區塊生成兩次結果相同；另載一份全新的 flora 模組（沒有任何快取），先生成這個區塊，與已經生成過一大堆區塊之後的結果比
    const here = JSON.stringify(FL.generateFlora(2, -3))
    const again = JSON.stringify(FL.generateFlora(2, -3))
    const fresh = await import('/src/world/flora.ts?fresh=1')
    const freshFirst = JSON.stringify(fresh.generateFlora(2, -3))
    out.determinism = { same: here === again, freshSame: freshFirst === here, bytes: here.length }

    // 2) 整張地圖的區塊都生成一次（也量時間）
    const t0 = performance.now()
    const all = []
    for (let cx = R.minCx; cx <= R.maxCx; cx++) for (let cz = R.minCz; cz <= R.maxCz; cz++) all.push({ cx, cz, f: FL.generateFlora(cx, cz) })
    out.genMs = Math.round(performance.now() - t0)
    out.chunks = all.length
    const collect = (kind) => all.flatMap((c) => c.f[kind])
    const isRing = (c) => Math.hypot(c.x - W.GROVE.x, c.z - W.GROVE.z) < W.GROVE.r + 1.2

    // 3) 各區密度：數量 ÷ 該區放得下的面積（1 m 格點，flora.ts 的 fits：扣掉保留區與別種裝飾）× 100，要在設定值 ±25% 內；
    //    期望的數量很少時整數的誤差佔比很大（星光村只有幾個，每個區塊的進位誤差加起來可到 ±1.7），所以至少容許差 2 個
    const others = { trees: collect('trees'), crystals: collect('crystals') }
    const dens = []
    for (const id of REG.REGION_IDS) {
      const b = REG.REGIONS[id].box
      for (const kind of KINDS) {
        const cfg = REG.REGIONS[id].flora[kind]
        let free = 0
        for (let x = Math.floor(b.minX) + 0.5; x < b.maxX; x++)
          for (let z = Math.floor(b.minZ) + 0.5; z < b.maxZ; z++) if (RS.regionAtStrict(x, z) === id && FL.fits(kind, x, z, others)) free++
        const n = collect(kind).filter((t) => RS.regionAtStrict(t.x, t.z) === id && !(kind === 'crystals' && isRing(t))).length
        const expected = (cfg * free) / 100
        dens.push({ id, kind, cfg, free, n, expected: Math.round(expected * 10) / 10, ok: cfg === 0 ? n === 0 : Math.abs(n - expected) <= Math.max(0.25 * expected, 2) })
      }
    }
    out.dens = dens

    // 4) 保留區：樹、石頭、星晶、蘑菇都不落在路、河、空地、地標上
    const bad = []
    for (const kind of ['trees', 'rocks', 'shrooms']) for (const t of collect(kind)) if (W.isReserved(t.x, t.z, 0)) bad.push([kind, t.x, t.z])
    for (const t of collect('crystals')) if (!isRing(t) && W.isReserved(t.x, t.z, 0)) bad.push(['crystals', t.x, t.z])
    out.reserved = { bad: bad.slice(0, 5), nBad: bad.length, trees: collect('trees').length }

    // 5) 邊界樹與山壁
    const border = collect('borderTrees')
    const borderBad = border.filter((b) => { const d = RS.edgeDist(b.x, b.z); return d < 6 || d > 25 })
    out.border = { n: border.length, bad: borderBad.length }
    const cliffs = collect('cliffs')
    // 入口：街道盡頭（ENTRANCES）與新區域的關卡（FRONTIER_GATES）；河的出口只在河的東西兩端附近才算（再往外 riverZ 只是延用端點）；海邊 10 m 內也留空
    const cliffBad = cliffs.filter((c) => {
      const d = RS.edgeDist(c.x, c.z)
      const gates = [...T.ENTRANCES, ...(T.FRONTIER_GATES ?? [])]
      const river = c.x > T.RIVER_SPAN.minX - 10 && c.x < T.RIVER_SPAN.maxX + 10 && Math.abs(c.z - T.riverZ(c.x)) < 3.2
      return d < 2.6 || d > 4.8 || gates.some((g) => Math.hypot(g.x - c.x, g.z - c.z) < 6.5) || river || T.seaDist(c.x, c.z) < 10
    })
    out.cliffs = { n: cliffs.length, bad: cliffBad.length }

    // 6) 碰撞索引：生成的樹（還沒查過的區塊）查得到；其他種類的碰撞規則照舊
    const tcs = all.filter((c) => c.f.trees.length > 1)
    const target = tcs[tcs.length - 1] // 取最後一個，很可能還沒被查過
    const built0 = idx.builtChunkCount()
    const t1 = target.f.trees[0]
    const hit = idx.blockedAt(t1.x, t1.z, 0.05)
    out.index = { hit, lazy: idx.builtChunkCount() > built0, missed: tcs.slice(0, 12).flatMap((c) => c.f.trees).filter((t) => !idx.blockedAt(t.x, t.z, 0.05)).length }
    const rules = (c) => {
      const e = []
      for (const t of c.trees) e.push(['t', t.x, t.z, 0.34 * t.s])
      for (const t of c.rocks) if (t.s > 0.45) e.push(['r', t.x, t.z, 0.75 * t.s])
      for (const t of c.crystals) if (t.s > 0.75) e.push(['c', t.x, t.z, 0.45 * t.s])
      for (const t of c.shrooms) if (t.s > 0.9) e.push(['s', t.x, t.z, 0.25 * t.s])
      return e
    }
    let ruleBad = 0
    let ruleN = 0
    for (const c of all) {
      const got = CH.chunkColliders(c.cx, c.cz)
      const want = rules(c.f)
      ruleN += want.length
      if (got.length !== want.length || got.some((g, i) => g.kind !== 'circle' || Math.abs(g.x - want[i][1]) > 1e-9 || Math.abs(g.z - want[i][2]) > 1e-9 || Math.abs(g.r - want[i][3]) > 1e-9)) ruleBad++
    }
    out.rules = { ruleBad, ruleN }
    out.noGlobal = {
      arrays: ['TREES', 'ROCKS', 'GRASS', 'FLOWERS', 'FERNS', 'CRYSTALS', 'SHROOMS', 'BORDER_TREES'].filter((k) => k in W),
      cliffs: 'CLIFFS' in T,
      decorInColliders: (() => {
        const set = new Set(collect('trees').map((t) => t.x + ',' + t.z))
        return W.COLLIDERS.filter((c) => c.kind === 'circle' && set.has(c.x + ',' + c.z)).length
      })(),
      nColliders: W.COLLIDERS.length,
    }

    // 7) 尋路看得到裝飾的碰撞：兩點之間正好隔著一棵樹，路徑要繞開
    const cand = all.flatMap((c) => c.f.trees).filter((t) => RS.regionAtStrict(t.x, t.z) === 'meadow' && !W.isReserved(t.x, t.z, 4))
    let nav = null
    for (const t of cand.slice(0, 8)) {
      const a = { x: t.x - 4, z: t.z }
      const b = { x: t.x + 4, z: t.z }
      if (W.isReserved(a.x, a.z, 0) || W.isReserved(b.x, b.z, 0)) continue
      const path = NAV.findPath(a, b)
      if (!path) continue
      let min = Infinity
      let p0 = a
      for (const p of [...path]) {
        for (let k = 0; k <= 40; k++) min = Math.min(min, Math.hypot(p0.x + ((p.x - p0.x) * k) / 40 - t.x, p0.z + ((p.z - p0.z) * k) / 40 - t.z))
        p0 = p
      }
      nav = { tree: [Math.round(t.x * 10) / 10, Math.round(t.z * 10) / 10], r: Math.round(0.34 * t.s * 100) / 100, minDist: Math.round(min * 100) / 100, points: path.length }
      break
    }
    out.nav = nav

    // 8) 樹種與顏色、各區特有的裝飾
    const inRegion = (kind, id) => collect(kind).filter((t) => RS.regionAtStrict(t.x, t.z) === id)
    const hue = (hex) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      const max = Math.max(r, g, b)
      const d = max - Math.min(r, g, b)
      if (d === 0) return 0
      const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
      return (h < 0 ? h + 6 : h) / 6
    }
    const kinds = {}
    for (const id of REG.REGION_IDS) {
      const trees = inRegion('trees', id)
      const f = REG.REGIONS[id].flora
      kinds[id] = {
        n: trees.length,
        kindsOk: trees.every((t) => f.treeKinds[t.kind] > 0),
        colorsOk: trees.every((t) => (t.kind === 'birch' ? !f.treeColors.includes(t.color) : f.treeColors.includes(t.color))),
      }
    }
    out.kinds = kinds
    // 草的色相照各區配色：石環偏黃、草原、森林較深、山谷青綠（hex 轉回來的色相會被色彩空間轉換移動，所以比大小，不比範圍）
    const meanHue = (id) => {
      const g = inRegion('grass', id)
      return g.reduce((sum, t) => sum + hue(t.color), 0) / Math.max(1, g.length)
    }
    const hues = Object.fromEntries(['ruins', 'meadow', 'forest', 'valley'].map((id) => [id, Math.round(meanHue(id) * 1000) / 1000]))
    out.grassHues = { ...hues, ordered: hues.ruins < hues.meadow && hues.meadow < hues.forest && hues.forest < hues.valley }
    out.special = {
      northwoodsBirch: inRegion('trees', 'northwoods').filter((t) => t.kind === 'birch').length,
      valleyPine: Math.round((inRegion('trees', 'valley').filter((t) => t.kind === 'pine').length / Math.max(1, inRegion('trees', 'valley').length)) * 100),
      // 新區域也有蕨類（西方林道、世界巨樹）、星晶（高原的霜晶、海岸的珊瑚）、蘑菇（世界巨樹）：改成「只出現在設定值 > 0 的區域」
      fernsOutsideForest: collect('ferns').filter((t) => !(REG.REGIONS[RS.regionAtStrict(t.x, t.z)]?.flora.ferns > 0)).length,
      glowOutsideValley: [...collect('shrooms').map((t) => ['shrooms', t]), ...collect('crystals').filter((t) => !isRing(t)).map((t) => ['crystals', t])].filter(
        ([k, t]) => !(REG.REGIONS[RS.regionAtStrict(t.x, t.z)]?.flora[k] > 0),
      ).length,
      fernRegions: REG.REGION_IDS.filter((id) => REG.REGIONS[id].flora.ferns > 0),
      glowRegions: REG.REGION_IDS.filter((id) => REG.REGIONS[id].flora.shrooms > 0 || REG.REGIONS[id].flora.crystals > 0),
      ring: collect('crystals').filter(isRing).length,
    }
    return out
  })
  if (r.error) {
    for (const n of ['同一區塊生成兩次結果相同', '各區密度在設定值 ±25% 內', '樹不長在路、河、空地上', '邊界樹只在世界外 6～25 m', '山壁在世界外 2.6～4.8 m、入口、河的出口與海邊留空', '碰撞索引查得到生成的樹', '碰撞規則照舊', '舊的全域陣列已移除', '尋路繞開生成的樹', '草的色相照各區配色', '樹種與樹色照各區設定', '蕨類、星晶、蘑菇只長在設定值 > 0 的區域'])
      check(n, false, r.error)
  } else {
    console.log(`flora: ${r.chunks} 個區塊全部生成 ${r.genMs} ms`)
    check('同一區塊生成兩次結果相同（含全新模組先生成）', r.determinism.same && r.determinism.freshSame, r.determinism)
    const badDens = r.dens.filter((d) => !d.ok)
    for (const id of [...new Set(r.dens.map((d) => d.id))]) console.log('flora 密度（數量/期望）', id, r.dens.filter((d) => d.id === id && d.cfg > 0).map((d) => `${d.kind} ${d.n}/${d.expected}`).join('  '))
    check('各區密度在設定值 ±25% 內', badDens.length === 0, badDens.length ? badDens : { checked: r.dens.length })
    check('樹、石頭、星晶、蘑菇不長在路、河、空地、地標上', r.reserved.nBad === 0 && r.reserved.trees > 100, r.reserved)
    check('邊界樹只在世界外 6～25 m', r.border.n > 200 && r.border.bad === 0, r.border)
    check('山壁在世界外 2.6～4.8 m、入口、河的出口與海邊留空', r.cliffs.n > 40 && r.cliffs.bad === 0, r.cliffs)
    check('碰撞索引查得到生成的樹（區塊第一次被查到才補進索引）', r.index.hit && r.index.lazy && r.index.missed === 0, r.index)
    check('碰撞規則照舊（樹 0.34s、石頭 0.75s、星晶 0.45s、蘑菇 0.25s）', r.rules.ruleBad === 0 && r.rules.ruleN > 100, r.rules)
    check('舊的全域陣列已移除，COLLIDERS 不含裝飾', r.noGlobal.arrays.length === 0 && !r.noGlobal.cliffs && r.noGlobal.decorInColliders === 0, r.noGlobal)
    check('尋路繞開生成的樹', !!r.nav && r.nav.minDist >= r.nav.r, r.nav ?? 'no candidate')
    check('草的色相照各區配色（石環偏黃、山谷青綠）', r.grassHues.ordered, r.grassHues)
    check('樹種與樹色照各區設定', Object.values(r.kinds).every((k) => k.kindsOk && k.colorsOk) && r.special.northwoodsBirch > 0 && r.special.valleyPine >= 50 && r.special.valleyPine <= 80, { kinds: r.kinds, special: r.special })
    // 舊六區裡仍然只有森林有蕨類、只有山谷有星晶與蘑菇
    const old6 = ['village', 'meadow', 'forest', 'ruins', 'northwoods', 'valley']
    check(
      '蕨類、星晶、蘑菇只長在設定值 > 0 的區域（舊六區：蕨類只在森林、星晶與蘑菇只在山谷；星晶林有一圈固定的星晶）',
      r.special.fernsOutsideForest === 0 && r.special.glowOutsideValley === 0 && r.special.ring >= 6 && JSON.stringify(r.special.fernRegions.filter((id) => old6.includes(id))) === '["forest"]' && JSON.stringify(r.special.glowRegions.filter((id) => old6.includes(id))) === '["valley"]',
      r.special,
    )
  }
  await page.context().close()
  await checkLoad()
}

// ── stretch：現有六區拉開（村外距離 ×2）：函式、區域、北境林道加寬、資料座標、星光鎮城門 ──
async function stretchSection() {
  const page = await newPage()
  await boot(page)
  const r = await page.evaluate(async () => {
    let L, RS, W, T, REG, TOWN, TL, CASTLE, NAV
    try {
      L = await import('/src/data/layout.ts')
      RS = await import('/src/data/regionShapes.ts')
      W = await import('/src/data/world.ts')
      T = await import('/src/data/terrain.ts')
      REG = await import('/src/data/regions.ts')
      TOWN = await import('/src/data/town.ts')
      TL = await import('/src/data/townLayout.ts')
      CASTLE = await import('/src/data/castle.ts')
      NAV = await import('/src/systems/pathfinding.ts')
    } catch (e) {
      return { error: String(e && e.message ? e.message : e) }
    }
    const out = {}
    const near = (a, b, tol) => Math.hypot(a.x - b.x, a.z - b.z) <= tol
    const P = (x, z) => ({ x, z })
    out.fn = {
      inside: near(L.stretch(P(5, -10)), P(5, -10), 1e-9),
      outside: near(L.stretch(P(30, 10)), P(43, 22), 1e-9),
      corner: near(L.stretch(P(-37, -72)), P(-57, -116.4), 1e-9),
      k: L.STRETCH_K,
      s: near(L.S(30, 10), L.stretch(P(30, 10)), 1e-12),
    }
    // 舊六區的外框（新區域接在外面之後，整個世界的外框是 WORLD_BOX，由 frontier 區段檢查）
    out.worldBox = RS.CORE_BOX

    // 安全區：出生點周圍 9 m 的圓是舊座標的圓，拉伸後要涵蓋它的像（反函式 unstretch）
    const OLD_SPAWN = P(0, 6)
    const roundTrip = [P(0, 6), P(30, 10), P(-37, -72), P(5, -10), P(17, -2.5), P(-20, 40)].map((p) => near(L.unstretch(L.stretch(p)), p, 1e-9))
    const insideOld = [P(0, 6), P(5, 3), P(-6, 10), P(7, 8), P(-4, -0.5), P(0, 14.5), P(8, 6)]
    const outsideOld = [P(0, 16), P(15, 6), P(-12, 14), P(10, -0.5), P(0, 28), P(-9.5, 6)]
    const toSafe = (p) => W.inSafeZone(L.stretch(p).x, L.stretch(p).z)
    out.safe = {
      roundTrip,
      portal: W.inSafeZone(CASTLE.CASTLE_PORTAL.x, CASTLE.CASTLE_PORTAL.z),
      portalRet: W.inSafeZone(CASTLE.CASTLE_PORTAL.ret.x, CASTLE.CASTLE_PORTAL.ret.z),
      sign: W.inSafeZone(W.SIGN.x, W.SIGN.z),
      spawn: W.inSafeZone(W.SPAWN.x, W.SPAWN.z),
      insideOld: insideOld.map((p) => [p.x, p.z, Math.hypot(p.x - OLD_SPAWN.x, p.z - OLD_SPAWN.z) < 9, toSafe(p)]).filter(([, , d, s]) => !d || !s),
      outsideOld: outsideOld.map((p) => [p.x, p.z, Math.hypot(p.x - OLD_SPAWN.x, p.z - OLD_SPAWN.z) > 9, toSafe(p)]).filter(([, , d, s]) => !d || s),
      village: W.inSafeZone(0, -10),
    }

    // 舊規則（改之前的 regions.ts）：舊的河要用舊的控制點重建
    const OLD_RIVER = [[-62, -37.4], [-48, -37.6], [-34, -39.6], [-22, -38.4], [-10, -36.9], [2, -38.4], [14, -37.2], [26, -39.2], [38, -38.6], [50, -37.6], [62, -38]]
    const V3 = T.RIVER.curve.getPoint(0).constructor
    const oldCurve = new T.RIVER.curve.constructor(OLD_RIVER.map(([x, z]) => new V3(x, 0, z)))
    const dense = oldCurve.getSpacedPoints(2000)
    const oldRiverZ = (x) => {
      let i = 1
      while (i < dense.length - 1 && dense[i].x < x) i++
      const a = dense[i - 1]
      const b = dense[i]
      return a.z + (b.z - a.z) * Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x || 1)))
    }
    const legacy = (x, z) =>
      z < oldRiverZ(x) ? 'valley' : x < -17 ? 'forest' : x >= 17 && z < -4 ? 'ruins' : Math.abs(x) < 17 && z < -2 ? (z < -27.6 ? 'northwoods' : 'village') : 'meadow'

    // 舊座標的格點（每 0.5 m）換算後，所在區域和舊規則相同。跳過離舊邊界 2 m 內的點，以及北境林道加寬的範圍
    let mismatches = 0
    let compared = 0
    let skipped = 0
    const firstBad = []
    const ring = [[2, 0], [-2, 0], [0, 2], [0, -2], [1.42, 1.42], [-1.42, 1.42], [1.42, -1.42], [-1.42, -1.42]]
    for (let x = -36.75; x <= 36.75; x += 0.5)
      for (let z = -71.75; z <= 36.75; z += 0.5) {
        const want = legacy(x, z)
        if (ring.some(([dx, dz]) => legacy(x + dx, z + dz) !== want)) {
          skipped++
          continue
        }
        const q = L.stretch(P(x, z))
        // 北境林道加寬：森林、石環北端（z < −27.6）、x −30～30 這一塊改屬北境林道
        if ((want === 'forest' || want === 'ruins') && q.x >= -30 && q.x <= 30 && q.z < -27.6) {
          skipped++
          continue
        }
        compared++
        const got = RS.regionAt(q.x, q.z)
        if (got !== want) {
          mismatches++
          if (firstBad.length < 6) firstBad.push([x, z, q.x, q.z, got, want])
        }
      }
    out.grid = { compared, skipped, mismatches, firstBad }

    const nw = REG.REGIONS.northwoods.box
    out.northwoods = { width: nw.maxX - nw.minX, minX: nw.minX, maxX: nw.maxX, minZ: nw.minZ, maxZ: nw.maxZ, ridgeZ: T.RIDGE_Z, passX: T.PASS.x }

    // 營地仍在原本的區域（只比舊營地；之後新增或移動的營地由別的檢查負責）
    const LEGACY_CAMP_REGION = {
      m1: 'meadow', m2: 'meadow', m7: 'meadow', m3: 'meadow', m4: 'meadow', m5: 'meadow', m6: 'meadow',
      f1: 'forest', f2: 'forest', f3: 'forest', f4: 'forest', r1: 'ruins', r2: 'ruins',
      v1: 'valley', v2: 'valley', v3: 'valley', v4: 'valley', v5: 'valley', v6: 'valley',
      n1: 'forest', n2: 'ruins', n3: 'valley', n4: 'valley', v7: 'valley', v8: 'valley',
    }
    const campBad = W.CAMPS.filter((c) => c.id in LEGACY_CAMP_REGION && RS.regionAt(c.x, c.z) !== LEGACY_CAMP_REGION[c.id]).map((c) => [c.id, c.x, c.z, RS.regionAt(c.x, c.z), LEGACY_CAMP_REGION[c.id]])
    out.camps = { checked: W.CAMPS.filter((c) => c.id in LEGACY_CAMP_REGION).length, bad: campBad }

    // 其他資料：舊座標（改之前的值）換算後要剛好等於現在的值（營地不比，之後會因分隔規則移動）
    const OLD = {
      SPAWN: [W.SPAWN, 0, 6],
      SIGN: [W.SIGN, 2.2, 2.6],
      'EVENT meadow': [W.EVENT_SPOTS.meadow, 17, 13],
      'EVENT forest': [W.EVENT_SPOTS.forest, -27, 6],
      'EVENT ruins': [W.EVENT_SPOTS.ruins, 21, -12.5],
      'VALLEY herb': [W.VALLEY_SPOTS.herb, 6, -51],
      'VALLEY shadow': [W.VALLEY_SPOTS.shadow, -17, -51],
      STELE: [W.STELE, 4.2, -44.5],
      GROVE: [W.GROVE, 25, -55],
      SPRING: [W.SPRING, 0, -63],
      RUINS: [W.RUINS, 27, -19],
      WINDMILL: [T.WINDMILL, 32.5, 16.5],
      ELDER_TREE: [T.ELDER_TREE, -32, -18.5],
      'CHEST c_meadow': [W.CHESTS.find((c) => c.id === 'c_meadow'), -3, 33],
      'CHEST c_forest': [W.CHESTS.find((c) => c.id === 'c_forest'), -31, -9],
      'CHEST c_ruins': [W.CHESTS.find((c) => c.id === 'c_ruins'), 34, -24],
      'CHEST c_valley': [W.CHESTS.find((c) => c.id === 'c_valley'), -32, -69],
      'FIRE ruins': [T.CAMPFIRES.find((c) => c.id === 'ruins'), 18.5, -7.5],
      'FIRE forest': [T.CAMPFIRES.find((c) => c.id === 'forest'), -19, 9],
      'FIRE valley': [T.CAMPFIRES.find((c) => c.id === 'valley'), -1.5, -46.5],
      'BOSS ab_forest': [W.AREA_BOSSES.find((b) => b.id === 'ab_forest'), -31, 14],
      gate_south: [T.ENTRANCES.find((g) => g.id === 'gate_south'), 0.2, 36.2],
      // gate_east（舊 (36.2, 0.4)）已拆掉：那裡接上東方街道緩衝帶，改由 FRONTIER_GATES 的 gate_wasteland 管（gates 區段檢查）
      'CASTLE_PORTAL': [CASTLE.CASTLE_PORTAL, 6.5, 0],
      'CASTLE_PORTAL.ret': [CASTLE.CASTLE_PORTAL.ret, 5.4, 2.3],
      'RUIN_PIECE 0': [T.RUIN_PIECES[0], 20.5, -24],
      'RUIN_PIECE 5': [T.RUIN_PIECES[5], 35, -21.5],
      'TRAIL west end': [T.TRAILS[0].points.at(-1), -27, 4.6],
      'TRAIL ruins_north end': [T.TRAILS[3].points.at(-1), 19.3, -55],
    }
    const moved = Object.entries(OLD).filter(([, [now, ox, oz]]) => !now || !near(now, L.stretch(P(ox, oz)), 1e-6)).map(([k, [now, ox, oz]]) => [k, now && [now.x, now.z], L.stretch(P(ox, oz))])
    out.moved = { checked: Object.keys(OLD).length, bad: moved }

    // 河穿過拉伸後的控制點，橋仍在河上
    out.river = { maxCtl: Math.max(...L.RIVER_PTS.map((p) => Math.abs(T.riverZ(p.x) - p.z))), bridges: T.BRIDGES.map((b) => [b.id, Math.round(Math.abs(b.z - T.riverZ(b.x)) * 100) / 100]) }

    // 資料點都在可走範圍內（離邊界至少 1 m）、不在河裡
    const pts = [
      ...W.CAMPS.map((c) => ['camp ' + c.id, c]),
      ...W.CHESTS.map((c) => ['chest ' + c.id, c]),
      ...W.AREA_BOSSES.map((b) => ['boss ' + b.id, b]),
      ...T.CAMPFIRES.map((c) => ['fire ' + c.id, c]),
      ['spawn', W.SPAWN], ['stele', W.STELE], ['grove', W.GROVE], ['spring', W.SPRING], ['ruins', W.RUINS], ['windmill', T.WINDMILL], ['elder', T.ELDER_TREE],
      ['castle portal', CASTLE.CASTLE_PORTAL], ['castle ret', CASTLE.CASTLE_PORTAL.ret],
      ...Object.entries(W.EVENT_SPOTS).map(([k, p]) => ['event ' + k, p]),
      ...Object.entries(W.VALLEY_SPOTS).map(([k, p]) => ['valley ' + k, p]),
    ]
    out.inWorld = pts.filter(([, p]) => !(RS.edgeDist(p.x, p.z) <= -1) || T.distToRiver(p.x, p.z) <= 0.5).map(([k, p]) => [k, p.x, p.z])
    out.inWorldChecked = pts.length
    out.gates = T.ENTRANCES.filter((g) => !(RS.edgeDist(g.x, g.z) < 0)).map((g) => g.id)

    // 區域：石環中心在石環、月泉與星晶林在山谷、出生點在草原且可走
    out.spots = { ruins: RS.regionAt(W.RUINS.x, W.RUINS.z), spring: RS.regionAt(W.SPRING.x, W.SPRING.z), grove: RS.regionAt(W.GROVE.x, W.GROVE.z), spawn: RS.regionAt(W.SPAWN.x, W.SPAWN.z), spawnBlocked: NAV.isBlockedAt(W.SPAWN.x, W.SPAWN.z) }

    // 星光鎮城門跟著南方街道關卡走（城門、觸發區、返回位置、townLayout 的 WORLD_GATE）
    const gate = L.stretch(P(0.2, 36.2))
    const tr = TOWN.TOWN_PORTAL
    out.town = {
      portal: [tr.x, tr.z],
      gate,
      worldGate: [TL.WORLD_GATE.x, TL.WORLD_GATE.z],
      trigger: tr.trigger.box ? { minZ: tr.trigger.box.minZ, maxZ: tr.trigger.box.maxZ } : { x: tr.trigger.x, z: tr.trigger.z },
      ret: [tr.ret.x, tr.ret.z],
      // 城門在舊六區的南緣（CORE_BOX；整個世界的外框往南延伸到海岸）
      worldMaxZ: RS.CORE_BOX.maxZ,
      portalOk: near(tr, gate, 0.5),
      worldGateOk: near(TL.WORLD_GATE, gate, 0.5),
      retOk: Math.abs(tr.ret.x - gate.x) < 0.5 && tr.ret.z > gate.z - 8 && tr.ret.z < gate.z - 2,
      triggerOk: tr.trigger.box ? tr.trigger.box.minZ <= gate.z && tr.trigger.box.maxZ >= gate.z && tr.trigger.box.maxZ <= RS.CORE_BOX.maxZ + 0.5 : tr.trigger.z > gate.z - 1 && tr.trigger.z < gate.z + 2,
    }
    return out
  })
  if (r.error) {
    for (const n of ['stretch 函式', '世界範圍拉伸', '換算後區域不變', '北境林道寬度 ≥ 58 m', '每個營地仍在原本的區域', '資料座標都已換算', '河與橋', '資料點都在可走範圍內', '星光鎮城門跟著南方街道', 'unstretch(stretch(p)) = p', '安全區'])
      check(n, false, r.error)
  } else {
    check('村內不動', r.fn.inside)
    check('村外乘 2', r.fn.outside && r.fn.k === 2 && r.fn.s)
    check('角落', r.fn.corner)
    check('舊六區的外框 = 舊範圍拉伸後（x −57～57、z −116.4～76）', Math.abs(r.worldBox.minX + 57) < 1e-9 && Math.abs(r.worldBox.maxX - 57) < 1e-9 && Math.abs(r.worldBox.minZ + 116.4) < 1e-9 && Math.abs(r.worldBox.maxZ - 76) < 1e-9, r.worldBox)
    check('換算後區域不變', r.grid.mismatches === 0 && r.grid.compared > 20000, r.grid)
    check('北境林道寬度 ≥ 58 m', r.northwoods.width >= 58, r.northwoods)
    check('山脊與隘口位置不動（z −27.6、隘口 x 6.1）', r.northwoods.ridgeZ === -27.6 && r.northwoods.passX === 6.1 && Math.abs(r.northwoods.maxZ - -27.6) < 1e-9)
    check('每個營地仍在原本的區域', r.camps.bad.length === 0 && r.camps.checked === 25, r.camps)
    check('其他資料座標 = 舊座標換算（出生點、事件、寶箱、營火、地標、關卡、傳送門、步道）', r.moved.bad.length === 0, r.moved)
    check('河穿過拉伸後的控制點、橋仍在河上', r.river.maxCtl < 0.3 && r.river.bridges.every(([, d]) => d < 0.5), r.river)
    check('營地、首領、寶箱、營火、地標都在可走範圍內（離邊界 ≥ 1 m）且不在河裡', r.inWorld.length === 0 && r.inWorldChecked >= 50 && r.gates.length === 0, { checked: r.inWorldChecked, bad: r.inWorld, gates: r.gates })
    check('石環、月泉、星晶林在原本的區域，出生點在草原且可走', r.spots.ruins === 'ruins' && r.spots.spring === 'valley' && r.spots.grove === 'valley' && r.spots.spawn === 'meadow' && !r.spots.spawnBlocked, r.spots)
    check('星光鎮城門跟著南方街道', r.town.portalOk && r.town.worldGateOk, r.town)
    check('星光鎮觸發區與返回位置跟著城門', r.town.triggerOk && r.town.retOk, r.town)
    check('unstretch(stretch(p)) = p', r.safe.roundTrip.every(Boolean), r.safe.roundTrip)
    check('安全區：古堡傳送門（野外端與返回位置）、告示牌、出生點都在裡面', r.safe.portal && r.safe.portalRet && r.safe.sign && r.safe.spawn && r.safe.village, r.safe)
    check('安全區：舊圓（出生點 9 m 內）拉伸後的像都在裡面', r.safe.insideOld.length === 0, r.safe.insideOld)
    check('安全區：舊圓與村子之外的點拉伸後不在裡面', r.safe.outsideOld.length === 0, r.safe.outsideOld)
  }
  await page.context().close()
}

// ── save：存檔 v4。直接把 1～3 版格式寫進 localStorage 再 readSave（瀏覽器環境是無頭 QA 專用的，不碰使用者的存檔） ──
async function saveSection() {
  const page = await newPage()
  await boot(page)
  const r = await page.evaluate(async () => {
    let L, RS, SV, NAV, C, TOWN, W, CASTLE
    try {
      L = await import('/src/data/layout.ts')
      RS = await import('/src/data/regionShapes.ts')
      SV = await import('/src/game/save.ts')
      NAV = await import('/src/systems/pathfinding.ts')
      C = await import('/src/data/classes.ts')
      TOWN = await import('/src/data/town.ts')
      W = await import('/src/data/world.ts')
      CASTLE = await import('/src/data/castle.ts')
    } catch (e) {
      return { error: String(e && e.message ? e.message : e) }
    }
    const KEY = 'starwish.save.v1'
    const hero = C.HERO_CLASSES[0]
    const near = (a, b, tol) => Math.hypot(a.x - b.x, a.z - b.z) <= tol
    const write = (version, extra) => {
      localStorage.setItem(KEY, JSON.stringify({ version, savedAt: 1, profile: { name: '測試', gender: 'girl', classId: hero }, members: {}, ...extra }))
      return SV.readSave(1)
    }
    const out = {}
    const v3 = write(3, { mapId: 'overworld', pos: { x: 30, z: 10 } })
    out.v3 = v3 && { pos: v3.pos, version: v3.version, region: v3.region, blocked: NAV.isBlockedAt(v3.pos.x, v3.pos.z), ok: near(v3.pos, { x: 43, z: 22 }, 2) }
    // 1、2 版也會換算
    const v1 = write(1, { pos: { x: 30, z: 10 } })
    const v2 = write(2, { pos: { x: 30, z: 10 }, region: 'meadow' })
    out.v12 = { v1: v1 && near(v1.pos, { x: 43, z: 22 }, 2), v2: v2 && near(v2.pos, { x: 43, z: 22 }, 2) }
    // 河中央（舊河上的 (-10, -36.9) 換算後就是拉伸後的河控制點）
    const river = write(3, { mapId: 'overworld', pos: { x: -10, z: -36.9 } })
    out.river = river && { pos: river.pos, region: river.region, blocked: NAV.isBlockedAt(river.pos.x, river.pos.z), regionAtPos: RS.regionAt(river.pos.x, river.pos.z), onRiver: Math.abs(river.pos.z - L.stretch({ x: -10, z: -36.9 }).z) }
    // 加寬後的北境林道交界：舊座標在森林北端（x −20、z −33）換算後落在林道內，仍要站在可走的位置
    const edge = write(3, { mapId: 'overworld', pos: { x: -20, z: -33 } })
    out.edge = edge && { pos: edge.pos, blocked: NAV.isBlockedAt(edge.pos.x, edge.pos.z), region: RS.regionAt(edge.pos.x, edge.pos.z) }
    // 舊範圍外的座標先夾在舊範圍內再換算，不會被推到新範圍之外
    const far = write(3, { mapId: 'overworld', pos: { x: 100, z: 100 } })
    out.far = far && { pos: far.pos, inBox: far.pos.x <= RS.WORLD_BOX.maxX && far.pos.z <= RS.WORLD_BOX.maxZ, blocked: NAV.isBlockedAt(far.pos.x, far.pos.z) }
    // 沒有位置：回到出生點
    const none = write(3, { mapId: 'overworld' })
    out.none = none && { pos: none.pos, atSpawn: near(none.pos, W.SPAWN, 3) }
    // 在城裡（3 版）：位置不換算，返回位置（野外座標）換算
    const town = write(3, { mapId: TOWN.TOWN_ID, pos: { x: TOWN.TOWN_SPAWN.x, z: TOWN.TOWN_SPAWN.z }, returnPortal: { x: 0.2, z: 30.6, facing: Math.PI } })
    out.town = town && { pos: town.pos, spawn: [TOWN.TOWN_SPAWN.x, TOWN.TOWN_SPAWN.z], ret: town.returnPortal, region: town.region, posKept: near(town.pos, TOWN.TOWN_SPAWN, 0.01), retOk: !!town.returnPortal && near(town.returnPortal, { x: 0.2, z: 63.2 }, 0.5), facing: town.returnPortal && Math.abs(town.returnPortal.facing - Math.PI) < 1e-9 }
    // 在城堡裡（3 版）：返回位置換算，位置回到石橋
    const castle = write(3, { mapId: 'mistveil-castle', pos: { x: 3, z: 3 }, returnPortal: { x: 5.4, z: 2.3, facing: -0.35 } })
    out.castle = castle && { ret: castle.returnPortal, retOk: !!castle.returnPortal && near(castle.returnPortal, CASTLE.CASTLE_PORTAL.ret, 0.5), pos: castle.pos }
    // 返回位置缺少（3 版在城裡）：用城門外的預設位置（已經是拉伸後的座標，不再換算）
    const noRet = write(3, { mapId: TOWN.TOWN_ID, pos: { x: TOWN.TOWN_SPAWN.x, z: TOWN.TOWN_SPAWN.z } })
    out.noRet = noRet && { ret: noRet.returnPortal, ok: !!noRet.returnPortal && near(noRet.returnPortal, TOWN.TOWN_PORTAL.ret, 0.01) }

    // v4：存讀一次位置不變；寫出的版本是 4；4 版的位置不再換算
    SV.setActiveSlot(1)
    const pos = { ...v3.pos }
    SV.writeSave({ name: '測試', gender: 'girl', classId: hero }, pos, 'overworld', null)
    const raw = JSON.parse(localStorage.getItem(KEY))
    const round = SV.readSave(1)
    out.v4 = { rawVersion: raw.version, readVersion: round && round.version, pos, back: round && round.pos, same: !!round && near(round.pos, pos, 0.01) }
    const v4 = write(4, { mapId: 'overworld', pos: { x: 43, z: 22 } })
    out.v4raw = v4 && { pos: v4.pos, ok: near(v4.pos, { x: 43, z: 22 }, 2) }
    const v4far = write(4, { mapId: 'overworld', pos: { x: 100, z: 100 } })
    out.v4far = v4far && { pos: v4far.pos, ok: v4far.pos.x > 50 && v4far.pos.z > 70 && !NAV.isBlockedAt(v4far.pos.x, v4far.pos.z) }
    const v4town = write(4, { mapId: TOWN.TOWN_ID, pos: { x: TOWN.TOWN_SPAWN.x, z: TOWN.TOWN_SPAWN.z }, returnPortal: { x: 0.2, z: 68.8, facing: Math.PI } })
    out.v4town = v4town && { ret: v4town.returnPortal, ok: !!v4town.returnPortal && near(v4town.returnPortal, { x: 0.2, z: 68.8 }, 0.5) }
    const bad = write(9, {})
    out.badVersion = bad
    localStorage.removeItem(KEY)
    return out
  })
  if (r.error) {
    for (const n of ['v3 野外位置換算', '1、2 版也換算', 'v3 河中央', 'v3 加寬後的林道交界', '舊範圍外的座標不會被推出新範圍', '在城裡 → returnPortal 換算', '在城堡裡 → returnPortal 換算', 'v4 存讀一次位置不變', '4 版位置不換算'])
      check(n, false, r.error)
  } else {
    check('v3 野外位置換算', r.v3 && r.v3.ok && r.v3.version === 4 && !r.v3.blocked, r.v3)
    check('1、2 版也換算', r.v12.v1 && r.v12.v2, r.v12)
    check('v3 河中央 → 可走、仍在山谷或北境林道', r.river && !r.river.blocked && ['valley', 'northwoods'].includes(r.river.regionAtPos) && r.river.region === r.river.regionAtPos, r.river)
    check('v3 森林北端（加寬後的林道內）→ 可走', r.edge && !r.edge.blocked, r.edge)
    check('v3 舊範圍外的座標夾在舊範圍再換算（不超出新範圍、可走）', r.far && r.far.inBox && !r.far.blocked, r.far)
    check('v3 沒有位置 → 出生點附近', r.none && r.none.atSpawn, r.none)
    check('v3 在城裡 → returnPortal 換算、城內位置不動', r.town && r.town.retOk && r.town.posKept && r.town.facing, r.town)
    check('v3 在城堡裡 → returnPortal 換算', r.castle && r.castle.retOk, r.castle)
    check('v3 在城裡但沒有返回位置 → 城門外預設位置', r.noRet && r.noRet.ok, r.noRet)
    check('寫出的存檔是 4 版', r.v4.rawVersion === 4 && r.v4.readVersion === 4, r.v4)
    check('v4 存讀一次位置不變', r.v4.same, r.v4)
    check('4 版的位置不再換算', r.v4raw && r.v4raw.ok && r.v4far && r.v4far.ok, { v4raw: r.v4raw, v4far: r.v4far })
    check('4 版在城裡 → returnPortal 不換算', r.v4town && r.v4town.ok, r.v4town)
    check('未知版本 → 當作沒有存檔', r.badVersion === null, r.badVersion)
  }
  await page.context().close()
}

// ── levels：固定等級、enemyStats 曲線、分隔規則 1～2、北境林道的營地 ──
async function levelsSection() {
  const page = await newPage()
  await startGame(page)
  const r = await page.evaluate(async ({ ownSrc }) => {
    const out = {}
    const sw = window.__sw
    const guard = async (key, f) => {
      try {
        out[key] = await f()
      } catch (e) {
        out[key] = { error: String(e && e.message ? e.message : e) }
      }
    }
    let RS, W, REG, E, NAV
    try {
      RS = await import('/src/data/regionShapes.ts')
      W = await import('/src/data/world.ts')
      REG = await import('/src/data/regions.ts')
      E = await import('/src/data/enemies.ts')
      NAV = await import('/src/systems/pathfinding.ts')
    } catch (e) {
      return { error: String(e && e.message ? e.message : e) }
    }
    const ownEdge = new Function('return ' + ownSrc)()
    const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
    const setHero = (lv) => {
      for (const c of Object.keys(sw.progress.members)) sw.progress.members[c].level = lv
      sw.cstate.initCombat('測試', 'knight')
    }
    const inBand = (band, lv) => !!band && lv >= band[0] && lv <= band[1]

    // 1) 主角等級不影響野怪、區域首領的等級（初次建立與死後重生都一樣）
    await guard('levels', () => {
      const levelsAtHero = (lv) => {
        setHero(lv)
        return sw.combat.units.filter((u) => u.team === 'enemy' && u.respawns).map((u) => [u.id, u.level])
      }
      const l1 = levelsAtHero(1)
      const l50 = levelsAtHero(50)
      const fromData = W.MONSTERS.map((m) => [m.id, m.level])
      // 主角 50 級時殺掉所有野怪，推進一下讓牠們重生，等級要和資料一樣
      for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = 1e6)
      sw.sim.updateCombat(1 / 60)
      const revived = sw.combat.units.filter((u) => u.team === 'enemy' && u.respawns).map((u) => [u.id, u.level, u.alive])
      return { same: eq(l1, l50), matchData: eq(l1, fromData), n: l1.length, revivedOk: revived.length === l1.length && revived.every(([id, lv, alive], i) => alive && id === fromData[i][0] && lv === fromData[i][1]) }
    })
    await guard('bossLevels', () => {
      const bossLevels = (lv) => {
        setHero(lv)
        return Object.fromEntries(W.AREA_BOSSES.map((d) => [d.id, sw.cstate.spawnAreaBoss(d).level]))
      }
      const b1 = bossLevels(1)
      const b50 = bossLevels(50)
      // 主角 50 級時首領死後重生：等級還是固定的
      const revived = {}
      for (const d of W.AREA_BOSSES) {
        const u = sw.combat.units.find((x) => x.area === d.id)
        u.deadTime = 1e6
      }
      sw.sim.updateCombat(1 / 60)
      for (const d of W.AREA_BOSSES) {
        const u = sw.combat.units.find((x) => x.area === d.id)
        revived[d.id] = u.alive ? u.level : 'dead'
      }
      return { b1, b50, revived }
    })
    out.band = W.MONSTERS.filter((m) => !inBand(REG.REGIONS[RS.regionAt(m.x, m.z)].levels, m.level)).map((m) => [m.id, m.level, RS.regionAt(m.x, m.z)])
    out.bossBand = W.AREA_BOSSES.filter((b) => !inBand(REG.REGIONS[RS.regionAt(b.x, b.z)].levels, b.level)).map((b) => [b.id, b.level, RS.regionAt(b.x, b.z)])
    out.monsters = W.MONSTERS.length

    // 2) enemyStats：12 級以下和舊的野外曲線完全一樣；13 級起直線成長；全部用同一條
    await guard('stats', () => {
      // 舊的 slimeStats（改之前野外怪物的曲線）原樣抄進來
      const OLD_SLIME = (level) => {
        const k = level - 1
        return { hp: Math.round(420 * Math.pow(1.17, k)), atk: Math.round(20 * Math.pow(1.105, k)), def: 2 + level, moveSpeed: Math.min(3.6, 2.4 + level * 0.06), interval: Math.max(1.1, 1.6 - level * 0.02), exp: 16 + level * 12, gold: 4 + level * 3 }
      }
      const base = OLD_SLIME(12)
      const same12 = [...Array(12)].every((_, i) => eq(E.enemyStats(i + 1), OLD_SLIME(i + 1)))
      const linear = [...Array(38)].every((_, i) => {
        const lv = 13 + i
        const s = E.enemyStats(lv)
        const o = OLD_SLIME(lv)
        return s.hp === Math.round(base.hp * (1 + 0.035 * (lv - 12))) && s.atk === Math.round(base.atk * (1 + 0.062 * (lv - 12))) && s.def === o.def && s.exp === o.exp && s.gold === o.gold
      })
      let rising = true
      for (let lv = 2; lv <= 50; lv++) if (!(E.enemyStats(lv).hp > E.enemyStats(lv - 1).hp && E.enemyStats(lv).atk > E.enemyStats(lv - 1).atk)) rising = false
      return { same12, linear, rising, hp12: E.enemyStats(12).hp, hp50: E.enemyStats(50).hp, atk12: E.enemyStats(12).atk, atk50: E.enemyStats(50).atk, removed: ['slimeStats', 'castleStats', 'scaledEnemyLevel'].filter((k) => k in E) }
    })

    // 3) 規則 1：不同區域的營地、精英、區域首領中心至少相隔 40 m；規則 2：營地離自己區域的邊界至少 10 m
    const items = [...W.CAMPS.map((c) => ({ id: c.id, x: c.x, z: c.z })), ...W.AREA_BOSSES.map((b) => ({ id: b.id, x: b.x, z: b.z }))]
    for (const it of items) it.region = RS.regionAt(it.x, it.z)
    const v1 = []
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i]
        const b = items[j]
        const d = Math.hypot(a.x - b.x, a.z - b.z)
        if (a.region !== b.region && d < 40) v1.push([a.id, b.id, Math.round(d * 10) / 10])
      }
    out.v1 = v1
    out.items = items.length
    out.v2 = W.CAMPS.map((c) => [c.id, RS.regionAt(c.x, c.z), Math.round(ownEdge(RS, RS.regionAt(c.x, c.z), c.x, c.z).d * 10) / 10]).filter(([, , d]) => d < 10)
    const nw = W.CAMPS.filter((c) => RS.regionAt(c.x, c.z) === 'northwoods')
    out.northwoods = { n: nw.length, ids: nw.map((c) => c.id), kind: REG.REGIONS.northwoods.kind }
    // 營地裡每隻怪的出生點都不卡在碰撞裡
    out.stuck = W.MONSTERS.filter((m) => NAV.isBlockedAt(m.x, m.z)).map((m) => m.id)
    // 緩衝帶（kind = road）不放營地與區域首領
    out.roadHas = [...W.CAMPS, ...W.AREA_BOSSES].filter((c) => REG.REGIONS[RS.regionAt(c.x, c.z)].kind === 'road').map((c) => c.id)
    return out
  }, { ownSrc: ownEdge.toString() })
  const bossWant = { ab_forest: 6, ab_ruins: 9, ab_grove: 12, ab_spring: 14, ab_highland_mid: 19, ab_highland_deep: 22, ab_wasteland_mid: 27, ab_wasteland_deep: 30, ab_coast_mid: 36, ab_coast_deep: 40, ab_worldtree_mid: 46, ab_worldtree_deep: 50 }
  if (r.error) {
    for (const n of ['主角 1 級與 50 級時野怪等級相同', '野怪等級在區域範圍內', '區域首領固定等級', '12 級以下數值不變', '13 級起直線成長', '50 級生命 < 12 級的 5 倍', '規則 1：不同區域營地相隔 ≥ 40 m', '規則 2：營地離本區邊界 ≥ 10 m', '北境林道有 2～3 個營地'])
      check(n, false, r.error)
  } else {
    check('主角 1 級與 50 級時野怪等級相同，也等於營地資料的等級', !r.levels.error && r.levels.same && r.levels.matchData && r.levels.n === r.monsters, r.levels)
    check('主角 50 級時野怪死後重生，等級不變', !r.levels.error && r.levels.revivedOk, r.levels)
    check('野怪等級在區域範圍內（含每三隻一隻的 +1）', r.band.length === 0 && r.monsters > 50, { checked: r.monsters, bad: r.band })
    check('區域首領固定等級（主角 1 級、50 級都一樣），重生也不變', !r.bossLevels.error && JSON.stringify(r.bossLevels.b1) === JSON.stringify(bossWant) && JSON.stringify(r.bossLevels.b50) === JSON.stringify(bossWant) && JSON.stringify(r.bossLevels.revived) === JSON.stringify(bossWant), r.bossLevels)
    check('區域首領的等級在所屬區域範圍內', r.bossBand.length === 0, r.bossBand)
    check('12 級以下數值不變（和舊的野外曲線逐項相同）', !r.stats.error && r.stats.same12, r.stats)
    check('13 級起直線成長（野外 enemyStats 預設斜率：生命 +3.5%、攻擊 +6.2%／級，其餘照舊；生命斜率 Task 9 由 7.8% 調降，古堡 CASTLE_GROWTH 維持 7.8%，見 castle-qa），逐級遞增', !r.stats.error && r.stats.linear && r.stats.rising, r.stats)
    check('50 級生命 < 12 級的 5 倍', !r.stats.error && r.stats.hp50 < 5 * r.stats.hp12 && r.stats.atk50 < 5 * r.stats.atk12, r.stats)
    check('slimeStats、castleStats、scaledEnemyLevel 不再匯出（只剩 enemyStats）', !r.stats.error && r.stats.removed.length === 0, r.stats)
    check('規則 1：不同區域的營地、精英、區域首領相隔 ≥ 40 m', r.v1.length === 0 && r.items >= 30, { checked: r.items, bad: r.v1 })
    check('規則 2：營地離本區邊界 ≥ 10 m（不算安全區交界與世界外圍）', r.v2.length === 0, r.v2)
    check('北境林道有 2～3 個營地，區域種類是野外', r.northwoods.n >= 2 && r.northwoods.n <= 3 && r.northwoods.kind === 'field', r.northwoods)
    check('營地裡每隻怪的出生點不在碰撞裡', r.stuck.length === 0, r.stuck)
    check('緩衝帶（road）沒有營地與區域首領', r.roadHas.length === 0, r.roadHas)
  }
  await page.context().close()
}

// ── leash：怪物不追出自己的區域（設計 5.3 規則 3）。把主角放在離區域邊界最近的營地旁引怪，走進隔壁區域，推進幾秒 ──
async function leashSection() {
  const page = await newPage()
  await startGame(page)
  const r = await page.evaluate(async ({ ownSrc }) => {
    let RS, W
    try {
      RS = await import('/src/data/regionShapes.ts')
      W = await import('/src/data/world.ts')
    } catch (e) {
      return { error: String(e && e.message ? e.message : e) }
    }
    const ownEdge = new Function('return ' + ownSrc)()
    const sw = window.__sw
    const c = sw.combat
    const h = c.units[0]
    h.atk = 1 // 主角不要把測試的怪打死
    const put = (x, z) => {
      h.x = x
      h.z = z
      sw.runtime.player.x = x
      sw.runtime.player.z = z
      sw.runtime.path = null
      sw.runtime.approach = false
      sw.runtime.chase = false
    }
    const frame = () => {
      h.alive = true
      h.hp = h.maxHp
      h.stun = 0
      sw.sim.updateCombat(1 / 60)
    }
    const frames = (n) => {
      for (let i = 0; i < n; i++) frame()
    }
    const round1 = (v) => Math.round(v * 10) / 10
    /**
     * 把 mon 引出來：主角站在牠和最近邊界之間（離牠 start 公尺），等牠發現，再沿著往邊界的方向走到離牠家 along 公尺處。
     * 回傳走的過程中怪物有沒有追、到邊界另一側之後的狀態。
     */
    const pull = (mon, start, along, bossHeal) => {
      const reg = RS.regionAt(mon.homeX, mon.homeZ)
      const e = ownEdge(RS, reg, mon.homeX, mon.homeZ)
      const len = Math.hypot(e.px - mon.homeX, e.pz - mon.homeZ)
      const dir = { x: (e.px - mon.homeX) / len, z: (e.pz - mon.homeZ) / len }
      const at = (d) => ({ x: mon.homeX + dir.x * d, z: mon.homeZ + dir.z * d })
      Object.assign(mon, { alive: true, x: mon.homeX, z: mon.homeZ, targetId: null, fought: false, awake: 0, castT: 0, dashT: 0, stun: 0 })
      mon.ai.returning = false
      mon.hp = bossHeal ? mon.maxHp * 0.4 : mon.maxHp
      put(at(start).x, at(start).z)
      let n = 0
      while (mon.targetId !== 'hero' && n++ < 240) frame()
      const res = { region: reg, edge: round1(e.d), other: e.other, beyond: RS.regionAt(at(along).x, at(along).z), aggro: mon.targetId === 'hero', chasedInside: 0 }
      // 邊走邊看：主角在自己區域裡時，怪物要一直追
      // 主角走得比怪物慢一點（約 2.1 m/s），怪物才跟得上、停在主角旁邊
      let d = start
      let crossed = -1
      const homeD = () => round1(Math.hypot(mon.x - mon.homeX, mon.z - mon.homeZ))
      for (let i = 0; i < 1200 && d < along; i++) {
        d = Math.min(along, d + 0.035)
        put(at(d).x, at(d).z)
        frame()
        const inside = RS.regionAt(h.x, h.z) === reg
        if (inside && mon.targetId === 'hero') res.chasedInside++
        if (!inside && crossed < 0) {
          crossed = i
          res.homeDAtCross = homeD()
        }
        // 主角剛過邊界 15 幀（0.25 秒）：怪物放棄、正在回家
        if (crossed >= 0 && i === crossed + 15) res.afterShort = { target: mon.targetId, returning: mon.ai.returning, homeD: homeD() }
      }
      res.crossed = crossed >= 0
      res.stillTarget = mon.targetId
      // 主角站在另一側 10 秒：怪物回到家、不再發現人、沒有來回；首領回滿血
      let targeted = 0
      for (let i = 0; i < 600; i++) {
        frame()
        if (mon.targetId !== null) targeted++
      }
      res.after = { target: mon.targetId, targetedFrames: targeted, returning: mon.ai.returning, homeD: round1(Math.hypot(mon.x - mon.homeX, mon.z - mon.homeZ)), hp: Math.round(mon.hp), maxHp: mon.maxHp, alive: mon.alive }
      return res
    }
    const out = {}
    const guard = (key, f) => {
      try {
        out[key] = f()
      } catch (e) {
        out[key] = { error: String(e && e.stack ? e.stack : e) }
      }
    }
    // 營地：離自己區域邊界最近的那一個
    const camps = W.CAMPS.map((cp) => ({ id: cp.id, d: ownEdge(RS, RS.regionAt(cp.x, cp.z), cp.x, cp.z).d })).sort((a, b) => a.d - b.d)
    out.camp = camps[0]
    guard('homeRegion', () => {
      const foes = c.units.filter((u) => u.team === 'enemy' && u.respawns)
      const wrong = foes.filter((u) => u.homeRegion !== RS.regionAt(u.homeX, u.homeZ))
      return { n: foes.length, wrong: wrong.map((u) => [u.id, u.homeRegion]), partyNull: c.units.filter((u) => u.team === 'party').every((u) => u.homeRegion === null) }
    })
    guard('normal', () => {
      const mon = c.units.find((u) => u.id === camps[0].id + '-0')
      return pull(mon, 2.5, camps[0].d + 2)
    })
    // 在區域裡面追的話照舊：主角站在離邊界還有 3 m 的地方，怪物還在追
    guard('inside', () => {
      const mon = c.units.find((u) => u.id === camps[0].id + '-0')
      return pull(mon, 2.5, camps[0].d - 3)
    })
    // 區域首領：離邊界最近的那一隻
    const bosses = W.AREA_BOSSES.map((b) => ({ def: b, d: ownEdge(RS, RS.regionAt(b.x, b.z), b.x, b.z).d })).sort((a, b) => a.d - b.d)
    out.bossPick = { id: bosses[0].def.id, d: round1(bosses[0].d) }
    guard('boss', () => {
      const boss = sw.cstate.spawnAreaBoss(bosses[0].def)
      Object.assign(boss, { alive: true, deadTime: 0 })
      const res = pull(boss, 5, bosses[0].d + 2, true)
      res.homeRegion = boss.homeRegion
      res.level = boss.level
      c.units = c.units.filter((u) => u !== boss)
      return res
    })
    // 事件怪（不重生）不受區域限制：照舊追到底
    guard('event', () => {
      const ev = sw.cstate.spawnEnemy({ name: '事件怪', color: '#ffffff', x: -12, z: 50, level: 3, tag: 'qa_event' })
      const start = RS.regionAt(ev.x, ev.z)
      put(-24, 50)
      frames(180)
      const res = { homeRegion: ev.homeRegion ?? null, respawns: ev.respawns, target: ev.targetId, start, hero: RS.regionAt(h.x, h.z), dist: round1(Math.hypot(ev.x - h.x, ev.z - h.z)) }
      c.units = c.units.filter((u) => u !== ev)
      return res
    })
    return out
  }, { ownSrc: ownEdge.toString() })
  const names = ['怪物不追進別區', '怪物走回家、不再發現人', '區域首領被拉回後回滿血', '事件怪不受區域限制']
  if (r.error) {
    for (const n of names) check(n, false, r.error)
  } else {
    const ok = (o) => o && !o.error
    check('野怪與區域首領出生時記下所在區域（homeRegion），隊伍是 null', ok(r.homeRegion) && r.homeRegion.wrong.length === 0 && r.homeRegion.n > 50 && r.homeRegion.partyNull, r.homeRegion)
    const n = r.normal
    check(`離邊界最近的營地（${r.camp.id}，${Math.round(r.camp.d * 10) / 10} m）：怪物一路追著主角到邊界`, ok(n) && n.aggro && n.crossed && n.chasedInside > 20, n)
    check('怪物不追進別區（主角進了隔壁區域：沒有目標、正在回家）', ok(n) && n.crossed && n.beyond !== n.region && n.afterShort?.target === null && n.afterShort?.returning, n)
    // 回到家之後在家附近 2.2 m 內閒晃，所以離家 3 m 以內就算回家了
    check('怪物走回家、不再發現人（主角站在邊界另一側 10 秒，沒有來回）', ok(n) && n.after.target === null && n.after.targetedFrames === 0 && n.after.homeD < 3 && !n.after.returning, n)
    const ins = r.inside
    check('主角還在自己的區域裡（離邊界 3 m）時，怪物照舊追', ok(ins) && ins.aggro && !ins.crossed && ins.chasedInside > 30 && ins.stillTarget === 'hero', ins)
    const b = r.boss
    check(`區域首領（${r.bossPick.id}，離邊界 ${r.bossPick.d} m）被拉到邊界就放棄、沒有目標`, ok(b) && b.aggro && b.crossed && b.beyond !== b.region && b.afterShort?.target === null, b)
    check('區域首領被拉回後回滿血、回到原位，不會卡在交界來回', ok(b) && b.after.hp === b.after.maxHp && b.after.homeD < 3 && b.after.targetedFrames === 0 && b.homeRegion === b.region, b)
    check('事件怪不受區域限制（沒有 homeRegion，隔著區域邊界照樣追主角）', ok(r.event) && r.event.homeRegion === null && !r.event.respawns && r.event.target === 'hero' && r.event.hero !== r.event.start, r.event)
  }
  await page.context().close()
}

// ── castle-exp：霧隱古堡的經驗每日遞減（同一隻 Boss 同一天第一次全額，之後 25%） ──
async function castleExpSection() {
  const page = await newPage()
  await startGame(page)
  const r = await page.evaluate(async () => {
    const out = {}
    const sw = window.__sw
    let P
    try {
      P = await import('/src/game/progress.ts')
    } catch (e) {
      return { error: String(e && e.message ? e.message : e) }
    }
    // 固定「今天」，不受測試跑到午夜影響
    let now = new Date(2027, 2, 10, 12, 0, 0)
    sw.castle.castleClock.now = () => now
    sw.progress.castle.claimed = {}
    sw.progress.castle.beaten = []
    const h = sw.combat.units[0]
    const members = sw.progress.members
    members.knight.level = 10
    members.knight.exp = 0
    // 這個職業到目前為止累積的總經驗（升級時換算回去）
    const total = () => {
      const m = members.knight
      let t = m.exp
      for (let l = 1; l < m.level; l++) t += P.expToNext(l)
      return t
    }
    const def = (id) => sw.castleData.CASTLE_BOSSES.find((b) => b.id === id)
    // 真的用傷害打倒一隻（走正式的 damage → kill → 獎勵流程）
    const slay = (id, level) => {
      // 安全區內的隊伍打不到怪：站到草原上（這裡不是在古堡裡，只測獎勵流程）
      h.x = sw.runtime.player.x = 20
      h.z = sw.runtime.player.z = 60
      const b = sw.cstate.spawnCastleBoss(def(id), level)
      const before = total()
      b.invuln = 0
      b.hp = 1
      b.def = 0
      sw.actions.damage(h, b, 1)
      return { alive: b.alive, exp: total() - before, scaleAfter: sw.castle.castleExpScale(id) }
    }
    try {
      out.first = slay('boar', 13)
      out.second = slay('boar', 13)
      out.third = slay('boar', 13)
      // 另一隻 Boss 同一天第一次：還是全額
      out.other = slay('bat', 13)
      // 隔天恢復全額
      now = new Date(2027, 2, 11, 12, 0, 0)
      out.nextScale = sw.castle.castleExpScale('boar')
      out.next = slay('boar', 13)
      out.nextAgain = slay('boar', 13)
      out.scales = { minion: sw.castle.castleExpScale('minion'), none: sw.castle.castleExpScale('no_such_boss'), boar: sw.castle.castleExpScale('boar'), bat: sw.castle.castleExpScale('bat'), crab: sw.castle.castleExpScale('crab') }
    } catch (e) {
      out.error = String(e && e.stack ? e.stack : e)
    }
    return out
  })
  if (r.error) {
    for (const n of ['第二次經驗 25%', '隔天恢復全額']) check(n, false, r.error)
  } else {
    const f = r.first
    const near = (a, b) => Math.abs(a - b) <= 1
    check('今天第一次打倒：全額經驗（(16 + 12 × 13) × 12），倍率 1', !f.alive && f.exp === (16 + 12 * 13) * 12, r.first)
    check('第二次經驗 25%', near(r.second.exp, Math.round(f.exp * 0.25)), { first: f.exp, second: r.second.exp })
    check('第三次還是 25%（不會越打越少）', near(r.third.exp, Math.round(f.exp * 0.25)), { first: f.exp, third: r.third.exp })
    check('另一隻 Boss 同一天第一次：全額', r.other.exp === f.exp, { first: f.exp, other: r.other.exp })
    check('隔天恢復全額', r.next.exp === f.exp && r.nextScale === 1, { first: f.exp, next: r.next.exp, scale: r.nextScale })
    check('隔天第二次又是 25%', near(r.nextAgain.exp, Math.round(f.exp * 0.25)), { first: f.exp, again: r.nextAgain.exp })
    check('手下與不是城堡 Boss 的 id 不打折；隔天只有打過的 boar 是 0.25，bat、crab 還沒打是 1', r.scales.minion === 1 && r.scales.none === 1 && r.scales.boar === 0.25 && r.scales.bat === 1 && r.scales.crab === 1, r.scales)
  }
  await page.context().close()
}

// ── tint：每個物種都能換色（enemyTint.ts 的色彩換算 + 實際渲染的材質顏色 + 截圖 docs/world-qa/tint-<物種>.png） ──
async function tintSection() {
  const page = await newPage()
  await startGame(page)
  // 純函式：白色不變、色相偏向目標、亮度大致保留
  const r = await page.evaluate(async () => {
    let T
    try {
      T = await import('/src/scene/enemyTint.ts')
    } catch (e) {
      return { error: String(e && e.message ? e.message : e) }
    }
    // three 的 Color 類別：借場景背景色的建構子（測試頁面取不到裸模組 'three'）
    const Color = window.__sw.scene.background.constructor
    const hsl = (c) => c.getHSL({ h: 0, s: 0, l: 0 })
    const hueDist = (a, b) => {
      const d = Math.abs(hsl(a).h - hsl(b).h)
      return Math.min(d, 1 - d)
    }
    const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
    const same = (a, b) => a.r === b.r && a.g === b.g && a.b === b.b
    const round3 = (v) => Math.round(v * 1000) / 1000
    const target = new Color('#ff8040')
    const TIERS = ['normal', 'elite', 'boss']
    // 各物種貼圖的代表色（灰藍的狼、棕色野豬、綠色蘑菇…），以及貼圖模型實際的材質原色（白）
    const bases = { wolf: '#8a94a8', boar: '#6b4a35', mushroom: '#6f8f4a', bat: '#4a3a66', crab: '#8a6a5a', crystal: '#5fa8e8', goblin: '#7a9a4a', white: '#ffffff' }
    const out = new Color()
    const out2 = new Color()
    const o = {}
    // 1. 白色不改變（三個階級、所有代表色；輸出要和原色逐位相同，也不能改到 base）
    o.whiteBad = []
    for (const [name, hex] of Object.entries(bases))
      for (const tier of TIERS) {
        const base = new Color(hex)
        const keep = base.clone()
        const got = T.tintMaterialColor(base, '#ffffff', tier, out)
        if (!same(got, base) || got !== out || !same(base, keep)) o.whiteBad.push([name, tier])
      }
    // 2/3. 狼的貼圖色換成橘色：色相走過一半以上、亮度差 < 0.25
    const wolf = new Color(bases.wolf)
    T.tintMaterialColor(wolf, '#ff8040', 'normal', out2)
    o.wolf = { before: round3(hueDist(wolf, target)), after: round3(hueDist(out2, target)), lumBase: round3(lum(wolf)), lumOut: round3(lum(out2)) }
    // 掃過所有代表色與階級（原本色相就貼近目標的棕色野豬，只要求不被拉遠）
    o.sweepBad = []
    for (const [name, hex] of Object.entries(bases)) {
      if (name === 'white') continue
      for (const tier of TIERS) {
        const base = new Color(hex)
        T.tintMaterialColor(base, '#ff8040', tier, out)
        const before = hueDist(base, target)
        const after = hueDist(out, target)
        const okHue = after <= Math.max(before * 0.5, 0.03)
        const okLum = Math.abs(lum(out) - lum(base)) < 0.25
        const finite = Number.isFinite(out.r) && Number.isFinite(out.g) && Number.isFinite(out.b)
        if (!okHue || !okLum || !finite) o.sweepBad.push({ name, tier, before: round3(before), after: round3(after), dLum: round3(lum(out) - lum(base)) })
      }
    }
    // 4. 貼圖模型的材質原色是白色：染色後要有明顯的目標色相與彩度（不能只剩灰白）
    const white = new Color('#ffffff')
    T.tintMaterialColor(white, '#ff8040', 'normal', out)
    o.onWhite = { hueDist: round3(hueDist(out, target)), sat: round3(hsl(out).s), l: round3(hsl(out).l) }
    // 5. 階級越高染得越深（彩度不減）
    const sats = TIERS.map((t) => hsl(T.tintMaterialColor(new Color('#8a94a8'), '#ff8040', t, new Color())).s)
    o.tierSat = sats.map(round3)
    return o
  })
  if (r.error) {
    for (const n of ['白色不改變', '色相偏向目標', '亮度大致保留', '各物種代表色與階級都偏向目標色、亮度保留', '材質原色是白色時也有明顯目標色相', '階級越高染得越深']) check(n, false, r.error)
  } else {
    check('白色不改變（三個階級、各代表色，輸出與原色逐位相同）', r.whiteBad.length === 0, r.whiteBad)
    check('色相偏向目標（狼的貼圖色 → #ff8040，距離縮到一半以下）', r.wolf.after < r.wolf.before * 0.5, r.wolf)
    check('亮度大致保留（差 < 0.25）', Math.abs(r.wolf.lumOut - r.wolf.lumBase) < 0.25, r.wolf)
    check('各物種代表色與階級都偏向目標色、亮度保留', r.sweepBad.length === 0, r.sweepBad)
    check('材質原色是白色時也有明顯目標色相（色相差 < 0.05、彩度 > 0.3）', r.onWhite.hueDist < 0.05 && r.onWhite.sat > 0.3, r.onWhite)
    check('階級越高染得越深（彩度不減）', r.tierSat[0] <= r.tierSat[1] && r.tierSat[1] <= r.tierSat[2], r.tierSat)
  }

  // 實際渲染：10 個物種各放兩隻（兩種顏色），渲染出來的材質顏色要和沒有怪物時不同，且兩隻之間不同；每個物種存一張截圖
  const OUT = fileURLToPath(new URL('../../docs/world-qa/', import.meta.url))
  mkdirSync(OUT, { recursive: true })
  const SPECIES = ['slime', 'goblin', 'wolf', 'mushroom', 'crystal', 'stag', 'boar', 'bat', 'lizard', 'crab']
  const COLORS = ['#ff8040', '#3fa9ff']
  // 拍照準備：清掉所有怪物、主角站到草原上沒有樹石的空地（鏡頭才不會被擋住）、昏迷（不會出手）、
  // 沉浸鏡頭拉到最近，主角與隊友的模型藏起來（鏡頭看的點就是主角的位置，怪物擺在那裡）
  const spot = await page.evaluate(async () => {
    const idx = await import('/src/world/colliderIndex.ts')
    const RS = await import('/src/data/regionShapes.ts')
    const sw = window.__sw
    sw.useGame.getState().setCamMode('immersive')
    sw.combat.units = sw.combat.units.filter((u) => u.team !== 'enemy')
    sw.combat.hush = 9999
    // 草原裡離世界邊界（有山壁與邊界樹）15 m 以上、3.5 m 內完全沒有碰撞物、8 m 內碰撞物最少的點
    let spot = null
    let fewest = Infinity
    for (let x = -50; x <= 50; x += 5)
      for (let z = 0; z <= 70; z += 5) {
        if (RS.regionAtStrict(x, z) !== 'meadow' || RS.edgeDist(x, z) > -15) continue
        let near = 0
        let around = 0
        for (let dx = -8; dx <= 8; dx += 1.5)
          for (let dz = -8; dz <= 8; dz += 1.5) {
            if (!idx.blockedAt(x + dx, z + dz, 1)) continue
            around++
            if (Math.hypot(dx, dz) <= 3.5) near++
          }
        if (near === 0 && around < fewest) {
          fewest = around
          spot = { x, z }
        }
      }
    const h = sw.combat.units[0]
    const at = spot ?? { x: 20, z: 60 }
    h.x = sw.runtime.player.x = at.x
    h.z = sw.runtime.player.z = at.z
    sw.runtime.player.facing = Math.PI
    sw.runtime.path = null
    h.stun = 1e9
    return { found: !!spot, ...at }
  })
  check('草原裡找得到 3.5 m 內沒有碰撞物的空地可以拍照', spot.found, spot)
  await page.waitForTimeout(1500)
  await page.mouse.move(480, 270)
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -200)
  await page.evaluate(() => {
    const hide = []
    window.__sw.scene.traverse((o) => {
      if (!o.isSkinnedMesh) return
      for (let p = o; p; p = p.parent) if (!p.visible) return
      hide.push(o)
    })
    const loop = () => {
      for (const o of hide) o.visible = false
      requestAnimationFrame(loop)
    }
    loop()
  })
  await page.waitForTimeout(800)
  // 目前畫面上所有看得見的網格的材質顏色（hex 字串）：先量沒有怪物時的，之後多出來的就是怪物的
  const colorsOnScreen = () =>
    page.evaluate(() => {
      const set = new Set()
      const visible = (o) => {
        for (let p = o; p; p = p.parent) if (!p.visible) return false
        return true
      }
      window.__sw.scene.traverse((o) => {
        if (!o.isMesh || !visible(o)) return
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m && m.color) set.add(m.color.getHexString())
      })
      return [...set]
    })
  const baseline = new Set(await colorsOnScreen())
  for (const sp of SPECIES) {
    await page.evaluate(
      ({ sp, colors }) => {
        const sw = window.__sw
        sw.combat.units = sw.combat.units.filter((u) => u.team !== 'enemy')
        const h = sw.combat.units[0]
        // 鏡頭看著主角的位置：兩隻並排擺在那裡，左右各 0.7 m
        colors.forEach((color, i) => {
          const u = sw.cstate.spawnEnemy({ name: sp, color, species: sp, x: h.x + (i === 0 ? 0.7 : -0.7), z: h.z, level: 1, tag: 'tint-qa' })
          u.ai.wander = Infinity
          u.targetId = null
          u.stun = 1e9 // 站著不動、不出手（展示用）
        })
      },
      { sp, colors: COLORS },
    )
    await page.waitForTimeout(1800)
    const now = new Set(await colorsOnScreen())
    await page.screenshot({ path: OUT + `tint-${sp}.png` })
    // 白色底色（貼圖模型的主材質）換色後的預期值：史萊姆是原本的規則（白色 lerp 到個體色 0.5），其他物種是 tintMaterialColor
    const expected = await page.evaluate(
      async ({ sp, colors }) => {
        const T = await import('/src/scene/enemyTint.ts')
        const Color = window.__sw.scene.background.constructor
        return colors.map((c) => (sp === 'slime' ? new Color('#ffffff').lerp(new Color(c), 0.5) : T.tintMaterialColor(new Color('#ffffff'), c, 'normal', new Color())).getHexString())
      },
      { sp, colors: COLORS },
    )
    check(`${sp}：兩種顏色都渲染成預期的材質顏色，而且和沒換色時不同`, expected.every((h) => now.has(h) && !baseline.has(h)) && expected[0] !== expected[1], { expected })
  }
  await page.context().close()
}

// ── 截圖用：傳送主角與隊友、設定鏡頭，等主角周圍的區塊載完 ──
async function teleportView(page, { x, z, yaw = 0, dist = 14, tilt = 0 }) {
  await page.evaluate(
    ({ x, z, yaw, dist, tilt }) => {
      const sw = window.__sw
      sw.runtime.player.x = x
      sw.runtime.player.z = z
      sw.runtime.path = null
      for (const u of sw.combat.units) {
        if (u.team !== 'party') continue
        u.x = x + (u.kind === 'hero' ? 0 : (Math.random() - 0.5) * 2)
        u.z = z + (u.kind === 'hero' ? 0 : 1.5)
        if (u.ai) u.ai.path = null
      }
      Object.assign(sw.cam, { yaw, yawT: yaw, dist, distT: dist, tilt, tiltT: tilt, tx: x, tz: z })
    },
    { x, z, yaw, dist, tilt },
  )
  await page.waitForTimeout(400)
  await page.waitForFunction(() => window.__sw.stream.stats().pending === 0, null, { timeout: 30000 }).catch(() => {})
  await page.waitForTimeout(1200)
}

// ── frontier：新四區與緩衝帶的地形骨架（多邊形、緩衝帶、海、山脈、地面高度、海裡沒有裝飾、遠景地標遠近切換）＋截圖 ──
async function frontierSection() {
  const page = await newPage()
  await startGame(page)
  const r = await page.evaluate(async () => {
    let RS, T, REG, G, CH, FL, idx
    try {
      RS = await import('/src/data/regionShapes.ts')
      T = await import('/src/data/terrain.ts')
      REG = await import('/src/data/regions.ts')
      G = await import('/src/data/geo.ts')
      CH = await import('/src/world/chunks.ts')
      FL = await import('/src/world/flora.ts')
      idx = await import('/src/world/colliderIndex.ts')
    } catch (e) {
      return { error: String(e && e.message ? e.message : e) }
    }
    const out = {}
    const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
    // 1) 地標所在的區域、海岸、海（R3：海上的點取 SEA 多邊形的面積重心，不寫死座標）
    out.landmarks = { tower: RS.regionAtStrict(10, -205), castle: RS.regionAtStrict(170, -36), tree: RS.regionAtStrict(-162, -2) }
    out.coast = RS.regionAtStrict(150, 120)
    const sea = T.SEA ?? []
    let a = 0
    let sx = 0
    let sz = 0
    for (let i = 0, j = sea.length - 1; i < sea.length; j = i++) {
      const f = sea[j].x * sea[i].z - sea[i].x * sea[j].z
      a += f
      sx += (sea[j].x + sea[i].x) * f
      sz += (sea[j].z + sea[i].z) * f
    }
    const sc = sea.length >= 3 ? { x: sx / (3 * a), z: sz / (3 * a) } : { x: NaN, z: NaN }
    out.sea = { n: sea.length, c: [Math.round(sc.x), Math.round(sc.z)], inSea: sea.length >= 3 && G.pointInPolygon(sc.x, sc.z, sea), region: RS.regionAtStrict(sc.x, sc.z) }

    // 2) 新區域的名稱、種類、等級
    const WANT = { highland: [15, 22], wasteland: [23, 30], coast: [31, 40], worldtree: [41, 50] }
    out.regionDefs = Object.entries(WANT).map(([id, lv]) => {
      const d = REG.REGIONS[id]
      return [id, !!d && d.kind === 'field' && JSON.stringify(d.levels) === JSON.stringify(lv) && !!d.name]
    })

    // 3) 緩衝帶：沿多邊形每條邊每 0.25 m 取點，看外側一點點屬於哪個區域，依區域分組 → 兩端的交界（中點、長度）
    const junctions = (id) => {
      const poly = RS.REGION_SHAPES[id]
      const groups = {}
      if (!poly) return groups
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const p0 = poly[j]
        const p1 = poly[i]
        const len = Math.hypot(p1.x - p0.x, p1.z - p0.z)
        if (len < 1e-9) continue
        const n = Math.max(1, Math.ceil(len / 0.25))
        const nx = -(p1.z - p0.z) / len
        const nz = (p1.x - p0.x) / len
        for (let k = 0; k < n; k++) {
          const px = p0.x + ((p1.x - p0.x) * (k + 0.5)) / n
          const pz = p0.z + ((p1.z - p0.z) * (k + 0.5)) / n
          let ox = px + nx * 0.05
          let oz = pz + nz * 0.05
          if (RS.regionAtStrict(ox, oz) === id) {
            ox = px - nx * 0.05
            oz = pz - nz * 0.05
          }
          const other = RS.regionAtStrict(ox, oz)
          if (!other || other === id) continue
          ;(groups[other] ??= []).push({ x: px, z: pz })
        }
      }
      return Object.fromEntries(
        Object.entries(groups).map(([k, ps]) => [k, { len: ps.length * 0.25, mid: { x: ps.reduce((s, p) => s + p.x, 0) / ps.length, z: ps.reduce((s, p) => s + p.z, 0) / ps.length } }]),
      )
    }
    /** 緩衝帶的長度：兩端交界中點的直線距離（實際路長只會更長） */
    const longSide = (id) => {
      const v = Object.values(junctions(id))
      return v.length === 2 ? dist(v[0].mid, v[1].mid) : 0
    }
    const ROADS4 = { pass_north: ['valley', 'highland'], road_east: ['meadow', 'wasteland'], path_coast: ['wasteland', 'coast'], road_west: ['forest', 'worldtree'] }
    out.roads = Object.entries(ROADS4).map(([id, [ea, eb]]) => {
      const d = REG.REGIONS[id]
      const j = junctions(id)
      const ma = j[ea]?.mid
      const mb = j[eb]?.mid
      // 沿中線（兩端交界中點的連線）走：中間都在緩衝帶裡；過了兩端的交界 3 m，regionAt 分別是預期的兩個區域
      let inside = !!(ma && mb)
      if (ma && mb) for (let t = 0.02; t < 0.99; t += 0.02) if (RS.regionAtStrict(ma.x + (mb.x - ma.x) * t, ma.z + (mb.z - ma.z) * t) !== id) inside = false
      const beyond = (m, from) => {
        const l = dist(m, from)
        return RS.regionAt(m.x + ((m.x - from.x) / l) * 3, m.z + ((m.z - from.z) / l) * 3)
      }
      return {
        id,
        kind: d?.kind,
        levels: d?.levels ?? null,
        others: Object.keys(j).sort(),
        joins: Object.fromEntries(Object.entries(j).map(([k, v]) => [k, Math.round(v.len * 10) / 10])),
        len: Math.round(longSide(id) * 10) / 10,
        inside,
        ends: ma && mb ? [beyond(ma, mb), beyond(mb, ma)] : null,
        want: [ea, eb],
      }
    })

    // 4) 遠景山脈：到任何區域多邊形至少 60 m，也不在海上
    const minDistToRegions = (p) => Math.min(...Object.values(RS.REGION_SHAPES).map((poly) => (G.pointInPolygon(p.x, p.z, poly) ? -1 : G.distToPolygon(p.x, p.z, poly))))
    out.peaks = { n: T.PEAKS.length, near: T.PEAKS.map((p) => [Math.round(p.x), Math.round(p.z), Math.round(minDistToRegions(p))]).filter(([, , d]) => d < 60), inSea: sea.length >= 3 ? T.PEAKS.filter((p) => G.pointInPolygon(p.x, p.z, sea)).length : -1 }

    // 5) 所有區塊的地面高度都是有限值（CHUNK_RANGE 內每個區塊取 9 點：四角、四邊中點、中心）
    const R = CH.CHUNK_RANGE
    const CS = CH.CS
    const allChunks = []
    for (let cx = R.minCx; cx <= R.maxCx; cx++) for (let cz = R.minCz; cz <= R.maxCz; cz++) allChunks.push([cx, cz])
    const finiteGround = (cx, cz) => {
      for (const fx of [0, 0.5, 1]) for (const fz of [0, 0.5, 1]) if (!Number.isFinite(T.groundHeight((cx + fx) * CS, (cz + fz) * CS))) return false
      return true
    }
    out.ground = { chunks: allChunks.length, bad: allChunks.filter(([cx, cz]) => !finiteGround(cx, cz)).slice(0, 5), range: R }
    // 世界外框涵蓋所有區域、區塊範圍涵蓋世界外框
    const all = Object.values(RS.REGION_SHAPES).flat()
    const wb = RS.WORLD_BOX
    out.box = { wb, covers: all.every((p) => p.x >= wb.minX - 1e-9 && p.x <= wb.maxX + 1e-9 && p.z >= wb.minZ - 1e-9 && p.z <= wb.maxZ + 1e-9), chunkCovers: R.minCx * CS <= wb.minX && (R.maxCx + 1) * CS >= wb.maxX && R.minCz * CS <= wb.minZ && (R.maxCz + 1) * CS >= wb.maxZ }

    // 6) 海裡沒有樹：整塊都在海上的區塊（9 個取樣點都在 SEA 裡）沒有樹；所有區塊的任何裝飾（樹、邊界樹、山壁、石頭、草…）都不在海上，
    //    樹離岸線至少 3 m（留一條沙灘）。跨在岸線上的區塊，陸地那一半照常長樹。
    const seaChunks = []
    let decoInSea = 0
    let treesAtShore = 0
    const KINDS = ['trees', 'rocks', 'grass', 'flowers', 'ferns', 'crystals', 'shrooms', 'borderTrees', 'cliffs']
    const allSea = (cx, cz) => [0, 0.5, 1].every((fx) => [0, 0.5, 1].every((fz) => G.pointInPolygon((cx + fx) * CS, (cz + fz) * CS, sea)))
    if (sea.length >= 3) {
      const sb = G.polyBox(sea)
      for (const [cx, cz] of allChunks) {
        if ((cx + 1) * CS < sb.minX || cx * CS > sb.maxX || (cz + 1) * CS < sb.minZ || cz * CS > sb.maxZ) continue
        const f = FL.generateFlora(cx, cz)
        if (allSea(cx, cz)) seaChunks.push({ cx, cz, trees: f.trees })
        for (const k of KINDS) for (const t of f[k]) if (G.pointInPolygon(t.x, t.z, sea)) decoInSea++
        for (const t of f.trees) if (G.distToPolygon(t.x, t.z, sea) < 3) treesAtShore++
      }
    }
    out.seaFlora = { seaChunks: seaChunks.length, withTrees: seaChunks.filter((c) => c.trees.length > 0).length, decoInSea, treesAtShore }

    // 7) 遠景地標有碰撞（塔的台地、古堡的山丘、巨樹的樹幹中心不能走）
    out.landmarkBlocked = { tower: idx.blockedAt(10, -205, 0.1), castle: idx.blockedAt(170, -36, 0.1), tree: idx.blockedAt(-162, -2, 0.1) }

    // 8) 最終審查 I1：古堡山丘的碰撞貼著看得到的山腳（橢圓）。山腳外 1 m 一圈（沿法線）完全不擋，內縮 1 m 一圈完全擋住；
    //    審查實測的幾個點（長軸外 31～33.5 m、側邊 (28,±11)、(30,8)）也要能走。座標是山丘本地座標，轉世界座標的公式和 scene/Vista.tsx 的 group 一樣
    {
      const cv = T.VISTA.castle
      const A = T.CASTLE_HILL.a
      const B = T.CASTLE_HILL.b
      const cos = Math.cos(cv.rot)
      const sin = Math.sin(cv.rot)
      const toWorld = (lx, lz) => ({ x: cv.x + lx * cos + lz * sin, z: cv.z - lx * sin + lz * cos })
      // 只看山丘自己的碰撞（帶高度 h 的圓、圓心在山丘附近）：山丘旁隨機長出來的石頭樹木不算，不然會把別人的碰撞誤判成隱形牆。
      // 判定跟尋路一樣：點離圓心 < 半徑 + 0.44（pathfinding.ts 的 CLEARANCE，角色半徑再留一點）就算擋住
      const hill = window.__sw.worldData.COLLIDERS.filter((c) => c.kind === 'circle' && c.h && Math.hypot(c.x - cv.x, c.z - cv.z) < A + 5)
      const blockedLocal = (lx, lz) => {
        const p = toWorld(lx, lz)
        return hill.some((c) => Math.hypot(p.x - c.x, p.z - c.z) < c.r + 0.44)
      }
      const ringAt = (off) => {
        const pts = []
        for (let i = 0; i < 360; i++) {
          const t = (i / 360) * Math.PI * 2
          let nx = Math.cos(t) / A
          let nz = Math.sin(t) / B
          const n = Math.hypot(nx, nz)
          nx /= n
          nz /= n
          pts.push([A * Math.cos(t) + nx * off, B * Math.sin(t) + nz * off])
        }
        return pts
      }
      const walkable = (lx, lz) => {
        const p = toWorld(lx, lz)
        return RS.inWalk(p.x, p.z)
      }
      const outPts = ringAt(1).filter(([x, z]) => walkable(x, z))
      const outBlocked = outPts.filter(([x, z]) => blockedLocal(x, z)).map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10])
      const inBlocked = ringAt(-1).filter(([x, z]) => !blockedLocal(x, z)).map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10])
      const probes = [[31, 0], [32, 0], [33, 0], [33.5, 0], [-31, 0], [-33.5, 0], [28, 11], [28, -11], [30, 8], [-28, 11], [-30, 8]]
      out.castleHill = {
        a: A,
        b: B,
        hillColliders: hill.length,
        outN: outPts.length,
        outBlocked: outBlocked.slice(0, 6),
        outBlockedN: outBlocked.length,
        inBlockedMissN: inBlocked.length,
        inMiss: inBlocked.slice(0, 6),
        probesBlocked: probes.filter(([x, z]) => walkable(x, z) && blockedLocal(x, z)),
        probesWalkable: probes.filter(([x, z]) => walkable(x, z)).length,
      }
    }
    return out
  })
  const names = ['地標在正確區域', '海岸', '海上不是區域', '新四區的名稱、種類、等級', '緩衝帶都是 road 且長 ≥ 30 m', '緩衝帶兩端各接一個區域', '山脈離區域 ≥ 60 m', '所有區塊地面高度有限', '海裡沒有樹', '遠景地標有碰撞']
  if (r.error) {
    for (const n of names) check(n, false, r.error)
  } else {
    check('地標在正確區域（星見塔在高原、古堡在荒原、巨樹在巨樹區）', r.landmarks.tower === 'highland' && r.landmarks.castle === 'wasteland' && r.landmarks.tree === 'worldtree', r.landmarks)
    check('海岸（150, 120）在星砂海岸', r.coast === 'coast', { got: r.coast })
    check('海上不是區域（SEA 多邊形的面積重心）', r.sea.n >= 3 && r.sea.inSea && r.sea.region === null, r.sea)
    check('新四區的名稱、種類（field）、等級範圍照設計', r.regionDefs.every(([, ok]) => ok), r.regionDefs)
    check('緩衝帶都是 road、沒有等級，且長 ≥ 30 m', r.roads.every((x) => x.kind === 'road' && x.levels === null && x.len >= 30), r.roads.map((x) => [x.id, x.kind, x.levels, x.len]))
    check('緩衝帶兩端各接一個區域（只接兩區；中線在帶內；過了兩端分別是預期的區域）', r.roads.every((x) => JSON.stringify(x.others) === JSON.stringify([...x.want].sort()) && x.inside && JSON.stringify(x.ends) === JSON.stringify(x.want)), r.roads)
    check('山脈離區域 ≥ 60 m、不在海上', r.peaks.n >= 20 && r.peaks.near.length === 0 && r.peaks.inSea === 0, r.peaks)
    check('所有區塊地面高度有限（CHUNK_RANGE 內每區塊 9 點）', r.ground.bad.length === 0 && r.ground.chunks > 500, r.ground)
    check('世界外框涵蓋所有區域，區塊範圍涵蓋世界外框', r.box.covers && r.box.chunkCovers, r.box)
    check('海裡沒有樹（整塊在海上的區塊沒有樹，任何裝飾都不在海上，樹離岸線 ≥ 3 m）', r.seaFlora.seaChunks > 0 && r.seaFlora.withTrees === 0 && r.seaFlora.decoInSea === 0 && r.seaFlora.treesAtShore === 0, r.seaFlora)
    check('遠景地標有碰撞（塔、古堡、巨樹的中心不能走）', r.landmarkBlocked.tower && r.landmarkBlocked.castle && r.landmarkBlocked.tree, r.landmarkBlocked)
    const ch = r.castleHill
    check('古堡山丘的碰撞貼著山腳：腳外 1 m 一圈（可走的部分）完全不擋、腳內 1 m 一圈完全擋住，長軸外 31～33.5 m 與側邊 (28,±11)、(30,8) 都能走', ch.hillColliders === 71 && ch.outN >= 300 && ch.outBlockedN === 0 && ch.inBlockedMissN === 0 && ch.probesBlocked.length === 0 && ch.probesWalkable >= 8, ch)
  }

  // 遠近切換與截圖：四區各一張、從村子往北看星見塔一張（docs/world-qa/frontier-*.png）；順便記下畫面的 draw call 數
  const OUT = fileURLToPath(new URL('../../docs/world-qa/', import.meta.url))
  mkdirSync(OUT, { recursive: true })
  await page.evaluate(() => {
    const sw = window.__sw
    sw.combat.hush = 9999
  })
  const vistaState = () =>
    page.evaluate(() => {
      const o = {}
      for (const k of ['tower', 'castle', 'tree']) {
        const far = window.__sw.scene.getObjectByName(`vista-far-${k}`)
        const near = window.__sw.scene.getObjectByName(`vista-near-${k}`)
        o[k] = far && near ? (near.visible && !far.visible ? 'near' : far.visible && !near.visible ? 'far' : 'both') : 'missing'
      }
      return o
    })
  // 這幾張是構圖用的參考圖，不是玩家的視角：主角照常傳送（遠近切換看主角的位置），鏡頭換成離地幾公尺、平視地標的低角度
  // （只在拍這一張時把 renderer 的 render 包一層換掉鏡頭）。玩家鏡頭的俯角至少約 14.3°，塔頂與星晶會在畫面上緣外，
  // 所以「從村子往北看得到塔」由 vista-player 區段用真實鏡頭檢查；這張保留的是整座塔（含塔頂星晶）落在山口裡的樣子。
  // 從村子往北看塔：鏡頭站在村子北緣的隘口缺口、離地 8 m。
  const SHOTS = [
    ['frontier-tower-from-village', { x: 4, z: -21, yaw: 0, dist: 8 }, { pos: [6.1, 8, -22], look: [10, 22, -205] }],
    ['frontier-highland', { x: 6, z: -168, yaw: 0, dist: 14 }, { pos: [-2, 6, -150], look: [10, 16, -205] }],
    ['frontier-wasteland', { x: 130, z: -22, yaw: -Math.PI / 2, dist: 14 }, { pos: [118, 7, -12], look: [170, 8, -36] }],
    ['frontier-coast', { x: 160, z: 118, yaw: Math.PI * 0.85, dist: 14 }, { pos: [140, 6, 100], look: [205, 0, 150] }],
    ['frontier-worldtree', { x: -128, z: -2, yaw: Math.PI / 2, dist: 14 }, { pos: [-112, 7, 8], look: [-162, 20, -2] }],
  ]
  const setCam = (cam) =>
    page.evaluate((cam) => {
      const gl = window.__sw.gl
      if (!cam) {
        if (gl.__qaRender) gl.render = gl.__qaRender
        delete gl.__qaRender
        return
      }
      gl.__qaRender ??= gl.render
      gl.render = function (scene, camera) {
        camera.position.set(...cam.pos)
        camera.lookAt(...cam.look)
        camera.updateMatrixWorld()
        return gl.__qaRender.call(this, scene, camera)
      }
    }, cam ?? null)
  const shots = {}
  for (const [name, v, cam] of SHOTS) {
    await teleportView(page, v)
    if (cam) {
      await setCam(cam)
      await page.waitForTimeout(800)
    }
    shots[name] = { vista: await vistaState(), calls: await page.evaluate(() => window.__sw.gl.info.render.calls) }
    await page.screenshot({ path: OUT + name + '.png' })
    if (cam) await setCam(null)
  }
  console.log('frontier 截圖（draw calls、遠近）:', JSON.stringify(shots))
  const v = (n) => shots[n].vista
  check('遠景地標：在村子時三個都是遠景版本', ['tower', 'castle', 'tree'].every((k) => v('frontier-tower-from-village')[k] === 'far'), v('frontier-tower-from-village'))
  check('遠景地標：走到 60 m 內換成近景版本（塔、古堡、巨樹）', v('frontier-highland').tower === 'near' && v('frontier-wasteland').castle === 'near' && v('frontier-worldtree').tree === 'near' && v('frontier-highland').castle === 'far', { highland: v('frontier-highland'), wasteland: v('frontier-wasteland'), worldtree: v('frontier-worldtree') })
  await page.context().close()
}

// ── vista-player：玩家真的用得到的鏡頭看遠景地標（不覆寫鏡頭） ──
// 沉浸模式、滾輪小步拉到最遠（不切到探索模式）、右鍵往上拖把俯角壓到最低（和玩家同一條輸入路徑），面向地標。
// 「看得到」= 地標遠景網格的外框投影在畫面內，而且同一個鏡頭、同一幀把遠景網格藏起來再畫一次，兩張畫面有夠多像素不同
// （被樹、山壁、吃了霧的丘陵擋住的部分不會不同）。截圖存 docs/world-qa/vista-<地標>-player.png。
async function vistaPlayerSection() {
  const page = await newPage()
  await startGame(page)
  const OUT = fileURLToPath(new URL('../../docs/world-qa/', import.meta.url))
  mkdirSync(OUT, { recursive: true })
  await page.evaluate(() => {
    const sw = window.__sw
    sw.combat.hush = 9999
    sw.useGame.getState().setCamMode('immersive')
  })
  // 鏡頭在主角身後：yaw 0 = 往北看、−π/2 = 往東、π/2 = 往西
  const VIEWS = [
    { id: 'tower', shot: 'vista-tower-player', name: '星見塔', where: '村子北緣的隘口往北', at: { x: 6.1, z: -30 }, yaw: 0, must: true },
    { id: 'castle', shot: 'vista-castle-player', name: '古堡遺跡', where: '舊地圖東緣（東方街道口）往東', at: { x: 54, z: 3 }, yaw: -Math.PI / 2 },
    { id: 'tree', shot: 'vista-tree-player', name: '世界巨樹', where: '舊地圖西緣（西方林道口）往西', at: { x: -54, z: 20 }, yaw: Math.PI / 2 },
  ]
  const res = {}
  for (const v of VIEWS) {
    await teleportView(page, { x: v.at.x, z: v.at.z, yaw: v.yaw, dist: 8, tilt: 0 })
    // 滾輪拉遠：每次一小格，停在沉浸模式的最遠距離（再多會切到探索模式）
    await page.mouse.move(480, 300)
    for (let i = 0; i < 60; i++) {
      if ((await page.evaluate(() => window.__sw.cam.distT)) >= 12.9) break
      await page.mouse.wheel(0, 30)
      await page.waitForTimeout(30)
    }
    // 右鍵往上拖：俯角壓到最低（CameraRig 會夾在模式下限 − 0.1 rad）
    await page.mouse.move(480, 440)
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(480, 40, { steps: 12 })
    await page.mouse.up({ button: 'right' })
    await page.waitForTimeout(1800)
    res[v.id] = await page.evaluate((id) => {
      const sw = window.__sw
      const gl = sw.gl
      const scene = sw.scene
      const cam = sw.camera
      const far = scene.getObjectByName(`vista-far-${id}`)
      if (!far) return { error: 'no far mesh' }
      const V3 = cam.position.constructor
      const dir = cam.getWorldDirection(new V3())
      far.geometry.computeBoundingBox()
      const bb = far.geometry.boundingBox.clone().applyMatrix4(far.matrixWorld)
      let x0 = Infinity
      let x1 = -Infinity
      let y0 = Infinity
      let y1 = -Infinity
      for (const x of [bb.min.x, bb.max.x])
        for (const y of [bb.min.y, bb.max.y])
          for (const z of [bb.min.z, bb.max.z]) {
            const p = new V3(x, y, z).project(cam)
            x0 = Math.min(x0, p.x)
            x1 = Math.max(x1, p.x)
            y0 = Math.min(y0, p.y)
            y1 = Math.max(y1, p.y)
          }
      // 同一個鏡頭畫兩次（有／沒有遠景網格），比對像素
      const ctx = gl.getContext()
      const W = ctx.drawingBufferWidth
      const H = ctx.drawingBufferHeight
      const read = () => {
        const b = new Uint8Array(W * H * 4)
        ctx.readPixels(0, 0, W, H, ctx.RGBA, ctx.UNSIGNED_BYTE, b)
        return b
      }
      gl.setRenderTarget(null)
      gl.render(scene, cam)
      const a = read()
      const was = far.visible
      far.visible = false
      gl.render(scene, cam)
      const b = read()
      far.visible = was
      gl.render(scene, cam)
      let px = 0
      let strong = 0
      let sum = 0
      let top = H
      let bottom = -1
      let left = W
      let right = -1
      for (let i = 0; i < W * H; i++) {
        const d = Math.max(Math.abs(a[i * 4] - b[i * 4]), Math.abs(a[i * 4 + 1] - b[i * 4 + 1]), Math.abs(a[i * 4 + 2] - b[i * 4 + 2]))
        if (d < 12) continue
        px++
        sum += d
        if (d >= 40) strong++
        const y = H - 1 - Math.floor(i / W)
        const x = i % W
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
        left = Math.min(left, x)
        right = Math.max(right, x)
      }
      const r1 = (n) => Math.round(n * 10) / 10
      return {
        mode: sw.useGame.getState().camMode,
        dist: r1(sw.cam.dist),
        eff: r1(sw.cam.eff),
        pitch: r1((Math.asin(-dir.y) * 180) / Math.PI),
        camPos: [r1(cam.position.x), r1(cam.position.y), r1(cam.position.z)],
        farShown: was,
        onScreen: x1 > -1 && x0 < 1 && y1 > -1 && y0 < 1,
        // 外框的垂直範圍有幾成在畫面內（畫面頂端以上的部分看不到）
        inFrame: r1((Math.max(0, Math.min(1, y1) - Math.max(-1, y0)) / (y1 - y0)) * 100) / 100,
        px,
        strong,
        mean: px ? r1(sum / px) : 0,
        rect: px ? [left, top, right, bottom] : null,
        size: [W, H],
      }
    }, v.id)
    await page.screenshot({ path: OUT + v.shot + '.png' })
  }
  console.log('vista-player（真實鏡頭）:', JSON.stringify(res))
  // 沉浸模式俯角下限 20°，拖曳最多再減 0.1 rad（CameraRig.tsx）
  const minPitch = 20 - (0.1 * 180) / Math.PI
  for (const v of VIEWS) {
    const r = res[v.id]
    const realCam = !r.error && r.mode === 'immersive' && r.dist >= 12.8 && Math.abs(r.pitch - minPitch) < 0.4
    const seen = realCam && r.farShown && r.onScreen && r.px >= 400 && r.strong >= 150
    const label = `${v.name}：玩家鏡頭（沉浸模式、拉到最遠、俯角壓到最低）從${v.where}看得到（遠景網格在畫面內，未被擋住的像素 ≥ 400）`
    if (v.must) check(label, seen, r)
    else console.log(seen ? '（看得到）' : '（看不到）', label, JSON.stringify(r))
  }
  await page.context().close()
}

// ── gates：新區域的關卡（第二章完成＋主角等級），關卡改變時尋路快取更新、升級／劇情／讀檔都會刷新、靠近有提示 ──
async function gatesSection() {
  const page = await newPage()
  await startGame(page)
  const r = await page.evaluate(async () => {
    // 有狀態的模組（進度、關卡、碰撞、尋路、存檔）一律用遊戲自己的那一份（window.__sw）：
    // dev server 熱更新過的檔案，遊戲載入的網址會帶 ?t=…，這裡另外 import 會拿到另一份互不相通的模組
    const sw = window.__sw
    let F, NAV, W, T, RS, P, SV
    try {
      F = sw.frontier
      NAV = sw.nav
      W = sw.worldData
      P = sw.prog
      SV = sw.save
      if (!F || !W) throw new Error('window.__sw 沒有 frontier／worldData')
      T = await import('/src/data/terrain.ts')
      RS = await import('/src/data/regionShapes.ts')
    } catch (e) {
      return { error: String(e && e.message ? e.message : e) }
    }
    const out = {}
    const guard = (key, f) => {
      try {
        out[key] = f()
      } catch (e) {
        out[key] = { error: String(e && e.stack ? e.stack : e) }
      }
    }
    const cls = sw.combat.units[0].classId
    const setState = (step, lv) => {
      sw.progress.story.step = step
      sw.progress.members[cls].level = lv
      sw.progress.members[cls].exp = 0
      F.refreshFrontier()
    }
    const path = (a, b) => !!NAV.findPath(a, b)
    const gate = (id) => T.FRONTIER_GATES.find((g) => g.id === id)
    /** 關卡位置有沒有被擋住（關著的關卡在 DYNAMIC 裡；窄口 6 m 寬，開著時中心是空的） */
    const shut = (id) => NAV.isBlockedAt(gate(id).x, gate(id).z)
    out.data = T.FRONTIER_GATES.map((g) => [g.id, g.region, g.minLevel, RS.regionAtStrict(g.x, g.z)])

    // 1) 開放條件
    guard('cond', () => {
      setState('c2_boss', 50)
      const preC2 = F.frontierOpen('gate_highland')
      setState('c2_done', 12)
      const lv12 = F.frontierOpen('gate_highland')
      setState('c2_done', 13)
      const lv13 = F.frontierOpen('gate_highland')
      const others13 = ['gate_wasteland', 'gate_coast', 'gate_worldtree'].map((id) => F.frontierOpen(id))
      setState('c2_done', 39)
      const all39 = T.FRONTIER_GATES.map((g) => F.frontierOpen(g.id))
      return { preC2, lv12, lv13, others13, all39 }
    })

    // 2) 尋路：關著找不到路；同一次執行裡打開（走正式的升級流程 addExp，不手動刷新）後找得到（尋路快取跟著 DYNAMIC.version 更新）
    const HIGHLAND_PT = { x: 6, z: -170 }
    guard('path', () => {
      setState('c2_done', 12)
      const v0 = W.DYNAMIC.version
      const closed = path(W.SPAWN, HIGHLAND_PT)
      const shutBefore = shut('gate_highland')
      P.addExp(cls, P.expToNext(12))
      return { closed, shutBefore, level: sw.progress.members[cls].level, bumped: W.DYNAMIC.version > v0, shutAfter: shut('gate_highland'), open: path(W.SPAWN, HIGHLAND_PT) }
    })

    // 3) 劇情推進到第二章完成時刷新（不手動呼叫 refreshFrontier）
    guard('story', () => {
      setState('c2_boss', 50)
      const before = shut('gate_highland')
      P.setStoryStep('c2_done')
      return { before, after: shut('gate_highland'), step: sw.progress.story.step }
    })

    // 4) 讀檔後刷新：存一個 c2_done、LV.21 的檔，目前狀態改回關著，讀檔套用後荒原的關卡要打開
    guard('load', () => {
      SV.setActiveSlot(1)
      setState('c2_done', 21)
      SV.writeSave({ name: '測試', gender: 'girl', classId: cls }, { x: W.SPAWN.x, z: W.SPAWN.z }, 'overworld', null)
      setState('c2_boss', 1)
      const before = shut('gate_wasteland')
      const d = SV.readSave(1)
      SV.applySave(d)
      const res = { before, after: shut('gate_wasteland'), coastStill: shut('gate_coast'), level: sw.progress.members[cls].level }
      localStorage.removeItem('starwish.save.v1')
      return res
    })

    // 5) 全部打開：從出生點走得到四個新區域
    guard('reach', () => {
      setState('c2_done', 50)
      const deep = (id) => {
        const poly = RS.REGION_SHAPES[id]
        let best = null
        const xs = poly.map((p) => p.x)
        const zs = poly.map((p) => p.z)
        for (let x = Math.min(...xs); x <= Math.max(...xs); x += 4)
          for (let z = Math.min(...zs); z <= Math.max(...zs); z += 4) {
            if (RS.regionAtStrict(x, z) !== id || NAV.isBlockedAt(x, z)) continue
            let d = Infinity
            for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
              const a = poly[j]
              const b = poly[i]
              const dx = b.x - a.x
              const dz = b.z - a.z
              const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)))
              d = Math.min(d, Math.hypot(x - a.x - t * dx, z - a.z - t * dz))
            }
            if (!best || d > best.d) best = { x, z, d }
          }
        return best
      }
      return ['highland', 'wasteland', 'coast', 'worldtree'].map((id) => {
        const c = deep(id)
        const t0 = performance.now()
        const ok = !!c && path(W.SPAWN, c)
        return [id, ok, c && [c.x, c.z], Math.round(performance.now() - t0)]
      })
    })

    // 6) 關著的關卡：旁邊有告示牌（DRAW_NOTICE 的方式），寫著「推薦 LV.xx，完成第二章後開放」；打開後告示牌拿掉
    guard('notice', () => {
      setState('c2_done', 12)
      const list = sw.story.interactables()
      const ns = T.FRONTIER_GATES.map((g) => [g.id, list.find((it) => it.kind === 'notice' && it.id.includes(g.id))])
      setState('c2_done', 50)
      const after = sw.story.interactables().filter((it) => it.kind === 'notice' && T.FRONTIER_GATES.some((g) => it.id.includes(g.id))).length
      setState('c2_done', 12)
      return { found: ns.map(([id, it]) => [id, !!it, it && it.name, it && [Math.round(it.x * 10) / 10, Math.round(it.z * 10) / 10], it && RS.regionAtStrict(it.x, it.z)]), after }
    })
    return out
  })
  const names = ['關卡資料', '第二章前關卡關閉', 'c2_done、LV.12 高原關閉', 'c2_done、LV.13 高原開放', '關卡關閉時找不到路到高原', '打開後重新找得到路（快取更新）', '劇情推進時刷新', '讀檔後刷新', '開放後四區都走得到', '關著的關卡旁有告示牌']
  if (r.error) {
    for (const n of names) check(n, false, r.error)
  } else {
    const ok = (o) => o && !o.error
    const WANT = [
      ['gate_highland', 'highland', 13, 'pass_north'],
      ['gate_wasteland', 'wasteland', 21, 'road_east'],
      ['gate_coast', 'coast', 29, 'path_coast'],
      ['gate_worldtree', 'worldtree', 39, 'road_west'],
    ]
    check('關卡資料：id、區域、minLevel 13／21／29／39，關卡在通往該區的緩衝帶上', JSON.stringify(r.data) === JSON.stringify(WANT), r.data)
    check('第二章前關卡關閉（LV.50 也一樣）', ok(r.cond) && r.cond.preC2 === false, r.cond)
    check('c2_done、LV.12 高原關閉', ok(r.cond) && r.cond.lv12 === false, r.cond)
    check('c2_done、LV.13 高原開放（荒原、海岸、巨樹還關著）', ok(r.cond) && r.cond.lv13 === true && r.cond.others13.every((x) => x === false), r.cond)
    check('c2_done、LV.39 四道關卡都開放', ok(r.cond) && r.cond.all39.every((x) => x === true), r.cond)
    check('關卡關閉時找不到路到高原（關卡位置被擋住）', ok(r.path) && r.path.closed === false && r.path.shutBefore === true, r.path)
    check('升級（addExp）到 LV.13 時自動刷新：DYNAMIC.version 遞增、關卡不再擋路', ok(r.path) && r.path.level === 13 && r.path.bumped && r.path.shutAfter === false, r.path)
    check('打開後重新找得到路（快取更新）', ok(r.path) && r.path.open === true, r.path)
    check('劇情推進到 c2_done 時自動刷新', ok(r.story) && r.story.before === true && r.story.after === false && r.story.step === 'c2_done', r.story)
    check('讀檔後刷新（存檔 c2_done、LV.21 → 荒原開放、海岸仍關）', ok(r.load) && r.load.before === true && r.load.after === false && r.load.coastStill === true && r.load.level === 21, r.load)
    check('開放後四區都走得到（從出生點尋路）', ok(r.reach) && r.reach.every(([, ok]) => ok), r.reach)
    check('關著的關卡旁有告示牌（推薦 LV.xx，完成第二章後開放），在舊區域那一側；打開後拿掉', ok(r.notice) && r.notice.found.every(([, has, name]) => has && /推薦 LV\.\d+，完成第二章後開放/.test(name)) && r.notice.after === 0, r.notice)
  }

  // 靠近關著的高原關卡：HUD 提示出現推薦等級；讀告示牌的對話也寫著同樣的條件
  const spot = await page.evaluate(() => {
    const it = window.__sw.story.interactables().find((i) => i.kind === 'notice' && i.id.includes('gate_highland'))
    return it ? { x: it.x, z: it.z + 0.8 } : null
  })
  let hint = { error: 'no notice' }
  if (spot) {
    await teleportView(page, { x: spot.x, z: spot.z })
    await page.waitForFunction(() => /推薦/.test(window.__sw.useGame.getState().hint ?? ''), null, { timeout: 8000 }).catch(() => {})
    hint = await page.evaluate(() => {
      const sw = window.__sw
      const hintText = sw.useGame.getState().hint
      const it = sw.story.interactables().find((i) => i.kind === 'notice' && i.id.includes('gate_highland'))
      sw.story.interactWith(it.id)
      const dlg = sw.useGame.getState().dialog
      const lines = dlg ? dlg.lines.join(' ') : ''
      sw.useGame.setState({ dialog: null })
      return { hint: hintText, lines }
    })
  }
  check('靠近關著的關卡：提示「推薦 LV.13，完成第二章後開放」（HUD 提示與告示牌內容）', !hint.error && /推薦 LV\.13，完成第二章後開放/.test(hint.hint ?? '') && /推薦 LV\.13，完成第二章後開放/.test(hint.lines), hint)
  await page.context().close()

  await checkLoad()
}

// ── content：新四區的內容（營地、精英、首領、寶箱、營火、預留空地）與全世界的內容規則（分隔、等級、顏色、體型） ──
async function contentSection() {
  const page = await newPage()
  await startGame(page)
  const r = await page.evaluate(async ({ ownSrc }) => {
    const sw = window.__sw
    const out = {}
    const guard = async (key, f) => {
      try {
        out[key] = await f()
      } catch (e) {
        out[key] = { error: String(e && e.stack ? e.stack : e) }
      }
    }
    let FR, RS, REG, T, CASTLE, CFG, FL, EN, P
    const W = sw.worldData
    const NAV = sw.nav
    const F = sw.frontier
    try {
      FR = await import('/src/data/frontier.ts')
      RS = await import('/src/data/regionShapes.ts')
      REG = await import('/src/data/regions.ts')
      T = await import('/src/data/terrain.ts')
      CASTLE = await import('/src/data/castle.ts')
      CFG = await import('/src/world/config.ts')
      FL = await import('/src/world/flora.ts')
      EN = await import('/src/scene/Enemy.tsx')
      P = sw.prog
    } catch (e) {
      return { error: String(e && e.message ? e.message : e) }
    }
    const ownEdge = new Function('return ' + ownSrc)()
    const NEW4 = ['highland', 'wasteland', 'coast', 'worldtree']
    const cls = sw.combat.units[0].classId
    const regionOf = (o) => RS.regionAtStrict(o.x, o.z)
    const r1 = (v) => Math.round(v * 10) / 10
    const setState = (step, lv) => {
      sw.progress.story.step = step
      sw.progress.members[cls].level = lv
      sw.progress.members[cls].exp = 0
      F.refreshFrontier()
    }

    // 1) 每區的數量：營地、精英、首領、寶箱、營火、預留空地
    out.counts = Object.fromEntries(
      NEW4.map((id) => [
        id,
        {
          camps: W.CAMPS.filter((c) => regionOf(c) === id && (c.tier ?? 'normal') === 'normal').length,
          elites: W.CAMPS.filter((c) => regionOf(c) === id && c.tier === 'elite' && c.count === 1).length,
          bosses: W.AREA_BOSSES.filter((b) => regionOf(b) === id).length,
          bossLevels: W.AREA_BOSSES.filter((b) => regionOf(b) === id)
            .map((b) => b.level)
            .sort((a, b) => a - b),
          bossTiers: W.AREA_BOSSES.filter((b) => regionOf(b) === id)
            .map((b) => b.tier)
            .sort(),
          chests: W.CHESTS.filter((c) => regionOf(c) === id).length,
          chestRegion: W.CHESTS.filter((c) => c.region === id).length,
          fires: T.CAMPFIRES.filter((c) => regionOf(c) === id).length,
          fireFrom: T.CAMPFIRES.filter((c) => regionOf(c) === id).map((c) => c.from),
          clears: FR.RESERVED_CLEARINGS.filter((c) => c.region === id && regionOf(c) === id).length,
        },
      ]),
    )
    out.merged = {
      camps: FR.FRONTIER_CAMPS.every((c) => W.CAMPS.some((x) => x.id === c.id)),
      bosses: FR.FRONTIER_BOSSES.every((c) => W.AREA_BOSSES.some((x) => x.id === c.id)),
      chests: FR.FRONTIER_CHESTS.every((c) => W.CHESTS.some((x) => x.id === c.id)),
      uniqueIds: new Set([...W.CAMPS, ...W.AREA_BOSSES, ...W.CHESTS, ...T.CAMPFIRES].map((x) => x.id)).size === W.CAMPS.length + W.AREA_BOSSES.length + W.CHESTS.length + T.CAMPFIRES.length,
    }

    // 2) 等級：每個營地、精英在所屬區域的範圍內（含每三隻一隻的 +1）；涵蓋範圍；從入口往深處遞增
    const inBand = (band, lv) => !!band && lv >= band[0] && lv <= band[1]
    out.band = W.MONSTERS.filter((m) => !inBand(REG.REGIONS[RS.regionAt(m.x, m.z)].levels, m.level)).map((m) => [m.id, m.level, RS.regionAt(m.x, m.z)])
    out.monsters = W.MONSTERS.length
    // 入口 = 關卡後面的區域邊界中點（緩衝帶接上區域的那一邊）
    const ENTRY = { highland: { x: 15, z: -150 }, wasteland: { x: 95, z: 4 }, coast: { x: 143, z: 57 }, worldtree: { x: -95, z: 19 } }
    const pearson = (xs, ys) => {
      const n = xs.length
      const mx = xs.reduce((a, b) => a + b, 0) / n
      const my = ys.reduce((a, b) => a + b, 0) / n
      let sxy = 0, sxx = 0, syy = 0
      for (let i = 0; i < n; i++) (sxy += (xs[i] - mx) * (ys[i] - my)), (sxx += (xs[i] - mx) ** 2), (syy += (ys[i] - my) ** 2)
      return sxy / Math.sqrt(sxx * syy)
    }
    out.rise = NEW4.map((id) => {
      const band = REG.REGIONS[id].levels
      const camps = W.CAMPS.filter((c) => regionOf(c) === id && (c.tier ?? 'normal') === 'normal')
      const ms = W.MONSTERS.filter((m) => regionOf(m) === id)
      const d = camps.map((c) => Math.hypot(c.x - ENTRY[id].x, c.z - ENTRY[id].z))
      return { id, band, r: r1(pearson(d, camps.map((c) => c.level)) * 100) / 100, minCamp: Math.min(...camps.map((c) => c.level)), maxMonster: Math.max(...ms.map((m) => m.level)), minMonster: Math.min(...ms.map((m) => m.level)) }
    })

    // 3) 規則 1、2：不同區域的營地與首領中心 ≥ 40 m；營地離自己區域的邊界 ≥ 10 m。規則 4：緩衝帶沒有營地與首領
    const items = [...W.CAMPS.map((c) => ({ id: c.id, x: c.x, z: c.z })), ...W.AREA_BOSSES.map((b) => ({ id: b.id, x: b.x, z: b.z }))]
    for (const it of items) it.region = RS.regionAt(it.x, it.z)
    const v1 = []
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i]
        const b = items[j]
        const d = Math.hypot(a.x - b.x, a.z - b.z)
        if (a.region !== b.region && d < 40) v1.push([a.id, b.id, r1(d)])
      }
    out.v1 = v1
    out.v2 = W.CAMPS.map((c) => [c.id, RS.regionAt(c.x, c.z), r1(ownEdge(RS, RS.regionAt(c.x, c.z), c.x, c.z).d)]).filter(([, , d]) => d < 10)
    out.roadHas = items.filter((c) => REG.REGIONS[c.region].kind === 'road').map((c) => c.id)
    out.items = items.length
    // 規則 5：同一區的營地一隻一隻拉，兩個營地不能近到一次拉到（新四區；舊區的營地不在這次調整範圍）。
    // 北境林道的 p1、p2 只隔 9 m：往西會離河 < 10 m、往東會離石環的 r2 與 Boss < 40 m，放不下 16 m，所以只印出距離，不列入檢查
    out.spacing = []
    const spaced = W.CAMPS.filter((c) => NEW4.includes(RS.regionAt(c.x, c.z)))
    for (let i = 0; i < spaced.length; i++)
      for (let j = i + 1; j < spaced.length; j++) {
        const d = Math.hypot(spaced[i].x - spaced[j].x, spaced[i].z - spaced[j].z)
        if (d < 16) out.spacing.push([spaced[i].id, spaced[j].id, r1(d)])
      }
    const p1 = W.CAMPS.find((c) => c.id === 'p1')
    const p2 = W.CAMPS.find((c) => c.id === 'p2')
    out.northwoods = r1(Math.hypot(p1.x - p2.x, p1.z - p2.z))
    // 營地、首領、寶箱、營火不卡在碰撞裡、不貼著地標（星見塔、古堡山丘、世界巨樹、斷牆：feature 的範圍再留 2.4 m，和營地的圈一樣大）
    const spots = [
      ...W.CAMPS.filter((c) => NEW4.includes(RS.regionAt(c.x, c.z))).map((c) => ['camp', c.id, c.x, c.z]),
      ...W.AREA_BOSSES.filter((c) => NEW4.includes(RS.regionAt(c.x, c.z))).map((c) => ['boss', c.id, c.x, c.z]),
      ...W.CHESTS.filter((c) => c.region).map((c) => ['chest', c.id, c.x, c.z]),
      ...T.CAMPFIRES.filter((c) => c.from === 'c2_done').map((c) => ['fire', c.id, c.x, c.z]),
    ]
    // 營火自己就是 feature（CAMPFIRES 的圈），所以只檢查營地、首領、寶箱
    out.nearFeature = spots.filter(([k, , x, z]) => k !== 'fire' && W.inFeature(x, z, 2.4)).map(([k, id]) => [k, id])
    out.stuck = [
      ...W.MONSTERS.filter((m) => NAV.isBlockedAt(m.x, m.z)).map((m) => m.id),
      ...spots.filter(([k, , x, z]) => (k === 'boss' || k === 'fire') && NAV.isBlockedAt(x, z)).map(([, id]) => id),
    ]

    // 4) 名字：不和古堡的六隻 Boss 重複；顏色：全世界每個營地與首領都是 6 位數十六進位
    const castleNames = CASTLE.CASTLE_BOSSES.map((b) => b.name)
    const names = [...W.CAMPS.flatMap((c) => c.kinds.map((k) => k.name)), ...W.AREA_BOSSES.map((b) => b.name)]
    out.names = { castle: castleNames, clash: names.filter((n) => castleNames.includes(n)), newNames: [...new Set([...FR.FRONTIER_CAMPS.flatMap((c) => c.kinds.map((k) => k.name)), ...FR.FRONTIER_BOSSES.map((b) => b.name)])].length }
    const HEX = /^#[0-9a-fA-F]{6}$/
    out.colors = [...W.CAMPS.flatMap((c) => c.kinds.map((k) => [c.id, k.color])), ...W.AREA_BOSSES.map((b) => [b.id, b.color])].filter(([, col]) => !HEX.test(col))

    // 5) 星砂海岸有貼著岸線的空地（中心在海岸區域內、離海 ≤ 3 m）
    out.coastClears = FR.RESERVED_CLEARINGS.filter((c) => c.region === 'coast').map((c) => [c.x, c.z, c.r, regionOf(c), r1(T.seaDist(c.x, c.z))])

    // 6) 預留空地：沒有樹、石頭、星晶、蘑菇（逐區塊生成的結果），沒有營地、首領、寶箱、營火，圓心與圓周都在保留區裡
    await guard('clears', () => {
      const CS = CFG.STREAM.chunkSize
      const bad = []
      for (const c of FR.RESERVED_CLEARINGS) {
        let deco = 0
        for (let cx = Math.floor((c.x - c.r) / CS); cx <= Math.floor((c.x + c.r) / CS); cx++)
          for (let cz = Math.floor((c.z - c.r) / CS); cz <= Math.floor((c.z + c.r) / CS); cz++) {
            const f = FL.generateFlora(cx, cz)
            for (const kind of ['trees', 'rocks', 'crystals', 'shrooms']) for (const t of f[kind]) if (Math.hypot(t.x - c.x, t.z - c.z) < c.r) deco++
          }
        const others = [...W.CAMPS, ...W.AREA_BOSSES, ...W.CHESTS, ...T.CAMPFIRES].filter((o) => Math.hypot(o.x - c.x, o.z - c.z) < c.r)
        const monsters = W.MONSTERS.filter((m) => Math.hypot(m.x - c.x, m.z - c.z) < c.r)
        let holes = 0
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2
          if (!W.isReserved(c.x + Math.cos(a) * (c.r - 0.2), c.z + Math.sin(a) * (c.r - 0.2), 0)) holes++
        }
        if (deco || others.length || monsters.length || holes || !W.isReserved(c.x, c.z, 0) || NAV.isBlockedAt(c.x, c.z)) bad.push([c.region, c.x, c.z, { deco, others: others.map((o) => o.id), monsters: monsters.length, holes }])
      }
      return { n: FR.RESERVED_CLEARINGS.length, bad }
    })

    // 7) 體型：等級再高也不會比 14 級的同階怪物大（state.ts 的 u.scale 與 Enemy.tsx 的 levelFactor 都要夾在 14 級）
    await guard('scale', () => {
      const TIER = { normal: 1, elite: 1.7, boss: 2.8 }
      const cap = (t) => TIER[t] * (1 + 13 * 0.12)
      const units = sw.combat.units.filter((u) => u.team === 'enemy' && u.respawns)
      const bigState = units.filter((u) => u.scale > cap(u.tier) + 1e-9).map((u) => [u.id, u.baseLevel, u.scale])
      const exact = units.filter((u) => Math.abs(u.scale - TIER[u.tier] * (1 + (Math.min(u.baseLevel, 14) - 1) * 0.12)) > 1e-9).map((u) => [u.id, u.baseLevel, u.scale])
      // 畫面上的大小：每個營地與首領的等級、階級、物種，量 levelFactor；14 級以上的和 14 級一模一樣
      const defs = [...W.MONSTERS, ...W.AREA_BOSSES]
      const bigView = []
      for (const d of defs) {
        const u = { baseLevel: d.level, tier: d.tier, species: d.species }
        const at14 = { ...u, baseLevel: 14 }
        const f = EN.levelFactor(u, EN.kindOf(u))
        const f14 = EN.levelFactor(at14, EN.kindOf(u))
        if (f > f14 + 1e-9 || (d.level >= 14 && Math.abs(f - f14) > 1e-9)) bigView.push([d.id, d.level, r1(f * 100) / 100, r1(f14 * 100) / 100])
      }
      // 沒有夾住就會超過的例子：50 級的野豬和 14 級的一樣大
      const boar = (lv) => ({ baseLevel: lv, tier: 'normal', species: 'boar' })
      const slime = (lv) => ({ baseLevel: lv, tier: 'normal', species: 'slime' })
      const capped = EN.levelFactor(boar(50), EN.kindOf(boar(50))) === EN.levelFactor(boar(14), EN.kindOf(boar(14))) && EN.levelFactor(slime(50), EN.kindOf(slime(50))) === EN.levelFactor(slime(14), EN.kindOf(slime(14)))
      // 14 級以下沒有變：1、6、10、14 級的史萊姆與野豬照舊公式
      const unchanged = [1, 6, 10, 14].every((lv) => Math.abs(EN.levelFactor(slime(lv), EN.kindOf(slime(lv))) - (1 + (lv - 1) * 0.12) * 1) < 1e-9)
      return { units: units.length, bigState, exact, bigView, defs: defs.length, capped, unchanged }
    })

    // 8) 關卡全開時，寶箱、營火、預留空地都走得到（從出生點尋路；寶箱本身有碰撞，找旁邊 1.4 m 的點）
    await guard('reach', () => {
      setState('c2_done', 50)
      const near = (p) => [[0, 1.4], [0, -1.4], [1.4, 0], [-1.4, 0]].some(([dx, dz]) => !!NAV.findPath(W.SPAWN, { x: p.x + dx, z: p.z + dz }))
      const bad = []
      for (const c of W.CHESTS.filter((c) => c.region)) if (!near(c)) bad.push(['chest', c.id])
      for (const c of T.CAMPFIRES.filter((c) => c.from === 'c2_done')) if (!NAV.findPath(W.SPAWN, { x: c.x, z: c.z })) bad.push(['fire', c.id])
      for (const c of FR.RESERVED_CLEARINGS) if (!NAV.findPath(W.SPAWN, { x: c.x, z: c.z })) bad.push(['clear', c.region, c.x, c.z])
      for (const b of W.AREA_BOSSES.filter((b) => NEW4.includes(RS.regionAt(b.x, b.z)))) if (!NAV.findPath(W.SPAWN, { x: b.x, z: b.z })) bad.push(['boss', b.id])
      return { bad, n: W.CHESTS.filter((c) => c.region).length + 4 + FR.RESERVED_CLEARINGS.length + 8 }
    })

    // 9) 新首領在所屬區域的關卡開放後才出現：先看解鎖判斷，再讓戰鬥推進一次，確認真的建出來
    await guard('unlock', () => {
      const bossIds = (id) => W.AREA_BOSSES.filter((b) => RS.regionAt(b.x, b.z) === id).map((b) => b.id)
      const unlocked = () => Object.fromEntries(NEW4.map((id) => [id, bossIds(id).every((b) => sw.story.areaBossUnlocked(b)) ? 'all' : bossIds(id).some((b) => sw.story.areaBossUnlocked(b)) ? 'some' : 'none']))
      const spawned = () => Object.fromEntries(NEW4.map((id) => [id, bossIds(id).filter((b) => sw.combat.units.some((u) => u.area === b)).length]))
      const res = {}
      setState('c2_boss', 50)
      res.preC2 = unlocked()
      setState('c2_done', 12)
      res.lv12 = unlocked()
      sw.sim.updateCombat(1.05)
      res.spawned12 = spawned()
      setState('c2_done', 21)
      res.lv21 = unlocked()
      sw.sim.updateCombat(1.05)
      res.spawned21 = spawned()
      setState('c2_done', 50)
      res.lv50 = unlocked()
      sw.sim.updateCombat(1.05)
      res.spawned50 = spawned()
      // 出現的首領等級是固定的資料等級
      res.levels = W.AREA_BOSSES.filter((b) => NEW4.includes(RS.regionAt(b.x, b.z))).every((b) => sw.combat.units.find((u) => u.area === b.id)?.level === b.level)
      return res
    })

    // 10) 寶箱獎勵：新四區的寶箱用所在區域的最高等級（史詩、傳說各一），舊寶箱照舊跟著主角等級
    await guard('chest', () => {
      setState('c2_done', 5)
      // openChest 的「主角等級 +1」讀的是戰鬥單位的等級
      sw.combat.units[0].level = 5
      const open = (id) => {
        const before = sw.progress.inventory.length
        const gold = sw.progress.gold
        sw.story.interactWith(id)
        const item = sw.progress.inventory[sw.progress.inventory.length - 1]
        return { got: sw.progress.inventory.length === before + 1, level: item && item.level, quality: item && item.quality, slot: item && item.slot, gold: sw.progress.gold - gold }
      }
      const res = { old: open('c_meadow') }
      for (const id of NEW4) {
        const ids = W.CHESTS.filter((c) => c.region === id).map((c) => c.id)
        res[id] = ids.map(open)
      }
      return res
    })
    return out
  }, { ownSrc: ownEdge.toString() })

  const EXPECT = { highland: [19, 22], wasteland: [27, 30], coast: [36, 40], worldtree: [46, 50] }
  const NEW4 = Object.keys(EXPECT)
  const names = [
    '營地 8～10、精英 2、首領 2（逐區）',
    '首領等級（逐區：中段精英、最深處 Boss）',
    '寶箱 2、營火 1（c2_done 解鎖）、預留空地 2～3（逐區）',
    '資料已併進 CAMPS／AREA_BOSSES／CHESTS，id 不重複',
    '野怪等級在區域範圍內（全世界）',
    '新四區的營地涵蓋區域的等級範圍、等級隨離入口越遠越高',
    '規則 1、2 全世界通過',
    '規則 4：緩衝帶沒有營地與首領',
    '規則 5：新四區同區營地互相 ≥ 16 m',
    '營地、首領、寶箱、營火不卡碰撞、不貼地標',
    '名字不和古堡 Boss 重複',
    '顏色全部是 6 位數十六進位（全世界）',
    '海岸有貼海的空地',
    '預留空地沒有樹石、營地、首領、寶箱、營火',
    '體型：等級夠高也不超過 14 級的大小',
    '寶箱與營火走得到（關卡全開）',
    '新首領在關卡開放後才出現',
    '寶箱獎勵用所在區域的最高等級',
  ]
  if (r.error) {
    for (const n of names) check(n, false, r.error)
  } else {
    const ok = (o) => o && !o.error
    const bad = NEW4.filter((id) => {
      const c = r.counts[id]
      return !(c.camps >= 8 && c.camps <= 10 && c.elites === 2 && c.bosses === 2)
    })
    check('營地 8～10、精英 2、首領 2（逐區）', bad.length === 0, Object.fromEntries(NEW4.map((id) => [id, [r.counts[id].camps, r.counts[id].elites, r.counts[id].bosses]])))
    const badLv = NEW4.filter((id) => JSON.stringify(r.counts[id].bossLevels) !== JSON.stringify(EXPECT[id]) || JSON.stringify(r.counts[id].bossTiers) !== JSON.stringify(['boss', 'elite']))
    check('首領等級（逐區：中段精英、最深處 Boss）', badLv.length === 0, Object.fromEntries(NEW4.map((id) => [id, r.counts[id].bossLevels])))
    const badMisc = NEW4.filter((id) => {
      const c = r.counts[id]
      return !(c.chests === 2 && c.chestRegion === 2 && c.fires === 1 && c.fireFrom[0] === 'c2_done' && c.clears >= 2 && c.clears <= 3)
    })
    check('寶箱 2、營火 1（c2_done 解鎖）、預留空地 2～3（逐區）', badMisc.length === 0, Object.fromEntries(NEW4.map((id) => [id, [r.counts[id].chests, r.counts[id].fires, r.counts[id].clears]])))
    check('資料已併進 CAMPS／AREA_BOSSES／CHESTS，id 不重複', r.merged.camps && r.merged.bosses && r.merged.chests && r.merged.uniqueIds, r.merged)
    check('野怪等級在區域範圍內（全世界）', r.band.length === 0 && r.monsters > 150, { checked: r.monsters, bad: r.band })
    check('新四區的營地涵蓋區域的等級範圍、等級隨離入口越遠越高', r.rise.every((x) => x.minCamp === x.band[0] && x.minMonster === x.band[0] && x.maxMonster >= x.band[1] - 1 && x.r >= 0.8), r.rise)
    check('規則 1、2 全世界通過', r.v1.length === 0 && r.v2.length === 0 && r.items >= 70, { items: r.items, v1: r.v1, v2: r.v2 })
    check('規則 4：緩衝帶沒有營地與首領', r.roadHas.length === 0, r.roadHas)
    check('規則 5：新四區同區營地互相 ≥ 16 m（北境林道 p1、p2 放不下，只印距離）', r.spacing.length === 0, { bad: r.spacing, northwoodsP1P2: r.northwoods })
    check('營地、首領、寶箱、營火不卡碰撞、不貼地標', r.nearFeature.length === 0 && r.stuck.length === 0, { nearFeature: r.nearFeature, stuck: r.stuck })
    check('名字不和古堡 Boss 重複', r.names.clash.length === 0 && r.names.newNames >= 20, r.names)
    check('顏色全部是 6 位數十六進位（全世界）', r.colors.length === 0, r.colors)
    check('海岸有貼海的空地（中心在海岸內、離海 ≤ 3 m）', r.coastClears.some(([, , , reg, sea]) => reg === 'coast' && sea >= 0 && sea <= 3), r.coastClears)
    check('預留空地沒有樹石、營地、首領、寶箱、營火，圓內都在保留區', ok(r.clears) && r.clears.bad.length === 0 && r.clears.n >= 8, r.clears)
    check('體型：等級夠高也不超過 14 級的大小（資料單位與畫面都是；14 級以下照舊）', ok(r.scale) && r.scale.bigState.length === 0 && r.scale.exact.length === 0 && r.scale.bigView.length === 0 && r.scale.capped && r.scale.unchanged && r.scale.units > 150, r.scale)
    check('寶箱與營火走得到（關卡全開，從出生點尋路；含預留空地與首領位置）', ok(r.reach) && r.reach.bad.length === 0, r.reach)
    const u = r.unlock
    const none = { highland: 'none', wasteland: 'none', coast: 'none', worldtree: 'none' }
    check(
      '新首領在關卡開放後才出現（第二章前、LV.12 都沒有；LV.21 只有高原與荒原；LV.50 全部；真的建出單位、等級固定）',
      ok(u) &&
        JSON.stringify(u.preC2) === JSON.stringify(none) &&
        JSON.stringify(u.lv12) === JSON.stringify(none) &&
        JSON.stringify(u.spawned12) === JSON.stringify({ highland: 0, wasteland: 0, coast: 0, worldtree: 0 }) &&
        JSON.stringify(u.lv21) === JSON.stringify({ highland: 'all', wasteland: 'all', coast: 'none', worldtree: 'none' }) &&
        JSON.stringify(u.spawned21) === JSON.stringify({ highland: 2, wasteland: 2, coast: 0, worldtree: 0 }) &&
        JSON.stringify(u.lv50) === JSON.stringify({ highland: 'all', wasteland: 'all', coast: 'all', worldtree: 'all' }) &&
        JSON.stringify(u.spawned50) === JSON.stringify({ highland: 2, wasteland: 2, coast: 2, worldtree: 2 }) &&
        u.levels,
      u,
    )
    const c = r.chest
    const TOP = { highland: 22, wasteland: 30, coast: 40, worldtree: 50 }
    check(
      '寶箱獎勵用所在區域的最高等級（第一個史詩、第二個傳說；舊寶箱還是主角等級 +1）',
      ok(c) && c.old.got && c.old.level === 6 && NEW4.every((id) => c[id].length === 2 && c[id].every((x, i) => x.got && x.level === TOP[id] && x.quality === 3 + i && x.gold === TOP[id] * 6)),
      c,
    )
  }
  await page.context().close()
}

// ── waypoints：傳送石（資料與位置、4 m 解鎖、傳送、復活點）、去過的區域、存檔（含舊存檔補區域）、讀檔當下的關卡 ──
async function waypointsSection() {
  const page = await newPage()
  await startGame(page)
  const r = await page.evaluate(async () => {
    // 有狀態的模組（進度、傳送石、碰撞、尋路、存檔）一律用遊戲自己的那一份（window.__sw），理由同 gates 區段
    const sw = window.__sw
    let W, WD, RS, RG, T, C, TOWN
    try {
      W = sw.waypoints
      if (!W) throw new Error('window.__sw 沒有 waypoints（src/game/waypoints.ts 不存在或沒有掛上去）')
      WD = await import('/src/data/waypoints.ts')
      RS = await import('/src/data/regionShapes.ts')
      RG = await import('/src/data/regions.ts')
      T = await import('/src/data/terrain.ts')
      C = await import('/src/data/classes.ts')
      TOWN = await import('/src/data/town.ts')
    } catch (e) {
      return { error: String(e && e.message ? e.message : e) }
    }
    const WORLD = sw.worldData
    const NAV = sw.nav
    const SV = sw.save
    const F = sw.frontier
    const KEY = 'starwish.save.v1'
    const out = {}
    const guard = async (key, f) => {
      try {
        out[key] = await f()
      } catch (e) {
        out[key] = { error: String(e && e.stack ? e.stack : e) }
      }
    }
    const h = sw.combat.units[0]
    const cls = h.classId
    const profile = { name: '測試', gender: 'girl', classId: cls }
    const r1 = (v) => Math.round(v * 10) / 10
    const near = (a, b, tol) => Math.hypot(a.x - b.x, a.z - b.z) <= tol
    const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
    const sorted = (a) => [...a].sort()
    const setState = (step, lv) => {
      sw.progress.story.step = step
      sw.progress.members[cls].level = lv
      sw.progress.members[cls].exp = 0
      F.refreshFrontier()
    }
    const place = (x, z) => {
      sw.runtime.player.x = x
      sw.runtime.player.z = z
      h.x = x
      h.z = z
    }
    const settle = async () => {
      for (let i = 0; i < 400 && (sw.mapState.loading || sw.stream.isPriming()); i++) await new Promise((res) => setTimeout(res, 50))
      return !sw.mapState.loading && !sw.stream.isPriming()
    }
    const wpOf = (id) => WD.WAYPOINTS.find((w) => w.id === id)
    const toast = () => sw.useGame.getState().toast

    // 1) 資料：每個非緩衝區域一座（共 10），id 是 wp_<區域 id>，緩衝帶沒有；星光村那座在廣場旁
    await guard('data', () => {
      const field = RG.REGION_IDS.filter((id) => RG.REGIONS[id].kind !== 'road')
      const roads = RG.REGION_IDS.filter((id) => RG.REGIONS[id].kind === 'road')
      const v = wpOf('wp_village')
      return {
        n: WD.WAYPOINTS.length,
        ids: sorted(WD.WAYPOINTS.map((w) => w.id)),
        want: sorted(field.map((id) => `wp_${id}`)),
        idOk: WD.WAYPOINTS.every((w) => w.id === `wp_${w.region}`),
        roads: roads.filter((id) => WD.WAYPOINTS.some((w) => w.region === id)),
        villageToPlaza: v && r1(Math.hypot(v.x - WORLD.PLAZA.x, v.z - WORLD.PLAZA.z)),
        plazaR: WORLD.PLAZA.r,
        radius: WD.WAYPOINT_UNLOCK_R,
        interval: WD.WAYPOINT_CHECK_S,
      }
    })

    // 2) 位置：在自己的區域裡、離邊界 5 m 以上；不卡碰撞（落點與周圍 1.6 m 都能站）；不壓在空地、房屋、河；離營地與區域首領 16 m 以上（出了怪物的視野）
    await guard('place', () => {
      const margins = { clear: 2, feature: -Infinity, keep: 2, house: 1.5, road: -Infinity, river: 2, town: 1 }
      const bad = { region: [], edge: [], blocked: [], ring: [], reserved: [], monster: [] }
      for (const w of WD.WAYPOINTS) {
        if (RS.regionAtStrict(w.x, w.z) !== w.region) bad.region.push(w.id)
        if (RS.edgeDist(w.x, w.z) > -5) bad.edge.push([w.id, r1(RS.edgeDist(w.x, w.z))])
        if (NAV.isBlockedAt(w.x, w.z) || NAV.isBlockedAt(w.x, w.z + WD.WAYPOINT_ARRIVE_DZ)) bad.blocked.push(w.id)
        for (let i = 0; i < 8; i++) if (NAV.isBlockedAt(w.x + Math.cos((i * Math.PI) / 4) * 1.6, w.z + Math.sin((i * Math.PI) / 4) * 1.6)) bad.ring.push([w.id, i])
        if (WORLD.reservedBy(w.x, w.z, margins)) bad.reserved.push(w.id)
        const md = Math.min(...WORLD.CAMPS.map((c) => Math.hypot(c.x - w.x, c.z - w.z)), ...WORLD.AREA_BOSSES.map((b) => Math.hypot(b.x - w.x, b.z - w.z)))
        if (md < 16) bad.monster.push([w.id, r1(md)])
      }
      return bad
    })

    // 3) 關卡全開，從出生點用尋路走得到每一座（走到落點）
    await guard('reach', () => {
      setState('c2_done', 50)
      return WD.WAYPOINTS.filter((w) => !NAV.findPath(WORLD.SPAWN, { x: w.x, z: w.z + WD.WAYPOINT_ARRIVE_DZ })).map((w) => w.id)
    })

    // 4) 4 m 內解鎖、4.5 m 不解鎖（逐座）
    await guard('radius', () => {
      const unlockedAt = (w, d) => {
        sw.progress.waypoints = []
        place(w.x + d, w.z)
        W.checkWaypoints()
        return sw.progress.waypoints.includes(w.id)
      }
      const bad = WD.WAYPOINTS.filter((w) => !(unlockedAt(w, 3.9) && !unlockedAt(w, 4.5))).map((w) => w.id)
      // 同時只解鎖靠近的那一座
      sw.progress.waypoints = []
      const v = wpOf('wp_valley')
      place(v.x, v.z)
      W.checkWaypoints()
      return { bad, only: eq(sw.progress.waypoints, ['wp_valley']) }
    })

    // 5) 解鎖時顯示訊息並存檔；再靠近不重複解鎖、不重複顯示；載入中不解鎖
    await guard('unlock', () => {
      const w = wpOf('wp_highland')
      sw.progress.waypoints = []
      localStorage.removeItem(KEY)
      place(w.x + 1, w.z)
      const t0 = toast()
      W.checkWaypoints()
      const t1 = toast()
      const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}')
      W.checkWaypoints()
      const t2 = toast()
      const res = { msg: t1 && t1.text, shown: !t1 || !t0 || t1.id !== t0.id, saved: saved.waypoints, again: t2 && t1 && t2.id === t1.id, count: sw.progress.waypoints.length }
      // 載入中：不解鎖
      sw.progress.waypoints = []
      sw.maps.setMapLoading(true)
      W.checkWaypoints()
      res.loadingBlocked = sw.progress.waypoints.length === 0
      sw.maps.setMapLoading(false)
      return res
    })

    // 6) 傳送成功（逐座）：落在石旁 3 m 內、清掉移動狀態、隊伍跟上、重新預載、落點可站、存了檔
    await guard('teleport', async () => {
      setState('c2_done', 50)
      sw.progress.waypoints = WD.WAYPOINTS.map((w) => w.id)
      const rows = []
      for (const w of WD.WAYPOINTS) {
        place(WORLD.SPAWN.x, WORLD.SPAWN.z)
        sw.runtime.path = [{ x: 1, z: 1 }]
        sw.runtime.approach = true
        const res = W.teleportTo(w.id)
        const p = sw.runtime.player
        const party = sw.combat.units.filter((u) => u.team === 'party')
        rows.push({
          id: w.id,
          res,
          d: r1(Math.hypot(p.x - w.x, p.z - w.z)),
          cleared: sw.runtime.path === null && sw.runtime.approach === false,
          party: party.every((u) => Math.hypot(u.x - p.x, u.z - p.z) < 6),
          priming: sw.stream.isPriming(),
          standable: !NAV.isBlockedAt(p.x, p.z),
          saved: near(JSON.parse(localStorage.getItem(KEY) ?? '{}').pos ?? { x: 1e9, z: 1e9 }, p, 0.01),
        })
        await settle()
      }
      return rows
    })

    // 7) 未解鎖不能傳（不存在的 id 也一樣），人不動
    await guard('locked', () => {
      sw.progress.waypoints = ['wp_valley']
      place(WORLD.SPAWN.x, WORLD.SPAWN.z)
      const a = W.teleportTo('wp_coast')
      const b = W.teleportTo('wp_nowhere')
      return { a, b, stayed: near(sw.runtime.player, WORLD.SPAWN, 0.01) }
    })

    // 8) 被精英追著不能傳（沿用 travel.ts 的 chased()）；一般怪追著不擋
    await guard('chased', async () => {
      sw.progress.waypoints = ['wp_meadow']
      place(WORLD.SPAWN.x, WORLD.SPAWN.z)
      const elite = sw.combat.units.find((u) => u.team === 'enemy' && u.alive && u.tier === 'elite' && u.tag === null)
      const normal = sw.combat.units.find((u) => u.team === 'enemy' && u.alive && u.tier === 'normal' && u.tag === null)
      if (!elite || !normal) return { error: '找不到精英或一般怪', elite: !!elite, normal: !!normal }
      elite.targetId = h.id
      const a = W.teleportTo('wp_meadow')
      const stayed = near(sw.runtime.player, WORLD.SPAWN, 0.01)
      const toastText = toast() && toast().text
      elite.targetId = null
      normal.targetId = h.id
      const b = W.teleportTo('wp_meadow')
      normal.targetId = null
      await settle()
      return { a, stayed, toastText, b }
    })

    // 9) 不能傳的情況：對話中、過場中、載入中、倒下、預載中、在城裡
    await guard('busy', async () => {
      sw.progress.waypoints = ['wp_meadow']
      place(WORLD.SPAWN.x, WORLD.SPAWN.z)
      const res = {}
      sw.useGame.setState({ dialog: { speaker: '測試', lines: ['你好'], index: 0 } })
      res.dialog = W.teleportTo('wp_meadow')
      sw.useGame.setState({ dialog: null })
      sw.cutscene.cutscene.state = 'active'
      res.cutscene = W.teleportTo('wp_meadow')
      sw.cutscene.cutscene.state = 'idle'
      sw.maps.setMapLoading(true)
      res.loading = W.teleportTo('wp_meadow')
      sw.maps.setMapLoading(false)
      h.alive = false
      res.dead = W.teleportTo('wp_meadow')
      h.alive = true
      sw.stream.primeStream(sw.runtime.player.x, sw.runtime.player.z)
      res.priming = sw.stream.isPriming() ? W.teleportTo('wp_meadow') : 'not-priming'
      await settle()
      // 在城裡：真的走一次進城流程
      sw.travel.enterMap(TOWN.TOWN_ID, TOWN.TOWN_SPAWN)
      res.town = W.teleportTo('wp_meadow')
      res.townMap = sw.mapState.id
      sw.travel.enterMap('overworld', { x: WORLD.SPAWN.x, z: WORLD.SPAWN.z, facing: 0 })
      await settle()
      res.back = sw.mapState.id
      res.stayed = near(sw.runtime.player, WORLD.SPAWN, 0.01)
      // 不再忙了就傳得過去
      res.after = W.teleportTo('wp_meadow')
      await settle()
      return res
    })

    // 10) 倒下在最近的已解鎖點醒來：死在區域中間（不只出生點附近）。座標與期望都寫死在案例裡，不呼叫 nearestRespawn 算
    await guard('respawn', () => {
      const fire = (id) => {
        const c = T.CAMPFIRES.find((f) => f.id === id)
        return { x: c.x, z: c.z + 1.6, label: `營火 ${id}`, name: c.name }
      }
      const stone = (id) => {
        const w = wpOf(id)
        return { x: w.x, z: w.z + WD.WAYPOINT_ARRIVE_DZ, label: `傳送石 ${id}`, name: '傳送石' }
      }
      const spawn = { x: WORLD.SPAWN.x, z: WORLD.SPAWN.z, label: '星光村', name: '星光村' }
      const CASES = [
        ['草原中段、沒有任何傳送石 → 星光村', 'talk', [], { x: 40, z: 56 }, spawn],
        ['草原中段、草原傳送石解鎖 → 草原傳送石', 'talk', ['wp_meadow'], { x: 40, z: 56 }, stone('wp_meadow')],
        ['草原中段、只解鎖遠方的傳送石 → 星光村', 'talk', ['wp_coast', 'wp_worldtree'], { x: 40, z: 56 }, spawn],
        ['森林中段、沒有傳送石 → 森林營火', 'talk', [], { x: -50, z: 55 }, fire('forest')],
        ['森林中段、森林傳送石解鎖（比營火近）→ 森林傳送石', 'talk', ['wp_forest'], { x: -50, z: 55 }, stone('wp_forest')],
        ['山谷中段（第二章調查中）、沒有傳送石 → 山谷營火', 'c2_scout', [], { x: -20, z: -90 }, fire('valley')],
        ['山谷中段、山谷傳送石解鎖（比營火近）→ 山谷傳送石', 'c2_scout', ['wp_valley'], { x: -20, z: -90 }, stone('wp_valley')],
        ['山谷中段、只解鎖林道傳送石（比較遠）→ 山谷營火', 'c2_scout', ['wp_northwoods'], { x: -20, z: -90 }, fire('valley')],
        ['死在還沒解鎖的傳送石旁邊 → 不算，回山谷營火', 'c2_scout', [], { x: -12, z: -70 }, fire('valley')],
        ['營火的劇情還沒到（c2_boss）：死在高原營火旁 → 不算，回山谷營火', 'c2_boss', [], { x: 20, z: -165 }, fire('valley')],
        ['高原營火的劇情到了（c2_done）：同一個地方 → 高原營火', 'c2_done', [], { x: 20, z: -165 }, fire('highland')],
        ['高原深處、高原傳送石解鎖（比營火近）→ 高原傳送石', 'c2_done', ['wp_highland'], { x: -5, z: -190 }, stone('wp_highland')],
        ['荒原中段 → 荒原營火', 'c2_done', ['wp_wasteland'], { x: 170, z: -60 }, fire('wasteland')],
        ['海岸西側、海岸傳送石解鎖（比營火近）→ 海岸傳送石', 'c2_done', ['wp_coast'], { x: 125, z: 75 }, stone('wp_coast')],
        ['巨樹深處 → 巨樹營火', 'c2_done', ['wp_worldtree'], { x: -190, z: -20 }, fire('worldtree')],
        // 最終審查 C1：劇情到了、等級還沒到（關卡關著），關卡後面的營火與傳送石都不算
        ['c2_done、LV12（高原關卡 LV13 才開）：山谷北段 (45,-108) 倒下 → 山谷營火，不是高原營火', 'c2_done', [], { x: 45, z: -108 }, fire('valley'), 12],
        ['c2_done、LV20（巨樹關卡 LV39 才開）：迷霧森林西北 (-57,-30) 倒下 → 森林營火，不是巨樹營火', 'c2_done', [], { x: -57, z: -30 }, fire('forest'), 20],
        ['c2_done、LV12、手改存檔解鎖了高原傳送石：高原營火旁倒下 → 傳送石也不算，回山谷營火', 'c2_done', ['wp_highland'], { x: 20, z: -165 }, fire('valley'), 12],
      ]
      const rows = []
      for (const [name, step, wps, pos, want, lv = 50] of CASES) {
        setState(step, lv)
        sw.progress.waypoints = [...wps]
        place(pos.x, pos.z)
        h.alive = false
        h.hp = 0
        sw.combat.heroDown = 3.1
        sw.sim.updateCombat(0.02)
        const p = sw.runtime.player
        const t = toast()
        const allies = sw.combat.units.filter((u) => u.kind === 'ally')
        rows.push({
          name,
          got: [r1(p.x), r1(p.z)],
          want: [r1(want.x), r1(want.z)],
          ok: near(p, want, 3),
          alive: h.alive && h.hp === h.maxHp,
          allies: allies.every((u) => u.alive && Math.hypot(u.x - p.x, u.z - p.z) < 6),
          // 醒來的地方從出生點走得到（不會被送進關著的區域）
          reach: !!NAV.findPath(WORLD.SPAWN, { x: p.x, z: p.z }),
          toast: t && t.text,
          named: !!t && t.text.includes(want.name),
        })
      }
      return rows
    })

    // 11) 存讀：傳送石與區域原樣保留（writeSave → readSave → applySave）
    await guard('roundtrip', () => {
      setState('c2_done', 30)
      sw.progress.waypoints = ['wp_village', 'wp_valley', 'wp_highland']
      sw.progress.regions = ['village', 'meadow', 'valley', 'highland']
      const before = { waypoints: [...sw.progress.waypoints], regions: [...sw.progress.regions] }
      SV.setActiveSlot(1)
      SV.writeSave(profile, { x: WORLD.SPAWN.x, z: WORLD.SPAWN.z }, 'overworld', null)
      const raw = JSON.parse(localStorage.getItem(KEY))
      const d = SV.readSave(1)
      sw.progress.waypoints = []
      sw.progress.regions = []
      SV.applySave(d)
      const after = { waypoints: [...sw.progress.waypoints], regions: [...sw.progress.regions] }
      return { before, after, raw: { version: raw.version, waypoints: raw.waypoints, regions: raw.regions } }
    })

    // 12) 舊存檔（沒有 regions 欄位；不分版本）補上去過的區域：星光村一律補；到過 talk 補草原、森林、石環；到過 c2_scout 補林道與山谷
    await guard('backfill', () => {
      const story = (step) => ({ step, huntKills: 0, chests: [], c2Wolf: 0, c2Shroom: 0 })
      const write = (version, extra) => {
        localStorage.setItem(KEY, JSON.stringify({ version, savedAt: 1, profile, members: {}, mapId: 'overworld', pos: { x: 0, z: 6 }, ...extra }))
        return SV.readSave(1)
      }
      const res = {}
      const six = ['forest', 'meadow', 'northwoods', 'ruins', 'valley', 'village']
      const four = ['forest', 'meadow', 'ruins', 'village']
      res.v3c2scout = sorted(write(3, { story: story('c2_scout') }).regions)
      res.v3boss = sorted(write(3, { story: story('boss') }).regions)
      res.v3none = sorted(write(3, {}).regions)
      res.v1 = sorted(write(1, { story: story('c2_hunt') }).regions)
      // 4 版但是這次改動之前存的（沒有 regions／waypoints 欄位）：一樣要補
      const v4 = write(4, { story: story('c2_done') })
      res.v4old = sorted(v4.regions)
      res.v4oldWaypoints = v4.waypoints
      // 已經有欄位：照存的樣子讀回來，丟掉不認得的 id、重複的，星光村一律在
      const v4new = write(4, { story: story('c2_done'), regions: ['highland', 'nowhere', 'highland', 7], waypoints: ['wp_highland', 'wp_nope', 'wp_highland', 3] })
      res.v4new = { regions: sorted(v4new.regions), waypoints: v4new.waypoints }
      res.expect = { six, four }
      localStorage.removeItem(KEY)
      return res
    })

    // 13) 最終審查 I3：傳送成功要清掉全隊的移動與戰鬥狀態（隊友的路徑與目標、追擊、撤退、靜止計時），1 秒後隊伍還跟在石頭旁
    await guard('teleportClear', async () => {
      setState('c2_done', 50)
      sw.progress.waypoints = WD.WAYPOINTS.map((w) => w.id)
      const mate = Object.keys(C.CLASSES).find((c) => c !== cls)
      sw.cstate.recruitAlly(mate)
      const allies = sw.combat.units.filter((u) => u.kind === 'ally')
      place(WORLD.SPAWN.x, WORLD.SPAWN.z)
      const far = sw.combat.units.find((u) => u.team === 'enemy' && u.alive && u.tag === null && u.tier === 'normal' && Math.hypot(u.x - WORLD.SPAWN.x, u.z - WORLD.SPAWN.z) > 25)
      if (!far || !allies.length) return { error: '找不到遠處的一般怪或隊友', far: !!far, allies: allies.length }
      for (const u of [h, ...allies]) {
        u.targetId = far.id
        u.ai.path = [{ x: far.x, z: far.z }]
      }
      sw.runtime.chase = true
      sw.combat.retreat = true
      sw.combat.still = 5
      // 傳到海岸：後面「第一次走進星見高原」的檢查要從沒去過高原的狀態開始，所以這裡不傳高原
      const w = wpOf('wp_coast')
      const res = W.teleportTo(w.id)
      const party = [h, ...allies]
      const cleared = {
        party: party.map((u) => [u.id, u.targetId, u.ai.path]).filter(([, t, p]) => t !== null || p !== null),
        chase: sw.runtime.chase,
        retreat: sw.combat.retreat,
        still: sw.combat.still,
      }
      await settle()
      await new Promise((res) => setTimeout(res, 1000))
      const p = sw.runtime.player
      const far2 = party.map((u) => [u.id, r1(Math.hypot(u.x - p.x, u.z - p.z)), r1(Math.hypot(u.x - w.x, u.z - w.z))]).filter(([, dp, dw]) => dp > 6 || dw > 8)
      localStorage.removeItem(KEY)
      return { res, allies: allies.length, cleared, far2 }
    })
    return out
  })

  const names = [
    '資料：10 座、id 是 wp_<區域 id>、非緩衝區域各一座、星光村那座在廣場旁',
    '每座都在自己的區域、離邊界 5 m 以上',
    '每座不卡碰撞、不壓空地房屋河、離營地與首領 16 m 以上',
    '關卡全開時從出生點走得到每一座',
    '4 m 內解鎖、4.5 m 不解鎖（10 座逐一）',
    '解鎖時顯示訊息並存檔，不重複；載入中不解鎖',
    '傳送成功（10 座逐一）',
    '未解鎖不能傳',
    '被精英追時不能傳；一般怪追著不擋',
    '對話中、過場中、載入中、倒下、預載中、在城裡 → busy',
    '倒下在最近的已解鎖點醒來',
    '存讀後保留傳送石與區域',
    '沒有 regions 欄位的舊存檔補上去過的區域',
    '傳送成功清掉全隊的移動與戰鬥狀態，1 秒後隊伍仍在石頭旁',
  ]
  const ok = (o) => o && !o.error
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  if (r.error) {
    for (const n of names) check(n, false, r.error)
  } else {
    const d = r.data
    check(
      '資料：10 座、id 是 wp_<區域 id>、非緩衝區域各一座、星光村那座在廣場旁',
      ok(d) && d.n === 10 && d.idOk && eq(d.ids, d.want) && d.roads.length === 0 && d.villageToPlaza <= d.plazaR + 4 && d.radius === 4 && d.interval === 0.25,
      d,
    )
    const p = r.place
    check('每座都在自己的區域、離邊界 5 m 以上', ok(p) && p.region.length === 0 && p.edge.length === 0, p)
    check('每座不卡碰撞、不壓空地房屋河、離營地與首領 16 m 以上', ok(p) && p.blocked.length === 0 && p.ring.length === 0 && p.reserved.length === 0 && p.monster.length === 0, p)
    check('關卡全開時從出生點走得到每一座', ok(r.reach) && r.reach.length === 0, r.reach)
    check('4 m 內解鎖、4.5 m 不解鎖（10 座逐一；一次只解鎖靠近的那一座）', ok(r.radius) && r.radius.bad.length === 0 && r.radius.only, r.radius)
    const u = r.unlock
    check('解鎖時顯示訊息並存檔，不重複；載入中不解鎖', ok(u) && /高原/.test(u.msg ?? '') && u.shown && eq(u.saved, ['wp_highland']) && u.again && u.count === 1 && u.loadingBlocked, u)
    check('傳送成功（10 座逐一）：落在石旁 3 m 內、清掉移動狀態、隊伍跟上、重新預載、落點可站、存了檔', ok(r.teleport) && r.teleport.length === 10 && r.teleport.every((x) => x.res === 'ok' && x.d < 3 && x.cleared && x.party && x.priming && x.standable && x.saved), r.teleport)
    check('未解鎖不能傳（不存在的 id 也一樣），人不動', ok(r.locked) && r.locked.a === 'locked' && r.locked.b === 'locked' && r.locked.stayed, r.locked)
    const c = r.chased
    check('被精英追時不能傳（人不動、有提示）；一般怪追著不擋', ok(c) && c.a === 'chased' && c.stayed && /強敵/.test(c.toastText ?? '') && c.b === 'ok', c)
    const b = r.busy
    check('對話中、過場中、載入中、倒下、預載中、在城裡 → busy；之後就傳得過去', ok(b) && ['dialog', 'cutscene', 'loading', 'dead', 'priming', 'town'].every((k) => b[k] === 'busy') && b.townMap !== 'overworld' && b.back === 'overworld' && b.stayed && b.after === 'ok', b)
    check('倒下在最近的已解鎖點醒來（18 個案例：草原、森林、山谷、高原、荒原、海岸、巨樹的中段；未解鎖的點、劇情未到的營火、關卡還沒開的區域後面的營火與傳送石都不算），而且醒來的地方從出生點走得到', ok(r.respawn) && r.respawn.length === 18 && r.respawn.every((x) => x.ok && x.alive && x.allies && x.named && x.reach), r.respawn.filter ? r.respawn.filter((x) => !(x.ok && x.alive && x.allies && x.named && x.reach)) : r.respawn)
    const rt = r.roundtrip
    check('存讀後保留傳送石與區域（writeSave → readSave → applySave）', ok(rt) && eq(rt.after.waypoints, rt.before.waypoints) && eq(rt.after.regions, rt.before.regions) && eq(rt.raw.waypoints, rt.before.waypoints) && rt.raw.version === 4, rt)
    const bf = r.backfill
    check(
      '沒有 regions 欄位的舊存檔（v1、v3、舊的 v4）補上去過的區域：c2_scout → 星光村、草原、森林、石環、北境林道、山谷；其餘少林道與山谷',
      ok(bf) && eq(bf.v3c2scout, bf.expect.six) && eq(bf.v3boss, bf.expect.four) && eq(bf.v3none, bf.expect.four) && eq(bf.v1, bf.expect.six) && eq(bf.v4old, bf.expect.six) && eq(bf.v4oldWaypoints, []),
      bf,
    )
    check('有 regions／waypoints 欄位的存檔：丟掉不認得的與重複的，星光村一律在，不再補', ok(bf) && eq(bf.v4new, { regions: ['highland', 'village'], waypoints: ['wp_highland'] }), bf.v4new)
    const tc = r.teleportClear
    check(
      '傳送成功清掉全隊的移動與戰鬥狀態（主角與隊友的 ai.path、targetId，runtime.chase、combat.retreat、combat.still），1 秒後每位隊員仍在石頭 6 m 內',
      ok(tc) && tc.res === 'ok' && tc.allies >= 1 && tc.cleared.party.length === 0 && tc.cleared.chase === false && tc.cleared.retreat === false && tc.cleared.still === 0 && tc.far2.length === 0,
      tc,
    )
  }

  // 第一次走進新區域：記錄、提示一次、存檔；再進同一區不重複（走真的畫面迴圈：Interactables 每幀記錄）
  await page.evaluate(() => {
    const sw = window.__sw
    sw.progress.regions = ['village']
    window.__toasts = []
    window.__unsub = sw.useGame.subscribe((s, p) => {
      if (s.toast && s.toast !== p.toast) window.__toasts.push(s.toast.text)
    })
  })
  const R = { hl: null, again: null }
  await teleportView(page, { x: 12, z: -163 })
  await page.waitForFunction(() => window.__sw.progress.regions.includes('highland'), null, { timeout: 8000 }).catch(() => {})
  await page.waitForTimeout(600)
  R.hl = await page.evaluate(() => ({ regions: [...window.__sw.progress.regions], toasts: [...window.__toasts], saved: JSON.parse(localStorage.getItem('starwish.save.v1') ?? '{}').regions }))
  const spawn = await page.evaluate(() => ({ x: window.__sw.worldData.SPAWN.x, z: window.__sw.worldData.SPAWN.z }))
  await teleportView(page, spawn)
  await page.waitForTimeout(500)
  await teleportView(page, { x: 12, z: -163 })
  await page.waitForTimeout(600)
  R.again = await page.evaluate(() => {
    window.__unsub()
    return { toasts: [...window.__toasts], regions: [...window.__sw.progress.regions] }
  })
  const firstCount = (list) => list.filter((t) => /首次抵達/.test(t)).length
  check(
    '第一次走進新區域（星見高原）：記錄在去過的區域、提示「首次抵達」、存了檔；離開再回來不再提示',
    R.hl.regions.includes('highland') && firstCount(R.hl.toasts) === 1 && /星見高原/.test(R.hl.toasts.find((t) => /首次抵達/.test(t)) ?? '') && (R.hl.saved ?? []).includes('highland') && firstCount(R.again.toasts) === 1,
    { hl: R.hl, again: R.again },
  )

  // 從緩衝帶（北方山道）走進星見高原、經過入口的傳送石：提示只有一格，後來的會蓋掉前面的。
  // 每 50 ms 看一次畫面上（store.toast）真的是哪一句：區域名稱要讀得到；傳送石解鎖了也要看得到（合併成同一句，或區域提示過期後單獨顯示）。
  // 逐步推進主角座標（速度 m/s），畫面迴圈照常跑（Interactables 每幀記區域、解鎖傳送石，HUD 換區域時顯示提示）
  const walkIn = async (speed) => {
    await teleportView(page, { x: 12, z: -146 })
    return page.evaluate(async ({ speed }) => {
      const sw = window.__sw
      const h = sw.combat.units[0]
      sw.progress.regions = ['village', 'pass_north']
      sw.progress.waypoints = []
      sw.useGame.setState({ toast: null })
      const samples = []
      const t0 = performance.now()
      let last = t0
      let z = -146
      let endAt = null
      for (let i = 0; i < 1200; i++) {
        await new Promise((r) => setTimeout(r, 50))
        const now = performance.now()
        z = Math.max(-168, z - ((now - last) / 1000) * speed)
        last = now
        sw.runtime.player.x = 12
        sw.runtime.player.z = z
        h.x = 12
        h.z = z
        const toast = sw.useGame.getState().toast
        const unlocked = sw.progress.waypoints.includes('wp_highland')
        samples.push({ t: (now - t0) / 1000, z, region: sw.shapes.regionAtStrict(12, z), text: toast ? toast.text : null, unlocked })
        if (unlocked && endAt === null) endAt = now
        if (endAt !== null && now - endAt > 3000) break
      }
      return samples
    }, { speed })
  }
  const readWalk = (samples) => {
    const tEnter = samples.find((s) => s.region === 'highland')?.t
    const tUnlock = samples.find((s) => s.unlocked)?.t
    if (tEnter === undefined || tUnlock === undefined) return { error: '沒有走進高原或沒解鎖', tEnter, tUnlock }
    const name = (s) => /星見高原/.test(s.text ?? '')
    // 讀得完：進區域後 0.4～2.0 秒，畫面上一直是「首次抵達　區域名稱（等級）」，不能被別的提示換掉
    const reading = samples.filter((s) => s.t >= tEnter + 0.4 && s.t <= tEnter + 2.0)
    const after = samples.filter((s) => s.t >= tUnlock + 0.25 && s.t <= tUnlock + 1.5)
    const shown = []
    for (const s of samples) if (s.text && s.text !== shown[shown.length - 1]) shown.push(s.text)
    return {
      gap: Math.round((tUnlock - tEnter) * 100) / 100,
      readable: reading.length > 0 && reading.every((s) => /首次抵達/.test(s.text ?? '') && name(s) && /LV\.15～22/.test(s.text ?? '')),
      unlockSeen: after.length > 0 && after.some((s) => /解鎖傳送石/.test(s.text ?? '') && name(s)),
      merged: after.some((s) => /首次抵達/.test(s.text ?? '') && /解鎖傳送石/.test(s.text ?? '')),
      shown,
    }
  }
  const fast = readWalk(await walkIn(6.2))
  const slow = readWalk(await walkIn(1.5))
  check(
    '跑步（6.2 m/s）從北方山道進高原、經過傳送石（進區域 2 秒內就解鎖）：「首次抵達　星見高原（LV.15～22）」讀得完，解鎖也看得到（合併成同一句）',
    !fast.error && fast.gap < 2.0 && fast.readable && fast.unlockSeen && fast.merged,
    fast,
  )
  check(
    '慢慢走（1.5 m/s，區域提示過期後才解鎖）：「首次抵達」讀得完，之後傳送石解鎖單獨顯示、寫著區域名稱',
    !slow.error && slow.gap > 2.4 && slow.readable && slow.unlockSeen && !slow.merged && /解鎖傳送石/.test(slow.shown[slow.shown.length - 1] ?? ''),
    slow,
  )

  // 讀檔當下的關卡：用真的讀檔流程（writeSave → continueGame），在還沒跑任何一幀之前就要照存檔的等級開放（不靠每幀的 FrontierSync）
  const lo = await page.evaluate(async () => {
    try {
      const sw = window.__sw
      const C = await import('/src/data/classes.ts')
      const T = await import('/src/data/terrain.ts')
      const KEY = 'starwish.save.v1'
      const cls = sw.combat.units[0].classId
      const other = C.HERO_CLASSES.find((c) => c !== cls)
      const member = (level) => ({ level, exp: 0, nodes: {}, equip: {} })
      const shut = (id) => {
        const g = T.FRONTIER_GATES.find((x) => x.id === id)
        return sw.nav.isBlockedAt(g.x, g.z)
      }
      const gates = () => Object.fromEntries(T.FRONTIER_GATES.map((g) => [g.id.replace('gate_', ''), !shut(g.id)]))
      // 存檔的主角是另一個職業（LV.30，第二章完成），目前這個職業只有 LV.1：讀檔流程中途讀到的「主角」不能是舊的那一個
      sw.progress.story.step = 'c2_boss'
      sw.progress.members[cls].level = 1
      sw.progress.members[other].level = 1
      sw.frontier.refreshFrontier()
      const before = gates()
      localStorage.setItem(
        KEY,
        JSON.stringify({
          version: 4,
          savedAt: 1,
          profile: { name: '測試', gender: 'girl', classId: other },
          mapId: 'overworld',
          pos: { x: sw.worldData.SPAWN.x, z: sw.worldData.SPAWN.z },
          members: { [other]: member(30), [cls]: member(1) },
          story: { step: 'c2_done', huntKills: 0, chests: [], c2Wolf: 0, c2Shroom: 0 },
          waypoints: ['wp_village', 'wp_valley'],
          regions: ['village', 'meadow', 'valley'],
        }),
      )
      sw.progress.waypoints = []
      sw.progress.regions = []
      sw.useGame.getState().continueGame()
      // 同一個同步區塊：還沒有任何一幀跑過
      const after = gates()
      const res = {
        before,
        after,
        level: sw.frontier.heroLevel(),
        hero: sw.combat.units[0].classId === other,
        waypoints: [...sw.progress.waypoints],
        regions: [...sw.progress.regions],
      }
      for (let i = 0; i < 400 && (sw.mapState.loading || sw.stream.isPriming()); i++) await new Promise((r) => setTimeout(r, 50))
      res.settled = !sw.mapState.loading && !sw.stream.isPriming()
      res.afterFrames = gates()
      localStorage.removeItem(KEY)
      return res
    } catch (e) {
      return { error: String(e && e.stack ? e.stack : e) }
    }
  })
  check(
    '讀檔當下（還沒跑任何一幀）關卡就照存檔的主角等級開放：LV.30、c2_done → 高原、荒原、海岸開，巨樹關；之前全關',
    !lo.error && Object.values(lo.before).every((v) => v === false) && eq(lo.after, { highland: true, wasteland: true, coast: true, worldtree: false }) && lo.level === 30 && lo.hero && eq(lo.afterFrames, lo.after),
    lo,
  )
  check('真的讀檔後傳送石與區域保留（continueGame）', !lo.error && eq(lo.waypoints, ['wp_village', 'wp_valley']) && eq(lo.regions, ['village', 'meadow', 'valley']), lo.error ?? { waypoints: lo.waypoints, regions: lo.regions })
  await page.context().close()
}

// ── map：世界地圖（整個世界的底圖有像素上限、區域標籤在自己的區域內、沒去過的區域蓋霧、已解鎖的傳送石與營火、
//        新區域的首領與寶箱在霧裡或關卡沒開時不露出、小地圖畫得出新區域、縮放拖曳、在真的 MapTab 上點傳送石並確認）＋截圖 docs/world-qa/map-*.png ──
async function mapSection() {
  const page = await newPage()
  await startGame(page)
  const r = await page.evaluate(async () => {
    const sw = window.__sw
    const MD = sw.mapDraw
    let RS, RG, WD, T
    try {
      RS = await import('/src/data/regionShapes.ts')
      RG = await import('/src/data/regions.ts')
      WD = await import('/src/data/waypoints.ts')
      T = await import('/src/data/terrain.ts')
    } catch (e) {
      return { error: String(e && e.message ? e.message : e) }
    }
    const out = {}
    const guard = async (key, f) => {
      try {
        out[key] = await f()
      } catch (e) {
        out[key] = { error: String(e && e.stack ? e.stack : e) }
      }
    }
    const h = sw.combat.units[0]
    const cls = h.classId
    const W = 960
    const H = 540
    const FOGC = MD.FOG
    const dist = (d, c) => Math.hypot(d[0] - c[0], d[1] - c[1], d[2] - c[2])
    const hexRgb = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)]
    const setState = (step, lv) => {
      sw.progress.story.step = step
      sw.progress.members[cls].level = lv
      sw.progress.members[cls].exp = 0
      sw.frontier.refreshFrontier()
    }
    const place = (x, z) => {
      sw.runtime.player.x = x
      sw.runtime.player.z = z
      h.x = x
      h.z = z
    }
    /** 畫一張大地圖到離屏畫布（底圖瓦片是逐幀補畫的，多畫幾次讓它補齊） */
    const drawBig = (view, times = 8) => {
      const cv = document.createElement('canvas')
      cv.width = W
      cv.height = H
      const g = cv.getContext('2d', { willReadFrequently: true })
      for (let i = 0; i < times; i++) MD.drawFull(g, W, H, 0, { view })
      return g
    }
    const px = (g, x, z) => {
      const [sx, sy] = MD.project(MD.getFullView(), x, z)
      return [Math.round(sx), Math.round(sy)]
    }
    const countAt = (g, x, z, col, tol, rad = 16) => {
      const [sx, sy] = px(g, x, z)
      const d = g.getImageData(Math.max(0, sx - rad), Math.max(0, sy - rad), rad * 2, rad * 2).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (dist([d[i], d[i + 1], d[i + 2]], col) <= tol) n++
      return n
    }
    /** 區域裡離邊界至少 8 m 的取樣點（每 4 m 一個格子，均勻挑 n 個） */
    const insidePoints = (id, n) => {
      const b = RG.REGIONS[id].box
      const all = []
      for (let x = b.minX; x <= b.maxX; x += 4) for (let z = b.minZ; z <= b.maxZ; z += 4) if (RS.regionAtStrict(x, z) === id && RS.edgeDist(x, z) < -8) all.push({ x, z })
      const step = Math.max(1, Math.floor(all.length / n))
      return all.filter((_, i) => i % step === 0).slice(0, n)
    }
    const fogFrac = (g, id) => {
      const pts = insidePoints(id, 40)
      let near = 0
      for (const p of pts) {
        const [sx, sy] = px(g, p.x, p.z)
        const d = g.getImageData(sx, sy, 1, 1).data
        if (dist([d[0], d[1], d[2]], FOGC) <= 30) near++
      }
      return { n: pts.length, frac: pts.length ? near / pts.length : 0 }
    }

    // 1) 整個世界的底圖：像素上限（150 萬）、畫一張的時間、涵蓋整個世界外框
    await guard('base', () => {
      const b = MD.baseMap()
      const t0 = performance.now()
      const c = MD.buildBaseMap()
      c.getContext('2d').getImageData(0, 0, 1, 1) // 畫布的繪圖指令是延後執行的，讀一個像素逼它真的畫完再量時間
      const ms = performance.now() - t0
      return {
        w: b.width,
        h: b.height,
        px: b.width * b.height,
        buildPx: c.width * c.height,
        ms: Math.round(ms * 10) / 10,
        covers: MD.MAP.x0 <= RS.WORLD_BOX.minX && MD.MAP.z0 <= RS.WORLD_BOX.minZ && MD.MAP.x0 + MD.MAP.w >= RS.WORLD_BOX.maxX && MD.MAP.z0 + MD.MAP.h >= RS.WORLD_BOX.maxZ,
        world: [Math.round(RS.WORLD_BOX.maxX - RS.WORLD_BOX.minX), Math.round(RS.WORLD_BOX.maxZ - RS.WORLD_BOX.minZ)],
      }
    })

    // 2) 區域標籤：每區一個、在自己的區域內；野外區域有等級範圍字串
    await guard('labels', () => {
      const ls = MD.REGION_LABELS
      return {
        n: ls.length,
        want: RG.REGION_IDS.length,
        bad: ls.filter((l) => RS.regionAtStrict(l.x, l.z) !== l.id).map((l) => l.id),
        levels: ls.filter((l) => RG.REGIONS[l.id].levels).every((l) => typeof l.levels === 'string' && l.levels.includes(String(RG.REGIONS[l.id].levels[0]))),
        noLevels: ls.filter((l) => !RG.REGIONS[l.id].levels).every((l) => !l.levels),
      }
    })

    // 3) 霧：沒去過的區域（海岸）是霧色、有輪廓；去過就不是；目前所在的區域不蓋霧
    await guard('fog', () => {
      place(sw.worldData.SPAWN.x, sw.worldData.SPAWN.z)
      setState('done', 5)
      sw.progress.regions = ['village', 'meadow']
      sw.progress.waypoints = []
      const v = MD.fitView(W, H)
      let g = drawBig(v)
      const fogged = fogFrac(g, 'coast')
      const foggedFar = fogFrac(g, 'worldtree')
      const meadowFog = fogFrac(g, 'meadow')
      // 輪廓：海岸北緣（(100, 57)～(132, 57)）中點附近要有亮線
      const [ox, oy] = px(g, 116, 57)
      let bright = 0
      for (let dy = -2; dy <= 2; dy++) for (let dx = -1; dx <= 1; dx++) {
        const d = g.getImageData(ox + dx, oy + dy, 1, 1).data
        bright = Math.max(bright, Math.min(d[0], d[1], d[2]))
      }
      sw.progress.regions = ['village', 'meadow', 'coast']
      g = drawBig(v)
      const visited = fogFrac(g, 'coast')
      // 目前所在的區域（巨樹）還沒記進去過的區域也不蓋霧
      sw.progress.regions = ['village']
      place(-130, 10)
      g = drawBig(v)
      const here = fogFrac(g, 'worldtree')
      place(sw.worldData.SPAWN.x, sw.worldData.SPAWN.z)
      return { fogged, foggedFar, meadowFog, bright, visited, here }
    })

    // 4) 新區域的首領與寶箱：霧裡、或關卡沒開時不露出；去過而且關卡開了才畫。營火、傳送石：已解鎖才畫、在霧裡不畫
    await guard('markers', () => {
      const BOSS = hexRgb('#a85bf0')
      const CHEST = hexRgb('#ffc94a')
      const FIRE = hexRgb('#ff8a2a')
      const STONE = hexRgb('#7fe0ff')
      const boss = sw.worldData.AREA_BOSSES.find((b) => b.id === 'ab_highland_deep')
      const chest = sw.worldData.CHESTS.find((c) => c.id === 'c_highland_1')
      const view = (id) => MD.regionView(W, H, id)
      const res = {}
      const seen = (id, b, c) => {
        const g = drawBig(view(id))
        return { boss: b ? countAt(g, b.x, b.z, BOSS, 24) : 0, chest: c ? countAt(g, c.x, c.z, CHEST, 24) : 0, g }
      }
      // A) 高原沒去過、關卡也沒開
      setState('done', 5)
      sw.progress.regions = ['village', 'meadow']
      let s = seen('highland', boss, chest)
      res.fogged = { boss: s.boss, chest: s.chest, gate: sw.frontier.frontierOpen('gate_highland') }
      // B) 去過但關卡沒開（讀舊檔或測試才會有）
      sw.progress.regions = ['village', 'meadow', 'highland']
      s = seen('highland', boss, chest)
      res.closed = { boss: s.boss, chest: s.chest, gate: sw.frontier.frontierOpen('gate_highland') }
      // C) 去過、關卡開了
      setState('c2_done', 50)
      s = seen('highland', boss, chest)
      res.open = { boss: s.boss, chest: s.chest, gate: sw.frontier.frontierOpen('gate_highland') }
      // 營火與傳送石：劇情到了、已解鎖才畫；在霧裡（沒去過）不畫
      const fire = T.CAMPFIRES.find((c) => c.id === 'ruins')
      const stone = WD.WAYPOINTS.find((w) => w.id === 'wp_village')
      setState('done', 5)
      sw.progress.regions = ['village', 'meadow', 'ruins']
      sw.progress.waypoints = []
      let gr = drawBig(view('ruins'))
      const fireShown = countAt(gr, fire.x, fire.z, FIRE, 24)
      sw.progress.regions = ['village', 'meadow']
      gr = drawBig(view('ruins'))
      const fireFogged = countAt(gr, fire.x, fire.z, FIRE, 24)
      sw.progress.regions = ['village', 'meadow']
      sw.progress.waypoints = []
      gr = drawBig(view('village'))
      const stoneNone = countAt(gr, stone.x, stone.z, STONE, 24)
      sw.progress.waypoints = ['wp_village']
      gr = drawBig(view('village'))
      const stoneOn = countAt(gr, stone.x, stone.z, STONE, 24)
      res.fire = { shown: fireShown, fogged: fireFogged }
      res.stone = { none: stoneNone, on: stoneOn }
      sw.progress.waypoints = []
      return res
    })

    // 5) 一顆傳送石都沒解鎖（新遊戲）：大地圖照樣畫得出來，不丟例外，而且不是空白
    await guard('zero', () => {
      setState('done', 5)
      sw.progress.regions = ['village', 'meadow']
      sw.progress.waypoints = []
      place(sw.worldData.SPAWN.x, sw.worldData.SPAWN.z)
      const g = drawBig(MD.fitView(W, H))
      const d = g.getImageData(0, 0, W, H).data
      // drawFull 先鋪一層丘陵色，所以不能只數不透明；要數「不是丘陵色」的像素（地形、霧、標記）
      const hill = hexRgb('#4d7466')
      let drawn = 0
      for (let i = 0; i < d.length; i += 4) if (dist([d[i], d[i + 1], d[i + 2]], hill) > 20) drawn++
      return { drawn: Math.round((drawn / (W * H)) * 100) / 100 }
    })

    // 6) 小地圖畫得出新區域（以前是深色空白）：站在四個新區域裡，圓框裡大多是該區的地面顏色、不是深色丘陵
    await guard('mini', () => {
      const hill = hexRgb('#4d7466')
      const rows = []
      for (const id of ['highland', 'wasteland', 'coast', 'worldtree']) {
        // 站在區域中心（離邊界最遠的點）：小地圖半徑 30 m 的圓都在區域裡面，不會看到世界外的丘陵
        const w = MD.REGION_LABELS.find((q) => q.id === id)
        place(w.x, w.z)
        const cv = document.createElement('canvas')
        cv.width = cv.height = 244
        const g = cv.getContext('2d', { willReadFrequently: true })
        for (let i = 0; i < 8; i++) MD.drawMini(g, 244, 0)
        const pal = RG.REGIONS[id].palette.ground.map(hexRgb)
        const d = g.getImageData(0, 0, 244, 244).data
        let ground = 0
        let dark = 0
        let n = 0
        for (let y = 0; y < 244; y += 2)
          for (let x = 0; x < 244; x += 2) {
            if (Math.hypot(x - 122, y - 122) > 100) continue
            const i = (y * 244 + x) * 4
            const c = [d[i], d[i + 1], d[i + 2]]
            n++
            if (pal.some((p) => dist(c, p) <= 34)) ground++
            if (dist(c, hill) <= 18) dark++
          }
        rows.push({ id, ground: Math.round((ground / n) * 100) / 100, dark: Math.round((dark / n) * 100) / 100 })
      }
      place(sw.worldData.SPAWN.x, sw.worldData.SPAWN.z)
      return rows
    })

    // 7) 畫得夠快：整個世界、目前區域（底圖瓦片補齊後）各畫 20 次的平均毫秒
    await guard('speed', () => {
      const cv = document.createElement('canvas')
      cv.width = W
      cv.height = H
      const g = cv.getContext('2d')
      setState('c2_done', 50)
      sw.progress.regions = [...RG.REGION_IDS]
      const time = (view) => {
        for (let i = 0; i < 12; i++) MD.drawFull(g, W, H, 0, { view })
        const t0 = performance.now()
        for (let i = 0; i < 20; i++) MD.drawFull(g, W, H, i / 10, { view })
        g.getImageData(0, 0, 1, 1) // 逼畫布真的畫完（繪圖指令是延後執行的）再量時間
        return Math.round(((performance.now() - t0) / 20) * 100) / 100
      }
      const res = { world: time(MD.fitView(W, H)), region: time(MD.regionView(W, H, 'meadow')) }
      sw.progress.regions = ['village', 'meadow']
      setState('done', 5)
      return res
    })

    return out
  })
  const ok = (v) => v && !v.error
  if (r.error) return check('世界地圖的介面存在', false, r.error)
  const b = r.base
  check('整個世界的底圖 ≤ 150 萬像素，涵蓋整個世界外框', ok(b) && b.px <= 1.5e6 && b.buildPx <= 1.5e6 && b.covers, b)
  check('畫一張整個世界的底圖 < 300 ms', ok(b) && b.ms < 300, b && b.ms)
  const lb = r.labels
  check('每個區域一個標籤、標籤都在自己的區域內，野外區域標等級範圍、緩衝帶與星光村不標', ok(lb) && lb.n === lb.want && lb.bad.length === 0 && lb.levels && lb.noLevels, lb)
  const f = r.fog
  check(
    '沒去過的區域（海岸、巨樹）是霧色，而且畫了輪廓；去過、或人正站在裡面就不蓋霧',
    ok(f) && f.fogged.n >= 10 && f.fogged.frac >= 0.6 && f.foggedFar.frac >= 0.6 && f.bright >= 200 && f.meadowFog.frac <= 0.1 && f.visited.frac <= 0.1 && f.here.frac <= 0.1,
    f,
  )
  const mk = r.markers
  check(
    '高原的首領與寶箱：沒去過、或去過但關卡沒開都不畫；去過而且關卡開了才畫',
    ok(mk) && mk.fogged.boss === 0 && mk.fogged.chest === 0 && !mk.fogged.gate && mk.closed.boss === 0 && mk.closed.chest === 0 && !mk.closed.gate && mk.open.boss > 20 && mk.open.chest > 20 && mk.open.gate,
    mk,
  )
  check('營火：劇情到了、區域去過才畫，在霧裡不畫；傳送石：解鎖了才畫', ok(mk) && mk.fire.shown > 6 && mk.fire.fogged === 0 && mk.stone.none === 0 && mk.stone.on > 6, mk && { fire: mk.fire, stone: mk.stone })
  check('一顆傳送石都沒解鎖：大地圖照樣畫得出來（不是只有丘陵底色：非丘陵色的像素 > 25%）', ok(r.zero) && r.zero.drawn > 0.25, r.zero)
  check(
    '小地圖畫得出新區域：高原、荒原、海岸、巨樹的圓框裡大多是該區的地面顏色、不是深色丘陵',
    Array.isArray(r.mini) && r.mini.length === 4 && r.mini.every((q) => q.ground >= 0.3 && q.dark <= 0.1),
    r.mini,
  )
  check('大地圖每次繪製 < 16 ms（整個世界、目前區域）', ok(r.speed) && r.speed.world < 16 && r.speed.region < 16, r.speed)

  // ── 真的 MapTab（選單的地圖分頁）：縮放、拖曳、點傳送石 → 確認 → 傳送；不能傳時顯示原因 ──
  const OUT = fileURLToPath(new URL('../../docs/world-qa/', import.meta.url))
  mkdirSync(OUT, { recursive: true })
  const openMap = (p, waypoints, regions) =>
    p.evaluate(
      ([waypoints, regions]) => {
        const sw = window.__sw
        sw.useGame.getState().closeMenu()
        sw.progress.story.step = 'c2_done'
        sw.progress.waypoints = waypoints
        sw.progress.regions = regions
        sw.runtime.player.x = sw.worldData.SPAWN.x
        sw.runtime.player.z = sw.worldData.SPAWN.z
        sw.combat.units[0].x = sw.worldData.SPAWN.x
        sw.combat.units[0].z = sw.worldData.SPAWN.z
        sw.useGame.getState().openMenu('map')
      },
      [waypoints, regions],
    )
  const viewOf = (p) =>
    p.evaluate(() => {
      const cv = document.querySelector('.map-wrap canvas')
      const v = window.__sw.mapDraw.getFullView()
      return { s: v.s, px: v.px, pz: v.pz, cw: cv.width, ch: cv.height, rw: cv.getBoundingClientRect().width }
    })
  /** 世界座標在頁面上的位置（畫布像素換成 CSS 像素） */
  const clientOf = (p, x, z) =>
    p.evaluate(
      ([x, z]) => {
        const cv = document.querySelector('.map-wrap canvas')
        const r = cv.getBoundingClientRect()
        const [sx, sy] = window.__sw.mapDraw.project(window.__sw.mapDraw.getFullView(), x, z)
        return { x: r.left + (sx * r.width) / cv.width, y: r.top + (sy * r.height) / cv.height }
      },
      [x, z],
    )
  const heroAt = () => page.evaluate(() => ({ x: window.__sw.runtime.player.x, z: window.__sw.runtime.player.z }))
  const stoneOf = (id) => WD_POS[id]
  const WD_POS = await page.evaluate(async () => Object.fromEntries((await import('/src/data/waypoints.ts')).WAYPOINTS.map((w) => [w.id, { x: w.x, z: w.z, region: w.region }])))
  const spawn = await page.evaluate(() => ({ x: window.__sw.worldData.SPAWN.x, z: window.__sw.worldData.SPAWN.z }))

  await openMap(page, [], ['village', 'meadow'])
  await page.waitForSelector('.map-wrap canvas')
  await page.waitForTimeout(500)
  const hint0 = await page.evaluate(() => document.querySelector('.map-hint')?.textContent ?? '')
  check('一顆傳送石都沒解鎖：地圖分頁說明怎麼解鎖（走到石頭 4 公尺內）', hint0.includes('傳送石') && hint0.includes('4'), hint0)
  await openMap(page, ['wp_village', 'wp_meadow'], ['village', 'meadow'])
  await page.waitForTimeout(500)
  const fit = await page.evaluate(() => {
    const cv = document.querySelector('.map-wrap canvas')
    const MD = window.__sw.mapDraw
    return { fit: MD.fitView(cv.width, cv.height).s, region: MD.regionView(cv.width, cv.height, 'meadow').s, regionPx: MD.regionView(cv.width, cv.height, 'meadow').px, max: MD.maxScale(cv.width, cv.height) }
  })
  const v0 = await viewOf(page)
  check('打開大地圖：預設是整個世界（縮放到放得下整個世界）', Math.abs(v0.s - fit.fit) < 1e-6, { v0: v0.s, fit: fit.fit })
  const zoomBtns = await page.evaluate(() => [...document.querySelectorAll('.map-zoom button')].map((b) => b.dataset.zoom))
  await page.click('.map-zoom [data-zoom="region"]')
  await page.waitForTimeout(250)
  const v1 = await viewOf(page)
  check('按「目前區域」：放大到目前所在的區域（草原）、置中', Math.abs(v1.s - fit.region) < 1e-6 && v1.s > v0.s * 1.5 && Math.abs(v1.px - fit.regionPx) < 0.01, { v1: v1.s, region: fit.region, world: v0.s, zoomBtns })
  // 拖曳：滑鼠按住往左拖 100 px，地圖中心往右移 100 / s 公尺（畫布像素與 CSS 像素的比例要換算）
  const cvBox = await page.locator('.map-wrap canvas').boundingBox()
  const mx = cvBox.x + cvBox.width / 2
  const my = cvBox.y + cvBox.height / 2
  await page.mouse.move(mx, my)
  await page.mouse.down()
  await page.mouse.move(mx - 100, my, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(250)
  const v2 = await viewOf(page)
  const expectDx = (100 * (v2.cw / v2.rw)) / v1.s
  const noConfirm = await page.evaluate(() => !document.querySelector('.map-confirm'))
  check('拖曳地圖：中心照拖的距離平移（拖曳不會被當成點擊）', Math.abs(v2.px - v1.px - expectDx) < 0.3 && Math.abs(v2.pz - v1.pz) < 0.3 && noConfirm, { dx: v2.px - v1.px, expectDx, dz: v2.pz - v1.pz })
  await page.mouse.wheel(0, -400)
  await page.waitForTimeout(250)
  const v3 = await viewOf(page)
  check('滾輪放大（不超過最大倍率）', v3.s > v2.s * 1.1 && v3.s <= fit.max + 1e-6, { before: v2.s, after: v3.s, max: fit.max })
  await page.click('.map-zoom [data-zoom="world"]')
  await page.waitForTimeout(250)
  const v4 = await viewOf(page)
  check('按「整個世界」：回到放得下整個世界的比例', Math.abs(v4.s - fit.fit) < 1e-6, { v4: v4.s, fit: fit.fit })

  // 點傳送石 → 確認框 → 取消不傳送；確認才傳送（落在石頭南側 2 m，選單關閉、遊戲繼續）
  const meadow = stoneOf('wp_meadow')
  const village = stoneOf('wp_village')
  let pt = await clientOf(page, meadow.x, meadow.z)
  await page.mouse.click(pt.x, pt.y)
  await page.waitForTimeout(250)
  const c1 = await page.evaluate(() => ({ text: document.querySelector('.map-confirm')?.textContent ?? '', go: !!document.querySelector('.map-confirm .go'), no: !!document.querySelector('.map-confirm .no') }))
  check('點已解鎖的傳送石：跳出確認框，寫出是哪一座', c1.go && c1.no && c1.text.includes('翠綠草原'), c1)
  await page.click('.map-confirm .no')
  await page.waitForTimeout(200)
  const afterNo = await heroAt()
  const gone = await page.evaluate(() => !document.querySelector('.map-confirm'))
  check('按取消：確認框收起來、人沒有動', gone && Math.hypot(afterNo.x - spawn.x, afterNo.z - spawn.z) < 0.01 && (await page.evaluate(() => window.__sw.useGame.getState().menu)) === 'map', { afterNo, spawn })
  // 還沒解鎖的傳送石不能點（地圖上不畫，也不會跳確認框）：點森林傳送石的位置
  const forest = stoneOf('wp_forest')
  pt = await clientOf(page, forest.x, forest.z)
  await page.mouse.click(pt.x, pt.y)
  await page.waitForTimeout(200)
  check('點沒解鎖的傳送石的位置：不會跳確認框', await page.evaluate(() => !document.querySelector('.map-confirm')))
  pt = await clientOf(page, village.x, village.z)
  await page.mouse.click(pt.x, pt.y)
  await page.waitForTimeout(250)
  await page.click('.map-confirm .go')
  await page.waitForTimeout(400)
  const tp = await page.evaluate(() => ({ menu: window.__sw.useGame.getState().menu, paused: window.__sw.useGame.getState().paused, x: window.__sw.runtime.player.x, z: window.__sw.runtime.player.z, toast: window.__sw.useGame.getState().toast?.text ?? '' }))
  check(
    '確認後傳送：人落在星光村傳送石南側 2 m、選單關閉、遊戲繼續、有提示',
    Math.hypot(tp.x - village.x, tp.z - (village.z + 2)) < 0.5 && tp.menu === null && !tp.paused && tp.toast.includes('傳送'),
    { tp, village },
  )
  await page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 60000 })

  // 不能傳：載入中、被精英追著 → 看得到原因（地圖分頁裡），人不動，選單不關
  const refuse = async (label, setup, undo, want) => {
    await openMap(page, ['wp_village', 'wp_meadow'], ['village', 'meadow'])
    await page.waitForTimeout(400)
    await page.evaluate(setup)
    const p = await clientOf(page, meadow.x, meadow.z)
    await page.mouse.click(p.x, p.y)
    await page.waitForTimeout(200)
    await page.click('.map-confirm .go')
    await page.waitForTimeout(300)
    const st = await page.evaluate(() => ({ msg: document.querySelector('.map-msg')?.textContent ?? '', menu: window.__sw.useGame.getState().menu, x: window.__sw.runtime.player.x, z: window.__sw.runtime.player.z }))
    await page.evaluate(undo)
    check(`${label}：地圖分頁顯示「${want}」、人不動、選單不關`, st.msg.includes(want) && st.menu === 'map' && Math.hypot(st.x - spawn.x, st.z - spawn.z) < 0.01, st)
  }
  await refuse('載入中點傳送', () => window.__sw.maps.setMapLoading(true), () => window.__sw.maps.setMapLoading(false), '現在不能傳送')
  await refuse(
    '被精英追著點傳送',
    () => {
      const sw = window.__sw
      const e = sw.combat.units.find((u) => u.team === 'enemy' && u.alive && u.tier === 'elite' && u.tag === null)
      e.targetId = sw.combat.units[0].id
      window.__qaElite = e
    },
    () => {
      window.__qaElite.targetId = null
    },
    '強敵',
  )

  // 「目前區域」視角在每一個新區域都要畫出細節（寶箱、首領、營火、傳送石與它們的名字、營地等級）：
  // 站進區域、開真的 MapTab、按「目前區域」，讀畫布像素。區域外框的長寬各不同（巨樹 110 × 135 m），不能因為某區比較高就退成「整個世界」的簡化畫法
  const regionDetail = async (p, tap) => {
    const rows = []
    for (const id of ['highland', 'wasteland', 'coast', 'worldtree']) {
      await p.evaluate(() => window.__sw.useGame.getState().closeMenu())
      await p.waitForTimeout(150)
      await p.evaluate((id) => {
        const sw = window.__sw
        const L = sw.mapDraw.REGION_LABELS.find((l) => l.id === id)
        sw.progress.story.step = 'c2_done'
        sw.progress.members[sw.combat.units[0].classId].level = 50
        sw.frontier.refreshFrontier()
        sw.progress.regions = sw.mapDraw.REGION_LABELS.map((l) => l.id)
        sw.progress.waypoints = ['wp_highland', 'wp_wasteland', 'wp_coast', 'wp_worldtree']
        sw.runtime.player.x = L.x
        sw.runtime.player.z = L.z
        sw.combat.units[0].x = L.x
        sw.combat.units[0].z = L.z
        sw.useGame.getState().openMenu('map')
      }, id)
      await p.waitForSelector('.map-zoom [data-zoom="region"]')
      await p.waitForTimeout(300)
      if (tap) await p.tap('.map-zoom [data-zoom="region"]')
      else await p.click('.map-zoom [data-zoom="region"]')
      await p.waitForTimeout(1000)
      rows.push(
        await p.evaluate(async (id) => {
          const sw = window.__sw
          const TT = await import('/src/data/terrain.ts')
          const cv = document.querySelector('.map-wrap canvas')
          const g = cv.getContext('2d', { willReadFrequently: true })
          const v = sw.mapDraw.getFullView()
          const u = Math.max(5.5, Math.min(cv.width, cv.height) / 62)
          const dist = (d, c) => Math.hypot(d[0] - c[0], d[1] - c[1], d[2] - c[2])
          /** 標記（世界座標）旁邊、以 u 為單位的方框裡，顏色接近 col 的像素數 */
          const count = (x, z, col, tol, [x0, x1, y0, y1]) => {
            const [sx, sy] = sw.mapDraw.project(v, x, z)
            const ax = Math.round(sx + x0 * u)
            const ay = Math.round(sy + y0 * u)
            const w = Math.round((x1 - x0) * u)
            const h = Math.round((y1 - y0) * u)
            if (w < 1 || h < 1 || ax < 0 || ay < 0 || ax + w > cv.width || ay + h > cv.height) return -1
            const d = g.getImageData(ax, ay, w, h).data
            let n = 0
            for (let i = 0; i < d.length; i += 4) if (dist([d[i], d[i + 1], d[i + 2]], col) <= tol) n++
            return n
          }
          const WHITE = [255, 255, 255]
          const chests = sw.worldData.CHESTS.filter((c) => c.region === id)
          const boss = sw.worldData.AREA_BOSSES.find((b) => b.tier === 'boss' && sw.shapes.regionAt(b.x, b.z) === id)
          const fire = TT.CAMPFIRES.find((c) => c.id === id)
          const stone = (await import('/src/data/waypoints.ts')).WAYPOINTS.find((w) => w.id === 'wp_' + id)
          const camps = sw.worldData.CAMPS.filter((c) => sw.shapes.regionAt(c.x, c.z) === id && !c.tier)
          const best = (list, f) => Math.max(0, ...list.map(f))
          return {
            id,
            s: Math.round(v.s * 100) / 100,
            fit: Math.round(sw.mapDraw.fitView(cv.width, cv.height).s * 100) / 100,
            chest: best(chests, (c) => count(c.x, c.z, [255, 201, 74], 24, [-1.2, 1.2, -1, 1])),
            chestLabel: best(chests, (c) => count(c.x, c.z, WHITE, 4, [-2.5, 2.5, 0.6, 2.4])),
            boss: boss ? count(boss.x, boss.z, [168, 91, 240], 24, [-1.4, 1.4, -1.4, 1.4]) : -9,
            bossLabel: boss ? count(boss.x, boss.z, WHITE, 4, [-6, 6, -3.7, -1.6]) : -9,
            fire: count(fire.x, fire.z, [255, 138, 42], 30, [-1.4, 1.4, -1.6, 1.4]),
            fireLabel: count(fire.x, fire.z, WHITE, 4, [-7, 7, 1.2, 2.7]),
            stone: count(stone.x, stone.z, [127, 224, 255], 24, [-1.4, 1.4, -1.6, 1.6]),
            stoneLabel: count(stone.x, stone.z, [214, 244, 255], 6, [-9, 9, 1.4, 3]),
            campLabels: camps.filter((c) => count(c.x, c.z, [255, 243, 243], 5, [-3, 3, -0.8, 1]) >= 6).length + '/' + camps.length,
          }
        }, id),
      )
    }
    return rows
  }
  const detailOk = (rows) =>
    rows.length === 4 &&
    rows.every((q) => {
      const [a, b] = q.campLabels.split('/').map(Number)
      return q.s > q.fit * 1.5 && q.chest > 10 && q.chestLabel > 8 && q.boss > 15 && q.bossLabel > 8 && q.fire > 6 && q.fireLabel > 8 && q.stone > 6 && q.stoneLabel > 8 && b > 0 && a >= b / 2
    })
  const dDesk = await regionDetail(page, false)
  check('桌機：在高原、荒原、海岸、巨樹各按「目前區域」：寶箱、首領、營火、傳送石和它們的名字、營地等級都畫出來', detailOk(dDesk), dDesk)

  // 截圖：整個世界、目前區域（站在月光山谷的傳送石旁，高原以前去過）
  await page.setViewportSize({ width: 1280, height: 720 })
  const valley = stoneOf('wp_valley')
  await page.evaluate(() => window.__sw.useGame.getState().closeMenu())
  await page.waitForTimeout(200) // 讓上一次的地圖分頁（和它的提示訊息）先卸載
  await page.evaluate(
    ([vx, vz]) => {
      const sw = window.__sw
      sw.progress.story.step = 'c2_done'
      sw.progress.members[sw.combat.units[0].classId].level = 15 // 高原的關卡要 LV.13，開了高原的首領與寶箱才會出現在地圖上
      sw.frontier.refreshFrontier()
      sw.progress.regions = ['village', 'meadow', 'forest', 'ruins', 'northwoods', 'valley', 'pass_north', 'highland']
      sw.progress.waypoints = ['wp_village', 'wp_meadow', 'wp_forest', 'wp_ruins', 'wp_northwoods', 'wp_valley', 'wp_highland']
      sw.runtime.player.x = vx + 4
      sw.runtime.player.z = vz + 6
      sw.combat.units[0].x = vx + 4
      sw.combat.units[0].z = vz + 6
      sw.useGame.getState().openMenu('map')
    },
    [valley.x, valley.z],
  )
  await page.waitForTimeout(700)
  await page.locator('.ms').screenshot({ path: OUT + 'map-world.png' })
  await page.click('.map-zoom [data-zoom="region"]')
  await page.waitForTimeout(900)
  await page.locator('.ms').screenshot({ path: OUT + 'map-region.png' })
  await page.evaluate(() => window.__sw.useGame.getState().closeMenu())
  await page.context().close()

  // ── 手機橫拿（844×390，觸控）：控制鈕與確認框都在畫面內、觸控拖曳會平移、點傳送石跳確認框 ──
  const ctx2 = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  const p2 = await ctx2.newPage()
  p2.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message))
  await startGame(p2)
  await openMap(p2, ['wp_village', 'wp_meadow'], ['village', 'meadow'])
  await p2.waitForTimeout(600)
  await p2.tap('.map-zoom [data-zoom="region"]')
  await p2.waitForTimeout(300)
  const pv1 = await viewOf(p2)
  const pbox = await p2.locator('.map-wrap canvas').boundingBox()
  const cdp = await ctx2.newCDPSession(p2)
  const tx = pbox.x + pbox.width / 2
  const ty = pbox.y + pbox.height / 2
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tx, y: ty }] })
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: tx - i * 10, y: ty }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await p2.waitForTimeout(300)
  const pv2 = await viewOf(p2)
  const phoneDx = (60 * (pv2.cw / pv2.rw)) / pv1.s
  check('手機：觸控拖曳會平移地圖', Math.abs(pv2.px - pv1.px - phoneDx) < 0.5, { dx: pv2.px - pv1.px, phoneDx })
  await p2.tap('.map-zoom [data-zoom="world"]')
  await p2.waitForTimeout(300)
  const pm = stoneOf('wp_meadow')
  const ppt = await clientOf(p2, pm.x, pm.z)
  await p2.touchscreen.tap(ppt.x, ppt.y)
  await p2.waitForTimeout(300)
  const ph = await p2.evaluate(() => {
    const inView = (el) => {
      const r = el?.getBoundingClientRect()
      return !!r && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
    }
    const btns = [...document.querySelectorAll('.map-zoom button, .map-confirm button')]
    return { confirm: !!document.querySelector('.map-confirm'), confirmIn: inView(document.querySelector('.map-confirm')), zoomIn: inView(document.querySelector('.map-zoom')), minBtn: Math.round(Math.min(...btns.map((b) => b.getBoundingClientRect().height))), side: inView(document.querySelector('.map-side')) }
  })
  check('手機：點傳送石跳出確認框；縮放鈕、確認框都在畫面內、按鈕夠大（≥ 30 px）', ph.confirm && ph.confirmIn && ph.zoomIn && ph.side && ph.minBtn >= 30, ph)
  await p2.screenshot({ path: OUT + 'map-phone.png' })
  const dPhone = await regionDetail(p2, true)
  check('手機（844×390）：四個新區域按「目前區域」同樣畫出寶箱、首領、營火、傳送石和名字、營地等級', detailOk(dPhone), dPhone)
  await ctx2.close()
}

try {
  if (want('regions')) await regions()
  if (want('stretch')) await stretchSection()
  if (want('save')) await saveSection()
  if (want('flora-baseline')) await floraBaseline()
  if (want('flora')) await flora()
  if (want('perf')) await perf()
  if (want('levels')) await levelsSection()
  if (want('leash')) await leashSection()
  if (want('castle-exp')) await castleExpSection()
  if (want('tint')) await tintSection()
  if (want('frontier')) await frontierSection()
  if (want('vista-player')) await vistaPlayerSection()
  if (want('gates')) await gatesSection()
  if (want('content')) await contentSection()
  if (want('waypoints')) await waypointsSection()
  if (want('map')) await mapSection()
} catch (e) {
  check('測試流程未中斷', false, String(e && e.stack ? e.stack : e))
}
if (errs.length) console.log('console 錯誤（不算檢查）:', errs.slice(0, 5))
await browser.close()
const pass = results.filter((r) => r.ok).length
console.log(`world-qa: ${pass}/${results.length}`)
process.exit(pass === results.length ? 0 : 1)
