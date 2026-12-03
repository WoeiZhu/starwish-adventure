// 霧隱古堡 Boss 的招式（設計見 docs/castle-boss-moves.md）。
// - 每一招都先出紅圈（hazards），圈停在最終位置後至少 1 秒才生效（追蹤圈 lockAt = 1、自爆蝠 1 秒）。
// - 每隻 Boss 有「一般」與「狂暴」兩組招式輪流出；魔像依生命分三階段（66% 換招、33% 狂暴）。
// - 每隻有自己的招牌機制：火痕（豬王）、吸血蝠（夜翼）、縮殼與殼爆（巨蟹）、安全圈與護盾連線（魔核）、旗手與破招（督軍）、自爆蝠（魔像）。
// sim.ts 的 enemySpecial 每幀呼叫 castleSpecial；castleTick 每幀處理縮殼、補召手下、魔像換階段、吸血與自爆蝠。
import { castleBoss, type CastleBossId } from '../../data/castle'
import { isBlockedAt } from '../../systems/pathfinding'
import { sfx } from '../../systems/sfx'
import { burst, pillar, ring, shake } from './fx'
import { addFeed, addFloater, combat, dist, setEnemyLevel, spawnEnemy } from './state'
import type { Hazard, Unit } from './types'

/** 同時存在的手下最多幾隻（狂暴、補召、督軍的援軍共用） */
export const MAX_MINIONS = 3
/** 狂暴後每隔幾秒補召手下（只有手下有作用的 Boss） */
const RESUMMON = 18
const RESUMMONS: ReadonlySet<string> = new Set<CastleBossId>(['bat', 'crystal', 'golem'])
/** 狂暴後召來的手下和 Boss 的連線 */
const LINK: Partial<Record<CastleBossId, 'leech' | 'guard'>> = { bat: 'leech', crystal: 'guard' }
/** 吸血蝠：每隻每秒替 Boss 回多少比例的生命 */
const LEECH = 0.004
/** 受到的傷害倍率：護盾連線、縮殼 */
const GUARD_MUL = 0.8
const SHELL_MUL = 0.2
/** 旗手：督軍攻擊、攻速加成 */
const BANNER_ATK = 1.2
const BANNER_SPEED = 1.1
/** 連線手下的生命倍率 */
const LINKED_HP = 0.5
/** 威嚇期間打掉這麼多比例的生命就破招 */
const BREAK = 0.08

const FIRE = '#ff7a2a'
const VIOLET = '#b06bff'
const SAFE = '#5dff9a'

const minionsOf = (e: Unit) => combat.units.filter((u) => u.castle === 'minion' && u.tag === e.tag && u.alive)
const linked = (e: Unit, kind: 'leech' | 'guard' | 'banner') => minionsOf(e).filter((m) => m.link?.kind === kind && m.link.to === e.id)

/** 讓畫面播放一次動作片段 */
function action(e: Unit, clip: string) {
  e.actionClip = clip
  e.actionSeq++
}

function circle(e: Unit, x: number, z: number, radius: number, delay: number, power: number, extra: Partial<Hazard> = {}) {
  combat.hazards.push({ owner: e, x, z, radius, delay, total: delay, power, ...extra })
}

/** 站著蓄力：期間不移動、不普攻 */
function hold(e: Unit, time: number, label: string) {
  e.castT = time
  e.castKind = 'hold'
  e.atkTimer = Math.max(e.atkTimer, time + 0.2)
  addFloater(e, label, '#ff8f8f', true, 3.4)
  sfx.taunt()
}

/** 從 (x, z) 往 (dx, dz) 方向連續落下的圈 */
function line(e: Unit, x: number, z: number, dx: number, dz: number, count: number, step: number, radius: number, delay: number, power: number, extra: Partial<Hazard> = {}) {
  for (let i = 1; i <= count; i++) circle(e, x + dx * step * i, z + dz * step * i, radius, delay + i * 0.12, power, extra)
}

const aim = (e: Unit, t: Unit) => Math.atan2(t.z - e.z, t.x - e.x)

// ── 手下 ──

