// 世界佈局的基本座標：星光村外框、拉伸函式、河的控制點。
// 只放資料、只依賴 geo，讓 regionShapes 與 terrain 都能引用而不會循環。
import type { Box, P2 } from './geo'

/** 星光村外框（x −17～17、z −27.6～−2）：世界拉伸時這個框不動 */
export const VILLAGE_BOX: Box = { minX: -17, maxX: 17, minZ: -27.6, maxZ: -2 }

/** 村外距離的拉伸倍率（設計 5.4） */
export const STRETCH_K = 2

/**
 * 把舊座標換成拉伸後的座標：以「離星光村外框最近的點 q」為基準，往外的距離乘 STRETCH_K。
 * 村內不動；函式連續，所以道路、河、山脊拉伸後仍然接得起來。半徑、長度、寬度不乘（物件大小不變，只有間距變大）。
 */
export function stretch(p: P2): P2 {
  const B = VILLAGE_BOX
  const qx = Math.max(B.minX, Math.min(B.maxX, p.x))
  const qz = Math.max(B.minZ, Math.min(B.maxZ, p.z))
  return { x: qx + STRETCH_K * (p.x - qx), z: qz + STRETCH_K * (p.z - qz) }
}
/**
 * stretch 的反函式：拉伸後的座標換回舊座標（q + (p − q) / K）。
 * 因為 clamp(stretch(p)) = clamp(p)，q 在兩個方向上一樣，所以反函式有定義。
 * 用在「跨一段距離的區域」（例如安全區）：用舊座標的半徑判斷，再對到拉伸後的位置。
 */
export function unstretch(p: P2): P2 {
  const B = VILLAGE_BOX
  const qx = Math.max(B.minX, Math.min(B.maxX, p.x))
  const qz = Math.max(B.minZ, Math.min(B.maxZ, p.z))
  return { x: qx + (p.x - qx) / STRETCH_K, z: qz + (p.z - qz) / STRETCH_K }
}
/** stretch 的簡寫：在資料定義處把舊座標寫成 S(x, z) */
export const S = (x: number, z: number): P2 => stretch({ x, z })

/** 河的控制點（由西往東，已拉伸；terrain 與 regionShapes 都用它建 Catmull-Rom 曲線） */
export const RIVER_PTS: P2[] = [
  S(-62, -37.4),
  S(-48, -37.6),
  S(-34, -39.6),
  S(-22, -38.4),
  S(-10, -36.9),
  S(2, -38.4),
  S(14, -37.2),
  S(26, -39.2),
  S(38, -38.6),
  S(50, -37.6),
  S(62, -38),
]
