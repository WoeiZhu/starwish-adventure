// 傳送石與區域探索（設計 7.1）：
//   - 走到傳送石 4 m 內就解鎖（顯示訊息、存檔）；之後從世界地圖傳送（teleportTo），也是在野外倒下時的復活點（nearestRespawn）。
//   - 第一次走進某個區域就記下來（visitRegion），世界地圖只顯示去過的區域。
// 資料在 data/waypoints.ts，已解鎖的傳送石與去過的區域存在 progress（會存檔，game/save.ts）。
import { CAMPFIRES } from '../data/terrain'
import type { P2 } from '../data/geo'
import { REGIONS, REGION_NAME, type RegionId } from '../data/regions'
import { WAYPOINTS, WAYPOINT_ARRIVE_DZ, WAYPOINT_CHECK_S, WAYPOINT_UNLOCK_R, waypointById, type WaypointDef } from '../data/waypoints'
import { regionAt } from '../data/regionShapes'
import { SPAWN } from '../data/world'
import { mapState } from '../world/maps'
import { isPriming, primeStream } from '../world/stream'
import { combat, hero, placeParty } from './combat/state'
import { getCutsceneState } from './cutscene'
import { regionOpen } from './frontier'
import { progress, storyReached } from './progress'
import { runtime } from './runtime'
import { useGame } from './store'
import { chased, clearMotion } from './travel'

export const waypointName = (w: WaypointDef) => `${REGION_NAME[w.region]}傳送石`
/** 抵達傳送石時站的位置：石頭南側（傳送與復活共用） */
const arrivalAt = (w: WaypointDef): P2 => ({ x: w.x, z: w.z + WAYPOINT_ARRIVE_DZ })

// ── 解鎖 ──

/** 檢查主角有沒有走到還沒解鎖的傳送石 4 m 內：有就解鎖、顯示訊息、存檔。只在野外、可以動的時候算（城鎮、古堡、載入中、倒下都不算） */
export function checkWaypoints() {
  const g = useGame.getState()
  const h = hero()
  if (g.phase !== 'playing' || mapState.id !== 'overworld' || mapState.loading || isPriming() || !h || !h.alive) return
  const { x, z } = runtime.player
  let found = false
  for (const w of WAYPOINTS) {
    if (progress.waypoints.includes(w.id) || Math.hypot(x - w.x, z - w.z) > WAYPOINT_UNLOCK_R) continue
    progress.waypoints.push(w.id)
    // 同一格提示：剛發現這一區、HUD 還沒顯示時，這句會被 HUD 的合併句取代（discoveryText 看得到這座已解鎖）
    g.showToast(unlockText(w))
    found = true
  }
  if (found) g.saveGame()
}

let acc = 0
/** 場景每幀呼叫：每 WAYPOINT_CHECK_S（0.25 秒）檢查一次 */
export function updateWaypoints(dt: number) {
  acc += dt
  if (acc < WAYPOINT_CHECK_S) return
  acc = 0
  checkWaypoints()
}

// ── 傳送 ──

/**
 * 傳送到已解鎖的傳送石（同一張地圖內的瞬移）。回傳：
 *   'ok'     傳送了：清掉全隊的移動與戰鬥狀態（路徑、目標、追擊、撤退）、隊伍放到石頭南側 2 m（面向石頭）、重新預載附近區塊、存檔
 *   'locked' 這座還沒解鎖（或根本沒有這個 id）
 *   'chased' 被首領、精英或事件怪追著（沿用 travel.ts 的 chased()），會顯示提示
 *   'busy'   對話中、過場中、不在野外（城鎮、古堡）、載入中或預載中、主角倒下
 * 選單開著（暫停中）可以傳：世界地圖就是在選單裡點的。
 */
export function teleportTo(id: string): 'ok' | 'locked' | 'chased' | 'busy' {
  const g = useGame.getState()
  const h = hero()
  if (g.phase !== 'playing' || g.dialog || getCutsceneState() !== 'idle' || mapState.id !== 'overworld' || mapState.loading || isPriming() || !h || !h.alive) return 'busy'
  const w = waypointById(id)
  if (!w || !progress.waypoints.includes(w.id)) return 'locked'
  if (chased()) {
    g.showToast('強敵還在追你，現在不能傳送')
    return 'chased'
  }
  const at = arrivalAt(w)
  const facing = Math.PI
  clearMotion()
  // 全隊的戰鬥與移動狀態一併清掉：隊友還握著舊路徑與目標的話，落地後會朝遠處的舊目標跑，抖動約 0.8 秒
  runtime.chase = false
  combat.retreat = false
  combat.still = 0
  for (const u of combat.units) {
    if (u.team !== 'party') continue
    u.targetId = null
    u.ai.path = null
  }
  runtime.player.x = at.x
  runtime.player.z = at.z
  runtime.player.facing = facing
  runtime.player.speed = 0
  placeParty(at, facing)
  primeStream(at.x, at.z)
  g.saveGame()
  return 'ok'
}

