// 第二章夥伴手臂姿勢測試（本機 Edge 無頭，先開 dev server，或用 QA_URL 指定）：node companion-pose-qa.mjs
// 索恩（assassin）、莉拉（apothecary）播模型自帶動作，站著／走路時程式在手臂上疊一層微調，讓手臂收回身體旁：
//   - 站著時兩手張開程度（兩手掌左右距離 ÷ 兩肩左右距離）不超過原本四職業最大值的 1.15 倍
//   - 疊加強度（scene.userData.armPoseWeight）：站著、走路時 ≥ 0.9；出招、治療、倒下時 ≤ 0.1；切換時不瞬間跳動（含待機淡入途中再出手）
//   - 倒下停住後手臂維持動作姿勢，不跳回靜止姿勢
// 每項檢查印一行 ✔／✘；最後一行 `companion-pose-qa: <通過>/<總數>`，有失敗時 exit code 1。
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
const ev = (fn, arg) => page.evaluate(fn, arg)

await page.goto(URL_, { waitUntil: 'load' })
await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 60000 })
await ev(() => {
  for (const k of Object.keys(localStorage)) if (k.startsWith('starwish.')) localStorage.removeItem(k)
  const sw = window.__sw
  const g = sw.useGame.getState()
  g.setProfile({ classId: 'knight', name: '測試' })
  g.startGame()
  sw.progress.story.step = 'done'
  sw.useGame.setState({ dialog: null })
})
await page.waitForFunction(() => window.__sw.gl && !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 90000 })
await ev(() => {
  const sw = window.__sw
  for (const c of ['archer', 'mage', 'cleric', 'assassin', 'apothecary']) sw.cstate.recruitAlly(c)
  // 測試用小工具：依職業找隊友的 3D 物件、單位與疊加強度
  window.__pose = {
    group: (c) => sw.scene.getObjectByName(`ally:${c}`),
    unit: (c) => sw.cstate.combat.units.find((u) => u.id === sw.cstate.allyId(c)),
    weight(c) {
      let w
      window.__pose.group(c)?.traverse((o) => {
        if (w === undefined && typeof o.userData.armPoseWeight === 'number') w = o.userData.armPoseWeight
      })
      return w ?? null
    },
    spread(c) {
      const g = window.__pose.group(c)
      if (!g) return null
      g.updateMatrixWorld(true)
      const f = g.rotation.y
      const right = { x: Math.cos(f), z: -Math.sin(f) }
      const lat = (name) => {
        const b = g.getObjectByName(name)
        if (!b) return NaN
        const p = b.getWorldPosition(b.position.clone())
        return p.x * right.x + p.z * right.z
      }
      const hands = Math.abs(lat('LeftHand') - lat('RightHand'))
      const shoulders = Math.abs(lat('LeftArm') - lat('RightArm'))
      return Math.round((hands / shoulders) * 100) / 100
    },
  }
})
const setActive = (set) =>
  ev((s) => {
    const sw = window.__sw
    sw.cstate.setActiveCompanions(s)
    sw.useGame.setState((g) => ({ partyVersion: g.partyVersion + 1 }))
  }, set)

// 1) 原本四職業（弓箭手、法師、牧師；主角騎士不是隊友群組）站著的張開程度
await setActive(['archer', 'mage', 'cleric'])
await page.waitForTimeout(4000)
const baseList = await ev(() => ['archer', 'mage', 'cleric'].map((c) => window.__pose.spread(c)))
const base = Math.max(...baseList)
console.log('原本職業', JSON.stringify(baseList))

// 2) 索恩、莉拉站著
await setActive(['assassin', 'apothecary', 'cleric'])
await page.waitForTimeout(4000)
const idle = await ev(() => ({
  spread: { assassin: window.__pose.spread('assassin'), apothecary: window.__pose.spread('apothecary') },
  weight: { assassin: window.__pose.weight('assassin'), apothecary: window.__pose.weight('apothecary') },
}))
console.log('新夥伴站著', JSON.stringify(idle))
check('索恩站著兩手張開程度 ≤ 原本四職業最大值 × 1.15', idle.spread.assassin !== null && idle.spread.assassin <= base * 1.15, `${idle.spread.assassin}（上限 ${(base * 1.15).toFixed(2)}）`)
check('莉拉站著兩手張開程度 ≤ 原本四職業最大值 × 1.15', idle.spread.apothecary !== null && idle.spread.apothecary <= base * 1.15, `${idle.spread.apothecary}（上限 ${(base * 1.15).toFixed(2)}）`)
check('站著時疊加強度 ≥ 0.9', idle.weight.assassin >= 0.9 && idle.weight.apothecary >= 0.9, idle.weight)

