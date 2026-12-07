// 成長資料（會存檔）：每位隊員的等級、經驗、技能樹、裝備，以及共用的背包、金幣、藥水。
// 這個模組只管資料與計算，不碰戰鬥狀態與畫面。
import { CLASSES, CLASS_ORDER, MAX_LEVEL, type ClassId } from '../data/classes'
import { gearFx, type GearFx } from '../data/castleGear'
import { SLOTS, itemScore, type Item, type Slot } from '../data/items'
import { TREES, type TreeNode } from '../data/skilltree'
import type { RegionId } from '../data/regionShapes'
import { refreshFrontier } from './frontier'

export interface MemberProgress {
  level: number
  exp: number
  /** 節點 id → 已投入點數 */
  nodes: Record<string, number>
  /** 部位 → 背包中物品的 uid */
  equip: Partial<Record<Slot, string>>
}

export interface SkillMods {
  /** 四個技能的威力倍率 */
  power: number[]
  /** 四個技能的冷卻減少秒數 */
  cooldown: number[]
  /** 四個技能的範圍增加量 */
  radius: number[]
  buffAmount: number
  buffDuration: number
  heal: number
  vuln: number
}

export interface DerivedStats {
  maxHp: number
  maxMp: number
  atk: number
  def: number
  crit: number
  interval: number
  mods: SkillMods
  /** 專屬裝備與套裝的效果 */
  gear: GearFx
}

/** 霧隱古堡的挑戰進度（game/castle.ts） */
export interface CastleProgress {
  /** 這次挑戰已經打倒的 Boss */
  beaten: string[]
  /** Boss 編號 → 最後一次領專屬裝備的日期（裝置時間，YYYY-MM-DD） */
  claimed: Record<string, string>
  /** 背包滿了還沒放進去的專屬裝備 */
  pending: Item[]
}
export const newCastle = (): CastleProgress => ({ beaten: [], claimed: {}, pending: [] })

/**
 * 劇情進度（依序推進）：
 *   第一章 talk → hunt → recruit → boss → done
 *   第二章 done（向村長報告）→ c2_scout（調查月光石碑）→ c2_hunt（淨化山谷）→ c2_crystal（星晶林）→ c2_boss（月泉）→ c2_done
 */
export const STORY_STEPS = ['talk', 'hunt', 'recruit', 'boss', 'done', 'c2_scout', 'c2_hunt', 'c2_crystal', 'c2_boss', 'c2_done'] as const
export type StoryStep = (typeof STORY_STEPS)[number]
export interface StoryState {
  step: StoryStep
  /** 教學任務已擊敗的史萊姆數 */
  huntKills: number
  /** 已開啟的寶箱 id */
  chests: string[]
  /** 第二章淨化山谷：已擊敗的幼狼與蘑菇數 */
  c2Wolf: number
  c2Shroom: number
}
export const HUNT_GOAL = 3
/** 第二章淨化山谷：幼狼與蘑菇各要打倒幾隻 */
export const C2_HUNT_GOAL = 4
const newStory = (): StoryState => ({ step: 'talk', huntKills: 0, chests: [], c2Wolf: 0, c2Shroom: 0 })
/** 劇情是否已經推進到（或超過）某一步 */
export const storyReached = (step: StoryStep) => STORY_STEPS.indexOf(progress.story.step) >= STORY_STEPS.indexOf(step)
/** 推進劇情（新區域的關卡跟著劇情開放，所以一起更新） */
export function setStoryStep(step: StoryStep) {
  progress.story.step = step
  refreshFrontier()
}

export const BAG_LIMIT = 40
export const POTION_HEAL = 0.45

const newMember = (): MemberProgress => ({ level: 1, exp: 0, nodes: {}, equip: {} })

