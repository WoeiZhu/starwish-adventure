// 戰鬥動作：傷害、治療、增益、普攻、技能施放。全部由資料表（classes.ts）驅動，
// 並在每個動作上觸發對應的特效、音效與打擊回饋。
import { CLASSES, type BuffStat, type SkillDef, type SkillEffect } from '../../data/classes'
import { sfx } from '../../systems/sfx'
import { safeAt } from '../../world/maps'
import { runtime } from '../runtime'
import { DEMO_SKILLS } from '../../skills/demoSkills'
import { hasFx } from '../../skills/skillFx'
import { inArc } from '../../skills/hitTest'
import { METEOR_FALL } from '../../vfx/cues'
import { atkMul, damageTakenMul, intervalMul, onRoarDamage } from './castleBoss'
import { rollDamage } from './damageCalc'
import { burst, emit, flash, pillar, ring, shake, slash } from './fx'
import { HIT_FLASH, hitFeel, hitStop, knockback, slam } from './feel'
import { onEnemyKilled } from './rewards'
import { cueAt, playFx, playImpact, playSkill } from './skillRunner'
import { resolveCollisions } from '../../systems/collision'
import { addFloater, combat, dist, removeBuffs, unitById } from './state'
import type { CastResult, Projectile, Spore, Unit } from './types'

export const BUFF_COLOR: Record<BuffStat, string> = {
  atkSpeed: '#9dff8a',
  atk: '#ff9c5a',
  def: '#8ab6ff',
  maxHp: '#ffe27a',
  guard: '#bfe0ff',
  crit: '#ffd84a',
  moveSpeed: '#7ff0d8',
}
const ENEMY_HIT = '#ff6b6b'
const POISON = '#9be15d'

const buffSum = (u: Unit, stat: BuffStat) => u.buffs.reduce((s, b) => (b.stat === stat ? s + b.amount : s), 0)
export const atkOf = (u: Unit) => u.atk * (1 + buffSum(u, 'atk')) * atkMul(u)
export const defOf = (u: Unit) => u.def * (1 + buffSum(u, 'def'))
export const intervalOf = (u: Unit) => u.interval / (1 + buffSum(u, 'atkSpeed'))
/** 暴擊率：本身＋暗殺者的「影葉之心」 */
export const critOf = (u: Unit) => Math.min(0.9, u.crit + buffSum(u, 'crit'))
/** 受到的傷害減少：守護壁壘＋專屬裝備 */
const guardOf = (u: Unit) => buffSum(u, 'guard') + (u.gear?.guard ?? 0)
/** 移動速度倍率：藥師的「疾行藥劑」 */
export const moveMul = (u: Unit) => 1 + buffSum(u, 'moveSpeed')
export const hasBuff = (u: Unit, stat: BuffStat) => u.buffs.some((b) => b.stat === stat)

/** 延後執行（技能的第二段）；施放者倒下或被暈眩時由 sim.ts 取消 */
export function later(owner: Unit, time: number, run: () => void) {
  combat.later.push({ owner, time, run })
}

/**
 * 中毒：perSec = 每秒扣的血（施放當下的攻擊力算好）。重複中毒取較強的、時間取較長的，不疊加。
 * 被下毒的怪若還沒有目標，會轉頭攻擊下毒的人。
 */
export function applyPoison(src: Unit, dst: Unit, perSec: number, duration: number) {
  if (!dst.alive || dst.team === src.team) return
  dst.fought = true
  const fresh = dst.poisonTime <= 0
  dst.poisonDmg = fresh ? perSec : Math.max(dst.poisonDmg, perSec)
  dst.poisonTime = Math.max(dst.poisonTime, duration)
  dst.poisonBy = src
  if (fresh) {
    dst.poisonTick = 1
    addFloater(dst, '中毒', POISON, false, 1.5)
  }
  if (dst.team === 'enemy' && !dst.targetId && dst.tauntTime <= 0 && src.alive) {
    dst.targetId = src.id
    dst.ai.returning = false
  }
}

/** 每幀：中毒的單位每秒扣一次血（無視防禦），冒綠色泡泡 */
export function tickPoison(u: Unit, dt: number) {
  if (u.poisonTime <= 0 || !u.alive) return
  u.poisonTime -= dt
  u.poisonTick -= dt
  if (Math.random() < dt * 6) emit(u.x + (Math.random() - 0.5) * 0.6, 0.5 + Math.random() * 0.5, u.z + (Math.random() - 0.5) * 0.6, POISON, { vy: 1.2, life: 0.6, size: 0.07 })
  if (u.poisonTick <= 0) {
    u.poisonTick += 1
    const d = Math.max(1, Math.round(u.poisonDmg * (u.vulnTime > 0 ? 1 + u.vuln : 1)))
    u.hp -= d
    u.hitFlash = 0.1
    addFloater(u, `${d}`, POISON, false, 1.2)
    if (u.hp <= 0) kill(u)
  }
  if (u.poisonTime <= 0) clearPoison(u)
}

