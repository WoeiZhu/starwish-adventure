// 各區域的多邊形、「點在哪個區域」與「離可走範圍邊界多遠」。
// 這個檔案只依賴 geo、layout（與 three），不能引用 terrain／world（它們反過來引用這裡）。
// 現有六區照舊規則畫（河、山脊 z = −27.6、x = ±17、石環南界 z = −4、草原的 L 形），座標是舊座標經 stretch 拉伸後的值：
// 星光村不動，村外距離 ×2；北境林道往東西各加寬一塊（見 NW_MIN_X、NW_MAX_X）。
// 新四區與四條緩衝帶（設計 5.1）直接寫座標；緩衝帶的兩端各和一個區域共用一段邊（頂點完全相同），尋路的出口沿這段邊找。
import * as THREE from 'three'
import { distToSegment, pointInPolygon, polyBox, type Box, type P2 } from './geo'
import { RIVER_PTS, VILLAGE_BOX, stretch } from './layout'

export type RegionId =
  | 'village'
  | 'meadow'
  | 'forest'
  | 'ruins'
  | 'northwoods'
  | 'valley'
  | 'pass_north'
  | 'highland'
  | 'road_east'
  | 'wasteland'
  | 'path_coast'
  | 'coast'
  | 'road_west'
  | 'worldtree'

/** 現有六區的外框：舊範圍（x ±37、z −72～37）拉伸後。六區剛好鋪滿這個長方形 */
const CORE_MIN = stretch({ x: -37, z: -72 })
const CORE_MAX = stretch({ x: 37, z: 37 })
export const CORE_BOX: Box = { minX: CORE_MIN.x, maxX: CORE_MAX.x, minZ: CORE_MIN.z, maxZ: CORE_MAX.z }

/** 石環與草原在 x ≥ 17 一側的交界（在村子外框的 z 範圍內，拉伸不會移動它） */
const RUINS_SOUTH_Z = -4
/**
 * 北境林道加寬後的東西界（設計 5.4：約 x −30～30）：拉伸只會加深、不會加寬，
 * 所以把迷霧森林、古代石環的北端（山脊以北、河以南）各劃一塊給林道。
 * 取整數，才能接在河折線的整數 x 頂點上。
 * 第一階段曾因為石環營地 r2 拉伸後在 x = 29，把東界收在 28；r2 已經為了分隔規則移到 x = 42，所以恢復對稱的 −30～30（寬 60 m）。
 */
const NW_MIN_X = -30
const NW_MAX_X = 30

// ── 河的折線：用 RIVER_PTS 建 Catmull-Rom 曲線，每 1 m（x）取一點，當作月光山谷的南界 ──
const RIVER_STEP = 1
const RIVER_LINE: P2[] = (() => {
  const curve = new THREE.CatmullRomCurve3(RIVER_PTS.map((p) => new THREE.Vector3(p.x, 0, p.z)))
  const dense = curve.getSpacedPoints(2000)
  const line: P2[] = []
  let i = 1
  for (let x = CORE_BOX.minX; x <= CORE_BOX.maxX + 1e-9; x += RIVER_STEP) {
    while (i < dense.length - 1 && dense[i].x < x) i++
    const a = dense[i - 1]
    const b = dense[i]
    const t = Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x || 1)))
    line.push({ x, z: a.z + (b.z - a.z) * t })
  }
  return line
})()
/** 河折線中 x 介於 x0～x1（含）的點，由西往東 */
const riverBetween = (x0: number, x1: number) => RIVER_LINE.filter((p) => p.x >= x0 - 1e-9 && p.x <= x1 + 1e-9)

const V = VILLAGE_BOX
const W = CORE_BOX
const P = (x: number, z: number): P2 => ({ x, z })

/**
 * 星砂海岸面海的那一段岸線（由東北往西南）：海岸多邊形的南、東兩側。
 * 海（terrain.ts 的 SEA）從這條線往外延伸，不屬於任何區域，所以 edgeDist 自然把岸線當成可走範圍的邊界。
 */
export const COASTLINE: P2[] = [P(200, 57), P(214, 68), P(222, 92), P(214, 118), P(192, 134), P(166, 144), P(140, 149), P(116, 143)]