export const progress = {
  members: Object.fromEntries(CLASS_ORDER.map((c) => [c, newMember()])) as Record<ClassId, MemberProgress>,
  inventory: [] as Item[],
  gold: 0,
  potions: 3,
  kills: 0,
  /** 已招募的隊友職業（依加入順序）；主角不在其中 */
  recruited: [] as ClassId[],
  /** 事件 Boss 受傷後的血量比例（tag → 0～1）：重新載入後再挑戰，血量接續；擊敗後清除 */
  bossHp: {} as Record<string, number>,
  /** 名單上休息中（不出戰、不拿經驗）的隊友；其餘的 recruited 出戰 */
  bench: [] as ClassId[],
  story: newStory(),
  /** 已解鎖的地圖捷徑（例如放下的吊橋 id）；寶箱另外記在 story.chests */
  unlocks: [] as string[],
  castle: newCastle(),
  /** 已解鎖的傳送石 id（data/waypoints.ts；game/waypoints.ts 的 checkWaypoints 寫入） */
  waypoints: [] as string[],
  /** 去過的區域（世界地圖只顯示去過的；game/waypoints.ts 的 visitRegion 寫入）。星光村一開始就算去過 */
  regions: ['village'] as RegionId[],
}

/** 解鎖捷徑：記錄下來並更新碰撞（尋路網格會自動重建） */
export function unlock(id: string) {
  if (progress.unlocks.includes(id)) return false
  progress.unlocks.push(id)
  refreshFrontier()
  return true
}

export function resetProgress() {
  for (const c of CLASS_ORDER) progress.members[c] = newMember()
  progress.inventory = []
  progress.gold = 0
  progress.potions = 3
  progress.kills = 0
  progress.recruited = []
  progress.bossHp = {}
  progress.bench = []
  progress.story = newStory()
  progress.unlocks = []
  progress.castle = newCastle()
  progress.waypoints = []
  progress.regions = ['village']
  refreshFrontier()
}

/**
 * 升級所需經驗。14 級以下維持原公式 round(30·L^1.45 + 20)（現有六區的練等速度不變）。
 * 15 級起（新四區）再乘一個倍率 PACE.mul × (PACE.from / L)^PACE.falloff：15 級 ×10、50 級約 ×3.6。
 * 怪物的經驗（16 + 12·L）不動，所以每個等級的怪給的經驗隨等級單調上升，沒有哪個等級的怪比低一級的怪更少。
 * 為什麼要乘：照原公式，新區域每級只要打 8～15 隻同級怪，一個區域約半小時就練完；乘上去之後每級約 51～79 隻（15 級 79、50 級 51），
 * 四區各約 1.5～2 小時（設計 6.3；tools/qa/pace-qa.mjs 用實戰擊殺時間驗證）。倍率隨等級遞減，是因為高原、荒原各 7 級，
 * 海岸、巨樹各 9 級，後面的區域每級要少一點才會花差不多時間。
 */
export const PACE = { from: 15, mul: 10, falloff: 0.85 }
export const expToNext = (level: number) => {
  const base = 30 * Math.pow(level, 1.45) + 20
  return Math.round(level < PACE.from ? base : base * PACE.mul * Math.pow(PACE.from / level, PACE.falloff))
}
export const itemByUid = (uid: string | undefined) => (uid ? progress.inventory.find((i) => i.uid === uid) : undefined)
export const equippedItem = (classId: ClassId, slot: Slot) => itemByUid(progress.members[classId].equip[slot])
/** 物品目前被誰裝備（沒有則回傳 undefined） */
export const equippedBy = (uid: string) => CLASS_ORDER.find((c) => SLOTS.some((s) => progress.members[c].equip[s] === uid))

/** 技能樹的配點：節點 id → 投入的點數。選單裡先在「草稿」上加減，按套用才寫進存檔 */
export type Ranks = Record<string, number>

const sumRanks = (ranks: Ranks) => Object.values(ranks).reduce((a, b) => a + b, 0)
export const spentPoints = (classId: ClassId) => sumRanks(progress.members[classId].nodes)
/** 每升一級得 1 點 */
export const pointsLeft = (classId: ClassId, ranks: Ranks = progress.members[classId].nodes) =>
  progress.members[classId].level - 1 - sumRanks(ranks)

/** 節點能否再加點；不行時回傳原因。ranks 預設是已套用的配點，選單的草稿可以傳進來 */
export function nodeBlock(classId: ClassId, node: TreeNode, ranks: Ranks = progress.members[classId].nodes): string | null {
  const m = progress.members[classId]
  const rank = ranks[node.id] ?? 0
  if (rank >= node.maxRank) return '已達上限'
  if (m.level < node.reqLevel) return `需要 LV.${node.reqLevel}`
  if (node.row > 0) {
    const prev = TREES[classId].find((n) => n.branch === node.branch && n.row === node.row - 1)!
    if (!(ranks[prev.id] ?? 0)) return `需先學習「${prev.name}」`
  }
  if (pointsLeft(classId, ranks) <= 0) return '沒有技能點'
  return null
}

