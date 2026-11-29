// 技能圖示與說明文字：全部從職業資料自動產生（效果怎麼改，說明就跟著改）。
// 攻擊技能 = 半透明的劍；輔助技能 = 對應的圖案（治療＝十字、加速＝雙箭頭、防禦＝盾牌……）。
import type { BuffStat, ClassDef, SkillDef, SkillEffect } from '../data/classes'

export type GlyphKind = 'sword' | 'heal' | 'heart' | 'bolt' | 'up' | 'shield' | 'crit' | 'dash' | 'taunt' | 'flask' | 'target'

const STAT_GLYPH: Record<BuffStat, GlyphKind> = {
  atkSpeed: 'bolt',
  atk: 'up',
  def: 'shield',
  maxHp: 'heart',
  guard: 'shield',
  crit: 'crit',
  moveSpeed: 'dash',
}
const STAT_NAME: Record<BuffStat, string> = {
  atkSpeed: '攻擊速度',
  atk: '攻擊力',
  def: '防禦力',
  maxHp: '最大生命',
  guard: '受到的傷害減少',
  crit: '暴擊率',
  moveSpeed: '移動速度',
}

/** 這個技能該畫哪個圖示 */
export function skillGlyph(sk: SkillDef): GlyphKind {
  const fx = sk.effects
  if (fx.some((e) => e.type === 'heal' || (e.type === 'zone' && !!e.heal))) return 'heal'
  const buff = fx.find((e): e is Extract<SkillEffect, { type: 'buff' }> => e.type === 'buff')
  if (buff) return STAT_GLYPH[buff.stat]
  if (fx.some((e) => e.type === 'taunt')) return 'taunt'
  return 'sword'
}

/** 技能類型：攻擊 / 治療 / 強化 / 嘲諷 */
export function skillKind(sk: SkillDef) {
  const g = skillGlyph(sk)
  return g === 'sword' ? '攻擊' : g === 'heal' ? '治療' : g === 'taunt' ? '嘲諷' : '強化'
}
export const isAttackSkill = (sk: SkillDef) => skillGlyph(sk) === 'sword'

const pct = (n: number) => `${Math.round(n * 100)}%`
const sec = (n: number) => `${Math.round(n * 10) / 10} 秒`

function effectText(e: SkillEffect): string {
  switch (e.type) {
    case 'projectile':
      return `射出 ${e.count} 發${e.pierce ? '會穿透敵人的' : ''}攻擊，${e.count > 1 ? '每發' : ''}造成 ${pct(e.power)} 攻擊力傷害${e.splash ? `，命中後 ${e.splash} 公尺內一起受傷` : ''}`
    case 'melee':
      return `近戰重擊，造成 ${pct(e.power)} 攻擊力傷害${e.stun ? `，並暈眩 ${sec(e.stun)}` : ''}`
    case 'combo':
      return `連續攻擊 ${e.hits} 下，每下 ${pct(e.power)} 攻擊力傷害`
    case 'spin':
      return `旋轉攻擊身邊 ${e.radius} 公尺內的所有敵人，造成 ${pct(e.power)} 攻擊力傷害`
    case 'poison':
      return `丟出藥瓶，${e.radius} 公尺內的敵人中毒 ${sec(e.duration)}，每秒 ${pct(e.dps)} 攻擊力；中毒的怪倒下時，毒會傳給身邊的怪`
    case 'blink':
      return `瞬間跳到目標身邊，${e.radius} 公尺內造成 ${pct(e.power)} 攻擊力傷害並暈眩 ${sec(e.stun)}`
    case 'spore':
      return `在目標位置長出毒蘑菇（附近敵人被減速），${sec(e.delay)}後爆炸：${e.radius} 公尺內造成 ${pct(e.power)} 攻擊力傷害，並中毒 ${sec(e.duration)}`
    case 'taunt':
      return `${e.radius} 公尺內的敵人 ${sec(e.duration)}內只會攻擊你`
    case 'heal':
      return e.party ? `全隊回復 ${pct(e.ratio)} 最大生命` : `治療血量比例最低的隊友，回復 ${pct(e.ratio)} 最大生命`
    case 'buff':
      return `${e.party ? '全隊' : '自己'}${STAT_NAME[e.stat]}${e.stat === 'guard' ? ' ' : ' +'}${pct(e.amount)}，持續 ${sec(e.duration)}`
    case 'zone': {
      const where = e.at === 'self' ? '在自己腳下' : '在目標位置'
      const parts = [`${where}展開 ${e.radius} 公尺的範圍，持續 ${sec(e.duration)}`]
      if (e.power) parts.push(`範圍內敵人每 ${sec(e.tick)}受到 ${pct(e.power)} 攻擊力傷害`)
      if (e.heal) parts.push(`範圍內隊友每 ${sec(e.tick)}回復 ${pct(e.heal)} 最大生命`)
      if (e.slow) parts.push(`敵人被減速 ${sec(e.slow)}`)
      return parts.join('，')
    }
  }
}