/** 召喚手下（一起算在 MAX_MINIONS 內）；狂暴後的手下會和 Boss 連線，魔像的是自爆蝠，督軍第一隻是旗手 */
export function callMinions(e: Unit, count: number) {
  const def = castleBoss(e.castle)
  if (!def) return
  const n = Math.min(count, MAX_MINIONS - minionsOf(e).length)
  for (let i = 0; i < n; i++) {
    const side = i % 2 ? 1 : -1
    const m = spawnEnemy({ ...def.summon, x: e.x + side * (2.6 + i * 0.4), z: e.z + 1.4, level: Math.max(1, e.level - 2), tag: e.tag ?? 'castle' })
    m.castle = 'minion'
    setEnemyLevel(m, m.level) // 標成城堡的怪之後，改用城堡的成長方式重算
    const kind = LINK[def.id]
    if (kind && e.enraged) m.link = { kind, to: e.id }
    if (def.id === 'lizard' && e.enraged && linked(e, 'banner').length === 0) {
      m.link = { kind: 'banner', to: e.id }
      m.name = '砂鱗旗手'
      addFloater(m, '旗手', '#ffb03a', true, 2.4)
    }
    if (def.id === 'golem') m.bomber = true
    // 連線的手下是「快點打掉」的目標：生命只有一般手下的一半
    if (m.link) {
      m.maxHp = Math.round(m.maxHp * LINKED_HP)
      m.hp = m.maxHp
    }
    ring(m.x, m.z, def.color, 0.3, 2.2, 0.5)
  }
}

const ENRAGE_HINT: Record<string, string> = { boar: '衝過的路會燒起來', bat: '先打倒吸血蝠', crab: '縮殼時先退開', crystal: '先打倒連線的碎靈', lizard: '先打倒旗手', golem: '小心自爆蝠' }

/** 狂暴（sim.ts 的 enrage 呼叫，攻速、移速已經提高）：召兩隻手下，手下有作用的 Boss 之後定時補召 */
export function castleEnrage(e: Unit) {
  e.combo = 0
  callMinions(e, 2)
  if (RESUMMONS.has(e.castle ?? '')) e.resummon = RESUMMON
  const hint = ENRAGE_HINT[e.castle ?? '']
  if (hint) addFeed(`${e.name}狂暴了：${hint}！`, '#e0525a')
}

/** 威嚇（砂鱗督軍）完成：召來援軍，並提高攻速 */
export function finishRoar(e: Unit) {
  callMinions(e, 2)
  e.interval = Math.max(0.6, e.interval * 0.88)
  addFloater(e, '戰意高昂！', '#ffb03a', true, 3.4)
  addFeed(`${e.name}的威嚇召來了援軍！`, '#e0525a')
  pillar(e.x, e.z, '#ffb03a', 1.2, 6, 1)
  ring(e.x, e.z, '#ffb03a', 0.5, 7, 0.7)
  shake(0.35)
}

// ── 傷害與能力的修正（actions.ts、sim.ts 呼叫） ──

/** 受到的傷害倍率：縮殼 ×0.2、護盾連線 ×0.25（取比較低的） */
export function damageTakenMul(u: Unit) {
  if (!u.castle || u.castle === 'minion') return 1
  let k = 1
  if (u.shellT > 0) k = Math.min(k, SHELL_MUL)
  if (linked(u, 'guard').length) k = Math.min(k, GUARD_MUL)
  return k
}
/** 攻擊倍率：旗手活著時督軍 ×1.3 */
export const atkMul = (u: Unit) => (u.castle && u.castle !== 'minion' && linked(u, 'banner').length ? BANNER_ATK : 1)
/** 普攻間隔倍率：旗手活著時督軍攻速 +15% */
export const intervalMul = (u: Unit) => (u.castle && u.castle !== 'minion' && linked(u, 'banner').length ? 1 / BANNER_SPEED : 1)

