// 平面幾何小工具：點、外框、多邊形判斷與距離。只放純函式，不依賴其他資料檔。

export interface P2 {
  x: number
  z: number
}

export interface Box {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

/** 點是否在多邊形內（射線法；邊上的點依「半開區間」歸給其中一側，相鄰多邊形不會重複也不會漏掉） */
export function pointInPolygon(x: number, z: number, poly: readonly P2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside
  }
  return inside
}

/** 點到線段的距離 */
export function distToSegment(x: number, z: number, a: P2, b: P2): number {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const len2 = dx * dx + dz * dz
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2)) : 0
  return Math.hypot(x - (a.x + t * dx), z - (a.z + t * dz))
}

/** 點到多邊形各邊的最短距離（不分在內或在外，永遠 ≥ 0） */
export function distToPolygon(x: number, z: number, poly: readonly P2[]): number {
  let best = Infinity
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const d = distToSegment(x, z, poly[j], poly[i])
    if (d < best) best = d
  }
  return best
}

/** 多邊形的外框 */
export function polyBox(poly: readonly P2[]): Box {
  const box: Box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }
  for (const p of poly) {
    if (p.x < box.minX) box.minX = p.x
    if (p.x > box.maxX) box.maxX = p.x
    if (p.z < box.minZ) box.minZ = p.z
    if (p.z > box.maxZ) box.maxZ = p.z
  }
  return box
}
