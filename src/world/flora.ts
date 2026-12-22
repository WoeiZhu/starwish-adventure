// 逐區塊生成裝飾：樹、石頭、星晶、蘑菇、蕨類、草、花、世界外的邊界樹與邊界山壁。
// 每個區塊的結果只由「區塊座標＋各區的植被設定（regions.ts 的 flora）」決定，不依載入順序，
// 所以區塊可以隨時卸載、之後再生成一次，內容完全一樣；世界再大也不需要在啟動時撒點。
//
// 取樣方式（沒有任何「全部互相比距離」的迴圈）：
//   1. 數量：先量出這個區塊裡「放得下這種裝飾」的面積（2 m 格點，落在該區內、不在保留區、避開別種裝飾），
//      數量 = 密度 × 面積，小數部分用區塊座標的低差異數列進位（不用亂數），所以相鄰區塊的誤差會互相抵消，各區的總數很穩定。
//   2. 位置：抖動格點。格距 = √(100 × KEEP / 密度)，每格最多放一個，位置在格內隨機，
//      把格子隨機排序後依序試放（同種裝飾只和這個區塊已經放好的幾個比最小間距），放滿數量就停。
//   3. 避開別種裝飾只和同一區塊與相鄰區塊的樹、星晶比；鄰居的內容同樣由座標決定，所以區塊交界也一致。
import * as THREE from 'three'
import { REGION_IDS, REGIONS, type RegionId } from '../data/regions'
import { CORE_BOX, edgeDist, regionAtStrict } from '../data/regionShapes'
import { BRIDGES, ENTRANCES, FRONTIER_GATES, MOON_CAVE, RIVER_SPAN, WINDMILL, distToRiver, distToTown, mulberry32, riverZ, seaDist, type Boulder } from '../data/terrain'
import { GROVE, RUINS, SPRING, distToAnyRoad, inFeature, reservedBy, type ReserveMargins, type TreeDef, type Tuft, type Vec2 } from '../data/world'
import { GENERATOR_VERSION, STREAM, chunkSeed } from './config'

export interface FloraChunk {
  trees: TreeDef[]
  rocks: Tuft[]
  grass: Tuft[]
  flowers: Tuft[]
  ferns: Tuft[]
  crystals: Tuft[]
  shrooms: Tuft[]
  /** 世界外 6～25 m 的邊界森林 */
  borderTrees: Tuft[]
  /** 世界外 2.6～4.8 m 的山壁岩石 */
  cliffs: Boulder[]
}

type Kind = 'trees' | 'rocks' | 'crystals' | 'shrooms' | 'ferns' | 'grass' | 'flowers'

const CS = STREAM.chunkSize
/** 區塊中心到角落的距離（取整數往上）：用中心點的距離判斷整個區塊有沒有可能碰到某條帶 */
const HALF_DIAG = 11.4

/** 各種裝飾對各類障礙留的邊（公尺；-Infinity 代表不檢查）。數字照改成逐區塊生成之前的舊規則 */
const NO = -Infinity
export const FLORA_MARGINS: Record<Kind, ReserveMargins> = {
  trees: { clear: 0, feature: 0, keep: 3.5, house: 3, road: 2.4, river: 1.4, town: 5 },
  rocks: { clear: 0, feature: 0, keep: 2.5, house: 1.5, road: 0.95, river: 0.8, town: 5 },
  crystals: { clear: 0, feature: 0, keep: 2.6, house: NO, road: 1.3, river: 1.2, town: 1.5 },
  shrooms: { clear: 0, feature: 0, keep: 2.4, house: NO, road: 1.3, river: 1.2, town: 1.5 },
  ferns: { clear: NO, feature: 0, keep: NO, house: NO, road: 0.6, river: 0.8, town: NO },
  grass: { clear: NO, feature: NO, keep: NO, house: 0.2, road: 0.22, river: 0.3, town: NO },
  flowers: { clear: NO, feature: NO, keep: NO, house: 0.3, road: 0.38, river: 0.4, town: NO },
}
/** 離海（岸線）至少多遠：海邊留一條沙灘，樹不長在浪花旁 */
const SEA_PAD: Record<Kind, number> = { trees: 4, rocks: 1.5, crystals: 1, shrooms: 1, ferns: 1, grass: 0.5, flowers: 0.5 }
/** 同種裝飾彼此至少離多遠 */
const SEP: Record<Kind, number> = { trees: 3, rocks: 2, crystals: 4, shrooms: 3.2, ferns: 0, grass: 0, flowers: 0 }
/** 不同種裝飾之間的最小距離：石頭、星晶、蕨類離樹；蘑菇離樹與星晶 */
const AVOID: Record<Kind, [keyof Others, number][]> = {
  trees: [],
  rocks: [['trees', 1.8]],
  crystals: [['trees', 1.6]],
  shrooms: [
    ['trees', 1.6],
    ['crystals', 2],
  ],
  ferns: [['trees', 0.7]],
  grass: [],
  flowers: [],
}
/** 格子裡實際放東西的比例上限：小於 1，格子比需要的多，位置才不會排得太整齊，也不會因為部分格子被擋掉而放不滿 */
const KEEP = 0.7
/** 一個格子最多試幾個位置 */
const TRIES = 4
/** 量「放得下的面積」的格距 */
const AREA_STEP = 2