/** 威嚇期間受到傷害：累積到 8% 最大生命就破招（每個職業都做得到，不只靠暈眩） */
export function onRoarDamage(u: Unit, d: number) {
  if (u.castKind !== 'roar') return
  u.breakDmg += d
  if (u.breakDmg < u.maxHp * BREAK) return
  u.castT = 0
  u.castKind = ''
  u.stun = Math.max(u.stun, 2)
  addFloater(u, '破招！', '#ffe27a', true, 3.4)
  addFeed(`${u.name}的威嚇被打斷了！`, '#ffe27a')
  ring(u.x, u.z, '#ffe27a', 0.5, 5, 0.6)
  shake(0.3)
}

// ── 隊友 AI ──

/** 會造成一次性傷害的城堡紅圈（擴散波、脈衝、安全圈、火痕另外處理） */
const strikes = (z: Hazard) => z.owner.alive && !!z.owner.castle && z.linger === undefined && !z.shape
/** 還在跟著人走的追蹤圈：固定之前不算「會打到這裡」 */
const tracking = (z: Hazard) => !!z.follow && z.delay > (z.lockAt ?? 0)
/** (x, z) 在 within 秒內會不會被紅圈打到 */
const struckAt = (x: number, z: number, r: number, within: number) =>
  combat.hazards.some((h) => strikes(h) && !tracking(h) && h.delay > 0 && h.delay <= within && Math.hypot(x - h.x, z - h.z) <= h.radius + r + 0.3)

/** 正在躲的隊友要去的點：選好後走到底，直到那批圈生效（不會在兩個圈之間來回彈） */
const evading = new WeakMap<Unit, { x: number; z: number; until: number }>()

/** 離自己最近、走得到、1.5 秒內不會被任何紅圈打到的點；都找不到就回傳 null */
function safeSpot(u: Unit) {
  let best: { x: number; z: number; d: number } | null = null
  for (const rad of [1.6, 2.6, 3.6, 5]) {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2
      const x = u.x + Math.cos(a) * rad
      const z = u.z + Math.sin(a) * rad
      if (isBlockedAt(x, z) || struckAt(x, z, u.radius, 1.5)) continue
      if (!best || rad < best.d) best = { x, z, d: rad }
    }
    if (best) return best
  }
  return null
}

/**
 * 隊友面對城堡 Boss 的招要走去哪（沒有危險就回傳 null）：
 * - 晶核脈衝：走進最近的綠圈
 * - 被回音標記或追蹤落石盯上（還沒固定）：離其他隊員遠一點
 * - 紅圈生效前 0.8 秒內還在圈裡：走到附近 1.5 秒內都不會被打到的點（避開整串裂地、十字、牆），到了就站著等圈生效
 * 擴散波太大，隊友不躲（傷害減半）；持續傷害的火痕由原本躲毒霧的邏輯處理。
 */
export function allyEvade(u: Unit): { x: number; z: number } | null {
  for (const z of combat.hazards) {
    if (z.shape !== 'pulse' || !z.owner.alive || !z.owner.castle || !z.safes?.length) continue
    if (Math.hypot(u.x - z.x, u.z - z.z) > z.radius) continue
    const s = z.safes.reduce((a, b) => (Math.hypot(u.x - b.x, u.z - b.z) < Math.hypot(u.x - a.x, u.z - a.z) ? b : a))
    if (Math.hypot(u.x - s.x, u.z - s.z) > s.r * 0.6) return { x: s.x, z: s.z }
    return null
  }
  const mark = combat.hazards.find((z) => z.follow === u && tracking(z) && z.owner.alive)
  if (mark) {
    const others = combat.units.filter((p) => p.team === 'party' && p.alive && p !== u)
    if (others.length) {
      const cx = others.reduce((a, p) => a + p.x, 0) / others.length
      const cz = others.reduce((a, p) => a + p.z, 0) / others.length
      const base = Math.atan2(u.z - cz, u.x - cx)
      // 正後方是牆就往兩側偏
      for (const da of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8]) {
        const x = u.x + Math.cos(base + da) * 3
        const z = u.z + Math.sin(base + da) * 3
        if (!isBlockedAt(x, z)) return { x, z }
      }
    }
  }
  const keep = evading.get(u)
  if (keep && combat.time < keep.until) return keep
  evading.delete(u)
  const threat = combat.hazards.find((z) => strikes(z) && !tracking(z) && z.delay > 0 && z.delay <= 0.8 && Math.hypot(u.x - z.x, u.z - z.z) <= z.radius + u.radius + 0.2)
  if (!threat) return null
  const spot = safeSpot(u)
  if (spot) {
    // 等到 1.5 秒內會落下的圈都生效完
    const last = Math.max(...combat.hazards.filter((z) => strikes(z) && z.delay > 0 && z.delay <= 1.5).map((z) => z.delay))
    const go = { x: spot.x, z: spot.z, until: combat.time + last + 0.05 }
    evading.set(u, go)
    return go
  }
  // 找不到安全的點（整片都是圈）：至少走出眼前這個圈
  const d = Math.hypot(u.x - threat.x, u.z - threat.z)
  const a = d > 0.05 ? Math.atan2(u.z - threat.z, u.x - threat.x) : u.id.length * 2.1
  return { x: threat.x + Math.cos(a) * (threat.radius + 1.2), z: threat.z + Math.sin(a) * (threat.radius + 1.2) }
}