function clearPoison(u: Unit) {
  u.poisonTime = 0
  u.poisonDmg = 0
  u.poisonBy = null
}

/** 毒性擴散：中毒的怪被打倒時，毒會傳給身邊正在戰鬥的怪 */
function spreadPoison(u: Unit) {
  const by = u.poisonBy
  if (!by || u.poisonTime <= 0) return
  for (const e of combat.units) {
    if (e === u || e.team !== 'enemy' || !e.alive || e.targetId === null || e.poisonTime > 0 || dist(e, u) > 3.2) continue
    applyPoison(by, e, u.poisonDmg, Math.max(3, u.poisonTime))
    emit(e.x, 0.8, e.z, POISON, { vy: 2, life: 0.5, size: 0.12 })
  }
  ring(u.x, u.z, POISON, 0.3, 3.2, 0.45)
}
const attackColor = (u: Unit) => (u.classId ? CLASSES[u.classId].attack.color : ENEMY_HIT)
/** 離主角太遠的事件不出聲 */
const audible = (u: { x: number; z: number }) => Math.hypot(u.x - runtime.player.x, u.z - runtime.player.z) < 24

export function faceTarget(u: Unit, t: { x: number; z: number }) {
  u.facing = Math.atan2(t.x - u.x, t.z - u.z)
  // 主角朝向由 Player 控制：只有站著不動時才轉向目標
  if (u.kind === 'hero' && runtime.player.speed < 0.5) runtime.player.facing = u.facing
}

export function kill(u: Unit) {
  u.alive = false
  u.hp = 0
  u.deadTime = 0
  u.targetId = null
  u.tauntTime = 0
  u.stun = 0
  u.slow = 0
  removeBuffs(u)
  if (u.team === 'enemy') spreadPoison(u)
  clearPoison(u)
  if (u.team === 'enemy') {
    onEnemyKilled(u)
    addFloater(u, '擊敗！', '#ffe27a', true, 1.4)
    // 史萊姆被打爆：大量果凍碎塊濺開
    burst(u.x, 0.4, u.z, u.color, 34, 5.5, { up: 5, gravity: 14, size: 0.16, life: 0.8 })
    flash(u.x, 0.45, u.z, '#ffffff', 1.6, 0.2)
    ring(u.x, u.z, u.color, 0.3, 2.4, 0.45)
    shake(0.22)
    if (audible(u)) {
      hitStop(0.08, true)
      sfx.kill()
    }
  } else {
    addFloater(u, '倒下', '#ff7a7a', true)
    burst(u.x, 0.8, u.z, '#ff7a7a', 14, 3, { up: 3 })
  }
}

/**
 * 造成傷害：數字由 damageCalc.ts 計算，這裡套用到單位上並給打擊回饋。
 * ownFx = true：命中特效由技能特效系統（技能時間軸的命中反應）負責，這裡不畫通用的火花與閃光。
 * from：擊退的源頭（隕石落點）；省略時從攻擊者往外推。
 */