/** 節點能否收回 1 點；不行時回傳原因。分支裡下一個節點還有點數時，這個節點不能收回到 0（會斷掉解鎖條件） */
export function rankDownBlock(classId: ClassId, node: TreeNode, ranks: Ranks): string | null {
  const rank = ranks[node.id] ?? 0
  if (rank <= 0) return '還沒投點'
  if (rank === 1) {
    const next = TREES[classId].find((n) => n.branch === node.branch && n.row === node.row + 1)
    if (next && (ranks[next.id] ?? 0) > 0) return `要先收回「${next.name}」`
  }
  return null
}

export function addRank(classId: ClassId, node: TreeNode) {
  if (nodeBlock(classId, node)) return false
  const m = progress.members[classId]
  m.nodes[node.id] = (m.nodes[node.id] ?? 0) + 1
  return true
}

/** 草稿加 1 點 */
export function rankUp(classId: ClassId, node: TreeNode, ranks: Ranks): Ranks | null {
  if (nodeBlock(classId, node, ranks)) return null
  return { ...ranks, [node.id]: (ranks[node.id] ?? 0) + 1 }
}

/** 草稿收回 1 點（收到 0 就移除這個節點，存檔裡不留 0） */
export function rankDown(classId: ClassId, node: TreeNode, ranks: Ranks): Ranks | null {
  if (rankDownBlock(classId, node, ranks)) return null
  const next = { ...ranks, [node.id]: (ranks[node.id] ?? 0) - 1 }
  if (!next[node.id]) delete next[node.id]
  return next
}

/** 草稿跟已套用的配點有沒有不同 */
export function ranksDiffer(a: Ranks, b: Ranks) {
  const ids = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const id of ids) if ((a[id] ?? 0) !== (b[id] ?? 0)) return true
  return false
}

/** 套用草稿：逐一檢查上限、等級、解鎖條件與總點數，全部合法才寫進去；回傳 false 表示什麼都沒改 */
export function applyRanks(classId: ClassId, ranks: Ranks): boolean {
  const m = progress.members[classId]
  const nodes = TREES[classId]
  let total = 0
  const clean: Ranks = {}
  for (const [id, r] of Object.entries(ranks)) {
    if (!r) continue
    const node = nodes.find((n) => n.id === id)
    if (!node || !Number.isInteger(r) || r < 0 || r > node.maxRank || m.level < node.reqLevel) return false
    if (node.row > 0) {
      const prev = nodes.find((n) => n.branch === node.branch && n.row === node.row - 1)!
      if (!(ranks[prev.id] ?? 0)) return false
    }
    total += r
    clean[id] = r
  }
  if (total > m.level - 1) return false
  m.nodes = clean
  return true
}

/** 技能重置：退還所有點數 */
export function resetTree(classId: ClassId) {
  progress.members[classId].nodes = {}
}

export function canEquip(classId: ClassId, item: Item) {
  return item.slot !== 'weapon' || item.classId === classId
}

export function equip(classId: ClassId, item: Item) {
  if (!canEquip(classId, item)) return false
  // 同一件裝備只能給一個人穿：先從原本的人身上卸下
  const owner = equippedBy(item.uid)
  if (owner) delete progress.members[owner].equip[item.slot]
  progress.members[classId].equip[item.slot] = item.uid
  return true
}

export function unequip(classId: ClassId, slot: Slot) {
  delete progress.members[classId].equip[slot]
}

/** 這次遊玩新拿到、還沒在背包裡看過的裝備（不存檔；背包格子上顯示 NEW） */
export const freshItems = new Set<string>()

/** 加入背包；背包滿了回傳 false */
export function addItem(item: Item) {
  if (progress.inventory.length >= BAG_LIMIT) return false
  progress.inventory.push(item)
  freshItems.add(item.uid)
  return true
}

/** 丟棄未裝備的物品，換成少量金幣 */
export function sellItem(uid: string) {
  const i = progress.inventory.findIndex((it) => it.uid === uid)
  if (i < 0 || equippedBy(uid)) return 0
  const [item] = progress.inventory.splice(i, 1)
  const gold = sellPrice(item)
  progress.gold += gold
  freshItems.delete(uid)
  return gold
}
export const sellPrice = (item: Item) => Math.max(1, Math.round(itemScore(item) * 0.4))

