// 打擊感：頓幀、鏡頭踢、擊退、受擊閃白。強度數值都集中在這裡調。
// 原則：只有玩家操作的主角出手或被打時才頓幀與踢鏡頭，隊友的攻擊只有閃白與擊退，畫面才不會一直卡。
import { runtime } from '../runtime'
import { shake } from './fx'
import { combat } from './state'
import type { Unit } from './types'

/** 頓幀期間戰鬥模擬與角色動作的時間倍率（接近停住） */
export const HIT_STOP_SCALE = 0.06
/** 一次頓幀結束後，至少隔多久才會再頓（秒）：連射、多段攻擊不會一直卡住 */
const STOP_GAP = 0.12
/** 受擊閃白的長度（秒） */
export const HIT_FLASH = 0.18
/** 擊退的衰減速度：越大越快停下（總位移不變） */
export const KB_RATE = 13

let gap = 0

/** 頓幀；force = 擊倒、必殺技落地這類一定要停的瞬間（不受間隔限制） */
export function hitStop(seconds: number, force = false) {
  if (combat.hitStop > 0) combat.hitStop = Math.max(combat.hitStop, seconds)
  else if (force || gap <= 0) {
    combat.hitStop = seconds
    gap = seconds + STOP_GAP
  }
}

/** 每幀推進頓幀（真實時間），回傳戰鬥模擬這一幀要用的 dt */
export function stepHitStop(dt: number) {
  gap = Math.max(0, gap - dt)
  if (combat.hitStop <= 0) return dt
  combat.hitStop = Math.max(0, combat.hitStop - dt)
  return dt * HIT_STOP_SCALE
}

/** 角色與怪物動作用的 dt：頓幀時跟著停住 */
export const animDt = (dt: number) => (combat.hitStop > 0 ? dt * HIT_STOP_SCALE : dt)

/** 受擊閃白的發光強度：一開始整隻全白，再很快退掉 */
export function flashGlow(hitFlash: number) {
  const k = Math.min(1, hitFlash / HIT_FLASH)
  return 0.25 + 1.15 * k * k
}

/**
 * 鏡頭踢：畫面朝 (dx, dz) 方向猛推一下再彈回（由 CameraRig 逐幀衰減）。
 * drop = 畫面往下沉（重擊）；zoom = 鏡頭往前衝（必殺技、爆炸）。各分量取較大值。
 */
export function kick(dx: number, dz: number, amount: number, drop = 0, zoom = 0) {
  const k = runtime.kick
  if (amount >= Math.hypot(k.x, k.z)) {
    const d = Math.hypot(dx, dz) || 1
    k.x = (dx / d) * amount
    k.z = (dz / d) * amount
  }
  k.y = Math.max(k.y, drop)
  k.zoom = Math.max(k.zoom, zoom)
}

/** 範圍爆炸（隕石、火球爆炸、必殺技落地）：沒有方向，畫面下沉＋往前衝 */
export function slam(size: number, stop = 0.07) {
  kick(0, 0, 0, 0.12 * size, 0.45 * size)
  hitStop(stop, true)
}

/** 一次命中的打擊感；(dx, dz) 是攻擊方向（攻擊者 → 被打的人，已正規化） */
export function hitFeel(src: Unit, dst: Unit, dx: number, dz: number, strong: boolean) {
  if (src.kind === 'hero') {
    hitStop(strong ? 0.1 : src.ranged ? 0.045 : 0.065)
    kick(dx, dz, strong ? 0.24 : 0.11, strong ? 0.07 : 0, strong ? 0.3 : 0)
    if (strong) shake(0.14)
  } else if (dst.kind === 'hero') {
    kick(dx, dz, strong ? 0.2 : 0.09)
    shake(strong ? 0.22 : 0.06)
    if (strong) hitStop(0.05)
  } else if (strong) shake(0.05)
}

/** 擊退：給速度，由 stepKnockback 在之後幾幀滑出去（總位移 = push） */
export function knockback(u: Unit, dx: number, dz: number, push: number) {
  u.kbx += dx * push * KB_RATE
  u.kbz += dz * push * KB_RATE
}

export function stepKnockback(u: Unit, dt: number) {
  if (!u.kbx && !u.kbz) return
  u.x += u.kbx * dt
  u.z += u.kbz * dt
  const f = Math.exp(-dt * KB_RATE)
  u.kbx *= f
  u.kbz *= f
  if (Math.abs(u.kbx) + Math.abs(u.kbz) < 0.02) u.kbx = u.kbz = 0
}
