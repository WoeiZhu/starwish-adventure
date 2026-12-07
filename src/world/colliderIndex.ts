// 碰撞體空間索引：把固定碰撞體放進 4 公尺的格子，查詢時只看附近幾格。
// 樹、石頭、星晶、蘑菇的碰撞體不是啟動時一次建好：第一次有人查到某個 16 m 區塊附近時，
// 才把 chunkColliders 補進格子（用一個 Set 記住建過的區塊），所以不管是畫面、移動還是尋路碰到哪裡都查得到。
// 會隨進度改變的碰撞（吊橋）數量很少，另外整份檢查。
import { COLLIDERS, DYNAMIC, type Collider } from '../data/world'
import { CS, chunkColliders, chunkExists } from './chunks'

const CELL = 4
const buckets = new Map<number, Collider[]>()
const key = (ix: number, iz: number) => ix * 100003 + iz

function bounds(c: Collider) {
  return c.kind === 'circle'
    ? { minX: c.x - c.r, maxX: c.x + c.r, minZ: c.z - c.r, maxZ: c.z + c.r }
    : { minX: c.minX, maxX: c.maxX, minZ: c.minZ, maxZ: c.maxZ }
}

function add(c: Collider) {
  const b = bounds(c)
  for (let ix = Math.floor(b.minX / CELL); ix <= Math.floor(b.maxX / CELL); ix++) {
    for (let iz = Math.floor(b.minZ / CELL); iz <= Math.floor(b.maxZ / CELL); iz++) {
      const k = key(ix, iz)
      let list = buckets.get(k)
      if (!list) buckets.set(k, (list = []))
      list.push(c)
    }
  }
}

for (const c of COLLIDERS) add(c)

/** 已經補進格子的區塊 */
const built = new Set<number>()
const chunkKeyNum = (cx: number, cz: number) => cx * 4096 + cz
/** 區塊裝飾碰撞體的最大半徑（石頭 0.75 × 0.95）：查詢範圍要多算這麼多，才不會漏掉中心在鄰近區塊、邊緣伸進來的碰撞體 */
const MAX_DECOR_R = 0.75
function ensureChunks(minX: number, maxX: number, minZ: number, maxZ: number) {
  for (let cx = Math.floor((minX - MAX_DECOR_R) / CS); cx <= Math.floor((maxX + MAX_DECOR_R) / CS); cx++) {
    for (let cz = Math.floor((minZ - MAX_DECOR_R) / CS); cz <= Math.floor((maxZ + MAX_DECOR_R) / CS); cz++) {
      const k = chunkKeyNum(cx, cz)
      if (built.has(k)) continue
      built.add(k)
      if (chunkExists(cx, cz)) for (const c of chunkColliders(cx, cz)) add(c)
    }
  }
}

/** 測試用：已經建過碰撞體的區塊數 */
export const builtChunkCount = () => built.size

const seen = new Set<Collider>()
/** 對 (x, z) 周圍 r 公尺內可能碰到的碰撞體執行 fn；fn 回傳 true 會提前結束 */
export function forColliders(x: number, z: number, r: number, fn: (c: Collider) => boolean | void) {
  ensureChunks(x - r, x + r, z - r, z + r)
  seen.clear()
  for (let ix = Math.floor((x - r) / CELL); ix <= Math.floor((x + r) / CELL); ix++) {
    for (let iz = Math.floor((z - r) / CELL); iz <= Math.floor((z + r) / CELL); iz++) {
      const list = buckets.get(key(ix, iz))
      if (!list) continue
      for (const c of list) {
        if (seen.has(c)) continue
        seen.add(c)
        if (fn(c)) return true
      }
    }
  }
  for (const c of DYNAMIC.list) if (fn(c)) return true
  return false
}

/** 點 (x, z) 加上 pad 之後是否碰到任何碰撞體 */
export function blockedAt(x: number, z: number, pad: number) {
  return forColliders(x, z, pad + 0.1, (c) =>
    c.kind === 'circle'
      ? (x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) < (c.r + pad) * (c.r + pad)
      : x > c.minX - pad && x < c.maxX + pad && z > c.minZ - pad && z < c.maxZ + pad,
  )
}
