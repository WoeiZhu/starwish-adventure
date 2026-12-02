// 投射物在畫面上的高度：平飛的在固定高度，拋物線投射物（藥瓶）依飛行進度畫弧。
// CombatLayer（本體）與 SkillVfx（拖尾）共用，兩邊才會對得上。
import { unitById } from '../game/combat/state'
import type { Projectile } from '../game/combat/types'
import { fxSpec } from '../skills/skillFx'

export const PROJECTILE_Y = 0.75

export function projectileY(p: Projectile) {
  const arc = fxSpec(p.vfx)?.projectile?.arc
  if (!arc) return PROJECTILE_Y
  const t = unitById(p.targetId)
  // 目標會移動：總距離 = 已飛的 + 剩下到目標表面的
  const rest = t ? Math.max(0, Math.hypot(t.x - p.x, t.z - p.z) - t.radius) : 0
  const total = p.travelled + rest
  const f = total > 0 ? p.travelled / total : 1
  return PROJECTILE_Y + arc * 4 * f * (1 - f)
}
