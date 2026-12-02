// 特效片段（cue）：時間軸上的「特效」事件用名字呼叫這裡的函式。
// 每個片段只讀參數（顏色、大小、持續時間、範圍、半徑）與位置，不碰遊戲邏輯。
import { SLASH_ARC, type VfxWorld } from './VfxWorld'
import type { CueCtx } from './types'

export type CueName =
  | 'slash'
  | 'hitSpark'
  | 'charge'
  | 'muzzle'
  | 'castCircle'
  | 'areaCircle'
  | 'explosion'
  | 'healPillar'
  | 'healBurst'
  // 其餘技能
  | 'auraRise'
  | 'streakUp'
  | 'speedLines'
  | 'shieldUp'
  | 'critGlint'
  | 'ultBurst'
  | 'pierceFlash'
  | 'arrowRainCall'
  | 'volleyHit'
  | 'frostBurst'
  | 'meteorCall'
  | 'meteorFall'
  | 'meteorImpact'
  | 'emberPop'
  | 'holySpark'
  | 'potionSplash'
  | 'cutMark'
  // 增益技的招牌外觀
  | 'windSpiral'
  | 'flameCrown'
  | 'shieldShell'
  | 'blessingRain'
  | 'leafSwirl'
  | 'speedBubbles'
  // 必殺技起手
  | 'volleyUp'
  | 'fireSurge'
  | 'groundSlam'
  | 'heavenBeam'
  | 'shadowBurst'
  | 'toxicGeyser'
  | 'bashImpact'
  | 'tauntWave'
  | 'tauntMark'
  | 'guardianDome'
  | 'holyImpact'
  | 'holyDomain'
  | 'holyPulse'
  | 'slashSide'
  | 'slashSideR'
  | 'daggerCut'
  | 'daggerCutR'
  | 'spinSlash'
  | 'shadowVanish'
  | 'shadowLand'
  | 'poisonCloud'
  | 'sporeGrow'
  | 'sporeBurst'

const fwd = (facing: number) => [Math.sin(facing), Math.cos(facing)] as const

/** 隕石從天上落到地面的時間（秒）：戰鬥模擬在傷害前這麼久放出隕石，畫面依剩餘時間算高度 */
export const METEOR_FALL = 0.45