export function damage(src: Unit, dst: Unit, power: number, heavy = false, ownFx = false, from?: { x: number; z: number }) {
  if (!dst.alive) return
  // 安全區內的隊伍打不到野怪（避免站在村裡隔空刷怪）；事件怪物不受限
  if (src.team === 'party' && dst.team === 'enemy' && dst.respawns && safeAt(src.x, src.z)) return
  // 對話中隊伍不會受傷（已經飛出去的攻擊也一樣）
  if (combat.talking && dst.team === 'party') return
  if (dst.team === 'enemy') dst.fought = true
  else if (src.team === 'enemy') src.fought = true
  if (dst.invuln > 0) return addFloater(dst, '閃避', '#bfe9ff')
  const { amount, crit } = rollDamage({
    atk: atkOf(src),
    def: defOf(dst),
    power,
    critChance: critOf(src),
    guard: guardOf(dst),
    vuln: dst.vulnTime > 0 ? dst.vuln : 0, // 破甲
    bonus: src.gear && src.hp < src.maxHp * 0.5 ? src.gear.lowHp : 0, // 狂牙戰甲
    critDmg: src.gear?.critDmg, // 幽晶之瞳
  })
  // 城堡 Boss：護盾連線、縮殼減傷；威嚇期間累積傷害會破招
  const taken = dst.castle ? damageTakenMul(dst) : 1
  const d = taken === 1 ? amount : Math.max(1, Math.round(amount * taken))
  dst.hp -= d
  if (dst.castle) onRoarDamage(dst, d)
  // 夜翼：吸血；督軍戰符：反彈（怪物最少剩 1 點生命，不會被反彈打倒）
  if (src.gear?.lifesteal && src.alive) src.hp = Math.min(src.maxHp, src.hp + d * src.gear.lifesteal)
  if (dst.gear?.reflect && src.team !== dst.team && src.alive) {
    const back = Math.min(Math.round(d * dst.gear.reflect), Math.floor(src.hp) - 1)
    if (back > 0) {
      src.hp -= back
      addFloater(src, `${back}`, '#ffcf6b', false, 1.5)
    }
  }
  dst.hitFlash = HIT_FLASH
  addFloater(
    dst,
    crit ? `${d}!` : `${d}`,
    dst.team === 'party' ? '#ff8f8f' : crit ? '#ffd23c' : '#ffffff',
    crit,
    dst.team === 'enemy' ? 1.1 : 1.7,
  )

  // 打擊回饋：命中火花、閃光、擊退、音效；主角參與時加頓幀與鏡頭踢（feel.ts）
  const strong = crit || heavy || power >= 1.8
  const y = dst.team === 'enemy' ? 0.45 : 0.9
  const color = attackColor(src)
  const kx = dst.x - (from ?? src).x
  const kz = dst.z - (from ?? src).z
  const kd = Math.hypot(kx, kz) || 1
  if (!ownFx) {
    burst(dst.x, y, dst.z, color, strong ? 14 : 7, strong ? 5 : 3.2, { up: 2.5, size: strong ? 0.12 : 0.085 })
    burst(dst.x, y, dst.z, '#ffffff', strong ? 5 : 3, 2.2, { up: 1.5, size: 0.06, life: 0.25 })
    flash(dst.x - (kx / kd) * 0.25, y, dst.z - (kz / kd) * 0.25, strong ? '#ffffff' : color, strong ? 1.1 : 0.65)
  }
  if (dst.team === 'enemy') {
    // 城堡的 Boss 不會被擊退：遠程 Boss 不會自己走回來，會一路被推出地盤、回去補滿血
    const push = dst.castle && dst.tier === 'boss' ? 0 : Math.min(0.55, 0.14 + power * 0.1) * (crit ? 1.4 : 1)
    knockback(dst, kx / kd, kz / kd, push)
    dst.squash = 1
  }
  hitFeel(src, dst, kx / kd, kz / kd, strong)
  if (audible(dst)) dst.team === 'party' ? sfx.hurt() : sfx.hit(strong)

  // 被打的怪物若還沒有目標，就鎖定攻擊者
  if (dst.team === 'enemy' && !dst.targetId && dst.tauntTime <= 0 && src.alive) {
    dst.targetId = src.id
    dst.ai.returning = false
  }
  if (dst.hp <= 0) kill(dst)
}

/** 治療；ownFx = true 時光點由技能特效系統負責 */
export function heal(u: Unit, amount: number, ownFx = false) {
  if (!u.alive) return
  const before = u.hp
  u.hp = Math.min(u.maxHp, u.hp + Math.round(amount))
  if (u.hp <= before) return
  addFloater(u, `+${Math.round(u.hp - before)}`, '#8dffb0')
  if (audible(u)) sfx.heal()
  if (ownFx) return
  for (let i = 0; i < 8; i++) {
    const a = Math.random() * Math.PI * 2
    emit(u.x + Math.cos(a) * 0.4, 0.2 + Math.random() * 0.4, u.z + Math.sin(a) * 0.4, '#8dffb0', {
      vy: 1.6 + Math.random(),
      life: 0.7,
      size: 0.08,
    })
  }
  ring(u.x, u.z, '#8dffb0', 0.3, 1, 0.4)
}

function addBuff(u: Unit, stat: BuffStat, amount: number, duration: number, fx?: { id: string; owner: Unit }) {
  if (fx && hasFx(`${fx.id}:member`)) playFx(`${fx.id}:member`, fx.owner, u)
  else {
    pillar(u.x, u.z, BUFF_COLOR[stat], 0.6, 3, 0.6)
    ring(u.x, u.z, BUFF_COLOR[stat], 0.3, 1.3, 0.45)
  }
  const old = u.buffs.find((b) => b.stat === stat)
  if (old) {
    old.time = duration // 同種增益只刷新時間，不疊加
    return
  }
  let value = 0
  if (stat === 'maxHp') {
    // 最大 HP 提升時同步補足增加的生命值
    value = Math.round(u.maxHp * amount)
    u.maxHp += value
    u.hp += value
  }
  u.buffs.push({ stat, amount, time: duration, value })
}

