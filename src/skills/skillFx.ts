// 其餘 22 個技能的特效資料（只有畫面：時間軸上的特效片段與參數，不含傷害）。
// 傷害、射程、冷卻、MP 仍由 classes.ts 與 combat/actions.ts 負責；這裡的時間軸由 skillRunner.playFx 播放。
//
// 命名：
//   <技能id>          施放時在施放者身上播一次（沒有目標時，where: 'target' 也退回施放者）
//   <技能id>:member   每個受益隊員一次（增益、治療）
//   <技能id>:<其他>   技能的第二段（命中、落地、每次脈衝）
import { CLASSES, type ClassId } from '../data/classes'
import type { TimelineEvent } from '../vfx/timeline'
import type { FxParams } from '../vfx/types'
import { DEMO_SKILLS, type DemoSkill } from './demoSkills'

/** 特效系統需要的最小資料（示範技能也符合） */
export interface FxSpec {
  id: string
  params: FxParams
  cast: TimelineEvent[]
  impact: TimelineEvent[]
  projectile?: DemoSkill['projectile']
  classId?: ClassId
}

const p = (color: string, color2: string, o: Partial<FxParams> = {}): FxParams => ({
  color,
  color2,
  size: 1,
  duration: 0.8,
  offset: [0, 1, 0],
  range: 0,
  radius: 1.5,
  cooldown: 0,
  ...o,
})

const at = (t: number, name: string, where?: 'caster' | 'target'): TimelineEvent => ({ t, kind: 'vfx', name, where })
const sfx = (t: number, name: string): TimelineEvent => ({ t, kind: 'sfx', name })

function spec(id: string, classId: ClassId, params: FxParams, cast: TimelineEvent[], extra: Partial<FxSpec> = {}): [string, FxSpec] {
  return [id, { id, classId, params, cast, impact: [], ...extra }]
}

/** 增益技能：施放者腳下的小魔法陣＋每個受益隊員身上各職業自己的招牌外觀（member 時間軸） */
function buff(id: string, classId: ClassId, color: string, color2: string, member: TimelineEvent[], size = 1): [string, FxSpec][] {
  return [
    spec(id, classId, p(color, color2, { duration: 0.7, radius: 1.1 }), [at(0, 'castCircle'), at(0, 'charge')]),
    spec(`${id}:member`, classId, p(color, color2, { size }), member),
  ]
}