/** Boss 脫戰回滿血、重新開始時：魔像回第一階段，手下的連線解除（之後狂暴再召的才會連線） */
export function castleReset(e: Unit) {
  e.phase = 0
  e.combo = 0
  for (const m of combat.units) if (m.link?.to === e.id) m.link = null
}

// ── 每幀 ──

/** 城堡的怪每幀呼叫：縮殼倒數、魔像換階段、補召手下、吸血、自爆蝠 */
export function castleTick(e: Unit, dt: number) {
  if (!e.alive) return
  if (e.castle === 'minion') return bomberTick(e)
  if (e.shellT > 0) e.shellT = Math.max(0, e.shellT - dt)
  if (e.castle === 'golem' && e.phase === 0 && e.hp < e.maxHp * 0.66) {
    e.phase = 1
    e.combo = 0
    addFloater(e, '星核覺醒！', VIOLET, true, 3.6)
    addFeed(`${e.name}的星核覺醒了，招式變得更兇猛！`, '#e0525a')
    pillar(e.x, e.z, VIOLET, 1.4, 8, 1.2)
    shake(0.4)
  }
  if (e.enraged && e.targetId !== null && RESUMMONS.has(e.castle ?? '')) {
    e.resummon -= dt
    if (e.resummon <= 0) {
      e.resummon = RESUMMON
      if (minionsOf(e).length < MAX_MINIONS) {
        callMinions(e, 2)
        addFeed(`${e.name}又召來了手下！`, '#e0525a')
      }
    }
  }
  const leech = linked(e, 'leech').length
  if (leech) e.hp = Math.min(e.maxHp, e.hp + e.maxHp * LEECH * leech * dt)
}

/** 自爆蝠：靠近隊員就停下，1 秒後自爆（範圍 2 m） */
function bomberTick(m: Unit) {
  if (!m.bomber || m.castT > 0 || m.stun > 0) return
  const near = combat.units.some((u) => u.team === 'party' && u.alive && dist(u, m) < 1.2 + u.radius + m.radius)
  if (!near) return
  m.castT = 1.2
  m.castKind = 'hold'
  m.atkTimer = 9
  addFloater(m, '自爆！', '#ff8f8f', true, 2)
  circle(m, m.x, m.z, 2, 1, 1.6, {
    color: '#b58cff',
    onHit: () => {
      if (!m.alive) return
      m.alive = false
      m.hp = 0
      m.deadTime = 0
      m.targetId = null
      burst(m.x, 0.6, m.z, '#b58cff', 26, 5, { up: 4, gravity: 8, size: 0.16, life: 0.8 })
    },
  })
}

// ── 招式 ──

type Move = { id: string; run: (e: Unit, t: Unit, party: Unit[]) => void }
const move = (id: string, run: Move['run']): Move => ({ id, run })

/** 火痕：沿著衝撞路徑留下持續燃燒的圈 */
function fireTrail(e: Unit, x: number, z: number, delay: number) {
  const len = Math.hypot(x - e.x, z - e.z)
  const n = Math.max(2, Math.floor(len / 1.6))
  for (let i = 0; i <= n; i++) {
    const k = i / n
    circle(e, e.x + (x - e.x) * k, e.z + (z - e.z) * k, 1, delay + 0.05 * i, 0.35, { linger: 4, tick: 0.7, tickTimer: 0, color: FIRE })
  }
}