// 手掌沒有動作軌道時，疊加不可一幀一幀累積：2 秒內手掌朝向（相對身體）的晃動，不能比不疊加時多太多。
// 不疊加的基準：暫時把兩人的 armPose 歸零（直接改 classes.ts 模組裡的設定，畫面每幀讀它）
const measureWobble = () => ev(async () => {
  const P = window.__pose
  const out = {}
  const samples = {}
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 100))
    for (const c of ['assassin', 'apothecary'])
      for (const side of ['LeftHand', 'RightHand']) {
        const g = P.group(c)
        const inv = g.getWorldQuaternion(g.quaternion.clone()).invert()
        const q = g.getObjectByName(side).getWorldQuaternion(g.quaternion.clone()).premultiply(inv)
        ;(samples[c + side] ??= []).push(q)
      }
  }
  for (const [k, qs] of Object.entries(samples)) {
    let worst = 0
    for (const a of qs) for (const b of qs) worst = Math.max(worst, a.angleTo(b))
    out[k] = Math.round((worst * 180) / Math.PI)
  }
  return out
})
const swapPoses = (zero) =>
  ev(async (zero) => {
    const url = performance.getEntriesByType('resource').map((r) => r.name).find((n) => n.includes('/src/data/classes.ts'))
    const { CLASSES } = await import(url)
    // 外觀物件拿的是同一個 armPose 參考：原地改數值，畫面下一幀就套用
    window.__savedPoses ??= {}
    for (const c of ['assassin', 'apothecary']) {
      const ap = CLASSES[c].clipModel.armPose
      if (zero) {
        window.__savedPoses[c] = JSON.parse(JSON.stringify(ap))
        for (const k of ['arm', 'fore', 'hand']) ap[k].fill(0)
      } else {
        const s = window.__savedPoses[c]
        for (const k of ['arm', 'fore', 'hand']) ap[k].splice(0, 3, ...s[k])
      }
    }
    await new Promise((r) => setTimeout(r, 500))
  }, zero)
await swapPoses(true)
const wobbleBase = await measureWobble()
await swapPoses(false)
const wobble = await measureWobble()
console.log('手掌晃動（度）', JSON.stringify({ base: wobbleBase, overlay: wobble }))
check('站著 2 秒手掌晃動不比不疊加時多 15° 以上（疊加不累積）', Object.keys(wobble).every((k) => wobble[k] <= wobbleBase[k] + 15), { base: wobbleBase, overlay: wobble })