const ENTRIES: [string, FxSpec][] = [
  // ── 弓箭手 ──
  spec(
    'rapid_shot',
    'archer',
    p('#f4d35e', '#fff2b0', { offset: [0.05, 1, 0.45], range: 10, radius: 0.5 }),
    [at(0.1, 'muzzle'), sfx(0.1, 'shoot'), at(0.22, 'muzzle'), sfx(0.22, 'shoot'), at(0.34, 'muzzle'), sfx(0.34, 'shoot')],
    { projectile: { speed: 20, style: 'arrow' }, impact: [at(0, 'hitSpark', 'target')] },
  ),
  spec(
    'pierce_arrow',
    'archer',
    p('#ffffff', '#8fd3ff', { size: 1.5, duration: 0.2, offset: [0.05, 1, 0.45], range: 11, radius: 0.5 }),
    [at(0, 'charge'), at(0.1, 'pierceFlash'), sfx(0.1, 'shoot')],
    { projectile: { speed: 26, style: 'arrow' }, impact: [at(0, 'hitSpark', 'target')] },
  ),
  // 疾風之姿：綠色旋風從腳下捲上來、葉片飛舞
  ...buff('wind_stance', 'archer', '#9dff8a', '#e8ffd0', [at(0, 'windSpiral', 'target'), at(0.1, 'speedLines', 'target')]),
  // 箭雨：一整排金色光箭往天上射，再從天而降
  spec('arrow_rain', 'archer', p('#f4d35e', '#fff7c4', { duration: 3, radius: 3.2, offset: [0, 1, 0] }), [
    at(0, 'castCircle'),
    at(0, 'charge'),
    at(0, 'volleyUp'),
    at(0.05, 'arrowRainCall', 'target'),
  ]),
  spec('arrow_rain:pulse', 'archer', p('#f4d35e', '#fff7c4', { radius: 3.2 }), [at(0, 'volleyHit', 'target')]),

  // ── 法師 ──
  // 普攻小火球：法杖集氣一下就射出，命中時小爆一下（沒有範圍傷害）
  spec(
    'mage_bolt',
    'mage',
    p('#ff7a2f', '#ffd36b', { size: 0.65, duration: 0.2, offset: [0.3, 1.45, 0.4], range: CLASSES.mage.attack.range, radius: 1.1 }),
    [at(0, 'charge'), at(0.12, 'muzzle'), sfx(0.12, 'fireBolt'), { t: 0.12, kind: 'launch' }],
    { projectile: { speed: 20, style: 'fireball' }, impact: [at(0, 'emberPop', 'target'), sfx(0, 'firePop')] },
  ),
  spec('frost_blast', 'mage', p('#8fd3ff', '#e8f8ff', { duration: 0.6, radius: 3.5, offset: [0.3, 1.45, 0.4] }), [
    at(0, 'castCircle'),
    at(0, 'charge'),
    at(0.1, 'frostBurst', 'target'),
  ]),
  // 魔力覺醒：腳下一圈火焰往上竄成火冠
  ...buff('mana_awaken', 'mage', '#ff9c5a', '#ffe0a0', [at(0, 'flameCrown', 'target'), at(0.12, 'critGlint', 'target')]),
  // 隕石風暴：法師身上爆出火柱與火焰
  spec('meteor_storm', 'mage', p('#ff7a3c', '#ffd36b', { duration: 3, radius: 3.6, offset: [0.3, 1.45, 0.4] }), [
    at(0, 'castCircle'),
    at(0, 'charge'),
    at(0, 'fireSurge'),
    at(0.05, 'meteorCall', 'target'),
  ]),
  spec('meteor_storm:fall', 'mage', p('#ff7a3c', '#ffd36b'), [at(0, 'meteorFall', 'target')]),
  spec('meteor_storm:impact', 'mage', p('#ff7a3c', '#ffd36b', { radius: 3.6 }), [at(0, 'meteorImpact', 'target')]),

  // ── 戰士 ──
  spec('shield_bash', 'knight', p('#ffe9a8', '#e9b949', { duration: 0.26, offset: [0, 0.95, 0.1], range: 2.9, radius: 1.8 }), [
    at(0, 'slash'),
    at(0.03, 'bashImpact', 'target'),
  ]),
  spec('taunt', 'knight', p('#ff5a5a', '#ffd0d0', { radius: 9, offset: [0, 1, 0] }), [at(0, 'tauntWave')]),
  spec('taunt:mark', 'knight', p('#ff5a5a', '#ffd0d0'), [at(0, 'tauntMark', 'target')]),
  // 鋼鐵意志：光點排成半球形的護盾罩住身體
  ...buff('iron_will', 'knight', '#8ab6ff', '#e6f0ff', [at(0, 'shieldUp', 'target'), at(0.05, 'shieldShell', 'target')]),
  // 守護壁壘：重重往地上一頓，塵土與衝擊波往外推，再升起光之圓頂
  spec('guardian_wall', 'knight', p('#bfe0ff', '#ffe9a8', { radius: 8, duration: 1.2, size: 1.1, offset: [0, 1, 0] }), [
    at(0, 'castCircle'),
    at(0, 'groundSlam'),
    at(0.05, 'guardianDome'),
  ]),
  spec('guardian_wall:member', 'knight', p('#bfe0ff', '#ffffff', { size: 1.25 }), [at(0.05, 'shieldUp', 'target'), at(0.1, 'auraRise', 'target')]),

  // ── 聖者 ──
  spec(
    'holy_light',
    'cleric',
    p('#fff3a3', '#ffd36b', { duration: 0.5, offset: [0.2, 1.3, 0.4], range: 9, radius: 1.3 }),
    [at(0, 'castCircle'), at(0, 'charge'), at(0.1, 'muzzle'), sfx(0.1, 'shootMagic')],
    { projectile: { speed: 20, style: 'orb' }, impact: [at(0, 'holyImpact', 'target')] },
  ),
  // 普攻聖光彈：金色光球拖著閃爍的光點，命中時一小道光柱與往上飄的光點
  spec(
    'cleric_bolt',
    'cleric',
    p('#ffc93c', '#fffbe0', { size: 0.6, duration: 0.2, offset: [0.2, 1.3, 0.4], range: CLASSES.cleric.attack.range, radius: 1 }),
    [at(0, 'charge'), at(0.12, 'muzzle'), sfx(0.12, 'shootMagic'), { t: 0.12, kind: 'launch' }],
    { projectile: { speed: 20, style: 'orb' }, impact: [at(0, 'holySpark', 'target'), sfx(0, 'chime')] },
  ),
  // 生命祝福：天上灑下金色光點落在身上，最後亮一下
  ...buff('life_blessing', 'cleric', '#ffe27a', '#fff6c8', [at(0, 'blessingRain', 'target'), at(0.55, 'healBurst', 'target')], 1.1),
  // 神聖領域：天上降下一道粗光柱，羽毛般的光片緩緩飄落
  spec('sacred_domain', 'cleric', p('#fff1a8', '#ffffff', { duration: 6, radius: 4.5, offset: [0, 1, 0] }), [
    at(0, 'castCircle'),
    at(0, 'heavenBeam'),
    at(0.05, 'holyDomain'),
  ]),
  spec('sacred_domain:pulse', 'cleric', p('#fff1a8', '#ffffff', { radius: 4.5 }), [at(0, 'holyPulse', 'target')]),

  // ── 暗殺者 ──
  // 普攻快斬：左右交替、貼著目標身高的短刀弧（專用 daggerCut，不和雙刃共用斜刀），命中時一道劃過的亮線
  spec('assassin_slash', 'assassin', p('#c9f27a', '#ffffff', { size: 0.8, duration: 0.15, offset: [0, 0.65, 0.1], range: 2.1 }), [at(0, 'daggerCut'), sfx(0, 'slash'), { t: 0.06, kind: 'hit' }], {
    impact: [at(0, 'hitSpark', 'target'), at(0, 'cutMark', 'target')],
  }),
  spec('assassin_slash_r', 'assassin', p('#c9f27a', '#ffffff', { size: 0.8, duration: 0.15, offset: [0, 0.65, 0.1], range: 2.1 }), [at(0, 'daggerCutR'), sfx(0, 'slash'), { t: 0.06, kind: 'hit' }], {
    impact: [at(0, 'hitSpark', 'target'), at(0, 'cutMark', 'target')],
  }),
  spec('double_strike', 'assassin', p('#c9f27a', '#2f4a3a', { duration: 0.3, radius: 0.7 }), [at(0, 'castCircle')]),
  spec('double_strike:left', 'assassin', p('#ffffff', '#c9f27a', { duration: 0.2, offset: [0, 0.95, 0.1], range: 2.6 }), [at(0, 'slashSide', 'caster'), at(0.03, 'hitSpark', 'target')]),
  spec('double_strike:right', 'assassin', p('#c9f27a', '#ffffff', { duration: 0.2, offset: [0, 0.95, 0.1], range: 2.6 }), [at(0, 'slashSideR', 'caster'), at(0.03, 'hitSpark', 'target')]),
  spec('blade_spin', 'assassin', p('#c9f27a', '#ffffff', { duration: 0.24, offset: [0, 0.9, 0], radius: 2.6, range: 2.6 }), [at(0, 'spinSlash')]),
  // 影葉之心：深色葉片從四周收進身體，再閃出一道光
  ...buff('shadow_heart', 'assassin', '#c9f27a', '#3f6b4f', [at(0, 'leafSwirl', 'target'), at(0.35, 'critGlint', 'target')]),
  // 瞬閃：一團暗影煙霧炸開，身影往上消失
  spec('shadow_blink', 'assassin', p('#c9f27a', '#2f4a3a', { duration: 0.6, radius: 2.4, offset: [0, 1, 0] }), [at(0, 'shadowBurst'), at(0, 'shadowVanish')]),
  spec('shadow_blink:land', 'assassin', p('#c9f27a', '#ffffff', { radius: 2.4 }), [at(0, 'shadowLand', 'target')]),

  // ── 藥師 ──
  spec(
    'toxic_spread',
    'apothecary',
    p('#9be15d', '#d8ffb0', { duration: 0.5, offset: [0.2, 1.2, 0.4], range: 9, radius: 2.4 }),
    [at(0, 'castCircle'), at(0.1, 'muzzle')],
    { projectile: { speed: 20, style: 'flask', arc: 1.4 }, impact: [at(0, 'potionSplash', 'target'), sfx(0, 'glass')] },
  ),
  // 普攻丟藥瓶：丟出的動作約 0.5 秒，藥瓶轉著畫拋物線，落地碎裂、綠色藥水濺開
  spec(
    'potion_toss',
    'apothecary',
    p('#a6e05a', '#e8ffd0', { size: 1, duration: 0.5, offset: [0.25, 1.3, 0.2], range: CLASSES.apothecary.attack.range, radius: 1 }),
    [sfx(0.5, 'shoot'), { t: 0.5, kind: 'launch' }],
    { projectile: { speed: 12, style: 'flask', arc: 1.6 }, impact: [at(0, 'potionSplash', 'target'), sfx(0, 'glass')] },
  ),
  spec('toxic_spread:land', 'apothecary', p('#9be15d', '#d8ffb0', { radius: 2.4 }), [at(0, 'poisonCloud', 'target')]),
  spec('healing_potion', 'apothecary', p('#8dffb0', '#fff3a3', { duration: 0.7, radius: 1.1 }), [at(0, 'castCircle'), at(0, 'charge')]),
  spec('healing_potion:member', 'apothecary', p('#8dffb0', '#fff3a3', { duration: 0.9, radius: 1.3 }), [at(0.05, 'healPillar', 'target'), at(0.15, 'healBurst', 'target')]),
  // 疾行藥劑：腳邊冒出一串氣泡、水花往外甩
  ...buff('swift_draught', 'apothecary', '#7ff0d8', '#e0fff8', [at(0, 'speedBubbles', 'target'), at(0.1, 'speedLines', 'target')]),
  // 毒孢子：紫色毒泡從藥師身邊噴上天再落下
  spec('spore_bomb', 'apothecary', p('#b07ad8', '#9be15d', { duration: 1.2, radius: 3.4, offset: [0.2, 1.2, 0.4] }), [at(0, 'castCircle'), at(0, 'charge'), at(0, 'toxicGeyser')]),
  spec('spore_bomb:grow', 'apothecary', p('#b07ad8', '#9be15d', { duration: 1.3, radius: 3.4 }), [at(0, 'sporeGrow', 'target')]),
  spec('spore_bomb:burst', 'apothecary', p('#b07ad8', '#9be15d', { radius: 3.4 }), [at(0, 'sporeBurst', 'target')]),
]

export const SKILL_FX: Record<string, FxSpec> = Object.fromEntries(ENTRIES)

/** 特效資料：先找四個示範技能，再找這裡的其餘技能 */
export function fxSpec(id: string | undefined): FxSpec | undefined {
  if (!id) return undefined
  return (DEMO_SKILLS as Record<string, FxSpec | undefined>)[id] ?? SKILL_FX[id]
}
export const hasFx = (id: string) => !!fxSpec(id)

/** 投射物的本體是否由特效系統畫（火球、聖光彈）；箭與藥瓶只畫拖尾，本體由 CombatLayer 畫 */
export const fxDrawsBody = (id: string | undefined) => {
  const style = fxSpec(id)?.projectile?.style
  return style === 'fireball' || style === 'orb'
}

/** classes.ts 裡每個技能 id 是不是都有特效（測試用） */
export function missingSkillFx(): string[] {
  const out: string[] = []
  for (const c of Object.values(CLASSES))
    c.skills.forEach((s) => {
      // 預設技能由示範技能負責：火球、治癒之光（普攻另計）
      if (s.id === 'fireball' || s.id === 'healing_light') return
      if (!SKILL_FX[s.id]) out.push(s.id)
    })
  return out
}