/** 衝撞（狂暴時沿路留下火痕） */
const charge = (gap: number, label: (e: Unit) => string, id = 'charge') =>
  move(id, (e, t) => {
    e.special = gap
    const delay = 1.1
    circle(e, t.x, t.z, 2.2, delay, e.enraged ? 1.8 : 1.45, { dash: true, dashClip: 'Attack' })
    if (e.enraged) fireTrail(e, t.x, t.z, delay)
    hold(e, delay - 0.3, label(e))
  })

/** 以自己為中心往外擴散的震波（翻滾穿過，或離遠一點） */
const stomp = (waves: number, gap: number) =>
  move(waves > 1 ? 'stomp2' : 'stomp', (e) => {
    e.special = gap
    for (let i = 0; i < waves; i++) circle(e, e.x, e.z, 8.5, 1.2 + i * 0.7, waves > 1 ? 2 : 1.6, { shape: 'wave', speed: 8, color: '#ffb36b' })
    action(e, 'Attack')
    hold(e, 1.1, waves > 1 ? '雙重震波！' : '踐踏震波！')
  })

const BOAR_NORMAL = [
  charge(5.5, () => '蓄力衝撞！'),
  stomp(1, 5.5),
  move('sweep', (e, t) => {
    // 獠牙橫掃：前方扇形三圈
    e.special = 5
    const a0 = aim(e, t)
    for (const da of [-0.7, 0, 0.7]) circle(e, e.x + Math.cos(a0 + da) * 2.4, e.z + Math.sin(a0 + da) * 2.4, 1.7, 1.1, 1.5)
    action(e, 'Attack')
    hold(e, 1, '獠牙橫掃！')
  }),
]
// 狂暴：連衝三次（前兩次間隔短）、雙重震波、單次衝撞；衝撞都會留下火痕
const rush = (k: number) => charge(k < 2 ? 1.9 : 4, () => `連續衝撞 ${k + 1}！`, 'rush')
const BOAR_ANGRY = [rush(0), rush(1), rush(2), stomp(2, 4), charge(4, () => '烈焰衝撞！')]

const sonic = (twice: boolean) =>
  move(twice ? 'sonic2' : 'sonic', (e, _t, party) => {
    e.special = twice ? 4 : 6.5
    // 每位隊員腳下各一圈；狂暴時第二波追著每個人 1.3 秒後固定
    for (const u of party) circle(e, u.x, u.z, 1.9, 1.3, twice ? 1.4 : 1.2, { color: VIOLET })
    if (twice) for (const u of party) circle(e, u.x, u.z, 1.9, 2.3, 1.4, { color: VIOLET, follow: u, lockAt: 1 })
    action(e, 'Attack')
    hold(e, 1, twice ? '連續音波！' : '暗影音波！')
  })
const dive = move('dive', (e, t) => {
  e.special = e.enraged ? 4 : 6.5
  circle(e, t.x, t.z, 2, 1.1, e.enraged ? 1.6 : 1.4, { dash: true, dashClip: 'Attack' })
  hold(e, 0.8, '俯衝！')
})
const echo = move('echo', (e, _t, party) => {
  // 回音標記：隨機標記一名隊員，圈跟著他 2 秒後固定，再 1 秒爆炸
  e.special = e.enraged ? 4 : 6.5
  const u = party[Math.floor(Math.random() * party.length)]
  circle(e, u.x, u.z, 2.6, 3, 2, { color: VIOLET, follow: u, lockAt: 1 })
  addFloater(u, '回音標記！離開隊友', '#d8b6ff', true, 2.6)
  action(e, 'Attack')
  hold(e, 1, '回音標記！')
})
const BAT_NORMAL = [sonic(false), dive, echo]
const BAT_ANGRY = [sonic(true), dive, echo]

