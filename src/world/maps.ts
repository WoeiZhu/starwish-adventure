// 目前所在的地圖（主線世界 / 星光鎮）。每幀都會讀，所以放在模組變數，不進 Zustand；
// React 需要重畫的部分（場景切換、HUD 地名）另外看 store 的 mapId。
import { CASTLE_SAFE_Z } from '../data/castle'
import type { MapId } from '../data/town'
import { inSafeZone } from '../data/world'

export const mapState = {
  id: 'overworld' as MapId,
  /** 城鎮模型還在下載／解碼：主角不出現、不能移動 */
  loading: false,
  /** 開始載入的時間（ms，量載入時間用） */
  loadStartedAt: 0,
  /** 最近一次城鎮從開始載入到可以移動的時間（ms） */
  lastLoadMs: 0,
}

/** 霧隱古堡（Boss 挑戰）的地圖 id */
export const CASTLE_ID: MapId = 'mistveil-castle'
export const inOverworld = () => mapState.id === 'overworld'
export const inCastle = () => mapState.id === CASTLE_ID
export const inTown = () => !inOverworld() && !inCastle()
/** 目前地圖上的安全區：野外是村子一帶，城堡是城門外的石橋（兩張地圖的座標會重疊，一定要分開判斷） */
export const safeAt = (x: number, z: number) => (inCastle() ? z > CASTLE_SAFE_Z : inSafeZone(x, z))

const listeners = new Set<() => void>()
export function subscribeMap(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
export function setMapLoading(v: boolean) {
  if (mapState.loading === v) return
  mapState.loading = v
  if (v) mapState.loadStartedAt = performance.now()
  else mapState.lastLoadMs = Math.round(performance.now() - mapState.loadStartedAt)
  for (const l of listeners) l()
}
export const isMapLoading = () => mapState.loading