export const CUES: Record<CueName, (w: VfxWorld, c: CueCtx) => void> = {
  /** 斬擊：主刀光＋一道較細的殘影，刀尖甩出火花 */
  slash(w, c) {
    const { p } = c
    // 刀光畫在刀尖附近：射程含怪物體型，視覺半徑略小一點
    const reach = p.range * 0.85
    w.slash({ x: c.x, y: c.y, z: c.z, facing: c.facing, reach, color: p.color, color2: p.color2, duration: p.duration, tilt: -0.32 })
    w.slash({
      x: c.x,
      y: c.y + 0.08,
      z: c.z,
      facing: c.facing,
      reach: reach * 0.82,
      color: '#ffffff',
      color2: p.color2,
      duration: p.duration * 0.85,
      tilt: -0.22,
      opacity: 0.55,
    })
    // 弧線外緣沿切線甩出的火花
    for (let i = 0; i < w.n(9 * p.size); i++) {
      const a = c.facing + (Math.random() - 0.5) * 2.2
      const r = reach * (0.85 + Math.random() * 0.2)
      w.particle(
        {
          x: c.x + Math.sin(a) * r,
          y: c.y - 0.1 + Math.random() * 0.3,
          z: c.z + Math.cos(a) * r,
          vx: Math.cos(a) * 4,
          vy: 0.6 + Math.random(),
          vz: -Math.sin(a) * 4,
          life: 0.22 + Math.random() * 0.12,
          size: 0.13 * p.size,
          color: w.color(p.color),
          stretch: 3,
          drag: 3,
        },
        true,
      )
    }
  },

  /** 命中火花：閃光、四散的光痕、地面小衝擊波 */
  hitSpark(w, c) {
    const { p } = c
    const s = p.size
    w.flash(c.x, c.y, c.z, p.color, 0.9 * s, 0.14)
    w.flash(c.x, c.y, c.z, '#ffffff', 0.45 * s, 0.1, false)
    w.burst({ x: c.x, y: c.y, z: c.z, count: 12, speed: 6 * s, up: 3, color: '#ffffff', color2: p.color, size: 0.16 * s, life: 0.28, stretch: 3, drag: 4, add: true })
    w.burst({ x: c.x, y: c.y, z: c.z, count: 6, speed: 2.5, up: 2, gravity: 6, color: p.color, color2: p.color2, size: 0.18 * s, life: 0.45 })
    w.shockwave(c.x, 0, c.z, 0.2, 1.1 * s, p.color, 0.3, 0.1)
  },

  /** 集氣：光點往發射點收束，中心光暈慢慢變大 */
  charge(w, c) {
    const { p } = c
    const s = p.size
    const life = Math.min(0.45, p.duration * 0.6)
    w.converge(c.x, c.y, c.z, 16 * s, 0.7 * s, life, p.color, 0.14 * s)
    w.particle({ x: c.x, y: c.y, z: c.z, life, size: 0.1 * s, size1: 0.5 * s, color: w.color(p.color), alpha: 0.9 }, true)
  },

  /** 出手閃光：往前噴的小火花 */
  muzzle(w, c) {
    const { p } = c
    const s = p.size
    w.flash(c.x, c.y, c.z, p.color, 0.6 * s, 0.12)
    w.burst({ x: c.x, y: c.y, z: c.z, count: 7, speed: 5 * s, color: '#ffffff', color2: p.color, size: 0.11 * s, life: 0.2, stretch: 2.5, drag: 5, add: true, dir: c.facing, cone: 0.9 })
  },

  /** 施放者腳下的魔法陣（大小跟著 size） */
  castCircle(w, c) {
    const { p } = c
    w.circle(c.x, 0, c.z, 1.15 * p.size, p.color, p.color2, p.duration)
    w.burst({ x: c.x, y: 0.05, z: c.z, count: 12, speed: 0.3, up: 2.2, spread: 1 * p.size, color: p.color2, color2: p.color, size: 0.13, life: p.duration, drag: 0.5 })
  },

  /** 目標位置的魔法陣（半徑 = 作用半徑） */
  areaCircle(w, c) {
    const { p } = c
    w.circle(c.x, 0, c.z, p.radius, p.color, p.color2, p.duration)
  },

  /** 爆炸：閃光、衝擊波、火焰、煙、火星，加上鏡頭震動 */
  explosion(w, c) {
    const { p } = c
    const s = p.size
    const r = p.radius
    // 明亮的草地上加亮混合容易變成一片白：閃光用一般混合，只留一點加亮
    w.flash(c.x, c.y, c.z, p.color2, r * 1.1 * s, 0.2, false)
    w.particle({ x: c.x, y: c.y, z: c.z, life: 0.16, size: r * 0.4 * s, size1: r * 0.9 * s, color: w.color(p.color2), alpha: 0.5 }, true)
    w.shockwave(c.x, 0, c.z, 0.3, r, p.color, 0.42, 0.09)
    w.shockwave(c.x, 0, c.z, 0.1, r * 0.6, p.color2, 0.3, 0.16)
    // 火焰：往上翻滾、顏色從亮黃變成主色（一般混合才看得出橘色）
    w.burst({ x: c.x, y: c.y, z: c.z, count: 30 * s, speed: 3.6 * r * 0.5, up: 3.5, spread: 0.3, color: p.color2, color2: p.color, size: 0.45 * s, life: 0.55, drag: 3.5 })
    w.burst({ x: c.x, y: c.y, z: c.z, count: 10 * s, speed: 2.4 * r * 0.5, up: 2.5, spread: 0.2, color: p.color2, color2: p.color, size: 0.3 * s, life: 0.35, drag: 3.5, add: true, alpha: 0.6 })
    // 煙：慢慢變大、往上飄
    const smoke = w.color('#7d6f6a')
    for (let i = 0; i < w.n(12 * s); i++) {
      const a = Math.random() * Math.PI * 2
      const v = 0.6 + Math.random() * 1.2
      w.particle({
        x: c.x + Math.cos(a) * 0.3,
        y: c.y,
        z: c.z + Math.sin(a) * 0.3,
        vx: Math.cos(a) * v,
        vy: 0.9 + Math.random() * 0.8,
        vz: Math.sin(a) * v,
        life: 0.9 + Math.random() * 0.4,
        size: 0.35 * s,
        size1: 1.2 * s,
        color: smoke,
        alpha: 0.4,
        drag: 1.8,
      })
    }
    // 火星：有重力的拉長光點
    w.burst({ x: c.x, y: c.y, z: c.z, count: 16 * s, speed: 7 * s, up: 6, gravity: 12, color: '#fff3c4', color2: p.color, size: 0.13 * s, life: 0.7, stretch: 2, drag: 0.8, add: true })
    c.shake?.(0.22 * Math.min(1.6, s))
  },

  /** 治療光柱：光柱、上升的光點、地面光環 */
  healPillar(w, c) {
    const { p } = c
    const s = p.size
    w.pillar(c.x, c.z, 0.55 * s, 3 * s, p.color, p.color2, p.duration * 0.8)
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 22 * s, speed: 0.25, up: 2.6, spread: 0.6 * s, color: p.color2, color2: p.color, size: 0.16 * s, life: p.duration * 0.9, drag: 0.4 })
    w.shockwave(c.x, 0, c.z, 0.2, p.radius, p.color, 0.5, 0.08)
  },

  /** 治療生效：閃爍的光點從身上散開 */
  healBurst(w, c) {
    const { p } = c
    const s = p.size
    w.flash(c.x, c.y, c.z, p.color, 1.1 * s, 0.25, false)
    w.burst({ x: c.x, y: c.y, z: c.z, count: 18, speed: 2.4 * s, up: 2.5, gravity: -0.5, color: '#ffffff', color2: p.color, size: 0.14 * s, life: 0.7, drag: 2, add: true })
  },

  // ───────── 其餘技能 ─────────

  /** 增益光環：腳下魔法陣、光柱、地面光環、緩緩上升的光點 */
  auraRise(w, c) {
    const { p } = c
    const s = p.size
    w.circle(c.x, 0, c.z, 0.95 * s, p.color, p.color2, 0.9)
    w.pillar(c.x, c.z, 0.45 * s, 2.6 * s, p.color, p.color2, 0.8)
    w.shockwave(c.x, 0, c.z, 0.3, 1.5 * s, p.color, 0.45, 0.1)
    w.burst({ x: c.x, y: 0.15, z: c.z, count: 16 * s, speed: 0.5, up: 2.8, spread: 0.7 * s, color: p.color2, color2: p.color, size: 0.16 * s, life: 0.9, drag: 0.5 })
  },

  /** 往上竄的細光痕（攻擊力、攻速提升） */
  streakUp(w, c) {
    const { p } = c
    w.burst({ x: c.x, y: 0.2, z: c.z, count: 12, speed: 0.4, up: 5, spread: 0.6, color: '#ffffff', color2: p.color, size: 0.13, life: 0.5, drag: 0.3, stretch: 3.5, add: true })
  },

  /** 往身後拉出的速度線（移速、攻速） */
  speedLines(w, c) {
    const { p } = c
    for (let i = 0; i < w.n(9); i++) {
      const a = c.facing + Math.PI + (Math.random() - 0.5) * 0.9
      w.particle(
        { x: c.x + (Math.random() - 0.5) * 0.7, y: 0.25 + Math.random() * 1.1, z: c.z + (Math.random() - 0.5) * 0.7, vx: Math.sin(a) * 7, vz: Math.cos(a) * 7, life: 0.3, size: 0.11, color: w.color('#ffffff'), color2: w.color(p.color), stretch: 4, drag: 2 },
        true,
      )
    }
  },

  /** 護盾：半透明光球、閃光、環繞的亮點 */
  shieldUp(w, c) {
    const { p } = c
    const s = p.size
    w.flash(c.x, 1, c.z, p.color, 2.2 * s, 0.38, false)
    w.flash(c.x, 1, c.z, '#ffffff', 1.1 * s, 0.2)
    w.shockwave(c.x, 0, c.z, 0.4, 1.8 * s, p.color2, 0.5, 0.14)
    w.burst({ x: c.x, y: 1, z: c.z, count: 14, speed: 2.2, up: 1.2, spread: 0.3, color: '#ffffff', color2: p.color, size: 0.14, life: 0.6, drag: 1.6, add: true })
  },

  /** 暴擊／強化：閃爍的星點 */
  critGlint(w, c) {
    const { p } = c
    w.flash(c.x, 1, c.z, p.color2, 1.2, 0.2, false)
    w.burst({ x: c.x, y: 1, z: c.z, count: 12, speed: 1.6, up: 2, gravity: -0.3, spread: 0.5, color: '#ffffff', color2: p.color, size: 0.18, life: 0.55, drag: 1.6, add: true })
  },

  /** 必殺技起手：金白光柱、雙層衝擊波、四散的光點 */
  ultBurst(w, c) {
    const { p } = c
    w.pillar(c.x, c.z, 0.9, 6, '#ffe9a8', '#ffffff', 0.8)
    w.shockwave(c.x, 0, c.z, 0.2, 3.6, '#ffffff', 0.7, 0.1)
    w.shockwave(c.x, 0, c.z, 0.3, 2.6, p.color, 0.55, 0.14)
    w.burst({ x: c.x, y: 0.3, z: c.z, count: 30, speed: 4.5, up: 6, gravity: 5, color: '#ffe9a8', color2: p.color, size: 0.2, life: 0.9, add: true })
  },

  /** 穿透箭出手：很亮的一條線往前射出去 */
  pierceFlash(w, c) {
    const { p } = c
    w.flash(c.x, c.y, c.z, '#ffffff', 1.1, 0.14)
    w.burst({ x: c.x, y: c.y, z: c.z, count: 14, speed: 10, color: '#ffffff', color2: p.color2, size: 0.11, life: 0.22, stretch: 6, drag: 4, add: true, dir: c.facing, cone: 0.25 })
    w.shockwave(c.x, 0, c.z, 0.2, 1.4, p.color2, 0.25, 0.1)
  },

  /** 箭雨範圍標示：地面圓圈撐滿整段持續時間，金色光點往上飄 */
  arrowRainCall(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.circle(c.x, 0, c.z, r, p.color, p.color2, p.duration)
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 14, speed: 0.4, up: 2.2, spread: r * 0.8, color: p.color2, color2: p.color, size: 0.14, life: 1.1, drag: 0.5, add: true })
  },

  /** 箭雨每一輪落下：範圍邊緣收縮的光環、幾處箭矢濺起的火花 */
  volleyHit(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.shockwave(c.x, 0, c.z, r * 0.45, r, p.color, 0.3, 0.1)
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2
      const d = Math.sqrt(Math.random()) * r * 0.85
      const x = c.x + Math.cos(a) * d
      const z = c.z + Math.sin(a) * d
      w.flash(x, 0.3, z, '#ffffff', 0.5, 0.1)
      w.burst({ x, y: 0.2, z, count: 6, speed: 3, up: 3, gravity: 8, color: '#ffffff', color2: p.color, size: 0.14, life: 0.35, stretch: 2.5, drag: 1.5, add: true })
    }
  },

  /** 冰霜衝擊：藍白圓陣、冰晶往上炸開、飄落的雪花 */
  frostBurst(w, c) {
    const { p } = c
    const s = p.size
    const r = c.r ?? p.radius
    w.circle(c.x, 0, c.z, r, p.color, p.color2, 0.9)
    w.flash(c.x, 0.6, c.z, '#e8f8ff', r * 0.9 * s, 0.22, false)
    w.shockwave(c.x, 0, c.z, 0.3, r, p.color, 0.4, 0.12)
    w.shockwave(c.x, 0, c.z, 0.2, r * 0.65, '#ffffff', 0.3, 0.16)
    w.burst({ x: c.x, y: 0.2, z: c.z, count: 24 * s, speed: r * 1.4, up: 5.5, gravity: 9, color: '#ffffff', color2: p.color, size: 0.16 * s, life: 0.65, stretch: 2.2, drag: 1.4 })
    w.burst({ x: c.x, y: 1.2, z: c.z, count: 22 * s, speed: 1.2, up: 1, spread: r * 0.8, gravity: 1.2, color: '#ffffff', color2: p.color2, size: 0.18 * s, life: 1.3, drag: 1 })
    c.shake?.(0.16)
  },

  /** 隕石風暴起手：整片範圍用紅橘色圓陣圈起來，餘燼往上飄 */
  meteorCall(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.circle(c.x, 0, c.z, r, p.color, p.color2, p.duration)
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 20, speed: 0.4, up: 2.6, spread: r * 0.8, color: p.color2, color2: p.color, size: 0.16, life: 1.4, drag: 0.5, add: true })
  },

  /** 隕石落點預警：地上的紅色圓陣與發光，火星往上竄。隕石本體由 SkillVfx 跟著戰鬥模擬畫（同步落地） */
  meteorFall(w, c) {
    const { p } = c
    w.circle(c.x, 0, c.z, 1.7, '#ff3b1f', p.color2, METEOR_FALL + 0.08)
    w.flash(c.x, 0.15, c.z, '#ff5a2a', 2.4, METEOR_FALL, false)
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 10, speed: 0.3, up: 2.4, spread: 1.2, color: p.color2, color2: '#ff3b1f', size: 0.14, life: METEOR_FALL + 0.1, drag: 0.5, add: true })
  },

  /** 隕石落地：強光、火球翻騰、火柱、火光與塵土兩圈衝擊波、碎石、焦黑地面與餘燼 */
  meteorImpact(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    const { x, z } = c
    w.flash(x, 0.8, z, '#ffffff', r * 0.9, 0.12)
    // 往外翻的一團火球（一般混合，亮草地上才看得出橘色）
    w.particle({ x, y: 0.6, z, life: 0.35, size: r * 0.25, size1: r * 0.75, color: w.color(p.color2), color2: w.color(p.color), alpha: 0.85 })
    CUES.explosion(w, { ...c, p: { ...p, radius: r * 0.55, size: 1.4 } })
    w.pillar(x, z, 0.8, 5, p.color, p.color2, 0.4)
    w.shockwave(x, 0, z, 0.3, r * 0.95, p.color, 0.45, 0.14)
    w.shockwave(x, 0, z, 0.2, r * 1.15, '#ffe9c4', 0.6, 0.06)
    // 貼地往外推的塵土
    const dust = w.color('#a08a70')
    const n = w.n(14)
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.3
      const v = 3 + Math.random() * 2.5
      w.particle({ x: x + Math.cos(a) * 0.5, y: 0.25, z: z + Math.sin(a) * 0.5, vx: Math.cos(a) * v, vy: 0.4, vz: Math.sin(a) * v, life: 0.9, size: 0.4, size1: 1.1, color: dust, alpha: 0.45, drag: 3 })
    }
    // 碎石：有重力的深色石塊
    w.burst({ x, y: 0.4, z, count: 16, speed: 6, up: 7, gravity: 16, color: '#4a3a30', color2: '#2a1e18', size: 0.22, life: 0.9, drag: 0.5, dark: true })
    w.circle(x, 0, z, r * 0.42, '#3a2a22', p.color, 1.8)
    w.burst({ x, y: 0.1, z, count: 12, speed: 0.3, up: 1.4, spread: r * 0.35, color: '#ffb347', color2: p.color, size: 0.13, life: 1.6, drag: 0.6, add: true })
    c.shake?.(0.14)
  },

  /** 法師普攻小火球命中：小火光、火星與一縷煙（不震鏡頭） */
  emberPop(w, c) {
    const { p } = c
    // 爆在怪物面向施放者的那一面，不會被怪物的身體擋住
    const [fx, fz] = fwd(c.facing)
    const x = c.x - fx * 0.5
    const z = c.z - fz * 0.5
    w.flash(x, c.y, z, p.color2, 1.4, 0.16, false)
    w.flash(x, c.y, z, '#ffffff', 0.8, 0.09)
    w.shockwave(c.x, 0, c.z, 0.15, p.radius, p.color, 0.28, 0.12)
    w.burst({ x, y: c.y, z, count: 12, speed: 2.4, up: 2.6, spread: 0.15, color: p.color2, color2: p.color, size: 0.3, life: 0.34, drag: 3.5 })
    w.burst({ x, y: c.y, z, count: 10, speed: 5.5, up: 3, gravity: 10, color: '#fff3c4', color2: p.color, size: 0.11, life: 0.42, stretch: 2, drag: 1, add: true, dir: c.facing + Math.PI, cone: 2.4 })
    w.particle({ x, y: c.y + 0.1, z, vy: 0.7, life: 0.6, size: 0.22, size1: 0.6, color: w.color('#7d6f6a'), alpha: 0.35, drag: 1 })
  },

  /** 聖者普攻命中：金色閃光、一小道光柱、往上飄的光點與地面光環 */
  holySpark(w, c) {
    const { p } = c
    const [fx, fz] = fwd(c.facing)
    const x = c.x - fx * 0.45
    const z = c.z - fz * 0.45
    w.flash(x, c.y, z, p.color, 1.3, 0.18, false)
    w.flash(x, c.y, z, '#ffffff', 0.75, 0.1)
    w.pillar(c.x, c.z, 0.3, 1.9, p.color, p.color2, 0.35)
    w.shockwave(c.x, 0, c.z, 0.15, p.radius, p.color, 0.3, 0.1)
    w.burst({ x, y: c.y, z, count: 12, speed: 2.2, up: 2.6, gravity: -0.4, color: '#ffffff', color2: p.color, size: 0.15, life: 0.6, drag: 1.8, add: true })
  },

  /** 藥瓶碎裂：玻璃碎片閃一下、綠色藥水往外濺再落下、一圈水花、冒泡與一小團藥霧 */
  potionSplash(w, c) {
    const { p } = c
    const [fx, fz] = fwd(c.facing)
    const x = c.x - fx * 0.4
    const z = c.z - fz * 0.4
    const y = c.y + 0.2
    w.flash(x, y, z, p.color2, 1.1, 0.16, false)
    w.burst({ x, y, z, count: 10, speed: 4.5, up: 3, gravity: 12, color: '#ffffff', color2: '#d8fff0', size: 0.09, life: 0.4, stretch: 2.5, drag: 1, add: true })
    w.burst({ x, y, z, count: 18, speed: 3.2, up: 3.5, gravity: 11, color: p.color, color2: p.color2, size: 0.2, life: 0.55, drag: 0.6 })
    w.shockwave(c.x, 0, c.z, 0.15, 1.1, p.color, 0.32, 0.12)
    w.burst({ x: c.x, y: 0.2, z: c.z, count: 6, speed: 0.3, up: 1.6, spread: 0.5, color: '#eaffd8', color2: p.color, size: 0.13, life: 0.8, drag: 0.8, add: true })
    const mist = w.color('#8fd65a')
    for (let i = 0; i < w.n(3); i++) {
      const a = Math.random() * Math.PI * 2
      w.particle({ x: c.x + Math.cos(a) * 0.3, y: 0.35, z: c.z + Math.sin(a) * 0.3, vx: Math.cos(a) * 0.4, vy: 0.5, vz: Math.sin(a) * 0.4, life: 0.8, size: 0.3, size1: 0.8, color: mist, alpha: 0.35, drag: 1 })
    }
  },

  /** 快斬命中：一道斜斜劃過目標的亮線（拉長的光點很快停住） */
  cutMark(w, c) {
    const { p } = c
    const [fx, fz] = fwd(c.facing)
    const x = c.x - fx * 0.35
    const z = c.z - fz * 0.35
    const side = Math.random() < 0.5 ? 1 : -1
    // 右手方向 = (-fz, fx)；沿右手方向、斜往下劃
    const vx = -fz * side * 11
    const vz = fx * side * 11
    const x0 = x - vx * 0.05
    const z0 = z - vz * 0.05
    w.particle({ x: x0, y: c.y + 0.35, z: z0, vx, vy: -6, vz, life: 0.14, size: 0.12, size1: 0.05, color: w.color('#ffffff'), color2: w.color(p.color), stretch: 8, drag: 6 }, true)
    w.particle({ x: x0, y: c.y + 0.35, z: z0, vx, vy: -6, vz, life: 0.2, size: 0.22, size1: 0.08, color: w.color(p.color), stretch: 7, drag: 6, alpha: 0.7 }, true)
  },

  // ───────── 增益技：每個職業一種招牌外觀 ─────────

  /** 疾風之姿：三層綠色風刃由下往上繞著身體轉（細光痕在草地上看不清，改用刀光弧），被風捲起的葉片 */
  windSpiral(w, c) {
    const { p } = c
    for (let k = 0; k < 3; k++) {
      const facing = c.facing + k * 2.1
      const y = 0.25 + k * 0.6
      const reach = 0.8 + k * 0.12
      w.slash({ x: c.x, y, z: c.z, facing, reach, color: '#3f9e3a', color2: p.color, duration: 0.22 + k * 0.06, tilt: -0.08, opacity: 0.9 })
      w.slash({ x: c.x, y: y + 0.12, z: c.z, facing: facing + Math.PI, reach: reach * 0.9, color: '#ffffff', color2: p.color, duration: 0.25 + k * 0.06, tilt: -0.08, opacity: 0.8 })
    }
    w.burst({ x: c.x, y: 0.3, z: c.z, count: 10, speed: 2.5, up: 3, gravity: 2, spread: 0.5, color: '#3f9e3a', color2: '#9dff8a', size: 0.3, life: 0.8, drag: 1.5 })
    w.shockwave(c.x, 0, c.z, 0.3, 1.6, p.color, 0.4, 0.1)
  },

  /** 魔力覺醒：腳下一圈火焰往上竄成火冠，胸口一團火光與往上噴的火星 */
  flameCrown(w, c) {
    const { p } = c
    const n = w.n(20)
    // 火焰本體用一般混合的深橘紅（加色混合在草地上會變成淡黃），外層再疊一層加色的亮光
    const core = w.color('#ffb347')
    const deep = w.color('#e8401a')
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.15
      const vy = 3.5 + Math.random() * 2
      const x = c.x + Math.cos(a) * 0.55
      const z = c.z + Math.sin(a) * 0.55
      w.particle({ x, y: 0.1, z, vx: -Math.cos(a) * 0.5, vy, vz: -Math.sin(a) * 0.5, life: 0.55, size: 0.36, size1: 0.06, color: core, color2: deep, drag: 1.5 })
      if (i % 2 === 0) w.particle({ x, y: 0.15, z, vx: -Math.cos(a) * 0.5, vy: vy * 1.1, vz: -Math.sin(a) * 0.5, life: 0.4, size: 0.22, size1: 0.04, color: w.color('#fff3c4'), color2: w.color(p.color), drag: 1.5 }, true)
    }
    w.flash(c.x, 1, c.z, '#ff7a2f', 1.6, 0.25, false)
    w.shockwave(c.x, 0, c.z, 0.2, 1.5, p.color, 0.35, 0.12)
    w.burst({ x: c.x, y: 1, z: c.z, count: 12, speed: 3, up: 3.5, gravity: 6, color: '#fff3c4', color2: p.color, size: 0.16, life: 0.6, stretch: 2, add: true })
  },

  /** 鋼鐵意志：光點均勻排成半球，像一層護盾罩住身體，再慢慢散開 */
  shieldShell(w, c) {
    const { p } = c
    const n = w.n(44)
    for (let i = 0; i < n; i++) {
      const up = 1 - (i + 0.5) / n // 0..1：只排上半球
      const rr = Math.sqrt(1 - up * up)
      const a = i * 2.39996 // 黃金角：點分布均勻
      const dx = Math.cos(a) * rr
      const dz = Math.sin(a) * rr
      w.particle(
        { x: c.x + dx * 1.05, y: 0.05 + up * 1.75, z: c.z + dz * 1.05, vx: dx * 0.35, vy: up * 0.35, vz: dz * 0.35, life: 0.8, size: 0.22, size1: 0.05, color: w.color('#ffffff'), color2: w.color(p.color), drag: 1 },
        true,
      )
    }
  },

  /** 生命祝福：一道光從天而降，金色光點從頭頂慢慢灑落 */
  blessingRain(w, c) {
    const { p } = c
    const s = p.size
    w.pillar(c.x, c.z, 0.5 * s, 4.5, p.color, p.color2, 0.9)
    for (let i = 0; i < w.n(20); i++) {
      const a = Math.random() * Math.PI * 2
      const r = Math.sqrt(Math.random()) * 0.8 * s
      w.particle(
        { x: c.x + Math.cos(a) * r, y: 2.4 + Math.random() * 1.4, z: c.z + Math.sin(a) * r, vy: -2.2 - Math.random(), life: 0.9, size: 0.2, size1: 0.06, color: w.color('#ffffff'), color2: w.color(p.color), drag: 0.6 },
        true,
      )
    }
    w.shockwave(c.x, 0, c.z, 0.3, 1.4 * s, p.color, 0.6, 0.1)
  },

  /** 影葉之心：三道暗影弧由外往內裹住身體，亮綠光點收進胸口，腳下一圈暗影圓陣 */
  leafSwirl(w, c) {
    const { p } = c
    // 暗影弧由外往內一層層裹住身體（暗色粒子有白色核心，畫出來只是灰點，所以改用刀光弧）
    for (let k = 0; k < 3; k++) {
      w.slash({ x: c.x, y: 0.4 + k * 0.5, z: c.z, facing: c.facing + k * 2.1, reach: 1.15 - k * 0.2, color: p.color2, color2: p.color, duration: 0.3 + k * 0.05, tilt: 0.1, opacity: 0.95, flip: k % 2 === 1 })
    }
    // 深色葉片從四周螺旋收進胸口（深色粒子層，暗色才畫得出來）
    const dark = w.color('#16261d')
    const leaf = w.color(p.color2)
    const n = w.n(18)
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      const r = 1.4 + Math.random() * 0.4
      const y = 0.3 + Math.random() * 1.2
      const life = 0.4 + Math.random() * 0.1
      // 往中心收、同時繞著轉
      const vx = (-Math.cos(a) * r) / life - Math.sin(a) * 2.5
      const vz = (-Math.sin(a) * r) / life + Math.cos(a) * 2.5
      w.particle({ x: c.x + Math.cos(a) * r, y, z: c.z + Math.sin(a) * r, vx, vy: (0.9 - y) / life, vz, life, size: 0.24, size1: 0.1, color: dark, color2: leaf, stretch: 1.4 }, 'dark')
    }
    w.converge(c.x, 0.9, c.z, 14, 1.4, 0.4, p.color, 0.22)
    // 收完後胸口一團暗影往外散
    w.particle({ x: c.x, y: 0.9, z: c.z, life: 0.45, size: 0.5, size1: 1.6, color: w.color('#1e3328'), alpha: 0.55 }, 'dark')
    w.circle(c.x, 0, c.z, 0.9, p.color2, p.color, 0.7)
  },

  /** 疾行藥劑：腳邊冒出一串氣泡往上飄、水花往外甩，兩圈貼地的波紋 */
  speedBubbles(w, c) {
    const { p } = c
    // 藥水的青綠色在草地上太淡：氣泡本體用較深的青色，外加白色加色高光
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 18, speed: 0.6, up: 3.2, spread: 0.6, gravity: -0.5, color: '#2fb8a0', color2: '#bff7ec', size: 0.4, life: 0.85, drag: 1 })
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 10, speed: 0.6, up: 3.4, spread: 0.6, gravity: -0.5, color: '#ffffff', color2: p.color, size: 0.2, life: 0.7, drag: 1, add: true })
    w.burst({ x: c.x, y: 0.15, z: c.z, count: 16, speed: 4.5, up: 1.5, gravity: 8, color: '#1fa38c', color2: p.color, size: 0.22, life: 0.45, stretch: 2, drag: 1 })
    w.shockwave(c.x, 0, c.z, 0.2, 1.4, '#2fb8a0', 0.35, 0.16)
    w.shockwave(c.x, 0, c.z, 0.1, 0.9, '#ffffff', 0.25, 0.08)
  },

  // ───────── 必殺技起手：每個職業一種 ─────────

  /** 箭雨：一整排金色光箭從弓箭手身邊往天上射，地面金色衝擊波 */
  volleyUp(w, c) {
    const { p } = c
    const n = w.n(18)
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2
      const r = Math.random() * 0.6
      w.particle(
        { x: c.x + Math.cos(a) * r, y: 1 + Math.random() * 0.4, z: c.z + Math.sin(a) * r, vx: Math.cos(a) * 1.2, vy: 18 + Math.random() * 6, vz: Math.sin(a) * 1.2, life: 0.45, size: 0.2, color: w.color('#ffffff'), color2: w.color(p.color), stretch: 6, drag: 0 },
        true,
      )
    }
    w.flash(c.x, 1.2, c.z, p.color2, 2, 0.2)
    w.shockwave(c.x, 0, c.z, 0.2, 3.2, p.color, 0.5, 0.1)
    w.shockwave(c.x, 0, c.z, 0.3, 2, '#ffffff', 0.4, 0.14)
  },

  /** 隕石風暴：法師身上爆出火柱、一圈火焰往外翻、火星往上噴 */
  fireSurge(w, c) {
    const { p } = c
    w.pillar(c.x, c.z, 0.9, 6, p.color, p.color2, 0.7)
    w.flash(c.x, 1, c.z, p.color2, 2.4, 0.25, false)
    w.shockwave(c.x, 0, c.z, 0.2, 3.4, p.color, 0.55, 0.14)
    w.burst({ x: c.x, y: 0.3, z: c.z, count: 26, speed: 4, up: 3, spread: 0.3, color: p.color2, color2: p.color, size: 0.4, life: 0.55, drag: 3 })
    w.burst({ x: c.x, y: 0.5, z: c.z, count: 24, speed: 3, up: 7, gravity: 6, color: '#fff3c4', color2: p.color, size: 0.18, life: 0.9, stretch: 2, add: true })
  },

  /** 守護壁壘：重重頓地，塵土貼地往外推、碎石彈起、藍白閃光與雙層衝擊波 */
  groundSlam(w, c) {
    const { p } = c
    w.flash(c.x, 0.8, c.z, '#ffffff', 2.2, 0.18)
    w.flash(c.x, 0.6, c.z, p.color, 3, 0.3, false)
    w.shockwave(c.x, 0, c.z, 0.2, 4, p.color, 0.5, 0.12)
    w.shockwave(c.x, 0, c.z, 0.2, 2.6, '#e8d8b8', 0.65, 0.07)
    const dust = w.color('#b8a488')
    const n = w.n(18)
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.2
      const v = 4 + Math.random() * 2.5
      w.particle({ x: c.x + Math.cos(a) * 0.6, y: 0.2, z: c.z + Math.sin(a) * 0.6, vx: Math.cos(a) * v, vy: 0.3, vz: Math.sin(a) * v, life: 0.9, size: 0.4, size1: 1.1, color: dust, alpha: 0.45, drag: 3 })
    }
    w.burst({ x: c.x, y: 0.2, z: c.z, count: 14, speed: 4, up: 6, gravity: 16, color: '#8a7a6a', color2: '#5a4a3a', size: 0.24, life: 0.8, drag: 0.5 })
  },

  /** 神聖領域：一道粗光柱從天而降，羽毛般的光片左右搖著緩緩飄落 */
  heavenBeam(w, c) {
    const { p } = c
    w.pillar(c.x, c.z, 1.5, 9, p.color, p.color2, 1.1)
    w.flash(c.x, 1.5, c.z, '#ffffff', 3, 0.3, false)
    w.shockwave(c.x, 0, c.z, 0.3, 4, p.color, 0.7, 0.12)
    for (let i = 0; i < w.n(22); i++) {
      const a = Math.random() * Math.PI * 2
      const r = Math.sqrt(Math.random()) * 2.2
      const sway = (Math.random() - 0.5) * 1.6
      w.particle(
        { x: c.x + Math.cos(a) * r, y: 3 + Math.random() * 2.5, z: c.z + Math.sin(a) * r, vx: sway, vy: -1 - Math.random() * 0.6, vz: -sway * 0.5, life: 1.6 + Math.random() * 0.5, size: 0.26, size1: 0.1, color: w.color('#ffffff'), color2: w.color(p.color), drag: 0.3 },
        true,
      )
    }
  },

  /** 瞬閃：一團暗綠色煙霧往外炸開、深色葉片四散、暗色閃光 */
  shadowBurst(w, c) {
    const { p } = c
    w.flash(c.x, 0.9, c.z, '#1e3328', 2.6, 0.3, 'dark')
    const smoke = w.color('#24382c')
    const n = w.n(16)
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      const v = 2.5 + Math.random() * 1.5
      w.particle({ x: c.x, y: 0.5 + Math.random() * 0.6, z: c.z, vx: Math.cos(a) * v, vy: 0.4, vz: Math.sin(a) * v, life: 0.7, size: 0.5, size1: 1.3, color: smoke, alpha: 0.6, drag: 3 }, 'dark')
    }
    w.burst({ x: c.x, y: 0.8, z: c.z, count: 16, speed: 5, up: 2, gravity: 3, color: p.color, color2: p.color2, size: 0.24, life: 0.6, drag: 2 })
    w.shockwave(c.x, 0, c.z, 0.2, 2.6, p.color, 0.4, 0.12)
  },

  /** 毒孢子：紫色毒泡從藥師身邊噴上天再落下，紫色閃光與一圈綠色毒霧 */
  toxicGeyser(w, c) {
    const { p } = c
    w.flash(c.x, 1, c.z, '#e6c8ff', 2.2, 0.25, false)
    w.burst({ x: c.x, y: 0.4, z: c.z, count: 26, speed: 2.5, up: 9, gravity: 12, spread: 0.3, color: '#b06ae0', color2: p.color, size: 0.34, life: 1.1, drag: 0.4 })
    w.burst({ x: c.x, y: 0.4, z: c.z, count: 12, speed: 1.5, up: 6, gravity: 8, color: '#ffffff', color2: p.color, size: 0.18, life: 0.9, add: true })
    w.shockwave(c.x, 0, c.z, 0.2, 3.2, p.color, 0.5, 0.12)
    const mist = w.color('#7ab04a')
    for (let i = 0; i < w.n(8); i++) {
      const a = Math.random() * Math.PI * 2
      w.particle({ x: c.x + Math.cos(a) * 0.6, y: 0.3, z: c.z + Math.sin(a) * 0.6, vx: Math.cos(a) * 1.2, vy: 0.4, vz: Math.sin(a) * 1.2, life: 1.1, size: 0.4, size1: 1.2, color: mist, alpha: 0.35, drag: 1.5 })
    }
  },

  /** 盾擊命中：重擊閃光、衝擊波、碎光，頭上轉著暈眩的星星 */
  bashImpact(w, c) {
    const { p } = c
    w.flash(c.x, c.y, c.z, '#ffffff', 1.4, 0.14)
    w.flash(c.x, c.y, c.z, p.color, 1.1, 0.2, false)
    w.shockwave(c.x, 0, c.z, 0.2, 1.9, p.color, 0.32, 0.14)
    w.burst({ x: c.x, y: c.y, z: c.z, count: 16, speed: 6, up: 3, gravity: 8, color: '#ffffff', color2: p.color, size: 0.18, life: 0.35, stretch: 3, drag: 2, add: true })
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      w.particle({ x: c.x + Math.cos(a) * 0.4, y: 1.6, z: c.z + Math.sin(a) * 0.4, vx: -Math.sin(a) * 1.8, vz: Math.cos(a) * 1.8, life: 0.9, size: 0.14, color: w.color('#ffe27a'), color2: w.color('#ffffff'), drag: 0.4 }, true)
    }
    c.shake?.(0.2)
  },

  /** 挑釁：從施放者往外擴散的紅色吼叫衝擊波 */
  tauntWave(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.shockwave(c.x, 0, c.z, 0.5, r, '#ff5a5a', 0.55, 0.16)
    w.shockwave(c.x, 0, c.z, 0.3, r * 0.6, '#ffb0b0', 0.4, 0.2)
    w.flash(c.x, 1.2, c.z, '#ff8f8f', 1.8, 0.25, false)
    w.pillar(c.x, c.z, 0.5, 3.2, '#ff5a5a', '#ffd0d0', 0.5)
    w.burst({ x: c.x, y: 0.9, z: c.z, count: 24, speed: 6, up: 0.4, color: '#ffd0d0', color2: '#ff5a5a', size: 0.18, life: 0.4, stretch: 2, drag: 2, add: true })
    c.shake?.(0.1)
  },

  /** 被挑釁的怪頭上：紅色閃光與往上冒的火花 */
  tauntMark(w, c) {
    w.flash(c.x, 1.3, c.z, '#ff5a5a', 0.9, 0.22, false)
    w.pillar(c.x, c.z, 0.3, 1.8, '#ff5a5a', '#ffd0d0', 0.4)
    w.burst({ x: c.x, y: 1, z: c.z, count: 8, speed: 1.5, up: 3, gravity: 2, color: '#ffd0d0', color2: '#ff5a5a', size: 0.16, life: 0.5, add: true })
  },

  /** 守護壁壘：巨大的光之圓頂（地面圓陣＋光柱＋雙層衝擊波） */
  guardianDome(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.circle(c.x, 0, c.z, r * 0.6, p.color, p.color2, 1.2)
    w.shockwave(c.x, 0, c.z, 0.5, r, p.color, 0.6, 0.18)
    w.shockwave(c.x, 0, c.z, 0.3, r * 0.7, p.color2, 0.5, 0.22)
    w.pillar(c.x, c.z, 1.0, 5, p.color, p.color2, 0.9)
    c.shake?.(0.1)
  },

  /** 聖光術命中：金色閃光、光柱、往上飄的光點 */
  holyImpact(w, c) {
    const { p } = c
    w.flash(c.x, c.y, c.z, p.color, 1.2, 0.2, false)
    w.flash(c.x, c.y, c.z, '#ffffff', 0.7, 0.12)
    w.pillar(c.x, c.z, 0.35, 2.2, p.color, p.color2, 0.4)
    w.shockwave(c.x, 0, c.z, 0.2, 1.3, p.color, 0.35, 0.1)
    w.burst({ x: c.x, y: c.y, z: c.z, count: 12, speed: 2, up: 3, gravity: -0.5, color: '#ffffff', color2: p.color, size: 0.14, life: 0.7, drag: 1.5, add: true })
  },

  /** 神聖領域：大圓陣撐滿 6 秒、一道粗光柱、升起的光點 */
  holyDomain(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.circle(c.x, 0, c.z, r, p.color, p.color2, p.duration)
    w.pillar(c.x, c.z, 0.9, 5, p.color, p.color2, 1.2)
    w.shockwave(c.x, 0, c.z, 0.4, r, p.color, 0.7, 0.14)
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 26, speed: 0.4, up: 3, spread: r * 0.8, color: p.color2, color2: p.color, size: 0.16, life: 1.4, drag: 0.5, add: true })
  },

  /** 神聖領域每一次脈衝：光環擴散、光點升起 */
  holyPulse(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.shockwave(c.x, 0, c.z, 0.4, r, p.color, 0.5, 0.1)
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 8, speed: 0.4, up: 2.2, spread: r * 0.7, color: '#ffffff', color2: p.color, size: 0.14, life: 0.9, drag: 0.5, add: true })
  },

  /** 雙刀（左）：從左上斜劈 */
  slashSide(w, c) {
    sideSlash(w, c, -1)
  },
  /** 雙刀（右） */
  slashSideR(w, c) {
    sideSlash(w, c, 1)
  },

  /** 暗殺者普攻（左）：貼著目標身高的短刀弧，由右往左掃 */
  daggerCut(w, c) {
    daggerCut(w, c, -1)
  },
  /** 暗殺者普攻（右）：由左往右掃 */
  daggerCutR(w, c) {
    daggerCut(w, c, 1)
  },

  /** 旋刃：四道刀光轉一圈、地面衝擊波、飛散的葉片 */
  spinSlash(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    for (let k = 0; k < 4; k++) {
      w.slash({ x: c.x, y: c.y, z: c.z, facing: c.facing + (k * Math.PI) / 2, reach: r * 0.9, color: k % 2 ? p.color : '#ffffff', color2: p.color2, duration: p.duration, tilt: -0.1, opacity: 0.9 })
    }
    w.shockwave(c.x, 0, c.z, 0.4, r, p.color, 0.35, 0.14)
    w.burst({ x: c.x, y: 0.6, z: c.z, count: 22, speed: 5, up: 2, gravity: 4, color: '#7fbf5a', color2: p.color, size: 0.18, life: 0.6 })
  },

  /** 瞬閃起跳：身影消失，一串往上的光痕與煙 */
  shadowVanish(w, c) {
    const { p } = c
    for (let k = 0; k < w.n(14); k++) {
      w.particle({ x: c.x, y: 0.3 + k * 0.35, z: c.z, vy: 9, life: 0.25, size: 0.18, color: w.color(k % 2 ? p.color : '#2f4a3a'), stretch: 3, drag: 0 }, k % 2 === 1 ? true : 'dark')
    }
    w.burst({ x: c.x, y: 0.4, z: c.z, count: 18, speed: 4, up: 6, gravity: 3, color: '#3f6b4f', color2: '#2f4a3a', size: 0.22, life: 0.5, dark: true })
  },

  /** 瞬閃落地：從天而降的亮線、重擊閃光、雙層衝擊波、鏡頭震動 */
  shadowLand(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    for (let k = 0; k < w.n(12); k++) {
      w.particle({ x: c.x + (Math.random() - 0.5) * 0.4, y: 6 - k * 0.45, z: c.z + (Math.random() - 0.5) * 0.4, vy: -26, life: 0.22, size: 0.16, color: w.color('#e9ffd0'), stretch: 3, drag: 0 }, true)
    }
    w.flash(c.x, 0.7, c.z, '#ffffff', r * 1.2, 0.25, false)
    w.shockwave(c.x, 0, c.z, 0.3, r, p.color, 0.45, 0.12)
    w.shockwave(c.x, 0, c.z, 0.2, r * 0.6, '#ffffff', 0.3, 0.16)
    w.burst({ x: c.x, y: 0.4, z: c.z, count: 34, speed: 7, up: 5, gravity: 10, color: '#ffffff', color2: p.color, size: 0.13, life: 0.7, add: true })
    c.shake?.(0.3)
  },

  /** 毒性擴散落地：綠色毒雲、冒泡、圓陣 */
  poisonCloud(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.circle(c.x, 0, c.z, r, p.color, p.color2, 1.2)
    w.shockwave(c.x, 0, c.z, 0.3, r, p.color, 0.45, 0.12)
    w.flash(c.x, 0.6, c.z, p.color2, r * 0.9, 0.2, false)
    const smoke = w.color('#6fbf3a')
    for (let i = 0; i < w.n(14); i++) {
      const a = Math.random() * Math.PI * 2
      const d = Math.sqrt(Math.random()) * r * 0.7
      w.particle({ x: c.x + Math.cos(a) * d, y: 0.3, z: c.z + Math.sin(a) * d, vy: 0.5 + Math.random() * 0.5, life: 1.2, size: 0.5, size1: 1.4, color: smoke, alpha: 0.45, drag: 1 })
    }
    w.burst({ x: c.x, y: 0.2, z: c.z, count: 20, speed: 1.2, up: 2.5, gravity: 2, spread: r * 0.7, color: p.color2, color2: p.color, size: 0.18, life: 0.8 })
  },

  /** 毒孢子長出來：紫色圓陣、光點往中心收束、一根往上長的孢子柱 */
  sporeGrow(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.circle(c.x, 0, c.z, r, p.color, p.color2, p.duration)
    w.converge(c.x, 0.6, c.z, 14, 1.4, 1.1, p.color, 0.1)
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 24, speed: 0.4, up: 3.2, spread: 0.5, color: '#e6c8ff', color2: p.color, size: 0.22, life: 1.1, drag: 1 })
  },

  /** 毒孢子爆炸：紫色大閃光、雙層衝擊波、飛散的孢子與毒霧 */
  sporeBurst(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.flash(c.x, 0.9, c.z, '#e6c8ff', r * 1.3, 0.3, false)
    w.shockwave(c.x, 0, c.z, 0.4, r, p.color, 0.5, 0.14)
    w.shockwave(c.x, 0, c.z, 0.3, r * 1.15, p.color2, 0.7, 0.1)
    w.burst({ x: c.x, y: 0.9, z: c.z, count: 40, speed: 7, up: 6, gravity: 6, color: '#e6c8ff', color2: p.color, size: 0.16, life: 0.9 })
    const smoke = w.color('#7ab04a')
    for (let i = 0; i < w.n(16); i++) {
      const a = Math.random() * Math.PI * 2
      const d = Math.sqrt(Math.random()) * r * 0.6
      w.particle({ x: c.x + Math.cos(a) * d, y: 0.5, z: c.z + Math.sin(a) * d, vy: 0.7 + Math.random() * 0.6, life: 1.3, size: 0.6, size1: 1.7, color: smoke, alpha: 0.4, drag: 1 })
    }
    c.shake?.(0.2)
  },
}