const rift = move('rift', (e, t) => {
  e.special = 6.5
  const a = aim(e, t)
  line(e, e.x, e.z, Math.cos(a), Math.sin(a), 5, 2.4, 1.8, 1.1, 1.5)
  action(e, 'Attack')
  hold(e, 1.1, '裂地！')
})
const spin = move('spin', (e) => {
  e.special = 6.5
  circle(e, e.x, e.z, 4.4, 1.5, 1.6)
  hold(e, 1.4, '巨螯迴旋！')
})
const rotary = move('rotary', (e, t) => {
  // 旋轉裂地：三道裂地像時鐘指針繞巨蟹轉，依序落下
  e.special = e.enraged ? 4.5 : 6.5
  const a0 = aim(e, t)
  for (let j = 0; j < 4; j++)
    for (let k = 0; k < 3; k++) {
      const a = a0 + (k * Math.PI * 2) / 3 + (j * Math.PI) / 3 // 四段共轉半圈
      for (const r of [2.6, 5]) circle(e, e.x + Math.cos(a) * r, e.z + Math.sin(a) * r, 1.5, 1.2 + j * 0.4, e.enraged ? 1.8 : 1.6)
    }
  action(e, 'Attack')
  hold(e, 1.2, '旋轉裂地！')
})
const fan = move('fan', (e, t) => {
  e.special = 4
  const a0 = aim(e, t)
  for (const da of [-0.45, 0, 0.45]) line(e, e.x, e.z, Math.cos(a0 + da), Math.sin(a0 + da), 5, 2.4, 1.7, 1.1, 2)
  action(e, 'Attack')
  hold(e, 1.1, '三向裂地！')
})
const shell = move('shell', (e) => {
  // 縮殼 3 秒：受到的傷害 −80%，結束時殼爆
  e.special = 4
  e.shellT = 3
  circle(e, e.x, e.z, 5, 3, 2.4)
  hold(e, 3, '縮殼！殼爆前退開')
  ring(e.x, e.z, '#ffd7a0', 0.4, 2.5, 3)
})
const CRAB_NORMAL = [rift, spin, rotary]
const CRAB_ANGRY = [fan, rotary, shell]

const starRing = (delay: number, power: number) => (e: Unit, t: Unit) => {
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    circle(e, t.x + Math.cos(a) * 3.6, t.z + Math.sin(a) * 3.6, 1.55, delay, power, { color: VIOLET })
  }
}
const starFall = (delay: number, power: number) => (e: Unit, t: Unit) => circle(e, t.x, t.z, 3.2, delay, power, { color: VIOLET })
const ringMove = move('ring', (e, t) => {
  e.special = 6.5
  action(e, 'Shoot')
  starRing(1.4, 1.2)(e, t)
  hold(e, 1, '星晶環！')
})
const fallMove = move('fall', (e, t) => {
  e.special = e.enraged ? 4 : 6.5
  action(e, 'Shoot')
  // 狂暴時預兆拉長到 1.6 秒：圈半徑 3.2 罩住自己時，1.4 秒很難走出去
  starFall(e.enraged ? 1.6 : 1.4, e.enraged ? 1.6 : 1.5)(e, t)
  hold(e, 1, '星晶墜落！')
})
const pulse = move('pulse', (e) => {
  // 晶核脈衝：全場爆發，只有三個綠色晶盾圈安全
  e.special = e.enraged ? 4.5 : 6.5
  const delay = 2.2
  const a0 = Math.random() * Math.PI * 2
  const safes: { x: number; z: number; r: number }[] = []
  for (let i = 0; i < 3; i++) {
    // 找不會卡在牆裡或店裡的位置
    for (let tries = 0; tries < 8; tries++) {
      const a = a0 + (i * Math.PI * 2) / 3 + tries * 0.35
      const x = e.x + Math.cos(a) * 6
      const z = e.z + Math.sin(a) * 6
      if (isBlockedAt(x, z) && tries < 7) continue
      safes.push({ x, z, r: 1.8 })
      break
    }
  }
  circle(e, e.x, e.z, 14, delay, 2.6, { shape: 'pulse', safes, color: VIOLET })
  for (const s of safes) circle(e, s.x, s.z, s.r, delay, 0, { shape: 'safe', color: SAFE })
  action(e, 'Shoot')
  hold(e, 2, '晶核脈衝！躲進綠圈')
})
const ringFall = move('ringfall', (e, t) => {
  // 先外圈、再中央：先站進中間，再趕快出來
  e.special = 4
  action(e, 'Shoot')
  starRing(1.3, 1.6)(e, t)
  starFall(2.6, 1.6)(e, t) // 外圈落下後還有 1.3 秒走出中央
  hold(e, 1.2, '星晶連擊！')
})
const CRYSTAL_NORMAL = [ringMove, fallMove, pulse]
const CRYSTAL_ANGRY = [ringFall, pulse, fallMove]