// 3) 出招／治療：播一次性動作，期間疊加強度接近 0，前後連續取樣不可瞬間跳動
async function oneShot(cls, clip) {
  return ev(
    async ([cls, clip]) => {
      const P = window.__pose
      const samples = []
      let on = true
      const tick = (t) => {
        samples.push([t, P.weight(cls)])
        if (on) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
      const wait = (ms) => new Promise((r) => setTimeout(r, ms))
      await wait(100)
      const u = P.unit(cls)
      u.actionClip = clip
      u.actionSeq = (u.actionSeq ?? 0) + 1
      await wait(250)
      const during = P.weight(cls)
      await wait(2500)
      const after = P.weight(cls)
      on = false
      // 相鄰兩幀的變化不能比 0.08 秒淡入淡出還快（多給 0.05 誤差）
      let worst = 0
      for (let i = 1; i < samples.length; i++) {
        const dt = (samples[i][0] - samples[i - 1][0]) / 1000
        const over = Math.abs(samples[i][1] - samples[i - 1][1]) - (dt / 0.08 + 0.05)
        worst = Math.max(worst, over)
      }
      const missing = samples.filter((s) => typeof s[1] !== 'number').length
      return { during, after, worst: Math.round(worst * 100) / 100, frames: samples.length, missing }
    },
    [cls, clip],
  )
}
const atk = await oneShot('assassin', 'Attack')
console.log('索恩出招', JSON.stringify(atk))
check('出招中疊加強度 ≤ 0.1', atk.during !== null && atk.during <= 0.1, atk)
check('出招結束後疊加恢復 ≥ 0.9', atk.after >= 0.9, atk)
check('出招前後切換不跳動', atk.frames > 10 && atk.missing === 0 && atk.worst <= 0, atk)
const heal = await oneShot('apothecary', 'Heal')
console.log('莉拉治療', JSON.stringify(heal))
check('治療動作中疊加強度 ≤ 0.1', heal.during !== null && heal.during <= 0.1, heal)
check('治療前後切換不跳動', heal.frames > 10 && heal.missing === 0 && heal.worst <= 0, heal)

// 連續出手：出招播完、待機剛開始淡入時又出手（索恩實戰 0.75 秒一刀）。three 的 fadeOut 一律從 1 開始淡出，
// 待機權重會瞬間回到 1，疊加不能跟著跳
const chain = await ev(async () => {
  const P = window.__pose
  const u = P.unit('assassin')
  const fire = () => {
    u.actionClip = 'Attack'
    u.actionSeq = (u.actionSeq ?? 0) + 1
  }
  const samples = []
  let state = 'first'
  let on = true
  const tick = (t) => {
    const w = P.weight('assassin')
    samples.push([t, w])
    if (state === 'wait' && w > 0.05) {
      fire()
      state = 'again'
    }
    if (on) requestAnimationFrame(tick)
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  requestAnimationFrame(tick)
  await wait(100)
  fire()
  await wait(300)
  state = 'wait'
  for (let i = 0; i < 40 && state === 'wait'; i++) await wait(100)
  await wait(600)
  on = false
  let worst = 0
  for (let i = 1; i < samples.length; i++) {
    const dt = (samples[i][0] - samples[i - 1][0]) / 1000
    worst = Math.max(worst, Math.abs(samples[i][1] - samples[i - 1][1]) - (dt / 0.08 + 0.05))
  }
  return { refired: state === 'again', worst: Math.round(worst * 100) / 100, frames: samples.length, missing: samples.filter((s) => typeof s[1] !== 'number').length }
})
console.log('連續出手', JSON.stringify(chain))
check('待機淡入途中再出手，疊加不跳動', chain.refired && chain.frames > 10 && chain.missing === 0 && chain.worst <= 0, chain)
await page.waitForTimeout(2500)

// 4) 倒下：Death 播完會停在最後一格，疊加不能回來。
// mixer 只在數值有變時才寫入骨頭：動作停住後，手臂要維持動作的姿勢，不能跳回靜止姿勢
const dead = await ev(async () => {
  const P = window.__pose
  const u = P.unit('assassin')
  const combat = window.__sw.cstate.combat
  const g = P.group('assassin')
  const bones = ['LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm'].map((n) => g.getObjectByName(n))
  let last = null
  let jump = 0
  let on = true
  const tick = () => {
    const q = bones.map((b) => b.quaternion.clone())
    if (last) for (let i = 0; i < q.length; i++) jump = Math.max(jump, q[i].angleTo(last[i]))
    last = q
    if (on) requestAnimationFrame(tick)
  }
  combat.calm = -100 // 非戰鬥 calm > 4 時隊友會自動復活（sim.ts allyAI），先壓住
  u.alive = false
  requestAnimationFrame(tick)
  await new Promise((r) => setTimeout(r, 2000))
  on = false
  const w = P.weight('assassin')
  combat.calm = 10 // 交給模擬端照常復活
  return { w, jump: Math.round((jump * 180) / Math.PI) }
})
check('倒下時疊加強度 ≤ 0.1', dead.w !== null && dead.w <= 0.1, dead)
check('倒下期間手臂不會跳回靜止姿勢（相鄰兩幀 ≤ 25°）', dead.jump <= 25, dead)
await page.waitForTimeout(1500)

// 5) 走路：主角往前走，隊友跟上
await ev(() => {
  const sw = window.__sw
  const h = sw.runtime.player
  sw.runtime.path = sw.nav.findPath(h, { x: h.x + 30, z: h.z })
})
await page.waitForTimeout(1200)
const walk = await ev(() => ({
  speed: { assassin: window.__pose.unit('assassin').speed, apothecary: window.__pose.unit('apothecary').speed },
  weight: { assassin: window.__pose.weight('assassin'), apothecary: window.__pose.weight('apothecary') },
}))
console.log('走路', JSON.stringify(walk))
check('走路時疊加仍在（≥ 0.9）', walk.speed.assassin > 0.3 && walk.speed.apothecary > 0.3 && walk.weight.assassin >= 0.9 && walk.weight.apothecary >= 0.9, walk)

check('主控台沒有錯誤', errs.length === 0, errs.slice(0, 3))
await browser.close()
const pass = results.filter((r) => r.ok).length
console.log(`companion-pose-qa: ${pass}/${results.length}`)
process.exit(pass === results.length ? 0 : 1)
