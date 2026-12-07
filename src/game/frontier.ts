// 新區域的關卡（設計 5.6）：四條緩衝帶入口各一道。第二章完成、而且主角等級達到該關卡的 minLevel 才開放；
// 沒開的關卡擋在窄口上（data/world.ts 的 DYNAMIC），旁邊的告示牌寫推薦等級（story.ts 的 interactables）。
// 升級、劇情推進、讀檔都會呼叫 refreshFrontier；場景每幀也呼叫一次（沒有變化時什麼都不做）當保險。
// 讀檔：heroLevel 要看重建後的隊伍，所以 store.ts 的 continueGame 在隊伍建好之後會再刷新一次，不必等第一幀。
import type { RegionId } from '../data/regions'
import { FRONTIER_GATES, type FrontierGateDef } from '../data/terrain'
import { DYNAMIC, refreshGates } from '../data/world'
import { hero } from './combat/state'
import { progress, storyReached } from './progress'

/** 主角目前的等級：以成長資料為準（戰鬥單位的等級要等 applyStats 才會更新） */
export function heroLevel() {
  const h = hero()
  if (!h) return 1
  const m = h.classId ? progress.members[h.classId] : undefined
  return m ? m.level : h.level
}

/** 關卡是否開放：第二章完成，而且主角等級 ≥ 關卡的 minLevel */
export function frontierOpen(gateId: string) {
  const g = FRONTIER_GATES.find((x) => x.id === gateId)
  if (!g) return false
  return storyReached('c2_done') && heroLevel() >= g.minLevel
}

/**
 * 這個區域現在走得進去嗎：沒有關卡的區域一律可以；新四區要看自己那道關卡開了沒（沒有區域 = 不擋）。
 * 復活點、傳送石、任務指引這類「不能把玩家送進關著的區域」的判斷都用這個，不要自己寫死區域名單，關卡開了就自動算進去。
 */
export function regionOpen(id: RegionId | null) {
  const g = id && FRONTIER_GATES.find((x) => x.region === id)
  return !g || frontierOpen(g.id)
}

export const openGateIds = () => FRONTIER_GATES.filter((g) => frontierOpen(g.id)).map((g) => g.id)
export const closedGates = (): FrontierGateDef[] => FRONTIER_GATES.filter((g) => !frontierOpen(g.id))

/** 告示牌的內容 */
export const gateNoticeText = (g: FrontierGateDef) => `推薦 LV.${g.minLevel}，完成第二章後開放`

// 場景每幀都會呼叫 refreshFrontier，所以「有沒有變化」只用數字與逐項比對判斷，不建陣列也不組字串。
let lastMask = -1
let lastVersion = -1
const lastUnlocks: string[] = []
/** 哪幾道關卡開著（第 i 道 = 第 i 位元） */
function openMask() {
  const reached = storyReached('c2_done')
  const lv = heroLevel()
  let mask = 0
  for (let i = 0; i < FRONTIER_GATES.length; i++) if (reached && lv >= FRONTIER_GATES[i].minLevel) mask |= 1 << i
  return mask
}
function sameUnlocks() {
  const u = progress.unlocks
  if (u.length !== lastUnlocks.length) return false
  for (let i = 0; i < u.length; i++) if (u[i] !== lastUnlocks[i]) return false
  return true
}
/** 依劇情與等級更新關卡的碰撞（吊橋一起算）；和上次套用的結果一樣就不動，尋路網格才不會白白重建 */
export function refreshFrontier() {
  const mask = openMask()
  if (mask === lastMask && sameUnlocks() && DYNAMIC.version === lastVersion) return
  refreshGates(progress.unlocks, openGateIds())
  lastMask = mask
  lastUnlocks.length = 0
  for (const id of progress.unlocks) lastUnlocks.push(id)
  lastVersion = DYNAMIC.version
}