const rain = (waves: number) =>
  move(waves > 1 ? 'rain2' : 'rain', (e, _t, party) => {
    e.special = waves > 1 ? 4 : 6
    for (let w = 0; w < waves; w++)
      for (let i = 0; i < 6; i++) {
        const u = party[i % party.length]
        const a = Math.random() * Math.PI * 2
        const r = i < party.length && w === 0 ? 0.4 : 1.5 + Math.random() * 2.5
        circle(e, u.x + Math.cos(a) * r, u.z + Math.sin(a) * r, 1.5, 1.2 + w * 0.9 + (i % 3) * 0.15, waves > 1 ? 1.3 : 1.15)
      }
    action(e, 'Attack')
    hold(e, 1, waves > 1 ? '連續矛雨！' : '矛雨！')
  })
const roar = move('roar', (e) => {
  // 威嚇：1.8 秒內暈眩，或打掉牠 8% 生命，就能打斷
  e.special = e.enraged ? 4.5 : 7
  e.castT = 1.8
  e.castKind = 'roar'
  e.breakDmg = 0
  e.atkTimer = Math.max(e.atkTimer, 2)
  action(e, 'Threaten')
  addFloater(e, '威嚇…', '#ffb03a', true, 3.4)
  addFeed(`${e.name}正在威嚇！集中攻擊或用暈眩打斷牠`, '#e0525a')
  ring(e.x, e.z, '#ffb03a', 0.5, 6, 1.6)
  sfx.taunt()
})
const assault = move('assault', (e, t, party) => {
  // 號令突擊：手下各自朝目標直線衝鋒；場上沒手下就改放矛雨
  const mins = minionsOf(e)
  if (!mins.length) return rain(e.enraged ? 2 : 1).run(e, t, party)
  e.special = e.enraged ? 4 : 6
  for (const m of mins) {
    const d = Math.max(0.1, dist(m, t))
    const dx = (t.x - m.x) / d
    const dz = (t.z - m.z) / d
    const n = Math.min(5, Math.max(2, Math.round(d / 2)))
    line(m, m.x, m.z, dx, dz, n - 1, 2, 1.3, 1.2, 1.4)
    circle(m, m.x + dx * 2 * n, m.z + dz * 2 * n, 1.4, 1.2 + n * 0.12, 1.4, { dash: true, dashClip: 'Attack' })
  }
  action(e, 'Threaten')
  hold(e, 1, '號令突擊！')
})
const LIZARD_NORMAL = [rain(1), roar, assault] // 威嚇固定在第 2 招（castle-qa 依這個順序測打斷）
const LIZARD_ANGRY = [rain(2), roar, assault]

