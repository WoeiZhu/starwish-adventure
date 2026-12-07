// 戰鬥資料型別：隊伍成員與怪物共用 Unit，投射物 / 範圍 / 飄字為短暫物件。
import type { BuffStat, ClassId, ZoneStyle } from '../../data/classes'
import type { Species } from '../../data/enemies'
import type { GearFx } from '../../data/castleGear'
import type { Item } from '../../data/items'
import type { RegionId } from '../../data/regions'
import type { Vec2 } from '../../data/world'
import type { SkillMods } from '../progress'

export type Team = 'party' | 'enemy'
export type UnitKind = 'hero' | 'ally' | 'slime'
export type EnemyTier = 'normal' | 'elite' | 'boss'

export interface Buff {
  stat: BuffStat
  amount: number
  time: number
  /** maxHp 增益實際加上的數值，結束時要扣回 */
  value: number
}

export interface Unit {
  id: string
  team: Team
  kind: UnitKind
  name: string
  classId?: ClassId
  color: string
  level: number
  /** 怪物的基礎等級（營地等級，體型跟著它；野怪與區域首領的實際等級固定，不隨主角成長） */
  baseLevel: number
  /** 怪物階級：精英與 Boss 有較高能力值與範圍重擊 */
  tier: EnemyTier
  /** 事件標記：用來判斷某個事件的怪物是否全滅 */
  tag: string | null
  /** 死亡後是否重生；事件怪物不重生，死後會被移除 */
  respawns: boolean
  /** 怪物種族（外觀與能力傾向） */
  species: Species
  /** 被擊敗後多少秒重生（只對 respawns 的怪物有意義；區域首領比較久） */
  respawnTime: number
  /** 區域首領的編號（data/world.ts 的 AREA_BOSSES）；一般怪物為 null */
  area: string | null
  /** 霧隱古堡的怪物：Boss 編號（data/castle.ts），或 'minion'（Boss 的手下）；其他怪物為 null */
  castle: string | null
  /** 城堡 Boss 出過幾招（輪流出招用） */
  combo: number
  /** 外觀縮放 */
  scale: number
  /** 範圍重擊（或種族特技）的倒數計時 */
  special: number
  /** 第二個特技的倒數（靈鹿的治療） */
  special2: number
  enraged: boolean
  /** 畫面用：要播放的特技動作片段名稱；actionSeq 每次加 1 代表重新播放 */
  actionClip: string
  actionSeq: number
  /** 衝刺 / 撲擊：剩餘秒數與終點 */
  dashT: number
  dashX: number
  dashZ: number
  /** 撲擊落地時對目標造成的傷害倍率（0 = 衝刺本身不造成傷害） */
  dashPower: number
  /** 原地動作中（蓄力衝撞、詠唱治療）：剩餘秒數，期間站著不動；結束時依 castKind 生效 */
  castT: number
  castKind: '' | 'hold' | 'heal' | 'roar'
  /** 城堡 Boss：最近出的招（除錯、測試用）、魔像的階段（0、1、2）、狂暴後補召手下的倒數 */
  move: string
  phase: number
  resummon: number
  /** 巨蟹縮殼剩餘秒數（受到的傷害 −80%） */
  shellT: number
  /** 威嚇期間累積受到的傷害，達到 8% 最大生命就破招 */
  breakDmg: number
  /** 城堡手下和 Boss 的連線：吸血（替 Boss 回血）、護盾（Boss 減傷）、旗手（Boss 加攻）；to 是 Boss 的 id */
  link: { kind: 'leech' | 'guard' | 'banner'; to: string } | null
  /** 自爆蝠：靠近隊員就停下，倒數後自爆 */
  bomber: boolean

  x: number
  z: number
  facing: number
  radius: number
  homeX: number
  homeZ: number
  /** 野怪與區域首領出生時所在的區域：追擊時目標跑出這個區域就放棄回家；隊伍、事件怪、古堡怪為 null */
  homeRegion: RegionId | null

  hp: number
  maxHp: number
  mp: number
  maxMp: number
  atk: number
  def: number
  range: number
  interval: number
  moveSpeed: number
  ranged: boolean
  crit: number
  /** 技能樹帶來的技能加成；怪物為 null */
  mods: SkillMods | null
  /** 專屬裝備與套裝的效果；怪物為 null */
  gear: GearFx | null

