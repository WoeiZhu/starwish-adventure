// 傳送石（設計 7.1）：每個非緩衝區域一座，共 10 座。走到 4 m 內解鎖，之後可以從世界地圖傳送，也是在野外倒下時的復活點。
// 這個檔案只放資料，只用型別引用 regionShapes，所以 world.ts（保留區）與 game/waypoints.ts（解鎖、傳送）都能引用而不會循環。
// 座標都是拉伸後的世界座標，落在所屬區域裡可以站的地方：離營地與區域首領至少 16 m（出了怪物的視野）、
// 不壓在空地、地標、河、碰撞體上、離區域邊界至少 5 m、從出生點用尋路走得到（world-qa 的 waypoints 區段逐項檢查）。
// 新四區的石頭放在入口附近、營火旁邊（要先走過去才解鎖；關卡還沒開時走不到）。
import type { RegionId } from './regionShapes'

export interface WaypointDef {
  /** `wp_<區域 id>` */
  id: string
  region: RegionId
  x: number
  z: number
}

/** 走到石頭多近就解鎖（公尺） */
export const WAYPOINT_UNLOCK_R = 4
/** 解鎖檢查的間隔（秒） */
export const WAYPOINT_CHECK_S = 0.25
/** 傳送過去時，隊伍落在石頭南側這麼遠（公尺），面向石頭 */
export const WAYPOINT_ARRIVE_DZ = 2

const wp = (region: RegionId, x: number, z: number): WaypointDef => ({ id: `wp_${region}`, region, x, z })

export const WAYPOINTS: WaypointDef[] = [
  // 星光村：廣場西側（廣場中心 (0, −9)、半徑 6）
  wp('village', -3, -9),
  // 翠綠草原：出生點東側
  wp('meadow', 29, 16),
  // 迷霧森林：營火南邊
  wp('forest', -28, 34),
  // 古代石環：村子東側的入口
  wp('ruins', 19, -21),
  // 北境林道：林道東段
  wp('northwoods', 19, -36),
  // 月光山谷：南端入口，月光石碑西邊
  wp('valley', -11, -64),
  // 星見高原：北方山道上來的入口
  wp('highland', 12, -163),
  // 古堡荒原：西端入口，營火旁
  wp('wasteland', 102, -2),
  // 星砂海岸：北端入口
  wp('coast', 137, 66),
  // 世界巨樹：東端入口
  wp('worldtree', -104, 14),
]

export const waypointById = (id: string) => WAYPOINTS.find((w) => w.id === id)