/** 一次賣掉多件（裝備中的不賣），回傳賣出件數與金幣 */
export function sellMany(uids: string[]) {
  let count = 0
  let gold = 0
  for (const uid of uids) {
    const g = sellItem(uid)
    if (g > 0) {
      count++
      gold += g
    }
  }
  return { count, gold }
}

/** 背包裡「換上會變強」的裝備件數（名單上任何一位用得到；選單的紅點） */
export function upgradeCount(roster: ClassId[]) {
  return progress.inventory.filter((it) => !equippedBy(it.uid) && sellAdvice(it, roster).keep).length
}

/** 低等級：比名單上最高等級的隊員低 4 級以上 */
export const LOW_LEVEL_GAP = 4

export interface SellAdvice {
  /** 名單上有人換上它會變強（而且是那個人同部位最好的備品）：建議留著 */
  keep: boolean
  /** 沒用：每個能用的人都有更好的，或是比身上的差 */
  junk: boolean
  /** 等級比隊伍低很多 */
  low: boolean
  /** 名單上沒有人能用（例如還沒入隊職業的武器）：不建議賣 */
  nobody: boolean
}

/**
 * 賣東西畫面的標記。只看名單（出戰＋休息）：
 * 每個能用的隊員，同部位背包裡最好的備品若比身上的強才算「留著」，其餘備品都是沒用的。
 */
export function sellAdvice(item: Item, roster: ClassId[]): SellAdvice {
  const users = roster.filter((c) => canEquip(c, item))
  const top = Math.max(1, ...roster.map((c) => progress.members[c].level))
  const low = item.level <= top - LOW_LEVEL_GAP
  if (users.length === 0) return { keep: false, junk: false, low, nobody: true }
  const keep = users.some((c) => {
    const cur = equippedItem(c, item.slot)
    let best: Item | undefined
    for (const it of progress.inventory) {
      if (it.slot !== item.slot || !canEquip(c, it) || equippedBy(it.uid)) continue
      if (!best || itemScore(it) > itemScore(best)) best = it
    }
    return best?.uid === item.uid && (!cur || itemScore(item) > itemScore(cur))
  })
  return { keep, junk: !keep, low, nobody: false }
}

/** 某職業某部位可用的最好裝備（不搶其他人身上的；skip 裡的職業視為空出來） */
function bestPick(classId: ClassId, slot: Slot, taken: Set<string>) {
  let best: Item | undefined
  for (const it of progress.inventory) {
    if (it.slot !== slot || !canEquip(classId, it) || taken.has(it.uid)) continue
    if (!best || itemScore(it) > itemScore(best)) best = it
  }
  return best
}

/**
 * 一鍵最佳裝備：只動這個角色，別人身上的裝備不拿。回傳換了幾件。
 */
export function equipBest(classId: ClassId) {
  const mine = new Set(SLOTS.map((s) => progress.members[classId].equip[s]).filter(Boolean) as string[])
  const taken = new Set<string>()
  for (const c of CLASS_ORDER)
    if (c !== classId) for (const s of SLOTS) if (progress.members[c].equip[s]) taken.add(progress.members[c].equip[s]!)
  let changed = 0
  for (const slot of SLOTS) {
    const best = bestPick(classId, slot, taken)
    const cur = equippedItem(classId, slot)
    if (best && (!cur || itemScore(best) > itemScore(cur))) {
      progress.members[classId].equip[slot] = best.uid
      if (!mine.has(best.uid)) changed++
    }
  }
  return changed
}

/**
 * 全隊最佳裝備：先把隊伍成員身上的裝備都收回，再依隊伍順序（主角優先）分配。
 * 武器各職業專用；防具與飾品全隊共用，照順序挑剩下最好的。回傳有變動的件數。
 */