  alive: boolean
  deadTime: number
  targetId: string | null
  /** 怪物用：這次交戰是否已有人出手（任一方）、發現隊伍後過了幾秒；失去目標就歸零 */
  fought: boolean
  awake: number
  atkTimer: number
  /** 四個技能的剩餘冷卻秒數 */
  cooldowns: number[]
  /** AI 連續施放技能的間隔 */
  gcd: number
  buffs: Buff[]
  stun: number
  slow: number
  invuln: number
  /** 破甲：vulnTime > 0 時受到的傷害提高 vuln（比例） */
  vuln: number
  vulnTime: number
  tauntBy: string | null
  tauntTime: number
  /** 中毒：剩餘秒數、每次（每秒）扣的血、下一次扣血倒數、下毒的人 */
  poisonTime: number
  poisonDmg: number
  poisonTick: number
  /** 上一次被怪物毒霧傷到的時間（combat.time）：多團毒霧重疊時，同一個人每 0.7 秒最多吃一次 */
  cloudHit?: number
  poisonBy: Unit | null

  /** 畫面用：移動速度、攻擊動作（1→0）、受擊閃白（秒） */
  speed: number
  moved: number
  attackAnim: number
  hitFlash: number
  /** 受擊壓扁（1→0），讓怪物被打時有彈性反應 */
  squash: number
  /** 擊退速度（feel.ts 逐幀衰減，讓被打的怪滑出去而不是瞬移） */
  kbx: number
  kbz: number

  ai: {
    path: Vec2[] | null
    repath: number
    blocked: number
    wander: number
    wx: number
    wz: number
    returning: boolean
    /** 遠程隊友後退：這一輪已退了幾秒、以及還要等幾秒才能再退（避免一直逃、不還手） */
    kite: number
    kiteCd: number
  }
}

export interface Projectile {
  owner: Unit
  targetId: string | null
  x: number
  z: number
  dirX: number
  dirZ: number
  speed: number
  power: number
  delay: number
  pierce: boolean
  splash: number
  travelled: number
  hit: string[]
  color: string
  big: boolean
  /** 由技能特效系統畫拖尾與命中反應（特效 id：demoSkills.ts 或 skillFx.ts） */
  vfx?: string
}

export interface Zone {
  owner: Unit
  x: number
  z: number
  radius: number
  time: number
  duration: number
  tick: number
  tickTimer: number
  power: number
  heal: number
  slow: number
  color: string
  style: ZoneStyle
  /** 隕石：下一顆的落點，先落下的特效已經放出（warned） */
  warned?: boolean
  px?: number
  pz?: number
}

/** 藥師的毒孢子：地上長出的大蘑菇，time 到 delay 時爆炸 */
export interface Spore {
  owner: Unit
  x: number
  z: number
  time: number
  delay: number
  radius: number
  power: number
  /** 爆炸後的中毒（每秒傷害倍率、秒數） */
  dps: number
  duration: number
}

/** 延後執行的技能段落（二連擊的第二下、藥瓶落地、瞬閃落地）；施放者倒下或被暈眩就取消 */
export interface Later {
  owner: Unit
  time: number
  run: () => void
}

export interface Floater {
  seq: number
  x: number
  y: number
  z: number
  text: string
  color: string
  life: number
  big: boolean
}

/** 怪物的範圍重擊：先顯示紅色警示圈，delay 秒後對圈內隊員造成傷害 */
export interface Hazard {
  owner: Unit
  x: number
  z: number
  radius: number
  delay: number
  total: number
  power: number
  /** 毒霧：生效後繼續留在地上 linger 秒，每 tick 秒傷害一次 */
  linger?: number
  tick?: number
  tickTimer?: number
  /** 警示圈顏色（預設紅色） */
  color?: string
  /** 衝撞：生效前一刻怪物衝到圈中心 */
  dash?: boolean
  /** 衝撞時畫面播放的動作片段（預設 Charge） */
  dashClip?: string
  /**
   * 形狀（預設 circle）：
   * - wave：倒數結束後，邊緣以 speed 往外擴散到 radius，波前經過時傷害一次
   * - pulse：倒數結束時，打 radius 內、但不在任何 safes 裡的隊員
   * - safe：綠色安全圈，只顯示、不造成傷害
   */
  shape?: 'circle' | 'wave' | 'pulse' | 'safe'
  speed?: number
  front?: number
  hitIds?: string[]
  safes?: { x: number; z: number; r: number }[]
  /** 追蹤：倒數剩 lockAt 秒之前，圈跟著這個單位移動 */
  follow?: Unit
  lockAt?: number
  /** 生效時呼叫（自爆蝠倒下）；圈的主人先倒下，圈直接移除、不會呼叫 */
  onHit?: () => void
}

export interface Drop {
  /** 穩定 id：拾取時依 id 移除，同一個掉落物不會被領兩次 */
  id: string
  x: number
  z: number
  kind: 'gold' | 'potion' | 'item'
  amount: number
  item?: Item
  age: number
  color: string
  warned?: number
}

export interface FeedLine {
  text: string
  color: string
  time: number
}

export type CastResult = 'ok' | 'cooldown' | 'mp' | 'target' | 'range' | 'unable'