export const REGION_SHAPES: Record<RegionId, P2[]> = {
  village: [
    { x: V.minX, z: V.minZ },
    { x: V.maxX, z: V.minZ },
    { x: V.maxX, z: V.maxZ },
    { x: V.minX, z: V.maxZ },
  ],
  // 草原是 L 形：x ≥ 17 且 z ≥ −4，加上 |x| < 17 且 z ≥ −2
  meadow: [
    { x: V.minX, z: V.maxZ },
    { x: V.maxX, z: V.maxZ },
    { x: V.maxX, z: RUINS_SOUTH_Z },
    { x: W.maxX, z: RUINS_SOUTH_Z },
    { x: W.maxX, z: W.maxZ },
    { x: V.minX, z: W.maxZ },
  ],
  forest: [...riverBetween(W.minX, NW_MIN_X), { x: NW_MIN_X, z: V.minZ }, { x: V.minX, z: V.minZ }, { x: V.minX, z: W.maxZ }, { x: W.minX, z: W.maxZ }],
  ruins: [
    ...riverBetween(NW_MAX_X, W.maxX),
    { x: W.maxX, z: RUINS_SOUTH_Z },
    { x: V.maxX, z: RUINS_SOUTH_Z },
    { x: V.maxX, z: V.minZ },
    { x: NW_MAX_X, z: V.minZ },
  ],
  northwoods: [...riverBetween(NW_MIN_X, NW_MAX_X), { x: NW_MAX_X, z: V.minZ }, { x: NW_MIN_X, z: V.minZ }],
  // 河的北岸：整條河的折線反過來接上世界北緣
  valley: [{ x: W.minX, z: W.minZ }, { x: W.maxX, z: W.minZ }, ...[...RIVER_LINE].reverse()],

  // ── 新四區與緩衝帶（設計 5.1；北方是 −z）。緩衝帶入口是 6 m 寬的窄口，關卡（terrain.ts 的 FRONTIER_GATES）就架在窄口上 ──
  // 北方山道：從月光山谷北緣（x −4～2，離山谷的營地 v5、n3 與月泉都 ≥ 13 m）往北爬到星見高原（x 8～22）
  pass_north: [P(-4, W.minZ), P(2, W.minZ), P(2, -122), P(14, -132), P(22, -150), P(8, -150), P(0, -134), P(-4, -122)],
  // 星見高原：北端是星見塔 (10, −205)
  highland: [P(-60, -150), P(8, -150), P(22, -150), P(80, -150), P(90, -162), P(90, -218), P(70, -238), P(-45, -240), P(-68, -222), P(-70, -165)],
  // 東方街道：接在翠綠草原東緣（z 0～6，原本封住的東方街道關卡就在這裡），往東通到古堡荒原
  road_east: [P(W.maxX, 0), P(W.maxX, 6), P(63, 6), P(80, 14), P(95, 14), P(95, -6), P(80, -6), P(63, 0)],
  // 古堡荒原：東側是古堡遺跡 (170, −36)；西緣離河的東端 (107, −48) 約 20 m，河看起來流進荒原外的丘陵
  wasteland: [
    P(95, -6),
    P(95, -22),
    P(128, -34),
    P(128, -66),
    P(112, -88),
    P(125, -95),
    P(188, -95),
    P(205, -80),
    P(205, 12),
    P(193, 25),
    P(146, 25),
    P(140, 25),
    P(106, 25),
    P(95, 14),
  ],
  // 海岸小徑：從古堡荒原南緣（x 140～146）往南走到星砂海岸
  path_coast: [P(140, 25), P(146, 25), P(146, 31), P(152, 42), P(154, 57), P(132, 57), P(134, 42), P(140, 31)],
  // 星砂海岸：南、東兩側是海（COASTLINE），西側是丘陵
  coast: [P(100, 57), P(132, 57), P(154, 57), ...COASTLINE, P(100, 128), P(96, 95)],
  // 西方林道：接在迷霧森林西緣（z 17～23，離森林的營地 f2 與森林精英都 ≥ 11 m），往西通到世界巨樹
  road_west: [P(W.minX, 17), P(W.minX, 23), P(-63, 23), P(-80, 30), P(-95, 30), P(-95, 8), P(-80, 10), P(-63, 17)],
  // 世界巨樹：中央是巨樹 (−162, −2)；東緣離河的西端 (−107, −47) 約 20 m
  worldtree: [
    P(-95, 30),
    P(-95, 8),
    P(-95, -22),
    P(-128, -34),
    P(-128, -62),
    P(-136, -70),
    P(-188, -70),
    P(-205, -52),
    P(-205, 48),
    P(-188, 65),
    P(-112, 65),
    P(-95, 50),
  ],
}
const IDS = Object.keys(REGION_SHAPES) as RegionId[]
const BOXES = IDS.map((id) => polyBox(REGION_SHAPES[id]))

/** 整個世界（所有區域）的外框：區塊範圍、尋路網格、碰撞與存檔位置的上下限都用它；實際可走的形狀是各區多邊形的聯集（inWalk） */
export const WORLD_BOX: Box = {
  minX: Math.min(...BOXES.map((b) => b.minX)),
  maxX: Math.max(...BOXES.map((b) => b.maxX)),
  minZ: Math.min(...BOXES.map((b) => b.minZ)),
  maxZ: Math.max(...BOXES.map((b) => b.maxZ)),
}

/** 座標所在的區域；不在任何區域內（世界外）回傳 null */
export function regionAtStrict(x: number, z: number): RegionId | null {
  for (let i = 0; i < IDS.length; i++) {
    const b = BOXES[i]
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue
    if (pointInPolygon(x, z, REGION_SHAPES[IDS[i]])) return IDS[i]
  }
  return null
}