/** 世界外邊界樹每 100 m² 的數量（舊的 340 棵除以 6～25 m 的帶） */
const BORDER_DENSITY = 4.6
const BORDER_BAND = { min: 6, max: 25 }
/** 邊界山壁：世界外 2.6～4.8 m 的帶；每 2.75 m 一塊（舊的間距約 3.4 m、部分路段會漏掉一些） */
const CLIFF_BAND = { min: 2.6, max: 4.8 }
const CLIFF_SPACING = 2.75
const BIRCH_COLORS = ['#9fd49a', '#b4de8c', '#8ccf96']
const FERN_COLORS = ['#3f8a52', '#4d9a5c', '#367a4a']
const CLIFF_TONES = ['#a7a6a0', '#b8b3a6', '#9d9b94', '#c4beb0']

/** 種子的用途編號：同一個區塊的每一種裝飾用自己的亂數，不互相影響 */
const KIND_ID = { trees: 1, rocks: 2, crystals: 3, shrooms: 4, ferns: 5, grass: 6, flowers: 7, border: 8, cliffs: 9 }
const seedOf = (cx: number, cz: number, kind: number, region = 0) => chunkSeed(cx, cz, GENERATOR_VERSION * 1000 + kind * 50 + region)
/** 小數進位用的低差異數列（R2）：連續區塊的進位誤差會互相抵消 */
const roundingOffset = (cx: number, cz: number, kind: number, region: number) => {
  const s = cx * 0.7548776662466927 + cz * 0.5698402909980532 + kind * 0.318 + region * 0.137
  return s - Math.floor(s)
}

/** 依位置產生的固定雜湊（0～1）：不消耗亂數，同一個位置永遠同一個值 */
const hash01 = (x: number, z: number) => {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453
  return s - Math.floor(s)
}
const color = new THREE.Color()
const pick = <T>(list: readonly T[], rnd: () => number) => list[Math.floor(rnd() * list.length)]

/** 與這個區塊有重疊的區域（用外框粗略篩選） */
function regionsOver(cx: number, cz: number): RegionId[] {
  const x0 = cx * CS
  const z0 = cz * CS
  return REGION_IDS.filter((id) => {
    const b = REGIONS[id].box
    return b.minX < x0 + CS && b.maxX > x0 && b.minZ < z0 + CS && b.maxZ > z0
  })
}

/** 別種裝飾的位置（避開它們用） */
export interface Others {
  trees: readonly Vec2[]
  crystals: readonly Vec2[]
}
const near = (list: readonly Vec2[], x: number, z: number, r: number) => list.some((p) => Math.hypot(x - p.x, z - p.z) < r)
/** 這個點放得下這種裝飾嗎：不在保留區（空地、地標、路、河、房屋、城鎮），也沒有擋到別種裝飾。區域的歸屬由呼叫端判斷 */
export function fits(kind: Kind, x: number, z: number, others: Others) {
  if (reservedBy(x, z, FLORA_MARGINS[kind])) return false
  for (const [k, r] of AVOID[kind]) if (near(others[k], x, z, r)) return false
  return true
}

/** 這個區塊與八個鄰居的內容合在一起 */
const around = <T>(cx: number, cz: number, of: (cx: number, cz: number) => T[]) => {
  const out: T[] = []
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) out.push(...of(cx + dx, cz + dz))
  return out
}
const NONE: readonly Vec2[] = []
const othersFor = (kind: Kind, cx: number, cz: number): Others => ({
  trees: AVOID[kind].some(([k]) => k === 'trees') ? around(cx, cz, treesOf) : NONE,
  crystals: AVOID[kind].some(([k]) => k === 'crystals') ? around(cx, cz, crystalsOf) : NONE,
})