/** 怪物的遠程攻擊（星晶魔靈）：追蹤目標的光彈，delay 秒後才出手（配合射擊動作） */
export function enemyShot(u: Unit, t: Unit, power: number, color: string, delay = 0.3, big = false) {
  const d = dist(u, t) || 1
  u.atkTimer = u.interval * intervalMul(u) // 砂鱗督軍是遠程：旗手的攻速加成在這裡
  u.attackAnim = 1
  faceTarget(u, t)
  combat.projectiles.push({
    owner: u,
    targetId: t.id,
    x: u.x,
    z: u.z,
    dirX: (t.x - u.x) / d,
    dirZ: (t.z - u.z) / d,
    speed: 11,
    power,
    delay,
    pierce: false,
    splash: 0,
    travelled: 0,
    hit: [],
    color,
    big,
  })
  if (audible(u)) sfx.shoot(true)
}

function spawnProjectile(u: Unit, t: Unit, power: number, delay: number, pierce: boolean, splash: number, big: boolean, vfx?: string): Projectile {
  const d = dist(u, t) || 1
  // 弓箭手的箭都套用「弓箭射擊」的拖尾與命中特效
  const fx = vfx ?? (u.classId === 'archer' ? 'archer_shot' : undefined)
  const p: Projectile = {
    owner: u,
    targetId: pierce ? null : t.id,
    x: u.x,
    z: u.z,
    dirX: (t.x - u.x) / d,
    dirZ: (t.z - u.z) / d,
    speed: pierce ? 26 : 20,
    power,
    delay,
    pierce,
    splash,
    travelled: 0,
    hit: [],
    color: CLASSES[u.classId!].attack.color,
    big,
    vfx: fx,
  }
  combat.projectiles.push(p)
  return p
}

/** 暗殺者普攻左右交替：記住每個暗殺者上一刀是哪一邊 */
const lastSide = new WeakMap<Unit, boolean>()

/** 戰士斬擊的命中判定：刀光掃到時，目標還在前方扇形內才算打中 */
function warriorHit(u: Unit, t: Unit) {
  if (!u.alive || !t.alive) return
  const sk = DEMO_SKILLS.warrior_slash
  if (!inArc(u.x, u.z, u.facing, t, u.range + 0.8, sk.hit.arc ?? 160)) return
  damage(u, t, sk.hit.power, false, true)
  playImpact('warrior_slash', u, t)
}

export function basicAttack(u: Unit, t: Unit) {
  u.atkTimer = intervalOf(u)
  u.attackAnim = 1
  faceTarget(u, t)
  const color = attackColor(u)
  // 示範技能：動作、特效、命中照時間軸進行（skills/demoSkills.ts）
  if (u.team === 'party' && u.classId === 'knight') {
    playSkill('warrior_slash', u, t, { onHit: () => warriorHit(u, t) })
    return
  }
  if (u.team === 'party' && u.classId === 'archer') {
    playSkill('archer_shot', u, t, { onLaunch: () => t.alive && spawnProjectile(u, t, 1, 0, false, 0, false) })
    return
  }
  if (u.team === 'party' && u.classId === 'mage') {
    // 法師普攻：小火球（skillFx.ts 的 mage_bolt）
    playSkill('mage_bolt', u, t, { onLaunch: () => t.alive && spawnProjectile(u, t, 1, 0, false, 0, false, 'mage_bolt') })
    return
  }
  if (u.team === 'party' && u.classId === 'cleric') {
    // 聖者普攻：聖光彈（skillFx.ts 的 cleric_bolt）
    playSkill('cleric_bolt', u, t, { onLaunch: () => t.alive && spawnProjectile(u, t, 1, 0, false, 0, false, 'cleric_bolt') })
    return
  }
  if (u.team === 'party' && u.classId === 'apothecary') {
    // 藥師普攻：丟藥瓶的動作比較長，藥瓶在出手那一刻（約 0.5 秒）才飛出去，飛得比較慢、畫拋物線
    playSkill('potion_toss', u, t, {
      onLaunch: () => {
        if (t.alive) spawnProjectile(u, t, 1, 0, false, 0, false, 'potion_toss').speed = 12
      },
    })
    return
  }
  if (u.team === 'party' && u.classId === 'assassin') {
    // 暗殺者普攻：左右交替的快斬，刀光掃到時目標還在身邊才算打中
    const right = !lastSide.get(u)
    lastSide.set(u, right)
    const id = right ? 'assassin_slash_r' : 'assassin_slash'
    playSkill(id, u, t, {
      onHit: () => {
        if (!u.alive || !t.alive || dist(u, t) > u.range + t.radius + 0.8) return
        damage(u, t, 1, false, true)
        playImpact(id, u, t)
      },
    })
    return
  }
  if (u.ranged) {
    // 藥師的丟藥瓶動作比較長：藥瓶在出手那一刻（約 0.5 秒）才飛出去
    spawnProjectile(u, t, 1, u.classId === 'apothecary' ? 0.5 : 0.12, false, 0, false)
    // 出手閃光
    flash(u.x + Math.sin(u.facing) * 0.5, 0.85, u.z + Math.cos(u.facing) * 0.5, color, 0.5, 0.12)
    if (audible(u)) sfx.shoot(u.classId !== 'archer')
  } else {
    if (u.team === 'party') {
      slash(u.x, u.z, u.facing, '#ffffff', 1.7)
      if (audible(u)) sfx.slash()
    }
    damage(u, t, 1)
  }
}