/** 雙刀的一刀：斜向刀光 + 火花；sign = -1 左、+1 右 */
function sideSlash(w: VfxWorld, c: CueCtx, sign: -1 | 1) {
  const { p } = c
  const reach = p.range * 0.85
  w.slash({ x: c.x, y: c.y, z: c.z, facing: c.facing + sign * 0.5, reach, color: p.color, color2: p.color2, duration: p.duration, tilt: sign * 0.4, flip: sign > 0 })
  w.burst({ x: c.x + Math.sin(c.facing) * reach * 0.8, y: c.y, z: c.z + Math.cos(c.facing) * reach * 0.8, count: 6, speed: 3, up: 1, color: '#ffffff', color2: p.color, size: 0.13, life: 0.22, stretch: 3, drag: 3, add: true })
}

/**
 * 暗殺者的一刀：sign = -1 由右往左掃、+1 由左往右掃。
 * 雙刃的斜刀（tilt 0.4）一側會抬高約 0.7 公尺，打矮的怪看起來太高，所以這裡只微微傾斜、正對目標。
 */
function daggerCut(w: VfxWorld, c: CueCtx, sign: -1 | 1) {
  const { p } = c
  const reach = p.range * 0.8
  const flip = sign > 0
  const tilt = sign * 0.15
  w.slash({ x: c.x, y: c.y, z: c.z, facing: c.facing, reach, color: p.color, color2: p.color2, duration: p.duration, tilt, flip })
  // 一道較細的白色刀刃殘影，讓短刀看起來更利
  w.slash({ x: c.x, y: c.y + 0.06, z: c.z, facing: c.facing, reach: reach * 0.88, color: '#ffffff', color2: p.color, duration: p.duration * 0.8, tilt, flip, opacity: 0.7 })
  // 刀刃掃過目標那一點，火花沿掃動方向甩出去
  // 不翻轉時弧從 facing - 半弧掃到 facing + 半弧；切線方向 = (cos θ, -sin θ)，翻轉時反向
  const [fx, fz] = fwd(c.facing)
  const tx = -sign * fz
  const tz = sign * fx
  const x = c.x + fx * reach * 0.85
  const z = c.z + fz * reach * 0.85
  for (let i = 0; i < w.n(8); i++) {
    const v = 4 + Math.random() * 3
    w.particle(
      { x, y: c.y + (Math.random() - 0.3) * 0.3, z, vx: tx * v + (Math.random() - 0.5) * 1.5, vy: 0.5 + Math.random() * 1.5, vz: tz * v + (Math.random() - 0.5) * 1.5, life: 0.2 + Math.random() * 0.1, size: 0.14, color: w.color('#ffffff'), color2: w.color(p.color), stretch: 3, drag: 4 },
      true,
    )
  }
  // 刀弧收尾那一端的葉綠碎光
  const end = c.facing - sign * (SLASH_ARC / 2) * 0.8
  w.burst({ x: c.x + Math.sin(end) * reach * 0.9, y: c.y, z: c.z + Math.cos(end) * reach * 0.9, count: 4, speed: 1.5, up: 1, color: p.color, color2: '#3f6b4f', size: 0.18, life: 0.3, drag: 3 })
}

/** 發射點：施放者位置＋本地 offset（x 右、y 上、z 前） */
export function anchorFromCaster(x: number, z: number, facing: number, offset: readonly [number, number, number]) {
  const [fx, fz] = fwd(facing)
  // 右手方向 = 面向轉 -90°：(-cos, sin)
  const rx = -fz
  const rz = fx
  return { x: x + rx * offset[0] + fx * offset[2], y: offset[1], z: z + rz * offset[0] + fz * offset[2] }
}
