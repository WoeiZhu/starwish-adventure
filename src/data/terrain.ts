// 地形與地標（第一階段：探索感）：河流與橋、北方隘口的山脊、新的步道與岔路、
// 各區地標、邊界山壁與區域入口、遠景山脈與遠方地標。
// 這個檔案只放「形狀資料」，不依賴 world.ts，避免互相引用；樹木過濾與碰撞體在 world.ts 組合。
import * as THREE from 'three'
import { ACTIVE_LAYOUT, boxToWorld } from './townLayout'
import { distToPolygon, pointInPolygon, polyBox, type P2 } from './geo'
import { RIVER_PTS, S, VILLAGE_BOX } from './layout'
import { COASTLINE, WORLD_BOX, edgeDist, type RegionId } from './regionShapes'

export type { P2 }

/** 可行走範圍的外框（整個世界，與 world.ts 的 BOUNDS 相同，放這裡讓地形計算不必引用 world.ts）；實際形狀由 regionShapes 的各區多邊形決定 */
export const WALK = WORLD_BOX

export function mulberry32(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const v = (x: number, z: number) => new THREE.Vector3(x, 0, z)

// ── 河流：橫越地圖北段，把村子這一側與月光山谷隔開，只能走橋過去 ──
export const RIVER = {
  curve: new THREE.CatmullRomCurve3(RIVER_PTS.map((p) => v(p.x, p.z))),
  /** 水面半寬；角色碰撞也用這個 */
  hw: 1.7,
}
/** 河道取樣點：約每 0.5 m 一點（拉伸前 260 點），碰撞圓與距離計算的精度不隨拉伸變差 */
export const RIVER_SAMPLES: P2[] = RIVER.curve.getSpacedPoints(Math.round(RIVER.curve.getLength() / 0.5)).map((p) => ({ x: p.x, z: p.z }))
/** 河道中心線在某個 x 的 z 值（河是東西向）：每 0.25 公尺預先算好一張表，範圍就是河的兩端 */
const RZ_MIN = RIVER_PTS[0].x
const RZ_MAX = RIVER_PTS[RIVER_PTS.length - 1].x
/** 河的東西兩端（x）：riverZ 在這個範圍外只是延用端點的值，「離河多近」的規則只在範圍內（加一點邊）才算數 */
export const RIVER_SPAN = { minX: RZ_MIN, maxX: RZ_MAX }
const RZ_STEP = 0.25
const RZ_TABLE: number[] = []
{
  const s = RIVER_SAMPLES
  let i = 1
  for (let x = RZ_MIN; x <= RZ_MAX + RZ_STEP; x += RZ_STEP) {
    while (i < s.length - 1 && s[i].x < x) i++
    const t = Math.max(0, Math.min(1, (x - s[i - 1].x) / (s[i].x - s[i - 1].x || 1)))
    RZ_TABLE.push(s[i - 1].z + (s[i].z - s[i - 1].z) * t)
  }
}
export function riverZ(x: number) {
  const k = Math.max(0, Math.min(RZ_TABLE.length - 1, Math.round((x - RZ_MIN) / RZ_STEP)))
  return RZ_TABLE[k]
}
export const distToRiver = (x: number, z: number) => {
  let best = Infinity
  for (const p of RIVER_SAMPLES) {
    const d = (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z)
    if (d < best) best = d
  }
  return Math.sqrt(best) - RIVER.hw
}

// ── 北方隘口：村子北邊一道岩石山脊，只在北路經過的地方留一個缺口 ──
export const RIDGE_Z = VILLAGE_BOX.minZ
export const PASS = { x: 6.1, z: RIDGE_Z, halfGap: 2.5 }
/** 山脊的東西兩端（舊 x −19～19.5；超出村子外框的那一小段隨拉伸往外移）。山脊與隘口本身的位置不動 */
export const RIDGE_X = { min: S(-19, RIDGE_Z).x, max: S(19.5, RIDGE_Z).x }
export interface Boulder {
  x: number
  z: number
  r: number
  h: number
  rot: number
  color: string
}
export const RIDGE_ROCKS: Boulder[] = []
{
  const rnd = mulberry32(777)
  const tones = ['#a9a296', '#b6ae9f', '#9c978d', '#c0b8a8']
  for (let x = RIDGE_X.min; x <= RIDGE_X.max; x += 1.55) {
    if (Math.abs(x - PASS.x) < PASS.halfGap + 1.1) continue
    // 離缺口越近越高，像兩側夾著的岩壁
    const nearPass = Math.max(0, 1 - Math.abs(x - PASS.x) / 9)
    RIDGE_ROCKS.push({
      x: x + (rnd() - 0.5) * 0.5,
      z: RIDGE_Z + (rnd() - 0.5) * 1.3 + Math.sin(x * 0.4) * 0.5,
      r: 1.3 + rnd() * 0.8,
      h: 2.2 + rnd() * 1.8 + nearPass * 2.5,
      rot: rnd() * Math.PI,
      color: tones[Math.floor(rnd() * tones.length)],
    })
  }
}
/** 隘口上方的石拱門（地標，從村子就看得到） */
export const PASS_ARCH = { x: PASS.x, z: RIDGE_Z - 0.4, span: 4.2, h: 4.6 }

// ── 新步道與岔路（舊的三條路在 world.ts） ──
export interface TrailDef {
  id: string
  points: P2[]
  width: number
}
/** 控制點寫舊座標（拉伸之前的值），經 S 換成拉伸後的座標；在星光村外框內的點不動 */
const pts = (...a: [number, number][]) => a.map(([x, z]) => S(x, z))
/** 新區域的控制點：直接是世界座標 */
const raw = (...a: [number, number][]) => a.map(([x, z]) => ({ x, z }))
export const TRAILS: TrailDef[] = [
  // 村子廣場往西進入迷霧森林（招募點）；在 (-23.5,-6) 分岔
  { id: 'west', width: 1.9, points: pts([-5.6, -10.4], [-12, -11.6], [-18, -9.6], [-23.5, -6], [-27.6, 0], [-27, 4.6]) },
  // 森林北岔路：經過哥布林營地、西橋，繞進山谷西側與北路會合
  {
    id: 'forest_north',
    width: 1.7,
    points: pts([-23.5, -6], [-20.6, -13], [-19.6, -23], [-22.4, -31], [-23.6, -38.3], [-22, -45], [-16, -50.6], [-9, -53.2], [-1.6, -53.4]),
  },
  // 東路往北岔向古代石環
  { id: 'ruins_spur', width: 1.8, points: pts([27, 1.6], [27.6, -3.5], [26.2, -8.5], [27, -12.4]) },
  // 石環北邊經過吊橋（捷徑）通往星晶林的西側入口
  { id: 'ruins_north', width: 1.7, points: pts([27, -25.4], [28.4, -31], [28.7, -38.8], [27, -45], [22.6, -50.2], [19.3, -55]) },
  // ── 新區域的路（直接寫座標，不拉伸）：穿過緩衝帶與關卡，伸進新區域一小段 ──
  // 北方山道：月泉北邊往北爬上星見高原
  { id: 'pass_north', width: 1.9, points: raw([1, -104.5], [-1, -112], [-1, -119.5], [3, -127], [9, -136], [14, -145], [15, -156], [12, -166]) },
  // 東方街道：接著舊的東路（盡頭 (71, 2)）往東進古堡荒原
  { id: 'road_east', width: 2, points: raw([66, 2.6], [78, 3.6], [90, 4], [102, 3], [114, -1], [126, -8]) },
  // 海岸小徑：從古堡荒原南側往南走到星砂海岸
  { id: 'path_coast', width: 1.8, points: raw([140, 8], [143, 20], [143, 30], [142, 42], [141, 55], [138, 68]) },
  // 西方林道：接著森林西路（盡頭 (−37, 11.2)）往西進世界巨樹
  { id: 'road_west', width: 1.8, points: raw([-37, 11.2], [-46, 15.5], [-55, 19.5], [-66, 21], [-80, 20], [-94, 19], [-108, 16], [-120, 10]) },
]

// ── 橋：道路與河流交會處；locked 的橋要從對岸放下（解鎖捷徑） ──
export interface BridgeDef {
  id: string
  x: number
  z: number
  /** 橋面方向（沿道路，弧度，0 = +Z） */
  rot: number
  len: number
  /** 橋面半寬 */
  hw: number
  style: 'stone' | 'wood' | 'draw'
  locked?: boolean
}
/** 找出折線與河流最接近的點，當作橋的中心 */
function crossing(points: P2[]): { x: number; z: number; rot: number } {
  const c = new THREE.CatmullRomCurve3(points.map((p) => v(p.x, p.z)))
  let best = { d: Infinity, x: 0, z: 0, rot: 0 }
  const N = 400
  for (let i = 0; i <= N; i++) {
    const p = c.getPointAt(i / N)
    const d = Math.abs(p.z - riverZ(p.x))
    if (d < best.d) {
      const t = c.getTangentAt(i / N)
      best = { d, x: p.x, z: p.z, rot: Math.atan2(t.x, t.z) }
    }
  }
  return best
}
const NORTH_ROAD_PTS = pts([3, -13], [5.2, -19], [6, -27], [3.5, -35], [1.5, -43], [-1, -51], [0, -57])
export const BRIDGES: BridgeDef[] = [
  { id: 'main_bridge', ...crossing(NORTH_ROAD_PTS), len: 6.4, hw: 1.55, style: 'stone' },
  { id: 'west_bridge', ...crossing(TRAILS[1].points), len: 6, hw: 1.2, style: 'wood' },
  { id: 'east_bridge', ...crossing(TRAILS[3].points), len: 6, hw: 1.25, style: 'draw', locked: true },
]
/** 吊橋的絞盤在北岸（山谷那一側）：從山谷過來才能放下，之後就是石環 ↔ 星晶林的捷徑 */
export const DRAW_LEVER: P2 = (() => {
  const b = BRIDGES[2]
  // 橋面方向朝北（rot 指向道路前進方向 = 往北），絞盤放在北端旁邊
  const fx = Math.sin(b.rot)
  const fz = Math.cos(b.rot)
  const sgn = fz < 0 ? 1 : -1
  return { x: b.x + fx * sgn * (b.len / 2 + 1.4) + fz * 1.6, z: b.z + fz * sgn * (b.len / 2 + 1.4) - fx * 1.6 }
})()
/** 南岸的告示牌：提醒玩家吊橋要從對岸放下 */
export const DRAW_NOTICE: P2 = (() => {
  const b = BRIDGES[2]
  const fx = Math.sin(b.rot)
  const fz = Math.cos(b.rot)
  const sgn = fz < 0 ? -1 : 1
  return { x: b.x + fx * sgn * (b.len / 2 + 1.2) - fz * 1.7, z: b.z + fz * sgn * (b.len / 2 + 1.2) + fx * 1.7 }
})()

// ── 各區地標 ──
/** 翠綠草原東側的風車 */
export const WINDMILL = { ...S(32.5, 16.5), rot: -0.9 }
/** 迷霧森林深處的古老巨木 */
export const ELDER_TREE = S(-32, -18.5)
/** 月晶洞窟以原山谷寶箱為原點，朝 +Z 開口。三片岩壁也供碰撞與視線檢查使用。 */
export const MOON_CAVE = S(-32, -69)
export const CAVE_WALLS = [
  { id: 'west', left: -5.6, right: -2.7, back: -2.5, front: 3.3 },
  { id: 'east', left: 2.7, right: 5.6, back: -2.5, front: 3.3 },
  { id: 'north', left: -5.6, right: 5.6, back: -4.6, front: -2.5 },
] as const
/** 沉浸模式可仰視的高地標，focusY 是前景樹木淡出檢查的高度。 */
export const TALL_LANDMARKS = [
  { ...WINDMILL, focusY: 5.72 },
  { ...ELDER_TREE, focusY: 6.6 },
  { ...MOON_CAVE, focusY: 4.3 },
]
export const LOOK_UP_RANGE = 28
/** 古代石環一帶散落的斷牆與倒下的石柱 */
export interface RuinPiece {
  x: number
  z: number
  rot: number
  kind: 'wall' | 'column'
  len: number
  h: number
}
export const RUIN_PIECES: RuinPiece[] = [
  { ...S(20.5, -24), rot: 0.4, kind: 'wall', len: 3.2, h: 1.6 },
  { ...S(33.5, -14), rot: 1.3, kind: 'wall', len: 2.6, h: 1.2 },
  { ...S(33, -30), rot: -0.5, kind: 'wall', len: 3.6, h: 2 },
  { ...S(19.5, -15.5), rot: 0.9, kind: 'column', len: 3.4, h: 0.5 },
  { ...S(31.5, -35.2), rot: 0.2, kind: 'column', len: 3, h: 0.5 },
  { ...S(35, -21.5), rot: 2.1, kind: 'column', len: 2.6, h: 0.5 },
  // 古堡荒原的斷牆與倒下的石柱（設計 5.5「大量岩石與斷牆」；直接寫座標，避開古堡的山丘與路）
  { x: 118, z: -12, rot: 0.3, kind: 'wall', len: 3.4, h: 1.8 },
  { x: 134, z: -50, rot: 1.4, kind: 'wall', len: 4, h: 2.2 },
  { x: 156, z: -84, rot: -0.3, kind: 'wall', len: 3.2, h: 1.5 },
  { x: 186, z: 8, rot: 0.9, kind: 'wall', len: 3.6, h: 2 },
  { x: 165, z: 14, rot: -0.7, kind: 'wall', len: 2.8, h: 1.3 },
  { x: 124, z: 12, rot: 2.2, kind: 'column', len: 3.2, h: 0.5 },
  { x: 140, z: -76, rot: 0.6, kind: 'column', len: 2.8, h: 0.5 },
  { x: 198, z: -60, rot: 1.9, kind: 'column', len: 3, h: 0.5 },
]
/** 村子的路燈（晚點可以做夜晚） */
export const LAMPS: P2[] = pts([-3.8, -2.6], [3.8, -2.4], [-6.6, -13.8], [6.8, -14.2], [4.2, -24.8], [8.2, -24.6])

/** 營火（復活點）：在野外倒下時，隊伍會在最近、已經解鎖的營火醒來；星光村的復活點是出生點 */
export interface CampfireDef {
  id: string
  name: string
  x: number
  z: number
  /** 劇情進度到這一步才解鎖（也才會出現） */
  from: 'talk' | 'c2_scout' | 'c2_done'
}
export const CAMPFIRES: CampfireDef[] = [
  { id: 'ruins', name: '石環營火', ...S(18.5, -7.5), from: 'talk' },
  { id: 'forest', name: '迷霧森林營火', ...S(-19, 9), from: 'talk' },
  { id: 'valley', name: '月光山谷營火', ...S(-1.5, -46.5), from: 'c2_scout' },
  // 新四區（直接寫座標）：在入口附近，離最近的營地至少 14 m；第二章完成（關卡開放的前提）後才出現
  { id: 'highland', name: '星見高原營火', x: 24, z: -160, from: 'c2_done' },
  { id: 'wasteland', name: '古堡荒原營火', x: 106, z: -8, from: 'c2_done' },
  { id: 'coast', name: '星砂海岸營火', x: 152, z: 68, from: 'c2_done' },
  { id: 'worldtree', name: '世界巨樹營火', x: -104, z: -2, from: 'c2_done' },
]

// ── 邊界：山壁與區域入口（之後新區域從這些入口接上） ──
export interface GateDef {
  id: string
  x: number
  z: number
  rot: number
  name: string
}
/**
 * 區域入口的關卡造型：南方街道盡頭（星光鎮城門）。
 * 原本東方街道盡頭也有一道（gate_east，(55.4, 2.8)），現在那裡接上東方街道緩衝帶，改由 FRONTIER_GATES 的 gate_wasteland 取代。
 */
export const ENTRANCES: GateDef[] = [{ id: 'gate_south', ...S(0.2, 36.2), rot: 0, name: '南方街道' }]

/**
 * 新區域的關卡（設計 5.6）：架在四條緩衝帶入口的窄口（6 m 寬）上。第二章完成、而且主角等級 ≥ minLevel 才開放（game/frontier.ts）。
 * rot 和 ENTRANCES 一樣：關卡本地 x 軸橫跨道路，本地 −z 朝向舊區域那一側（告示牌放在那一側）。窄口都是正南北或正東西向。
 */
export interface FrontierGateDef extends GateDef {
  /** 關卡後面的新區域 */
  region: RegionId
  /** 開放需要的主角等級（該區最低等級 − 2） */
  minLevel: number
}
export const FRONTIER_GATES: FrontierGateDef[] = [
  { id: 'gate_highland', region: 'highland', x: -1, z: -119.5, rot: Math.PI, minLevel: 13, name: '北方山道' },
  { id: 'gate_wasteland', region: 'wasteland', x: 60, z: 3, rot: Math.PI / 2, minLevel: 21, name: '東方街道' },
  { id: 'gate_coast', region: 'coast', x: 143, z: 28, rot: 0, minLevel: 29, name: '海岸小徑' },
  { id: 'gate_worldtree', region: 'worldtree', x: -60, z: 20, rot: -Math.PI / 2, minLevel: 39, name: '西方林道' },
]
/** 關卡半寬（擋路的範圍：窄口半寬 3 m 再多一點） */
export const GATE_HALF = 3.6
/** 關卡旁告示牌的位置：舊區域那一側（本地 −z）1.6 m、路的一邊 2 m，還在窄口裡 */
export function gateNotice(g: GateDef): P2 {
  const c = Math.cos(g.rot)
  const s = Math.sin(g.rot)
  const lx = 2
  const lz = -1.6
  return { x: g.x + lx * c + lz * s, z: g.z - lx * s + lz * c }
}

// ── 海：星砂海岸南、東兩側（設計 5.2）。不屬於任何區域，所以是可走範圍外；岸線就是海岸多邊形的邊 ──
/** 海的多邊形：岸線（由東北到西南）接上往外海延伸的大範圍 */
export const SEA: P2[] = [
  ...COASTLINE,
  { x: 100, z: 170 },
  { x: 80, z: 230 },
  { x: 110, z: 330 },
  { x: 260, z: 420 },
  { x: 460, z: 380 },
  { x: 520, z: 200 },
  { x: 470, z: 40 },
  { x: 330, z: 10 },
  { x: 250, z: 30 },
]
const SEA_BOX = polyBox(SEA)
/** 海面高度（地面是 0；海底從岸邊往外加深） */
export const SEA_LEVEL = -0.32
/** 點離海多遠：海上為負（離岸邊的距離取負），陸地為正；離海很遠時回傳 Infinity */
export function seaDist(x: number, z: number) {
  if (x < SEA_BOX.minX - 60 || x > SEA_BOX.maxX + 60 || z < SEA_BOX.minZ - 60 || z > SEA_BOX.maxZ + 60) return Infinity
  const d = distToPolygon(x, z, SEA)
  return pointInPolygon(x, z, SEA) ? -d : d
}
/** 點在可行走範圍（所有區域多邊形的聯集）外多遠（範圍內為負值）；實作在 regionShapes 的 edgeDist */
export const outsideWalk = edgeDist
/**
 * 新版城鎮在主線世界佔的範圍（南方街道盡頭往南）：這裡面地面整平、不放岩壁與樹，
 * 城牆、塔、屋頂由 scene/town2 的城外外觀畫出來。原版為 null。
 */
export const TOWN_WORLD_BOX = ACTIVE_LAYOUT ? boxToWorld(ACTIVE_LAYOUT, ACTIVE_LAYOUT.footprint) : null
/** 點離城鎮範圍多遠（範圍內為 0；沒有新版城鎮時為無限大） */
export function distToTown(x: number, z: number) {
  const b = TOWN_WORLD_BOX
  if (!b) return Infinity
  const dx = Math.max(b.minX - x, 0, x - b.maxX)
  const dz = Math.max(b.minZ - z, 0, z - b.maxZ)
  return Math.hypot(dx, dz)
}
/**
 * 地面高度：可行走範圍內永遠是 0；範圍外慢慢隆起成丘陵，看不到地面的盡頭（新版城鎮的範圍內整平）。
 * 海上是往外加深的海底；靠海的丘陵逐漸壓低成沙灘，岸邊才接得起來。
 */
export function groundHeight(x: number, z: number) {
  const out = outsideWalk(x, z)
  if (out <= 0) return 0
  const sea = seaDist(x, z)
  if (sea < 0) return -Math.min(3, -sea * 0.3)
  if (out < 7) return 0
  const town = Math.min(1, Math.max(0, (distToTown(x, z) - 3) / 14))
  if (town <= 0) return 0
  return town * hillHeight(x, z, out) * Math.min(1, sea / 30)
}
function hillHeight(x: number, z: number, out: number) {
  const k = Math.min(1, (out - 7) / 30)
  const n = Math.sin(x * 0.07 + 1.3) * Math.cos(z * 0.06 - 0.4) * 0.5 + 0.5
  // 河流流出地圖的地方保持低窪，河看起來一路流向遠方（只在河的東西兩端附近；再往外 riverZ 只是延用端點，不算數）
  const past = Math.max(RZ_MIN - x, x - RZ_MAX, 0)
  const rv = Math.max(Math.min(1, Math.max(0, (Math.abs(z - riverZ(x)) - 3) / 12)), Math.min(1, past / 15))
  return k * k * (5 + n * 12) * rv
}
// 邊界山壁（沿可行走範圍外側的岩壁）由 world/flora.ts 逐區塊生成，入口、河的出口、城鎮的留空規則在那裡。

// ── 遠景：山脈與三個遠方地標（之後可以逐步走過去探索） ──
export interface Peak {
  x: number
  z: number
  r: number
  h: number
  seed: number
  snow: boolean
}
/** 整個世界外框的中心（遠景地面、遠景山脈以它為中心） */
export const WORLD_CENTER = { x: (WORLD_BOX.minX + WORLD_BOX.maxX) / 2, z: (WORLD_BOX.minZ + WORLD_BOX.maxZ) / 2 }
const VISTA_TOWER = { x: 10, z: -205 }
/** 遠景山脈離任何區域多邊形至少多遠（山腳中心） */
export const PEAK_GAP = 60
export const PEAKS: Peak[] = []
{
  const rnd = mulberry32(31337)
  const N = 56
  // 從村子往北看星見塔的方向：那個方向的山壓低，塔的剪影才會在天空前面
  const VIEW = { x: 0, z: -15 }
  const ta = Math.atan2(VISTA_TOWER.z - VIEW.z, VISTA_TOWER.x - VIEW.x)
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + rnd() * 0.08
    const gap = PEAK_GAP + rnd() * 30 + (i % 2) * 18
    const r = (26 + rnd() * 20) * 1.25
    // 北邊（a ≈ -π/2）山最高，南邊低一些
    let h = (26 + rnd() * 22 + Math.max(0, -Math.sin(a)) * 34) * 1.4
    const seed = i * 97 + 13
    // 從世界中心沿這個方向往外走，停在離所有區域都夠遠的地方（世界不是長方形，各方向的距離不同）
    let x = WORLD_CENTER.x
    let z = WORLD_CENTER.z
    for (let d = 120; d < 900; d += 4) {
      x = WORLD_CENTER.x + Math.cos(a) * d
      z = WORLD_CENTER.z + Math.sin(a) * d
      if (edgeDist(x, z) >= gap) break
    }
    // 海的方向不放山（海平線要空著）
    if (seaDist(x, z) < r) continue
    if (Math.abs(Math.atan2(Math.sin(Math.atan2(z - VIEW.z, x - VIEW.x) - ta), Math.cos(Math.atan2(z - VIEW.z, x - VIEW.x) - ta))) < 0.15) h = Math.min(h, 45)
    PEAKS.push({ x, z, r, h, seed, snow: h > 72 })
  }
  // 新版城鎮在南邊：山腳不能壓到城牆，往外推到離城鎮 26 m 以外
  if (TOWN_WORLD_BOX)
    for (const p of PEAKS) {
      const dx = p.x - WORLD_CENTER.x
      const dz = p.z - WORLD_CENTER.z
      const len = Math.hypot(dx, dz)
      for (let k = 0; k < 80 && distToTown(p.x, p.z) < p.r + 26; k++) {
        p.x += (dx / len) * 2
        p.z += (dz / len) * 2
      }
    }
  // 推完之後再檢查一次：山腳中心一定要離所有區域 60 m 以上
  for (let i = PEAKS.length - 1; i >= 0; i--) if (edgeDist(PEAKS[i].x, PEAKS[i].z) < PEAK_GAP) PEAKS.splice(i, 1)
}
/**
 * 三個遠景地標，現在是真的地點（設計 5.1）：星見高原北端的星見塔、古堡荒原東側的古堡遺跡、巨樹區中央的世界巨樹。
 * 遠處是常駐的低細節版本，走到 60 m 內換成近景版本（scene/Vista.tsx）；碰撞在 world.ts。
 * 古堡縮成 0.8 倍，荒原裡繞著山丘還有路可走。
 */
export const VISTA = {
  tower: { ...VISTA_TOWER, base: 16, h: 24, name: '星見塔' },
  castle: { x: 170, z: -36, base: 16, scale: 0.8, rot: -1.3, name: '古堡遺跡' },
  giantTree: { x: -162, z: -2, h: 48, name: '世界巨樹' },
}
/** 古堡山丘的半軸（本地 x、z；山丘是壓扁的半球，再乘上 scale） */
export const CASTLE_HILL = { a: 38 * VISTA.castle.scale, b: 30 * VISTA.castle.scale, h: 16 * VISTA.castle.scale }
/** 星見塔底座台地在地面的半徑（圓台：底半徑 16、頂 9.6、從 y −2 到 10） */
export const TOWER_BASE_R = 16 - (16 - 9.6) * (2 / 12)
/** 世界巨樹樹幹在地面的半徑 */
export const GIANT_TRUNK_R = 7 * 1.1