export function equipBestParty(classes: ClassId[]) {
  const before = new Map(classes.map((c) => [c, { ...progress.members[c].equip }]))
  const taken = new Set<string>()
  for (const c of CLASS_ORDER)
    if (!classes.includes(c)) for (const s of SLOTS) if (progress.members[c].equip[s]) taken.add(progress.members[c].equip[s]!)
  for (const c of classes) progress.members[c].equip = {}
  for (const slot of SLOTS) {
    for (const c of classes) {
      const best = bestPick(c, slot, taken)
      if (!best) continue
      progress.members[c].equip[slot] = best.uid
      taken.add(best.uid)
    }
  }
  let changed = 0
  for (const c of classes) for (const s of SLOTS) if (before.get(c)![s] !== progress.members[c].equip[s]) changed++
  return changed
}

/** 換上某件裝備後的能力值（不會真的換） */
export function statsIfEquipped(classId: ClassId, item: Item) {
  const equipMap = progress.members[classId].equip
  const saved = { ...equipMap }
  equipMap[item.slot] = item.uid
  const after = computeStats(classId)
  progress.members[classId].equip = saved
  return after
}

/** 給經驗值；回傳升了幾級 */
export function addExp(classId: ClassId, amount: number) {
  const m = progress.members[classId]
  if (m.level >= MAX_LEVEL) return 0
  m.exp += amount
  let ups = 0
  while (m.level < MAX_LEVEL && m.exp >= expToNext(m.level)) {
    m.exp -= expToNext(m.level)
    m.level++
    ups++
  }
  if (m.level >= MAX_LEVEL) m.exp = 0
  // 升級可能讓新區域的關卡開放
  if (ups > 0) refreshFrontier()
  return ups
}

/** 由等級、技能樹、裝備算出實際戰鬥能力 */
export function computeStats(classId: ClassId): DerivedStats {
  const c = CLASSES[classId]
  const m = progress.members[classId]
  const k = m.level - 1
  const pct = { atk: 0, def: 0, hp: 0, mp: 0 }
  let crit = c.attack.crit
  let atkSpeed = 0
  const mods: SkillMods = {
    power: [1, 1, 1, 1],
    cooldown: [0, 0, 0, 0],
    radius: [0, 0, 0, 0],
    buffAmount: 0,
    buffDuration: 0,
    heal: 0,
    vuln: 0,
  }

  for (const node of TREES[classId]) {
    const rank = m.nodes[node.id] ?? 0
    if (!rank) continue
    const e = node.effect
    const v = e.perRank * rank
    switch (e.type) {
      case 'skillPower':
        mods.power[e.skill] += v
        break
      case 'skillCooldown':
        mods.cooldown[e.skill] += v
        break
      case 'zoneRadius':
        mods.radius[e.skill] += v
        break
      case 'buffAmount':
        mods.buffAmount += v
        break
      case 'buffDuration':
        mods.buffDuration += v
        break
      case 'vuln':
        mods.vuln += v
        break
      case 'stat':
        if (e.stat === 'crit') crit += v
        else if (e.stat === 'atkSpeed') atkSpeed += v
        else if (e.stat === 'heal') mods.heal += v
        else pct[e.stat] += v
    }
  }

  const flat = { atk: 0, def: 0, hp: 0, mp: 0 }
  for (const slot of SLOTS) {
    const s = equippedItem(classId, slot)?.stats
    if (!s) continue
    flat.atk += s.atk ?? 0
    flat.def += s.def ?? 0
    flat.hp += s.hp ?? 0
    flat.mp += s.mp ?? 0
    crit += s.crit ?? 0
  }

  // 專屬裝備與套裝：比例加成乘在含裝備的總值上
  const gear = gearFx(SLOTS.map((s) => equippedItem(classId, s)))
  crit += gear.crit
  if (gear.skill) mods.power = mods.power.map((p) => p + gear.skill)
  return {
    gear,
    maxHp: Math.round((c.base.hp * (1 + 0.08 * k) * (1 + pct.hp) + flat.hp) * (1 + gear.hpPct)),
    maxMp: Math.round(c.base.mp * (1 + 0.03 * k) * (1 + pct.mp) + flat.mp),
    atk: Math.round((c.base.atk * (1 + 0.07 * k) * (1 + pct.atk) + flat.atk) * (1 + gear.atkPct) * 10) / 10,
    def: Math.round((c.base.def * (1 + 0.06 * k) * (1 + pct.def) + flat.def) * 10) / 10,
    crit: Math.min(0.75, crit),
    interval: c.attack.interval / (1 + atkSpeed),
    mods,
  }
}
