// 特效片段（cue）：時間軸上的「特效」事件用名字呼叫這裡的函式。
// 每個片段只讀參數（顏色、大小、持續時間、範圍、半徑）與位置，不碰遊戲邏輯。
import type { VfxWorld } from './VfxWorld'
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
  | 'bashImpact'
  | 'tauntWave'
  | 'tauntMark'
  | 'guardianDome'
  | 'holyImpact'
  | 'holyDomain'
  | 'holyPulse'
  | 'slashSide'
  | 'slashSideR'
  | 'spinSlash'
  | 'shadowVanish'
  | 'shadowLand'
  | 'poisonCloud'
  | 'sporeGrow'
  | 'sporeBurst'

const fwd = (facing: number) => [Math.sin(facing), Math.cos(facing)] as const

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
          size: 0.07 * p.size,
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
    w.burst({ x: c.x, y: c.y, z: c.z, count: 12, speed: 6 * s, up: 3, color: '#ffffff', color2: p.color, size: 0.09 * s, life: 0.28, stretch: 3, drag: 4, add: true })
    w.burst({ x: c.x, y: c.y, z: c.z, count: 6, speed: 2.5, up: 2, gravity: 6, color: p.color, color2: p.color2, size: 0.1 * s, life: 0.45 })
    w.shockwave(c.x, 0, c.z, 0.2, 1.1 * s, p.color, 0.3, 0.1)
  },

  /** 集氣：光點往發射點收束，中心光暈慢慢變大 */
  charge(w, c) {
    const { p } = c
    const s = p.size
    const life = Math.min(0.45, p.duration * 0.6)
    w.converge(c.x, c.y, c.z, 16 * s, 0.7 * s, life, p.color, 0.08 * s)
    w.particle({ x: c.x, y: c.y, z: c.z, life, size: 0.1 * s, size1: 0.5 * s, color: w.color(p.color), alpha: 0.9 }, true)
  },

  /** 出手閃光：往前噴的小火花 */
  muzzle(w, c) {
    const { p } = c
    const s = p.size
    w.flash(c.x, c.y, c.z, p.color, 0.6 * s, 0.12)
    w.burst({ x: c.x, y: c.y, z: c.z, count: 7, speed: 5 * s, color: '#ffffff', color2: p.color, size: 0.06 * s, life: 0.2, stretch: 2.5, drag: 5, add: true, dir: c.facing, cone: 0.9 })
  },

  /** 施放者腳下的魔法陣（大小跟著 size） */
  castCircle(w, c) {
    const { p } = c
    w.circle(c.x, 0, c.z, 1.15 * p.size, p.color, p.color2, p.duration)
    w.burst({ x: c.x, y: 0.05, z: c.z, count: 12, speed: 0.3, up: 2.2, spread: 1 * p.size, color: p.color2, color2: p.color, size: 0.07, life: p.duration, drag: 0.5 })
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
    w.burst({ x: c.x, y: c.y, z: c.z, count: 16 * s, speed: 7 * s, up: 6, gravity: 12, color: '#fff3c4', color2: p.color, size: 0.07 * s, life: 0.7, stretch: 2, drag: 0.8, add: true })
    c.shake?.(0.22 * Math.min(1.6, s))
  },

  /** 治療光柱：光柱、上升的光點、地面光環 */
  healPillar(w, c) {
    const { p } = c
    const s = p.size
    w.pillar(c.x, c.z, 0.55 * s, 3 * s, p.color, p.color2, p.duration * 0.8)
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 22 * s, speed: 0.25, up: 2.6, spread: 0.6 * s, color: p.color2, color2: p.color, size: 0.09 * s, life: p.duration * 0.9, drag: 0.4 })
    w.shockwave(c.x, 0, c.z, 0.2, p.radius, p.color, 0.5, 0.08)
  },

  /** 治療生效：閃爍的光點從身上散開 */
  healBurst(w, c) {
    const { p } = c
    const s = p.size
    w.flash(c.x, c.y, c.z, p.color, 1.1 * s, 0.25, false)
    w.burst({ x: c.x, y: c.y, z: c.z, count: 18, speed: 2.4 * s, up: 2.5, gravity: -0.5, color: '#ffffff', color2: p.color, size: 0.08 * s, life: 0.7, drag: 2, add: true })
  },

  // ───────── 其餘技能 ─────────

  /** 增益光環：腳下魔法陣、光柱、地面光環、緩緩上升的光點 */
  auraRise(w, c) {
    const { p } = c
    const s = p.size
    w.circle(c.x, 0, c.z, 0.95 * s, p.color, p.color2, 0.9)
    w.pillar(c.x, c.z, 0.45 * s, 2.6 * s, p.color, p.color2, 0.8)
    w.shockwave(c.x, 0, c.z, 0.3, 1.5 * s, p.color, 0.45, 0.1)
    w.burst({ x: c.x, y: 0.15, z: c.z, count: 16 * s, speed: 0.5, up: 2.8, spread: 0.7 * s, color: p.color2, color2: p.color, size: 0.09 * s, life: 0.9, drag: 0.5 })
  },

  /** 往上竄的細光痕（攻擊力、攻速提升） */
  streakUp(w, c) {
    const { p } = c
    w.burst({ x: c.x, y: 0.2, z: c.z, count: 12, speed: 0.4, up: 5, spread: 0.6, color: '#ffffff', color2: p.color, size: 0.07, life: 0.5, drag: 0.3, stretch: 3.5, add: true })
  },

  /** 往身後拉出的速度線（移速、攻速） */
  speedLines(w, c) {
    const { p } = c
    for (let i = 0; i < w.n(9); i++) {
      const a = c.facing + Math.PI + (Math.random() - 0.5) * 0.9
      w.particle(
        { x: c.x + (Math.random() - 0.5) * 0.7, y: 0.25 + Math.random() * 1.1, z: c.z + (Math.random() - 0.5) * 0.7, vx: Math.sin(a) * 7, vz: Math.cos(a) * 7, life: 0.3, size: 0.06, color: w.color('#ffffff'), color2: w.color(p.color), stretch: 4, drag: 2 },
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
    w.burst({ x: c.x, y: 1, z: c.z, count: 14, speed: 2.2, up: 1.2, spread: 0.3, color: '#ffffff', color2: p.color, size: 0.08, life: 0.6, drag: 1.6, add: true })
  },

  /** 暴擊／強化：閃爍的星點 */
  critGlint(w, c) {
    const { p } = c
    w.flash(c.x, 1, c.z, p.color2, 1.2, 0.2, false)
    w.burst({ x: c.x, y: 1, z: c.z, count: 12, speed: 1.6, up: 2, gravity: -0.3, spread: 0.5, color: '#ffffff', color2: p.color, size: 0.1, life: 0.55, drag: 1.6, add: true })
  },

  /** 必殺技起手：金白光柱、雙層衝擊波、四散的光點 */
  ultBurst(w, c) {
    const { p } = c
    w.pillar(c.x, c.z, 0.9, 6, '#ffe9a8', '#ffffff', 0.8)
    w.shockwave(c.x, 0, c.z, 0.2, 3.6, '#ffffff', 0.7, 0.1)
    w.shockwave(c.x, 0, c.z, 0.3, 2.6, p.color, 0.55, 0.14)
    w.burst({ x: c.x, y: 0.3, z: c.z, count: 30, speed: 4.5, up: 6, gravity: 5, color: '#ffe9a8', color2: p.color, size: 0.11, life: 0.9, add: true })
  },

  /** 穿透箭出手：很亮的一條線往前射出去 */
  pierceFlash(w, c) {
    const { p } = c
    w.flash(c.x, c.y, c.z, '#ffffff', 1.1, 0.14)
    w.burst({ x: c.x, y: c.y, z: c.z, count: 14, speed: 10, color: '#ffffff', color2: p.color2, size: 0.06, life: 0.22, stretch: 6, drag: 4, add: true, dir: c.facing, cone: 0.25 })
    w.shockwave(c.x, 0, c.z, 0.2, 1.4, p.color2, 0.25, 0.1)
  },

  /** 箭雨範圍標示：地面圓圈撐滿整段持續時間，金色光點往上飄 */
  arrowRainCall(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.circle(c.x, 0, c.z, r, p.color, p.color2, p.duration)
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 14, speed: 0.4, up: 2.2, spread: r * 0.8, color: p.color2, color2: p.color, size: 0.08, life: 1.1, drag: 0.5, add: true })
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
      w.burst({ x, y: 0.2, z, count: 6, speed: 3, up: 3, gravity: 8, color: '#ffffff', color2: p.color, size: 0.08, life: 0.35, stretch: 2.5, drag: 1.5, add: true })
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
    w.burst({ x: c.x, y: 1.2, z: c.z, count: 22 * s, speed: 1.2, up: 1, spread: r * 0.8, gravity: 1.2, color: '#ffffff', color2: p.color2, size: 0.1 * s, life: 1.3, drag: 1 })
    c.shake?.(0.16)
  },

  /** 隕石風暴起手：整片範圍用紅橘色圓陣圈起來，餘燼往上飄 */
  meteorCall(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.circle(c.x, 0, c.z, r, p.color, p.color2, p.duration)
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 20, speed: 0.4, up: 2.6, spread: r * 0.8, color: p.color2, color2: p.color, size: 0.09, life: 1.4, drag: 0.5, add: true })
  },

  /** 隕石墜落：從天上斜著拖一條火尾砸向落點（約 0.2 秒） */
  meteorFall(w, c) {
    const { p } = c
    const sx = 2.6
    const h = 9
    const life = 0.2
    for (let i = 0; i < w.n(10); i++) {
      const f = i / 10
      const k = 1 - f
      w.particle(
        { x: c.x + sx * k, y: 0.5 + h * k, z: c.z + sx * k, vx: -sx / life, vy: -h / life, vz: -sx / life, life: life * (0.4 + f * 0.6), size: 0.5 - f * 0.25, color: w.color(i % 2 ? p.color : p.color2), stretch: 5, drag: 0 },
        i % 2 === 0,
      )
    }
  },

  /** 隕石落地：爆炸、焦黑地面、大範圍衝擊波 */
  meteorImpact(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    CUES.explosion(w, { ...c, p: { ...p, radius: r * 0.5, size: 1.25 } })
    w.shockwave(c.x, 0, c.z, 0.4, r * 0.85, p.color, 0.45, 0.12)
    w.circle(c.x, 0, c.z, r * 0.42, '#3a2a22', p.color, 1.1)
    c.shake?.(0.14)
  },

  /** 盾擊命中：重擊閃光、衝擊波、碎光，頭上轉著暈眩的星星 */
  bashImpact(w, c) {
    const { p } = c
    w.flash(c.x, c.y, c.z, '#ffffff', 1.4, 0.14)
    w.flash(c.x, c.y, c.z, p.color, 1.1, 0.2, false)
    w.shockwave(c.x, 0, c.z, 0.2, 1.9, p.color, 0.32, 0.14)
    w.burst({ x: c.x, y: c.y, z: c.z, count: 16, speed: 6, up: 3, gravity: 8, color: '#ffffff', color2: p.color, size: 0.1, life: 0.35, stretch: 3, drag: 2, add: true })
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
    w.burst({ x: c.x, y: 0.9, z: c.z, count: 24, speed: 6, up: 0.4, color: '#ffd0d0', color2: '#ff5a5a', size: 0.1, life: 0.4, stretch: 2, drag: 2, add: true })
    c.shake?.(0.1)
  },

  /** 被挑釁的怪頭上：紅色閃光與往上冒的火花 */
  tauntMark(w, c) {
    w.flash(c.x, 1.3, c.z, '#ff5a5a', 0.9, 0.22, false)
    w.pillar(c.x, c.z, 0.3, 1.8, '#ff5a5a', '#ffd0d0', 0.4)
    w.burst({ x: c.x, y: 1, z: c.z, count: 8, speed: 1.5, up: 3, gravity: 2, color: '#ffd0d0', color2: '#ff5a5a', size: 0.09, life: 0.5, add: true })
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
    w.burst({ x: c.x, y: c.y, z: c.z, count: 12, speed: 2, up: 3, gravity: -0.5, color: '#ffffff', color2: p.color, size: 0.08, life: 0.7, drag: 1.5, add: true })
  },

  /** 神聖領域：大圓陣撐滿 6 秒、一道粗光柱、升起的光點 */
  holyDomain(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.circle(c.x, 0, c.z, r, p.color, p.color2, p.duration)
    w.pillar(c.x, c.z, 0.9, 5, p.color, p.color2, 1.2)
    w.shockwave(c.x, 0, c.z, 0.4, r, p.color, 0.7, 0.14)
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 26, speed: 0.4, up: 3, spread: r * 0.8, color: p.color2, color2: p.color, size: 0.09, life: 1.4, drag: 0.5, add: true })
  },

  /** 神聖領域每一次脈衝：光環擴散、光點升起 */
  holyPulse(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    w.shockwave(c.x, 0, c.z, 0.4, r, p.color, 0.5, 0.1)
    w.burst({ x: c.x, y: 0.1, z: c.z, count: 8, speed: 0.4, up: 2.2, spread: r * 0.7, color: '#ffffff', color2: p.color, size: 0.08, life: 0.9, drag: 0.5, add: true })
  },

  /** 雙刀（左）：從左上斜劈 */
  slashSide(w, c) {
    sideSlash(w, c, -1)
  },
  /** 雙刀（右） */
  slashSideR(w, c) {
    sideSlash(w, c, 1)
  },

  /** 旋刃：四道刀光轉一圈、地面衝擊波、飛散的葉片 */
  spinSlash(w, c) {
    const { p } = c
    const r = c.r ?? p.radius
    for (let k = 0; k < 4; k++) {
      w.slash({ x: c.x, y: c.y, z: c.z, facing: c.facing + (k * Math.PI) / 2, reach: r * 0.9, color: k % 2 ? p.color : '#ffffff', color2: p.color2, duration: p.duration, tilt: -0.1, opacity: 0.9 })
    }
    w.shockwave(c.x, 0, c.z, 0.4, r, p.color, 0.35, 0.14)
    w.burst({ x: c.x, y: 0.6, z: c.z, count: 22, speed: 5, up: 2, gravity: 4, color: '#7fbf5a', color2: p.color, size: 0.1, life: 0.6 })
  },

  /** 瞬閃起跳：身影消失，一串往上的光痕與煙 */
  shadowVanish(w, c) {
    const { p } = c
    for (let k = 0; k < w.n(14); k++) {
      w.particle({ x: c.x, y: 0.3 + k * 0.35, z: c.z, vy: 9, life: 0.25, size: 0.18, color: w.color(k % 2 ? p.color : '#2f4a3a'), stretch: 3, drag: 0 }, k % 2 === 1)
    }
    w.burst({ x: c.x, y: 0.4, z: c.z, count: 18, speed: 4, up: 6, gravity: 3, color: '#3f6b4f', color2: '#2f4a3a', size: 0.12, life: 0.5 })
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
    w.burst({ x: c.x, y: 0.2, z: c.z, count: 20, speed: 1.2, up: 2.5, gravity: 2, spread: r * 0.7, color: p.color2, color2: p.color, size: 0.1, life: 0.8 })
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
  w.burst({ x: c.x + Math.sin(c.facing) * reach * 0.8, y: c.y, z: c.z + Math.cos(c.facing) * reach * 0.8, count: 6, speed: 3, up: 1, color: '#ffffff', color2: p.color, size: 0.07, life: 0.22, stretch: 3, drag: 3, add: true })
}

/** 發射點：施放者位置＋本地 offset（x 右、y 上、z 前） */
export function anchorFromCaster(x: number, z: number, facing: number, offset: readonly [number, number, number]) {
  const [fx, fz] = fwd(facing)
  // 右手方向 = 面向轉 -90°：(-cos, sin)
  const rx = -fz
  const rz = fx
  return { x: x + rx * offset[0] + fx * offset[2], y: offset[1], z: z + rz * offset[0] + fz * offset[2] }
}