/** 在區塊內依各區的設定撒一種裝飾；make 回傳一個物件（屬性用傳進去的亂數決定） */
function scatterKind<T>(cx: number, cz: number, kind: Kind, make: (x: number, z: number, rnd: () => number, id: RegionId) => T): T[] {
  const out: T[] = []
  const x0 = cx * CS
  const z0 = cz * CS
  let others: Others | null = null
  for (const id of regionsOver(cx, cz)) {
    const density = REGIONS[id].flora[kind]
    if (!(density > 0)) continue
    others ??= othersFor(kind, cx, cz)
    const ok = (x: number, z: number) => regionAtStrict(x, z) === id && seaDist(x, z) > SEA_PAD[kind] && fits(kind, x, z, others!)
    // 數量 = 密度 × 放得下的面積
    let free = 0
    for (let x = x0 + AREA_STEP / 2; x < x0 + CS; x += AREA_STEP) for (let z = z0 + AREA_STEP / 2; z < z0 + CS; z += AREA_STEP) if (ok(x, z)) free += AREA_STEP * AREA_STEP
    const ri = REGION_IDS.indexOf(id)
    const count = Math.floor((density * free) / 100 + roundingOffset(cx, cz, KIND_ID[kind], ri))
    if (count <= 0) continue
    // 抖動格點，隨機排序後依序試放
    const rnd = mulberry32(seedOf(cx, cz, KIND_ID[kind], ri))
    const n = Math.max(1, Math.ceil(CS / Math.sqrt((100 * KEEP) / density)))
    const cell = CS / n
    // 最小間距不能超過平均間距的六成，否則在密的地方放不滿
    const sep = Math.min(SEP[kind], 0.6 * Math.sqrt(100 / density))
    const order = Array.from({ length: n * n }, (_, i) => i)
    for (let i = order.length - 1; i > 0; i--) {
      const k = Math.floor(rnd() * (i + 1))
      const c = order[k]
      order[k] = order[i]
      order[i] = c
    }
    const placed: Vec2[] = []
    for (const c of order) {
      // 放得下的地方可能只是一小塊，一格多試幾次
      for (let t = 0; t < TRIES; t++) {
        const x = x0 + ((c % n) + rnd()) * cell
        const z = z0 + (Math.floor(c / n) + rnd()) * cell
        if (!ok(x, z) || near(placed, x, z, sep)) continue
        placed.push({ x, z })
        out.push(make(x, z, rnd, id))
        break
      }
      if (placed.length >= count) break
    }
  }
  return out
}

// ── 樹 ──
const treeCache = new Map<string, TreeDef[]>()
function treesOf(cx: number, cz: number): TreeDef[] {
  const key = `${cx},${cz}`
  let list = treeCache.get(key)
  if (!list) {
    list = scatterKind(cx, cz, 'trees', (x, z, rnd, id) => {
      const f = REGIONS[id].flora
      const w = f.treeKinds
      let roll = rnd() * (w.round + w.pine + w.birch)
      const kind: TreeDef['kind'] = (roll -= w.round) < 0 ? 'round' : (roll -= w.pine) < 0 ? 'pine' : 'birch'
      // treeScale：世界巨樹一帶的樹比較高大
      const s = (kind === 'birch' ? 0.85 + rnd() * 0.4 : 0.85 + rnd() * 0.5) * (f.treeScale ?? 1)
      return { x, z, s, kind, color: pick(kind === 'birch' ? BIRCH_COLORS : f.treeColors, rnd), rot: rnd() * Math.PI * 2 }
    })
    treeCache.set(key, list)
  }
  return list
}

// ── 星晶：隨機散落的，加上星晶林四周固定的一圈（西側留缺口當入口；擋到路、河、地標的拿掉） ──
const GROVE_RING: Tuft[] = (() => {
  const gems = REGIONS.valley.flora.gems
  const out: Tuft[] = []
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + 0.3
    if (Math.abs(Math.atan2(Math.sin(a - Math.PI), Math.cos(a - Math.PI))) < 0.45) continue
    const r = GROVE.r + 0.6 + (i % 2) * 0.5
    const x = GROVE.x + Math.cos(a) * r
    const z = GROVE.z + Math.sin(a) * r
    if (distToRiver(x, z) <= 1.2 || distToAnyRoad(x, z) <= 1.2 || inFeature(x, z)) continue
    out.push({ x, z, s: 1.2 + (i % 3) * 0.25, rot: a, color: gems[i % 3] })
  }
  return out
})()
const crystalCache = new Map<string, Tuft[]>()
function crystalsOf(cx: number, cz: number): Tuft[] {
  const key = `${cx},${cz}`
  let list = crystalCache.get(key)
  if (!list) {
    list = scatterKind<Tuft>(cx, cz, 'crystals', (x, z, rnd, id) => ({ x, z, s: 0.5 + rnd() * 0.6, rot: rnd() * Math.PI, color: pick(REGIONS[id].flora.gems, rnd) }))
    list.push(...GROVE_RING.filter((c) => Math.floor(c.x / CS) === cx && Math.floor(c.z / CS) === cz))
    crystalCache.set(key, list)
  }
  return list
}

