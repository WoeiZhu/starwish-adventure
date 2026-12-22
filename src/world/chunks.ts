// 區塊：把世界切成固定大小的方格，每格有落在裡面的裝飾（樹、草、花、石頭…）與碰撞體。
// 裝飾由 flora.ts 依區塊座標逐區塊生成（不依載入順序、不在啟動時撒整張地圖），生成結果快取在這裡；
// 畫面上的網格才依距離載入／卸載。
// 程序生成的支線區塊之後從 GENERATORS 接進來：內容只由「世界種子＋區塊座標＋生成器版本」決定，
// 不受載入順序影響；玩家進度（寶箱、解鎖）另外存在 progress，不放在區塊裡。
import type { Collider, TreeDef, Tuft, Vec2 } from '../data/world'
import { WORLD_BOX } from '../data/regionShapes'
import { RIDGE_ROCKS, type Boulder } from '../data/terrain'
import { STREAM, chunkSeed } from './config'
import { generateFlora } from './flora'

export { chunkSeed }

export const CS = STREAM.chunkSize
export const chunkKey = (cx: number, cz: number) => `${cx},${cz}`
export const chunkOf = (x: number, z: number) => ({ cx: Math.floor(x / CS), cz: Math.floor(z / CS) })
export const chunkCenter = (cx: number, cz: number): Vec2 => ({ x: (cx + 0.5) * CS, z: (cz + 0.5) * CS })

/** 區塊的範圍：可行走範圍外擴 32 m（邊界森林與山壁在 25 m 內；再往外只有低解析度遠景地面） */
const RANGE_PAD = 32
export const CHUNK_RANGE = {
  minCx: Math.floor((WORLD_BOX.minX - RANGE_PAD) / CS),
  maxCx: Math.floor((WORLD_BOX.maxX + RANGE_PAD) / CS),
  minCz: Math.floor((WORLD_BOX.minZ - RANGE_PAD) / CS),
  maxCz: Math.floor((WORLD_BOX.maxZ + RANGE_PAD) / CS),
}
export const chunkExists = (cx: number, cz: number) =>
  cx >= CHUNK_RANGE.minCx && cx <= CHUNK_RANGE.maxCx && cz >= CHUNK_RANGE.minCz && cz <= CHUNK_RANGE.maxCz

export interface ChunkContent {
  key: string
  cx: number
  cz: number
  trees: TreeDef[]
  grass: Tuft[]
  flowers: Tuft[]
  rocks: Tuft[]
  ferns: Tuft[]
  borderTrees: Tuft[]
  crystals: Tuft[]
  shrooms: Tuft[]
  boulders: Boulder[]
  cliffs: Boulder[]
}

/** 程序生成器：之後的洞窟、野外支路從這裡接入（目前沒有） */
export interface ChunkGenerator {
  id: string
  version: number
  generate(seed: number, cx: number, cz: number): Partial<Omit<ChunkContent, 'key' | 'cx' | 'cz'>>
}
export const GENERATORS: ChunkGenerator[] = []

// ── 設計好的山脊岩石分到各區塊（啟動時做一次，只有幾十顆） ──
const ridge = new Map<string, Boulder[]>()
for (const b of RIDGE_ROCKS) {
  const { cx, cz } = chunkOf(b.x, b.z)
  const k = chunkKey(cx, cz)
  const list = ridge.get(k)
  if (list) list.push(b)
  else ridge.set(k, [b])
}

/** 區塊內容：生成的裝飾＋設計好的山脊岩石＋程序生成的部分（結果快取，同一區塊永遠相同） */
const contents = new Map<string, ChunkContent>()
export function chunkContent(cx: number, cz: number): ChunkContent {
  const k = chunkKey(cx, cz)
  let c = contents.get(k)
  if (!c) {
    c = { key: k, cx, cz, ...generateFlora(cx, cz), boulders: [...(ridge.get(k) ?? [])] }
    for (const g of GENERATORS) {
      const extra = g.generate(chunkSeed(cx, cz, g.version), cx, cz)
      for (const [key, v] of Object.entries(extra)) (c as unknown as Record<string, unknown[]>)[key].push(...(v as unknown[]))
    }
    contents.set(k, c)
  }
  return c
}

/** 可跨過的小石子半徑為零，場景也依相同規則決定石頭高度。 */
export const rockColliderRadius = (rock: Tuft) => rock.s > 0.45 ? 0.75 * rock.s : 0

/**
 * 區塊內裝飾的碰撞體：樹 r = 0.34·s；石頭 s > 0.45 時 r = 0.75·s；星晶 s > 0.75 時 r = 0.45·s；
 * 蘑菇 s > 0.9 時 r = 0.25·s。邊界山壁、草、花、蕨類沒有碰撞（山脊岩石的碰撞在 world.ts）。
 */
export function chunkColliders(cx: number, cz: number): Collider[] {
  const c = chunkContent(cx, cz)
  const out: Collider[] = []
  for (const t of c.trees) out.push({ kind: 'circle', x: t.x, z: t.z, r: 0.34 * t.s })
  for (const rock of c.rocks) {
    const radius = rockColliderRadius(rock)
    if (radius) out.push({ kind: 'circle', x: rock.x, z: rock.z, r: radius })
  }
  for (const g of c.crystals) if (g.s > 0.75) out.push({ kind: 'circle', x: g.x, z: g.z, r: 0.45 * g.s })
  for (const m of c.shrooms) if (m.s > 0.9) out.push({ kind: 'circle', x: m.x, z: m.z, r: 0.25 * m.s })
  return out
}