/** 座標所在的區域；世界外回傳離它最近的區域（外輪廓上最近那一段屬於哪一區），所以一定有答案 */
export function regionAt(x: number, z: number): RegionId {
  const hit = regionAtStrict(x, z)
  if (hit) return hit
  let best = IDS[0]
  let bestD = Infinity
  for (const s of OUTLINE) {
    const d = distToSegment(x, z, s.a, s.b)
    if (d < bestD) {
      bestD = d
      best = s.id
    }
  }
  return best
}

// ── 可走範圍 = 所有區域的聯集：外輪廓 = 各多邊形的邊，扣掉被別的區域蓋住（兩側都在聯集內）的部分 ──
interface OutlineSeg {
  a: P2
  b: P2
  /** 這一段屬於哪個區域 */
  id: RegionId
}
const OUTLINE: OutlineSeg[] = (() => {
  const insideAny = (x: number, z: number) => regionAtStrict(x, z) !== null
  const segs: OutlineSeg[] = []
  for (const id of IDS) {
    const poly = REGION_SHAPES[id]
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j]
      const b = poly[i]
      const dx = b.x - a.x
      const dz = b.z - a.z
      const len = Math.hypot(dx, dz)
      if (len < 1e-9) continue
      // 在別區頂點落在這條邊上的位置切開，每一小段各自判斷是外輪廓還是內部交界
      const ts = [0, 1]
      for (const other of IDS) {
        if (other === id) continue
        for (const q of REGION_SHAPES[other]) {
          const t = ((q.x - a.x) * dx + (q.z - a.z) * dz) / (len * len)
          if (t <= 1e-9 || t >= 1 - 1e-9) continue
          if (Math.hypot(q.x - (a.x + t * dx), q.z - (a.z + t * dz)) < 1e-7) ts.push(t)
        }
      }
      ts.sort((p, q) => p - q)
      for (let k = 0; k + 1 < ts.length; k++) {
        if (ts[k + 1] - ts[k] < 1e-9) continue
        const p0 = { x: a.x + ts[k] * dx, z: a.z + ts[k] * dz }
        const p1 = { x: a.x + ts[k + 1] * dx, z: a.z + ts[k + 1] * dz }
        const mx = (p0.x + p1.x) / 2
        const mz = (p0.z + p1.z) / 2
        const nx = -dz / len
        const nz = dx / len
        const eps = 1e-4
        if (insideAny(mx + nx * eps, mz + nz * eps) !== insideAny(mx - nx * eps, mz - nz * eps)) segs.push({ a: p0, b: p1, id })
      }
    }
  }
  return segs
})()

/** 點是否在可走範圍（所有區域的聯集）內：現有六區鋪滿 CORE_BOX，先用長方形判斷，其餘查多邊形 */
export function inWalk(x: number, z: number): boolean {
  if (x >= W.minX && x <= W.maxX && z >= W.minZ && z <= W.maxZ) return true
  return regionAtStrict(x, z) !== null
}

/** 點離可走範圍邊界多遠：範圍內為負、範圍外為正（舊的 outsideWalk） */
export function edgeDist(x: number, z: number): number {
  let d = Infinity
  for (const s of OUTLINE) {
    const e = distToSegment(x, z, s.a, s.b)
    if (e < d) d = e
  }
  return inWalk(x, z) ? -d : d
}

/**
 * 把點限制在可走範圍內：本來就在範圍內就原樣回傳；在範圍外就移到外輪廓上最近的點，再往內推一點點。
 * 取代原本「夾在長方形 BOUNDS 裡」的做法（世界不再是長方形）。
 */
export function clampToWalk(x: number, z: number): P2 {
  if (inWalk(x, z)) return { x, z }
  let bx = x
  let bz = z
  let bd = Infinity
  let seg = OUTLINE[0]
  for (const s of OUTLINE) {
    const dx = s.b.x - s.a.x
    const dz = s.b.z - s.a.z
    const len2 = dx * dx + dz * dz
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - s.a.x) * dx + (z - s.a.z) * dz) / len2)) : 0
    const px = s.a.x + t * dx
    const pz = s.a.z + t * dz
    const d = Math.hypot(x - px, z - pz)
    if (d < bd) {
      bd = d
      bx = px
      bz = pz
      seg = s
    }
  }
  // 往內推：先沿「點 → 最近點」的方向（就是往範圍內），角落附近不行就改用那一段邊的兩側法線
  const ux = (bx - x) / (bd || 1)
  const uz = (bz - z) / (bd || 1)
  for (const eps of [0.02, 0.06, 0.15]) if (inWalk(bx + ux * eps, bz + uz * eps)) return { x: bx + ux * eps, z: bz + uz * eps }
  const len = Math.hypot(seg.b.x - seg.a.x, seg.b.z - seg.a.z) || 1
  const nx = -(seg.b.z - seg.a.z) / len
  const nz = (seg.b.x - seg.a.x) / len
  for (const s of [0.05, -0.05, 0.2, -0.2]) if (inWalk(bx + nx * s, bz + nz * s)) return { x: bx + nx * s, z: bz + nz * s }
  return { x: bx, z: bz }
}