// ── 蘑菇、石頭、蕨類 ──
const shroomsOf = (cx: number, cz: number) =>
  scatterKind<Tuft>(cx, cz, 'shrooms', (x, z, rnd, id) => ({ x, z, s: 0.6 + rnd() * 0.8, rot: rnd() * Math.PI * 2, color: pick(REGIONS[id].flora.caps, rnd) }))
const ROCK_COLORS: [string, string] = ['#b7bcc4', '#a3a9b3']
const rocksOf = (cx: number, cz: number) =>
  scatterKind<Tuft>(cx, cz, 'rocks', (x, z, rnd, id) => {
    const c = REGIONS[id].flora.rockColors ?? ROCK_COLORS
    return { x, z, s: 0.3 + rnd() * 0.65, rot: rnd() * Math.PI * 2, color: hash01(x, z) < 0.5 ? c[0] : c[1] }
  })
const fernsOf = (cx: number, cz: number) =>
  scatterKind<Tuft>(cx, cz, 'ferns', (x, z, rnd) => ({ x, z, s: 0.7 + rnd() * 0.7, rot: rnd() * Math.PI * 2, color: pick(FERN_COLORS, rnd) }))

// ── 草與花：草的顏色依所在區域的色相、亮度範圍，用位置雜湊決定（同一個位置永遠同一個顏色） ──
const outsideRing = ({ x, z }: Vec2) => (x-RUINS.x)**2 + (z-RUINS.z)**2 > (RUINS.r+1.72)**2
const grassOf = (cx: number, cz: number) =>
  scatterKind<Tuft>(cx, cz, 'grass', (x, z, rnd, id) => {
    const p = REGIONS[id].palette
    color.setHSL(p.grassHue[0] + (p.grassHue[1] - p.grassHue[0]) * hash01(x, z), 0.45 + 0.2 * hash01(z, x), p.grassLight[0] + (p.grassLight[1] - p.grassLight[0]) * hash01(x + 3, z))
    return { x, z, s: 0.7 + rnd() * 0.8, rot: rnd() * Math.PI, color: '#' + color.getHexString() }
  }).filter(({ x, z }) => {
    // 在生成後過濾，保留原本的亂數序列。
    if (!outsideRing({ x, z })) return false
    for (const b of BRIDGES) {
      const ax = x - b.x, az = z - b.z
      if (Math.abs(ax) > 4 || Math.abs(az) > 4) continue
      const sin = Math.sin(b.rot), cos = Math.cos(b.rot)
      if (Math.abs(ax * cos - az * sin) < b.hw + 0.31 && Math.abs(ax * sin + az * cos) < b.len / 2 + 0.1) return false
    }
    const dx = x - WINDMILL.x, dz = z - WINDMILL.z
    if (dx * dx + dz * dz > 16) return true
    const c = Math.cos(WINDMILL.rot), s = Math.sin(WINDMILL.rot)
    return dx * s + dz * c < 1.3 || Math.abs(dx * c - dz * s) > 0.9
  })
const flowersOf = (cx: number, cz: number) =>
  scatterKind<Tuft>(cx, cz, 'flowers', (x, z, rnd, id) => ({ x, z, s: 0.8 + rnd() * 0.5, rot: 0, color: pick(REGIONS[id].flora.petals, rnd) }))
    .filter(outsideRing)