// ── 復活點 ──

export interface Respawn extends P2 {
  /** 醒來時的訊息用 */
  name: string
}

/**
 * 倒下時在哪裡醒來：已解鎖的營火（劇情到了才算）、已解鎖的傳送石、出生點，取離倒下位置最近的。
 * 關卡還沒開的區域（新四區）裡的營火與傳送石不算，不會把等級不夠的玩家送進去。
 * 回傳的是醒來的位置（營火南側 1.6 m、傳送石南側 2 m，出生點就是出生點）。距離一樣近時，出生點優先、再來營火。
 */
export function nearestRespawn(x: number, z: number): Respawn {
  let best: Respawn = { x: SPAWN.x, z: SPAWN.z, name: '星光村' }
  let bestD = Math.hypot(x - SPAWN.x, z - SPAWN.z)
  for (const c of CAMPFIRES) {
    // 關卡還沒開的區域裡的營火不算：醒在那裡會被困在高等區域（手改存檔放進去的傳送石同理）
    if (!storyReached(c.from) || !regionOpen(regionAt(c.x, c.z))) continue
    const d = Math.hypot(x - c.x, z - c.z)
    if (d < bestD) {
      bestD = d
      best = { x: c.x, z: c.z + 1.6, name: c.name }
    }
  }
  for (const w of WAYPOINTS) {
    if (!progress.waypoints.includes(w.id) || !regionOpen(w.region)) continue
    const d = Math.hypot(x - w.x, z - w.z)
    if (d < bestD) {
      bestD = d
      best = { ...arrivalAt(w), name: waypointName(w) }
    }
  }
  return best
}

// ── 去過的區域 ──

/** 提示訊息停留的時間（ms）：Overlays.tsx 的 Toast 顯示這麼久就收掉 */
const TOAST_MS = 2400
/** 「首次抵達」提示的旗標只在剛發現後這麼久內有效（HUD 在區域換掉的那一幀就會取走；過期的旗標不會留到之後誤報） */
const FOUND_WINDOW_MS = 3000

/** 剛發現的新區域：發現的時間、HUD 顯示「首次抵達」的時間（還沒顯示是 null）；不存檔 */
const found = new Map<RegionId, { at: number; shownAt: number | null }>()

/** 記下主角到過這個區域；第一次到回傳 true（並存檔） */
export function visitRegion(r: RegionId): boolean {
  if (progress.regions.includes(r)) return false
  progress.regions.push(r)
  found.set(r, { at: performance.now(), shownAt: null })
  useGame.getState().saveGame()
  return true
}

/** HUD 用：這個區域是不是剛發現、還沒顯示過「首次抵達」；回傳 true 就代表由呼叫端顯示（取走後就不再是） */
export function takeDiscovered(r: RegionId) {
  const f = found.get(r)
  const now = performance.now()
  if (!f || f.shownAt !== null || now - f.at > FOUND_WINDOW_MS) return false
  f.shownAt = now
  return true
}

/**
 * 「首次抵達」的提示文字。如果這一區的傳送石也已經解鎖，就寫在同一句：
 * 提示只有一格，後面的會蓋掉前面的，入口附近的傳送石常在進區域一秒內就解鎖，分開顯示會看不到區域名稱。
 */
export function discoveryText(r: RegionId) {
  const lv = REGIONS[r].levels
  const stone = progress.waypoints.includes(`wp_${r}`)
  return `首次抵達　${REGION_NAME[r]}${lv ? `（LV.${lv[0]}～${lv[1]}）` : ''}${stone ? '　已解鎖傳送石' : ''}`
}

/** 傳送石剛解鎖時要顯示的提示：同一區的「首次抵達」還在畫面上（或正要顯示）就合併成一句，不然單獨顯示 */
function unlockText(w: WaypointDef) {
  const f = found.get(w.region)
  if (f && f.shownAt !== null && performance.now() - f.shownAt < TOAST_MS) return discoveryText(w.region)
  return `解鎖傳送石：${REGION_NAME[w.region]}`
}