const party = () => combat.units.filter((u) => u.team === 'party' && u.alive)
const enemies = () => combat.units.filter((u) => u.team === 'enemy' && u.alive)

/** 技能的實際作用半徑（含技能樹加成），給特效用；沒有半徑的技能回傳 undefined */
function fxRadius(sk: SkillDef, u: Unit, idx: number): number | undefined {
  for (const e of sk.effects) if ('radius' in e && typeof e.radius === 'number') return e.radius + (u.mods?.radius[idx] ?? 0)
  return undefined
}

function applyEffect(u: Unit, t: Unit | undefined, e: SkillEffect, idx: number, skillId: string) {
  // 技能樹加成
  const mods = u.mods
  const mul = mods ? mods.power[idx] : 1
  const healMul = 1 + (mods?.heal ?? 0)
  switch (e.type) {
    case 'projectile':
      if (t && skillId === 'fireball') {
        // 法師火球：魔法陣與集氣之後才發射（時間軸的 launch）
        const power = e.power * mul
        const target = t
        playSkill('mage_fireball', u, t, {
          onLaunch: () => target.alive && spawnProjectile(u, target, power, 0, false, e.splash ?? 0, true, 'mage_fireball'),
        })
      } else if (t) {
        const own = hasFx(skillId)
        for (let i = 0; i < e.count; i++) {
          spawnProjectile(u, t, e.power * mul, 0.1 + i * (e.interval ?? 0), !!e.pierce, e.splash ?? 0, e.power >= 2, own ? skillId : undefined)
        }
        if (!own) flash(u.x + Math.sin(u.facing) * 0.5, 0.85, u.z + Math.cos(u.facing) * 0.5, attackColor(u), 0.9, 0.16)
      }
      break
    case 'melee':
      if (t) {
        // 重擊：大刀光 + 衝擊波（有特效資料時由 skillFx 的時間軸畫）
        if (!hasFx(skillId)) {
          slash(u.x, u.z, u.facing, '#ffe9a8', 2.3, 0.26)
          ring(t.x, t.z, '#ffe9a8', 0.2, 1.8, 0.3)
        }
        if (audible(u)) sfx.slash()
        damage(u, t, e.power * mul, true)
        if (e.stun && t.alive) {
          t.stun = Math.max(t.stun, e.stun)
          addFloater(t, '暈眩', '#ffe27a', false, 1.5)
          if (!hasFx(skillId)) burst(t.x, 1, t.z, '#ffe27a', 10, 2.5, { up: 2, gravity: 2, life: 0.7 })
        }
      }
      break
    case 'taunt':
      // 嘲諷：紅色衝擊波擴散到作用範圍（挑釁、守護壁壘的特效由時間軸畫）
      if (!hasFx(skillId)) {
        ring(u.x, u.z, '#ff5a5a', 0.5, e.radius, 0.5)
        ring(u.x, u.z, '#ffb0b0', 0.3, e.radius * 0.6, 0.35)
        shake(0.12)
      }
      if (audible(u)) sfx.taunt()
      for (const en of enemies()) {
        // 只拉已經在戰鬥中的怪，不把旁邊營地還沒開打的怪拉過來
        if (dist(u, en) > e.radius || en.targetId === null) continue
        en.targetId = u.id
        en.fought = true
        en.tauntBy = u.id
        en.tauntTime = e.duration
        en.ai.returning = false
        addFloater(en, '!', '#ff5a5a', true, 1.3)
        if (hasFx('taunt:mark')) playFx('taunt:mark', u, en)
        else burst(en.x, 0.9, en.z, '#ff5a5a', 6, 2, { up: 2.5, gravity: 4 })
      }
      break
    case 'heal': {
      const members = party()
      const targets = e.party
        ? members
        : members.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp).slice(0, 1)
      // 模型有治療動作（藥師舉起藥瓶）就播放
      const clip = u.classId ? CLASSES[u.classId].healClip : undefined
      if (clip) {
        u.actionClip = clip
        u.actionSeq++
      }
      if (skillId === 'healing_light') {
        // 聖者治療：魔法陣 → 光柱 → 回復（時間軸的 hit）
        for (const m of targets)
          playSkill('cleric_heal', u, m, {
            onHit: () => {
              heal(m, m.maxHp * e.ratio * healMul, true)
              playImpact('cleric_heal', u, m)
            },
          })
        break
      }
      for (const m of targets) {
        if (hasFx(`${skillId}:member`)) {
          playFx(`${skillId}:member`, u, m)
          heal(m, m.maxHp * e.ratio * healMul, true)
        } else {
          pillar(m.x, m.z, '#8dffb0', 0.55, 2.6, 0.5)
          heal(m, m.maxHp * e.ratio * healMul)
        }
      }
      break
    }
    case 'buff':
      // 第 3 個技能是職業強化：效果量與持續時間吃技能樹加成
      for (const m of e.party ? party() : [u]) {
        const own = idx === 2 && mods
        addBuff(m, e.stat, e.amount * (own ? 1 + mods.buffAmount : 1), e.duration + (own ? mods.buffDuration : 0), { id: skillId, owner: u })
      }
      break
    case 'zone': {
      const at = e.at === 'target' && t ? t : u
      combat.zones.push({
        owner: u,
        x: at.x,
        z: at.z,
        radius: e.radius + (mods?.radius[idx] ?? 0),
        time: 0,
        duration: e.duration,
        tick: e.tick,
        // 隕石：第一顆也要從天上落完一整段才砸地
        tickTimer: e.style === 'meteor' ? METEOR_FALL + 0.05 : 0.15,
        power: (e.power ?? 0) * mul,
        heal: (e.heal ?? 0) * healMul,
        slow: e.slow ?? 0,
        color: e.color,
        style: e.style,
      })
      // 有特效資料的範圍技能：圓陣、冰晶、落石都由 skillFx 的時間軸畫
      const own = hasFx(skillId)
      if (!own) ring(at.x, at.z, e.color, 0.3, e.radius + (mods?.radius[idx] ?? 0), 0.35)
      if (e.style === 'frost') {
        // 冰霜衝擊：冰晶向外炸開
        if (!own) {
          flash(at.x, 0.6, at.z, '#dff4ff', e.radius * 1.2, 0.25)
          burst(at.x, 0.4, at.z, '#bfe9ff', 46, 7, { up: 3, gravity: 6, size: 0.14, life: 0.7 })
          shake(0.18)
        }
        if (audible(at)) sfx.explode()
      }
      break
    }
    case 'combo':
      if (t) {
        // 二連擊：雙刀左右各一下
        for (let i = 0; i < e.hits; i++) {
          const last = i === e.hits - 1
          later(u, 0.08 + i * e.interval, () => {
            if (!t.alive || dist(u, t) > u.range + t.radius + 1.2) return
            faceTarget(u, t)
            if (hasFx('double_strike:left')) playFx(i % 2 ? 'double_strike:right' : 'double_strike:left', u, t)
            else slash(u.x, u.z, u.facing + (i % 2 ? 0.5 : -0.5), i % 2 ? '#c9f27a' : '#ffffff', 2, 0.2)
            if (audible(u)) sfx.slash()
            damage(u, t, e.power * mul, last, hasFx('double_strike:left'))
          })
        }
      }
      break
    case 'spin': {
      // 旋刃：以自己為中心一圈刀光，打中範圍內所有在戰鬥中的怪（還沒開打的怪要更靠近才算）
      const r = e.radius + (mods?.radius[idx] ?? 0)
      if (!hasFx(skillId)) {
        for (let k = 0; k < 4; k++) slash(u.x, u.z, u.facing + (k * Math.PI) / 2, k % 2 ? '#c9f27a' : '#ffffff', r * 0.9, 0.24)
        ring(u.x, u.z, '#c9f27a', 0.4, r, 0.35)
        burst(u.x, 0.6, u.z, '#7fbf5a', 22, 5, { up: 2, gravity: 4, size: 0.1, life: 0.6 })
      }
      if (audible(u)) sfx.slash()
      for (const en of enemies()) {
        const reach = en.targetId === null ? r * 0.5 : r + en.radius
        if (dist(u, en) <= reach) damage(u, en, e.power * mul, true)
      }
      break
    }
    case 'poison':
      if (t) {
        // 毒性擴散：丟出毒藥瓶，落地後讓周圍的怪中毒
        const r = e.radius + (mods?.radius[idx] ?? 0)
        const perSec = atkOf(u) * e.dps * mul
        spawnProjectile(u, t, 0.5 * mul, 0.1, false, 0, true, hasFx(skillId) ? skillId : undefined)
        later(u, e.delay, () => {
          const at = { x: t.x, z: t.z }
          if (hasFx('toxic_spread:land')) playFx('toxic_spread:land', u, at, r)
          else {
            ring(at.x, at.z, POISON, 0.3, r, 0.45)
            burst(at.x, 0.5, at.z, POISON, 30, 4.5, { up: 3, gravity: 4, size: 0.13, life: 0.8 })
            flash(at.x, 0.6, at.z, '#d8ffb0', r, 0.2)
          }
          if (audible(at)) sfx.explode()
          for (const en of enemies()) {
            const reach = en.targetId === null && en !== t ? r * 0.5 : r + en.radius
            if (dist(at, en) <= reach) applyPoison(u, en, perSec, e.duration)
          }
        })
      }
      break
    case 'blink':
      if (t) {
        // 瞬閃：躍起消失（無敵），落在目標身邊，對落點周圍重擊並暈眩
        const r = e.radius + (mods?.radius[idx] ?? 0)
        u.invuln = Math.max(u.invuln, 0.6)
        if (!hasFx(skillId)) {
          for (let k = 0; k < 14; k++) emit(u.x, 0.3 + k * 0.35, u.z, k % 2 ? '#c9f27a' : '#2f4a3a', { vy: 9, life: 0.25, size: 0.18, streak: true })
          burst(u.x, 0.4, u.z, '#3f6b4f', 18, 4, { up: 6, gravity: 3, size: 0.12, life: 0.5 })
        }
        later(u, 0.32, () => {
          if (!t.alive) return
          // 落點：目標與施放者之間、貼著目標
          const dx = u.x - t.x
          const dz = u.z - t.z
          const d = Math.hypot(dx, dz) || 1
          const gap = t.radius + 0.6
          const p = { x: t.x + (dx / d) * gap, z: t.z + (dz / d) * gap }
          resolveCollisions(p, u.radius)
          u.x = p.x
          u.z = p.z
          if (u.kind === 'hero') {
            runtime.player.x = p.x
            runtime.player.z = p.z
            runtime.path = null
            runtime.approach = false
          }
          faceTarget(u, t)
          u.attackAnim = 1
          if (hasFx('shadow_blink:land')) playFx('shadow_blink:land', u, t, r)
          else {
            for (let k = 0; k < 12; k++) emit(p.x + (Math.random() - 0.5) * 0.4, 6 - k * 0.45, p.z + (Math.random() - 0.5) * 0.4, '#e9ffd0', { vy: -26, life: 0.22, size: 0.16, streak: true })
            flash(t.x, 0.7, t.z, '#ffffff', r * 1.2, 0.25)
            ring(t.x, t.z, '#c9f27a', 0.3, r, 0.45)
            ring(t.x, t.z, '#ffffff', 0.2, r * 0.6, 0.3)
            burst(t.x, 0.4, t.z, '#c9f27a', 34, 7, { up: 5, gravity: 10, size: 0.13, life: 0.7 })
          }
          shake(u.kind === 'hero' ? 0.4 : 0.2)
          if (u.kind === 'hero') slam(0.8, 0.08)
          if (audible(u)) sfx.explode()
          for (const en of enemies()) {
            const reach = en === t ? Infinity : en.targetId === null ? r * 0.5 : r + en.radius
            if (dist(t, en) > reach) continue
            damage(u, en, e.power * mul * (en === t ? 1 : 0.6), true)
            if (en.alive) {
              en.stun = Math.max(en.stun, e.stun)
              addFloater(en, '暈眩', '#ffe27a', false, 1.5)
            }
          }
        })
      }
      break
    case 'spore':
      if (t) {
        // 毒孢子：在目標位置長出大蘑菇，倒數後爆炸（sim.ts 的 updateSpores）
        const r = e.radius + (mods?.radius[idx] ?? 0)
        combat.spores.push({
          owner: u,
          x: t.x,
          z: t.z,
          time: 0,
          delay: e.delay,
          radius: r,
          power: e.power * mul,
          dps: atkOf(u) * e.dps * mul,
          duration: e.duration,
        })
        if (hasFx('spore_bomb:grow')) playFx('spore_bomb:grow', u, t, r)
        else {
          ring(t.x, t.z, POISON, 0.3, r, 0.6)
          burst(t.x, 0.2, t.z, '#b07ad8', 16, 3, { up: 3, gravity: 3, size: 0.1, life: 0.7 })
        }
      }
      break
  }
}