// ── 世界外的邊界森林與山壁：沿外輪廓的一條帶，用抖動格點取樣 ──
/** 區塊內的抖動格點（每格一個隨機位置，格子比需要的多一點，依比例隨機保留），density 為每 100 m² 的數量 */
function bandPoints(cx: number, cz: number, rnd: () => number, density: number): [number, number][] {
  const n = Math.max(1, Math.ceil(CS / Math.sqrt(100 / density)))
  const cell = CS / n
  const p = Math.min(1, (density * cell * cell) / 100)
  const out: [number, number][] = []
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const x = cx * CS + (i + rnd()) * cell
      const z = cz * CS + (j + rnd()) * cell
      if (rnd() < p) out.push([x, z])
    }
  return out
}
function borderTreesOf(cx: number, cz: number): Tuft[] {
  const e = edgeDist((cx + 0.5) * CS, (cz + 0.5) * CS)
  if (e < BORDER_BAND.min - HALF_DIAG || e > BORDER_BAND.max + HALF_DIAG) return []
  const rnd = mulberry32(seedOf(cx, cz, KIND_ID.border))
  const out: Tuft[] = []
  for (const [x, z] of bandPoints(cx, cz, rnd, BORDER_DENSITY)) {
    const d = edgeDist(x, z)
    if (d < BORDER_BAND.min || d > BORDER_BAND.max || distToTown(x, z) < 4) continue // 新版城鎮的城牆與城內
    if (seaDist(x, z) < 3) continue // 海上與沙灘
    color.setHSL(0.3 + rnd() * 0.08, 0.4 + rnd() * 0.1, 0.3 + rnd() * 0.12)
    out.push({ x, z, s: 1.1 + rnd() * 1.1, rot: 0, color: '#' + color.getHexString() })
  }
  return out
}
function cliffsOf(cx: number, cz: number): Boulder[] {
  const e = edgeDist((cx + 0.5) * CS, (cz + 0.5) * CS)
  if (e < CLIFF_BAND.min - HALF_DIAG || e > CLIFF_BAND.max + HALF_DIAG) return []
  const rnd = mulberry32(seedOf(cx, cz, KIND_ID.cliffs))
  const out: Boulder[] = []
  for (const [x, z] of bandPoints(cx, cz, rnd, 100 / (CLIFF_SPACING * CLIFF_SPACING))) {
    const d = edgeDist(x, z)
    if (d < CLIFF_BAND.min || d > CLIFF_BAND.max) continue
    // 入口（街道盡頭、新區域的關卡）、城鎮、河的出口、海邊留空（riverZ 在河的兩端以外只是延用端點，不算數）
    if (ENTRANCES.some((g) => Math.hypot(g.x - x, g.z - z) < 6.5) || FRONTIER_GATES.some((g) => Math.hypot(g.x - x, g.z - z) < 6.5) || distToTown(x, z) < 4) continue
    if (x > RIVER_SPAN.minX - 10 && x < RIVER_SPAN.maxX + 10 && Math.abs(z - riverZ(x)) < 3.2) continue
    if (seaDist(x, z) < 10) continue
    // 北面是高山壁、南面與東西兩側前段斷斷續續；越靠北越高（以舊六區的外框分南北，新區域照它的位置延用）
    const north = z < CORE_BOX.minZ - 1
    const south = z > CORE_BOX.maxZ - 12
    if (rnd() > (south ? 0.55 : z > -30 ? 0.6 : 1)) continue
    const big = north ? 1.35 : z < -40 ? 1.2 : south ? 0.9 : 0.95
    out.push({ x, z, r: 2.2 + rnd() * 1.6 * big, h: (4 + rnd() * 5) * big, rot: rnd() * Math.PI, color: pick(CLIFF_TONES, rnd) })
  }
  return out
}

// 草花可以穿過地標的保留區，只清除月泉水面、洞內石板與入口步道上的小物。
function outsideLandmarkFloor(p: Vec2) {
  if ((p.x - SPRING.x) ** 2 + (p.z - SPRING.z) ** 2 < (SPRING.r + 1.3) ** 2) return false
  const x = Math.abs(p.x - MOON_CAVE.x), z = p.z - MOON_CAVE.z
  return z < -3 || z > 7.9 || x > (z < 4.6 ? 3.8 : 2.1)
}

/** 一個區塊的全部裝飾（純函式：同樣的區塊座標永遠得到同樣的結果；樹與星晶的陣列是複本，呼叫端可以隨意改） */
export function generateFlora(cx: number, cz: number): FloraChunk {
  return {
    trees: treesOf(cx, cz).slice(),
    rocks: rocksOf(cx, cz),
    grass: grassOf(cx, cz).filter(outsideLandmarkFloor),
    flowers: flowersOf(cx, cz).filter(outsideLandmarkFloor),
    ferns: fernsOf(cx, cz),
    crystals: crystalsOf(cx, cz).slice(),
    shrooms: shroomsOf(cx, cz),
    borderTrees: borderTreesOf(cx, cz),
    cliffs: cliffsOf(cx, cz),
  }
}