/** 技能說明：每個效果一行 + 施放條件 */
export function skillLines(sk: SkillDef, cls?: ClassDef): string[] {
  const lines = sk.effects.map(effectText)
  const notes: string[] = []
  if (sk.needsTarget) notes.push(`需要先鎖定敵人，射程 ${sk.range} 公尺`)
  if (sk.ultimate) notes.push('必殺技')
  else if (cls && sk.id === cls.skills[2].id) notes.push('職業強化')
  return notes.length ? [...lines, notes.join('・')] : lines
}

const SHAPES: Record<GlyphKind, React.ReactNode> = {
  sword: (
    <>
      <path d="M14 34 L38 10" strokeWidth={5.5} />
      <path d="M10 24 L24 38" strokeWidth={4} />
      <path d="M14 34 L8 40" strokeWidth={4.5} />
      <circle cx={7} cy={41} r={2.6} fill="currentColor" stroke="none" />
    </>
  ),
  heal: <path d="M19 8h10v11h11v10H29v11H19V29H8V19h11z" fill="currentColor" strokeWidth={2} />,
  heart: <path d="M24 41C7 29 5 16 13 11.5c5-2.8 10 0 11 4 1-4 6-6.800 11-4C43 16 41 29 24 41z" fill="currentColor" strokeWidth={2} />,
  bolt: <path d="M28 4L11 27h11l-4 17 19-25H26z" fill="currentColor" strokeWidth={2} />,
  up: <path d="M24 5L38 22H29v20H19V22H10z" fill="currentColor" strokeWidth={2} />,
  shield: <path d="M24 5l15 5v14c0 10-7 16-15 20-8-4-15-10-15-20V10z" fill="currentColor" strokeWidth={2} />,
  crit: (
    <>
      <circle cx={24} cy={24} r={12} fill="none" strokeWidth={4} />
      <path d="M24 4v10M24 34v10M4 24h10M34 24h10" strokeWidth={4} />
    </>
  ),
  dash: <path d="M9 11l14 13L9 37M25 11l14 13-14 13" fill="none" strokeWidth={5.5} />,
  taunt: (
    <>
      <rect x={20.500} y={6} width={7} height={24} rx={3.500} fill="currentColor" strokeWidth={1} />
      <circle cx={24} cy={39} r={4.500} fill="currentColor" strokeWidth={1} />
    </>
  ),
  flask: (
    <>
      <path d="M19 6h10M21 6v13L9 40c-1 3 1 5 4 5h22c3 0 5-2 4-5L27 19V6" fill="none" strokeWidth={4} />
      <path d="M14 32h20" strokeWidth={4} />
    </>
  ),
  target: (
    <>
      <circle cx={24} cy={24} r={13} fill="none" strokeWidth={4} />
      <circle cx={24} cy={24} r={3.500} fill="currentColor" strokeWidth={1} />
      <path d="M24 3v9M24 36v9M3 24h9M36 24h9" strokeWidth={4} />
    </>
  ),
}

/** 技能按鈕裡的半透明圖示（顏色由 CSS 的 color 決定） */
export function Glyph({ kind, className = 'skill-glyph' }: { kind: GlyphKind; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" aria-hidden="true" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" fill="none">
      {SHAPES[kind]}
    </svg>
  )
}