/** 毒孢子爆炸：範圍傷害＋中毒 */
export function sporeBurst(s: Spore) {
  const u = s.owner
  if (hasFx('spore_bomb:burst')) cueAt('spore_bomb:burst', 'sporeBurst', s.x, s.z, s.radius)
  else {
    flash(s.x, 0.9, s.z, '#e6c8ff', s.radius * 1.3, 0.3)
    ring(s.x, s.z, '#b07ad8', 0.4, s.radius, 0.5)
    ring(s.x, s.z, POISON, 0.3, s.radius * 1.15, 0.7)
    burst(s.x, 0.9, s.z, '#b07ad8', 40, 7, { up: 6, gravity: 6, size: 0.16, life: 0.9 })
    burst(s.x, 0.6, s.z, POISON, 30, 5, { up: 3, gravity: 2, size: 0.14, life: 1.1 })
  }
  shake(0.3)
  if (audible(s)) sfx.explode()
  for (const en of enemies()) {
    const reach = en.targetId === null ? s.radius * 0.5 : s.radius + en.radius
    if (dist(s, en) > reach) continue
    damage(u, en, s.power, true)
    applyPoison(u, en, s.dps, s.duration)
  }
}

/** 技能實際冷卻秒數（扣掉技能樹的冷卻縮減） */
export function skillCooldown(u: Unit, idx: number) {
  const base = CLASSES[u.classId!].skills[idx].cooldown
  // 技能樹縮短冷卻：最多縮到原本的 30%（避免必殺技點滿後幾乎沒有冷卻）
  return Math.max(1, base * 0.3, base - (u.mods?.cooldown[idx] ?? 0))
}

