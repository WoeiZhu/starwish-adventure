// 怪物數值：初版只有史萊姆，能力值隨等級以公式成長。
export interface EnemyStats {
  hp: number
  atk: number
  def: number
  moveSpeed: number
  interval: number
  /** 擊敗後每位存活隊員獲得的經驗值 */
  exp: number
  /** 掉落金幣的基準值 */
  gold: number
}

/** 怪物種族：決定外觀、能力傾向與攻擊方式（階級另外計算） */
export type Species = 'slime' | 'goblin' | 'wolf' | 'mushroom' | 'crystal' | 'stag' | 'boar' | 'bat' | 'lizard' | 'crab' | 'golem'
export interface SpeciesDef {
  hp: number
  atk: number
  speed: number
  /** 普攻間隔倍率 */
  interval: number
  /** 遠程：保持距離、發射光彈 */
  range?: number
  /** Boss 狂暴時召喚的手下 */
  summon?: { name: string; color: string; species: Species }
}
export const SPECIES: Record<Species, SpeciesDef> = {
  slime: { hp: 1, atk: 1, speed: 1, interval: 1, summon: { name: '史萊姆衛兵', color: '#d9a6ff', species: 'slime' } },
  // 哥布林：血少、攻高、跑得快
  goblin: { hp: 0.85, atk: 1.15, speed: 1.12, interval: 1 },
  // 月影幼狼：血少、跑最快、會撲擊
  wolf: { hp: 0.75, atk: 1, speed: 1.3, interval: 0.85 },
  // 孢子蘑菇：走得慢、會放毒霧（毒霧數值在下面的 SPORE）
  mushroom: { hp: 0.95, atk: 0.8, speed: 0.75, interval: 1.15 },
  // 星晶魔靈：遠程射擊，靠太近會後退
  crystal: { hp: 0.8, atk: 1.05, speed: 0.95, interval: 1.25, range: 6.5 },
  // 苔蘚靈鹿：Boss，會衝撞、治療自己與手下
  stag: { hp: 1.1, atk: 1, speed: 1.05, interval: 1, summon: { name: '月影幼狼', color: '#8fa6d8', species: 'wolf' } },
  // 鐵牙野豬：耐打，隔一段距離蓄力衝撞（先出紅圈，閃避有用）
  boar: { hp: 1.05, atk: 0.85, speed: 1, interval: 1.15 },
  // 月翼蝠：血最少、飛得快，俯衝撲向目標
  bat: { hp: 0.6, atk: 0.95, speed: 1.35, interval: 0.8 },
  // 砂鱗蜥兵：遠程投矛，保持距離
  lizard: { hp: 0.75, atk: 1, speed: 0.95, interval: 1.3, range: 6 },
  // 裂岩甲蟹：很硬、很慢、攻擊重
  crab: { hp: 1.25, atk: 0.9, speed: 0.7, interval: 1.25 },
  // 星核魔像：霧隱古堡的最終 Boss，走得慢
  golem: { hp: 1.2, atk: 1.05, speed: 0.85, interval: 1.25 },
}

/**
 * 孢子蘑菇的毒霧。營地有 3～4 隻，各放各的會讓場上幾乎一直有毒霧（隊友一直跑開、主角也不會自動上前），
 * 所以同一群共用冷卻：有一隻放了，share 公尺內的其他蘑菇至少要再等 gap 秒。
 */
export const SPORE = {
  /** 每次傷害倍率（每 0.7 秒一次）、停留秒數 */
  power: 0.26,
  linger: 2.6,
  /** 兩次毒霧的間隔（秒），再加上 0～cdRandom */
  cd: 10,
  cdRandom: 3,
  share: 9,
  gap: 10,
}

export const ENEMY = {
  /** 離出生點超過此距離就放棄追擊回家 */
  leash: 18,
  /** 普通怪被擊敗後重生的秒數 */
  respawn: 20,
  maxLevel: 50,
}

/** 視野：怪物與隊伍彼此偵測到的距離（公尺）。想調整誰多遠會發現誰，改這張表就好 */
export const SIGHT = {
  /** 怪物多近會發現主角：普通／精英／首領（階級越高越警覺；營地裡的怪靠這個一隻一隻拉） */
  normal: 3.5,
  elite: 5,
  boss: 7,
  /** 怪物發現隊友的距離是上面的幾倍：隊友跟在後面，不會替主角先引到怪 */
  ally: 0.6,
  /** 目標離怪物超過這個距離，怪物就放棄追擊 */
  giveUp: 14,
  /** 主角自動鎖定「已經開打的怪」的距離；首領在 heroBoss 內才優先 */
  hero: 10,
  heroBoss: 8,
  /** 眼前：這個距離內有開打的怪就先打牠，比首領優先 */
  heroFront: 3.5,
  /** 換目標的緩衝：目標要超出上面的界線這麼多才會換掉，被擊退一小段不會讓主角來回換目標 */
  heroSlack: 2,
  /** 站著不動時，開打的怪在這個距離內就自動跑過去打；剛撤退過就只打貼近的怪 */
  heroEngage: 8,
  heroEngageRetreat: 3.5,
  /** 自動鎖定的目標超過這個距離就放掉；玩家自己點選、正在追的目標放寬 */
  heroKeep: 12,
  heroChase: 20,
  /** 按「換目標」或放技能時，會選到的怪最遠多遠 */
  pick: 10,
  /** 隊友只打離主角這個距離內的怪 */
  party: 12,
  /** 野怪剛發現隊伍、雙方都還沒出手時，隊友最多等幾秒才動手（把第一下留給主角） */
  allyWait: 2,
}

export const aggroRange = (tier: 'normal' | 'elite' | 'boss') => SIGHT[tier]

export function slimeStats(level: number): EnemyStats {
  const k = level - 1
  return {
    hp: Math.round(420 * Math.pow(1.17, k)),
    atk: Math.round(20 * Math.pow(1.105, k)),
    def: 2 + level,
    moveSpeed: Math.min(3.6, 2.4 + level * 0.06),
    interval: Math.max(1.1, 1.6 - level * 0.02),
    exp: 16 + level * 12,
    gold: 4 + level * 3,
  }
}

/**
 * 霧隱古堡的怪物能力：等級跟著主角走，所以不能用 slimeStats 的複利成長
 * （每級生命 +17%、攻擊 +10.5%，隊伍只是接近直線變強，30 級時一隻 Boss 要打 10 分鐘、50 級碰一下就倒）。
 * 12 級以下和野外相同；之後以 12 級為基準直線成長，讓各等級打起來的時間和危險程度差不多。
 */
export const CASTLE_GROWTH = { from: 12, hp: 0.078, atk: 0.062 }
export function castleStats(level: number): EnemyStats {
  const s = slimeStats(level)
  const over = level - CASTLE_GROWTH.from
  if (over <= 0) return s
  const base = slimeStats(CASTLE_GROWTH.from)
  return { ...s, hp: Math.round(base.hp * (1 + CASTLE_GROWTH.hp * over)), atk: Math.round(base.atk * (1 + CASTLE_GROWTH.atk * over)) }
}

/** 重生時的等級：基礎等級隨主角成長提高，讓練功一直有意義 */
export const scaledEnemyLevel = (baseLevel: number, heroLevel: number) =>
  Math.min(ENEMY.maxLevel, baseLevel + Math.floor((heroLevel - 1) / 2))