const smash = (delay: number) => (e: Unit, t: Unit) => circle(e, t.x, t.z, 4, delay, 1.7)
const cross = (dirs: number, delay: number) => (e: Unit, t: Unit) => {
  // 十字地裂：第一條對準目標；dirs = 8 時是米字
  const a0 = aim(e, t)
  for (let i = 0; i < dirs; i++) {
    const a = a0 + (i / dirs) * Math.PI * 2
    line(e, e.x, e.z, Math.cos(a), Math.sin(a), 4, 2.5, 1.5, delay, 1.4)
  }
}
const rockRing = (delay: number) => (e: Unit) => {
  // 外圈落石：貼近魔像是安全的
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    circle(e, e.x + Math.cos(a) * 6, e.z + Math.sin(a) * 6, 1.8, delay, 1.5, { color: VIOLET })
  }
}
const beam = (delay: number) => (e: Unit, t: Unit) => {
  // 星核光束：一道長裂地繞魔像轉半圈
  const a0 = aim(e, t)
  for (let j = 0; j < 6; j++) {
    const a = a0 + (j * Math.PI) / 5
    for (let i = 1; i <= 5; i++) circle(e, e.x + Math.cos(a) * 2.2 * i, e.z + Math.sin(a) * 2.2 * i, 1.4, delay + j * 0.3, 2, { color: VIOLET })
  }
}
const golemMove = (id: string, gap: (e: Unit) => number, label: string, run: (e: Unit, t: Unit) => void) =>
  move(id, (e, t) => {
    e.special = gap(e)
    e.attackAnim = 1
    run(e, t)
    hold(e, 1.3, label)
    burst(e.x, 0.4, e.z, '#b58cff', 18, 4, { up: 3, gravity: 6, size: 0.18, life: 0.7 })
  })
const g0 = () => 5.8
const g1 = () => 5
const GOLEM = [
  [golemMove('smash', g0, '星核重擊！', smash(1.4)), golemMove('cross', g0, '十字地裂！', cross(4, 1.3)), golemMove('rocks', g0, '落石環！靠近魔像', rockRing(1.5))],
  // 第二階段：原本三招（十字變米字）再加光束、追蹤落石
  [
    golemMove('smash', g1, '星核重擊！', smash(1.4)),
    golemMove('beam', g1, '星核光束！', beam(1.3)),
    golemMove('cross8', g1, '米字地裂！', cross(8, 1.3)),
    golemMove('rocks', g1, '落石環！靠近魔像', rockRing(1.5)),
    golemMove('track', g1, '追蹤落石！', (e, t) => circle(e, t.x, t.z, 2.4, 2.5, 1.8, { color: VIOLET, follow: t, lockAt: 1 })),
  ],
  [
    golemMove('smashrocks', () => 4.2, '重擊連落石！', (e, t) => {
      smash(1.4)(e, t)
      rockRing(2.3)(e)
    }),
    golemMove('beamcross', () => 4.5, '光束連地裂！', (e, t) => {
      beam(1.3)(e, t)
      cross(4, 2.9)(e, t)
    }),
    golemMove('track', () => 4, '追蹤落石！', (e, t) => {
      circle(e, t.x, t.z, 2.4, 2.5, 2, { color: VIOLET, follow: t, lockAt: 1 })
      const party = combat.units.filter((u) => u.team === 'party' && u.alive && u !== t)
      const o = party[Math.floor(Math.random() * party.length)]
      if (o) circle(e, o.x, o.z, 2.4, 2.5, 2, { color: VIOLET, follow: o, lockAt: 1 })
    }),
  ],
]

const POOLS: Record<Exclude<CastleBossId, 'golem'>, [Move[], Move[]]> = {
  boar: [BOAR_NORMAL, BOAR_ANGRY],
  bat: [BAT_NORMAL, BAT_ANGRY],
  crab: [CRAB_NORMAL, CRAB_ANGRY],
  crystal: [CRYSTAL_NORMAL, CRYSTAL_ANGRY],
  lizard: [LIZARD_NORMAL, LIZARD_ANGRY],
}

export function castleSpecial(e: Unit, t: Unit) {
  if (e.special > 0) return
  const d = dist(e, t) || 1
  if (d > 12) return
  const party = combat.units.filter((u) => u.team === 'party' && u.alive)
  const id = e.castle as CastleBossId
  const pool = id === 'golem' ? GOLEM[e.enraged ? 2 : Math.min(1, e.phase)] : POOLS[id]?.[e.enraged ? 1 : 0]
  if (!pool) return
  // 輪流出招：combo 每次加一
  const m = pool[e.combo++ % pool.length]
  e.move = m.id
  // 每招自己設定的 special 是「蓄力結束後」的冷卻（蓄力期間 sim.ts 不倒數），規格的 3.5～4.5 秒指的就是這個值
  m.run(e, t, party)
}