/** 施放第 idx 個技能（0–3）。主角與隊友 AI 共用。 */
export function castSkill(u: Unit, idx: number): CastResult {
  if (!u.classId || !u.alive || u.stun > 0) return 'unable'
  const sk = CLASSES[u.classId].skills[idx]
  if (u.cooldowns[idx] > 0) return 'cooldown'
  if (u.mp < sk.mp) return 'mp'
  const t = unitById(u.targetId)
  if (sk.needsTarget) {
    if (!t || !t.alive) return 'target'
    if (dist(u, t) > sk.range + t.radius) return 'range'
    faceTarget(u, t)
  }
  u.cooldowns[idx] = skillCooldown(u, idx)
  u.mp -= sk.mp
  u.attackAnim = 1
  u.gcd = 0.9
  addFloater(u, sk.name, sk.ultimate ? '#ffcf4a' : '#bfe9ff', !!sk.ultimate, 2.1)

  // 施法特效：腳下光環；必殺技再加光柱、粒子與震動
  // 有特效資料的技能（skillFx.ts）由時間軸畫施法、集氣與範圍；其餘用通用的腳下光環
  const own = hasFx(sk.id)
  if (own) playFx(sk.id, u, t ?? null, fxRadius(sk, u, idx))
  const color = attackColor(u)
  if (!own) ring(u.x, u.z, color, 0.3, sk.ultimate ? 2.6 : 1.5, sk.ultimate ? 0.55 : 0.35)
  if (sk.ultimate) {
    if (!own) {
      pillar(u.x, u.z, '#ffe9a8', 1, 6, 0.8)
      ring(u.x, u.z, '#ffffff', 0.2, 3.6, 0.7)
      burst(u.x, 0.3, u.z, '#ffe9a8', 30, 4.5, { up: 6, gravity: 5, size: 0.11, life: 0.9 })
    }
    shake(u.kind === 'hero' ? 0.3 : 0.14)
    // 主角放必殺技：鏡頭往前一推、短暫停格，讓起手有「大招來了」的感覺
    if (u.kind === 'hero') slam(0.7, 0.05)
    if (audible(u)) sfx.ultimate()
  } else if (audible(u)) sfx.cast()

  for (const e of sk.effects) applyEffect(u, t, e, idx, sk.id)

  // 技能樹「破甲」：必殺技範圍內的敵人暫時受到更多傷害
  if (sk.ultimate && u.mods && u.mods.vuln > 0) {
    const center = sk.needsTarget && t ? t : u
    for (const en of enemies()) {
      if (dist(center, en) > 7) continue
      en.vuln = u.mods.vuln
      en.vulnTime = 6
      addFloater(en, '破甲', '#ffb347', false, 1.5)
    }
  }
  return 'ok'
}
