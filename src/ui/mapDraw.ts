// 小地圖與大地圖共用的繪圖。地形分兩層：
//   - 整個世界的底圖（baseMap）：一張離屏畫布、只畫一次，每公尺 BASE_PPM 像素，總像素 ≤ 150 萬；大地圖縮小看、小地圖放大看的後備。
//   - 細節瓦片（TILE 公尺見方、每公尺 TILE_PPM 像素）：放大看時（小地圖、大地圖的「目前區域」）才用，逐幀補畫、用過的留著（最多 TILE_MAX 塊）。
//   兩層用同一支 paintTerrain 畫，差別只有地面有沒有棋盤格質感。
//   - 小地圖：以主角為中心、跟著鏡頭轉（鏡頭前方永遠朝上），半徑約 30 公尺。
//   - 大地圖：整個世界、正北朝上，帶地名與標籤；可以縮放、拖曳（view 由 MapTab 管）；沒去過的區域蓋霧、只畫輪廓。
// 座標：世界 x 向右、z 向下（北方是 -z），與畫布座標方向一致，所以不用翻轉。
import { CLASSES } from '../data/classes'
import { distToPolygon, pointInPolygon, polyBox, type Box } from '../data/geo'
import { REGIONS, REGION_IDS, regionAt, type RegionId } from '../data/regions'
import { COASTLINE, REGION_SHAPES, WORLD_BOX } from '../data/regionShapes'
import {
  BRIDGES,
  CAMPFIRES,
  CASTLE_HILL,
  ELDER_TREE,
  ENTRANCES,
  FRONTIER_GATES,
  GIANT_TRUNK_R,
  PASS,
  RIDGE_X,
  RIDGE_Z,
  RIVER,
  RIVER_SPAN,
  SEA,
  TOWER_BASE_R,
  TOWN_WORLD_BOX,
  VISTA,
  WINDMILL,
  mulberry32,
  riverZ,
} from '../data/terrain'
import { WAYPOINTS, type WaypointDef } from '../data/waypoints'
import { AREA_BOSSES, CAMPS, HOUSES, PLAZA, RUINS, SPRING, GROVE, ROADS, distToAnyRoad } from '../data/world'
import { combat } from '../game/combat/state'
import { frontierOpen } from '../game/frontier'
import { progress, storyReached } from '../game/progress'
import { runtime } from '../game/runtime'
import { interactables, questTarget, sideTarget } from '../game/story'

/** 底圖解析度：每公尺幾個像素。整個世界約 450 × 410 m，2.5 → 約 120 萬像素（上限 150 萬） */
const BASE_PPM = 2.5
/** 底圖涵蓋的世界範圍：整個世界的外框多一圈（河流、城門、丘陵邊緣才畫得完整）；長寬取 4 的倍數，底圖像素才是整數 */
const PAD = 12
const ceil4 = (n: number) => Math.ceil(n / 4) * 4
export const MAP = {
  x0: Math.floor(WORLD_BOX.minX) - PAD,
  z0: Math.floor(WORLD_BOX.minZ) - PAD,
  w: ceil4(WORLD_BOX.maxX - WORLD_BOX.minX + PAD * 2 + 1),
  h: ceil4(WORLD_BOX.maxZ - WORLD_BOX.minZ + PAD * 2 + 1),
}
/** 底圖的像素上限（設計要求：整個世界的底圖 ≤ 150 萬像素） */
export const BASE_MAX_PIXELS = 1.5e6
/** 細節瓦片：邊長（公尺）、每公尺像素、最多留幾塊、一次畫面最多用幾塊（超過就只用底圖）、每幀最多花幾毫秒補畫 */
const TILE = 40
const TILE_PPM = 6
const TILE_MAX = 72
const TILE_VISIBLE_MAX = 42
const TILE_BUDGET_MS = 8
/** 瓦片多畫一圈（公尺），相鄰瓦片重疊，縮放時接縫才不會露出底圖 */
const TILE_MARGIN = 1
/** 小地圖看到的半徑（公尺） */
export const MINI_RADIUS = 30

export interface MapView {
  /** 畫面中心 */
  cx: number
  cy: number
  /** 每公尺幾個畫面像素 */
  s: number
  /** 地圖順時針旋轉的弧度（小地圖 = 鏡頭 yaw；大地圖 = 0） */
  a: number
  /** 對準畫面中心的世界座標 */
  px: number
  pz: number
}

export function project(v: MapView, x: number, z: number): [number, number] {
  const dx = x - v.px
  const dz = z - v.pz
  const c = Math.cos(v.a)
  const s = Math.sin(v.a)
  return [v.cx + v.s * (dx * c - dz * s), v.cy + v.s * (dx * s + dz * c)]
}

// ── 底圖 ─────────────────────────────────────────────
const hex = (h: string): [number, number, number] => {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const rgb = (c: number[]) => `rgb(${c[0] | 0}, ${c[1] | 0}, ${c[2] | 0})`

const HILL = '#4d7466'
const HILL_EDGE = '#3f6a58'
const SEA_COLOR = '#4f9fc9'
const SEA_FOAM = '#bfe9ff'
/** 可行走範圍外緣的深色邊（舊的 outsideWalk < 1.4 m）：多邊形描 2 × 1.4 m 寬的線，外半邊露在丘陵上 */
const EDGE_BAND = 1.4

// 道路、河、樹叢的點只算一次（底圖與每一塊瓦片都會畫）
let roadPts: { x: number; z: number }[][] | null = null
let riverPts: { x: number; z: number }[] | null = null
function geometry() {
  roadPts ??= ROADS.map((r) => r.curve.getSpacedPoints(Math.max(8, Math.ceil(r.curve.getLength() / 1.5))))
  riverPts ??= RIVER.curve.getPoints(440)
  return { roads: roadPts, river: riverPts }
}

/** 樹叢的顏色與密度（每個候選點被收下的機率）：森林、林道、山谷最密；沒寫的區域（村子、草原）不撒 */
const TREE_DOTS: Partial<Record<RegionId, [string, number]>> = {
  forest: ['rgba(46, 104, 70, 0.55)', 1],
  northwoods: ['rgba(46, 104, 70, 0.55)', 1],
  valley: ['rgba(46, 104, 70, 0.55)', 1],
  ruins: ['rgba(46, 104, 70, 0.55)', 0.4],
  pass_north: ['rgba(70, 118, 100, 0.55)', 0.3],
  highland: ['rgba(80, 130, 112, 0.5)', 0.3],
  road_east: ['rgba(80, 112, 60, 0.5)', 0.15],
  wasteland: ['rgba(96, 78, 56, 0.5)', 0.12],
  path_coast: ['rgba(60, 150, 90, 0.5)', 0.12],
  coast: ['rgba(60, 150, 90, 0.5)', 0.15],
  road_west: ['rgba(32, 84, 54, 0.6)', 1],
  worldtree: ['rgba(24, 72, 46, 0.6)', 1.1],
}
interface Dot {
  x: number
  z: number
  r: number
}
let dotGroups: { color: string; dots: Dot[] }[] | null = null
/** 樹叢散點（固定亂數種子），避開道路與河；回傳依顏色分組 */
function treeDots() {
  if (dotGroups) return dotGroups
  const rnd = mulberry32(4242)
  const by = new Map<string, Dot[]>()
  // 每個區域只在自己的外框裡撒：候選點數 = 外框面積 × 密度 ÷ 19，區域形狀佔外框的比例就是收下的比例，密度 1 的區域大約每 19 m² 一叢
  // （開機後第一次畫地圖才算，所以候選點要少：逐點問「在哪個區域」的做法冷啟動要 150～450 ms）
  for (const id of REGION_IDS) {
    const spec = TREE_DOTS[id]
    if (!spec) continue
    const b = REGIONS[id].box
    const tries = Math.round(((b.maxX - b.minX) * (b.maxZ - b.minZ) * spec[1]) / 19)
    for (let i = 0; i < tries; i++) {
      const x = b.minX + rnd() * (b.maxX - b.minX)
      const z = b.minZ + rnd() * (b.maxZ - b.minZ)
      const r = 0.9 + rnd() * 0.8
      if (!pointInPolygon(x, z, REGION_SHAPES[id]) || distToAnyRoad(x, z) < 1.2) continue
      if (x > RIVER_SPAN.minX - 4 && x < RIVER_SPAN.maxX + 4 && Math.abs(z - riverZ(x)) < 3) continue
      const list = by.get(spec[0])
      if (list) list.push({ x, z, r })
      else by.set(spec[0], [{ x, z, r }])
    }
  }
  dotGroups = [...by].map(([color, dots]) => ({ color, dots }))
  return dotGroups
}

/** 區域地面：兩色以公尺格子錯開（棋盤格，舊版逐像素的算法 (⌊x⌋ + ⌊z⌋) & 1）；底圖解析度太低就用平均色 */
const patterns = new Map<RegionId, CanvasPattern | null>()
function groundFill(g: CanvasRenderingContext2D, id: RegionId, texture: boolean): string | CanvasPattern {
  const [a, b] = REGIONS[id].palette.ground.map(hex)
  if (!texture) return rgb([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2])
  let p = patterns.get(id)
  if (p === undefined) {
    const c = document.createElement('canvas')
    c.width = c.height = TILE_PPM * 2
    const q = c.getContext('2d')!
    q.fillStyle = rgb(a)
    q.fillRect(0, 0, c.width, c.height)
    q.fillStyle = rgb(b)
    q.fillRect(TILE_PPM, 0, TILE_PPM, TILE_PPM)
    q.fillRect(0, TILE_PPM, TILE_PPM, TILE_PPM)
    p = g.createPattern(c, 'repeat')
    p?.setTransform(new DOMMatrix([1 / TILE_PPM, 0, 0, 1 / TILE_PPM, 0, 0]))
    patterns.set(id, p)
  }
  return p ?? rgb(a)
}

interface Rect {
  x0: number
  z0: number
  w: number
  h: number
}
const polyPath = (g: CanvasRenderingContext2D, poly: readonly { x: number; z: number }[]) => {
  g.beginPath()
  poly.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z)))
  g.closePath()
}

/**
 * 畫世界的一個矩形範圍（g 已經設成世界座標：每公尺 ppm 像素、原點在 rect 左上角）。
 * 先鋪丘陵與海、再逐區填地面，再畫河、道路、房屋與地標。
 */
function paintTerrain(g: CanvasRenderingContext2D, rect: Rect, texture: boolean) {
  const inRect = (x: number, z: number, pad = 0) => x > rect.x0 - pad && x < rect.x0 + rect.w + pad && z > rect.z0 - pad && z < rect.z0 + rect.h + pad
  g.lineCap = 'round'
  g.lineJoin = 'round'

  // 1) 可行走範圍外是深色丘陵；範圍外緣一圈更深；海（星砂海岸南、東）蓋在上面
  g.fillStyle = HILL
  g.fillRect(rect.x0, rect.z0, rect.w, rect.h)
  g.strokeStyle = HILL_EDGE
  g.lineWidth = EDGE_BAND * 2
  for (const id of REGION_IDS) {
    polyPath(g, REGION_SHAPES[id])
    g.stroke()
  }
  g.fillStyle = SEA_COLOR
  polyPath(g, SEA)
  g.fill()
  g.strokeStyle = SEA_FOAM
  g.lineWidth = 1.4
  g.beginPath()
  COASTLINE.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z)))
  g.stroke()

  // 2) 各區地面（多描一圈同色的線，相鄰區域的交界不會露出底色）
  g.lineWidth = 0.6
  for (const id of REGION_IDS) {
    const b = REGIONS[id].box
    if (b.maxX < rect.x0 || b.minX > rect.x0 + rect.w || b.maxZ < rect.z0 || b.minZ > rect.z0 + rect.h) continue
    const fill = groundFill(g, id, texture)
    g.fillStyle = fill
    g.strokeStyle = fill
    polyPath(g, REGION_SHAPES[id])
    g.fill()
    g.stroke()
  }
  if (TOWN_WORLD_BOX) {
    const t = TOWN_WORLD_BOX
    g.fillStyle = '#d8cdb8'
    g.fillRect(t.minX, t.minZ, t.maxX - t.minX, t.maxZ - t.minZ)
  }

  // 3) 樹叢
  for (const grp of treeDots()) {
    g.fillStyle = grp.color
    g.beginPath()
    for (const d of grp.dots) {
      if (!inRect(d.x, d.z, 2)) continue
      g.moveTo(d.x + d.r, d.z)
      g.arc(d.x, d.z, d.r, 0, Math.PI * 2)
    }
    g.fill()
  }

  const { roads, river } = geometry()
  const trace = (pts: { x: number; z: number }[]) => {
    g.beginPath()
    pts.forEach((p, i) => (i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z)))
  }

  // 4) 河流
  g.strokeStyle = '#4f9fc9'
  g.lineWidth = RIVER.hw * 2 + 1
  trace(river)
  g.stroke()
  g.strokeStyle = '#8fd4f6'
  g.lineWidth = RIVER.hw * 2
  trace(river)
  g.stroke()

  // 5) 道路（外框＋路面）與村子廣場
  for (let i = 0; i < ROADS.length; i++) {
    g.strokeStyle = '#b79f74'
    g.lineWidth = ROADS[i].width + 1
    trace(roads[i])
    g.stroke()
  }
  for (let i = 0; i < ROADS.length; i++) {
    g.strokeStyle = '#efdcae'
    g.lineWidth = ROADS[i].width + 0.3
    trace(roads[i])
    g.stroke()
  }
  g.fillStyle = '#efdcae'
  g.strokeStyle = '#b79f74'
  g.lineWidth = 0.5
  g.beginPath()
  g.arc(PLAZA.x, PLAZA.z, PLAZA.r, 0, Math.PI * 2)
  g.fill()
  g.stroke()

  // 6) 橋（吊橋放下前由動態層畫）
  for (const b of BRIDGES) {
    if (b.locked || !inRect(b.x, b.z, 10)) continue
    g.save()
    g.translate(b.x, b.z)
    g.rotate(-b.rot)
    g.fillStyle = b.style === 'stone' ? '#bdb5a6' : '#a67c52'
    g.strokeStyle = '#6e5a42'
    g.lineWidth = 0.35
    g.fillRect(-b.hw - 0.2, -b.len / 2, b.hw * 2 + 0.4, b.len)
    g.strokeRect(-b.hw - 0.2, -b.len / 2, b.hw * 2 + 0.4, b.len)
    g.restore()
  }

  // 7) 房屋（屋頂顏色）
  for (const h of HOUSES) {
    g.fillStyle = h.roof
    g.strokeStyle = 'rgba(60, 40, 30, 0.7)'
    g.lineWidth = 0.35
    g.fillRect(h.x - h.w / 2, h.z - h.d / 2, h.w, h.d)
    g.strokeRect(h.x - h.w / 2, h.z - h.d / 2, h.w, h.d)
  }

  // 8) 北方山脊（中間留隘口缺口）
  g.strokeStyle = '#a39c8e'
  g.lineWidth = 2.4
  const gap = PASS.halfGap + 0.4
  for (const [x0, x1] of [
    [RIDGE_X.min, PASS.x - gap],
    [PASS.x + gap, RIDGE_X.max],
  ]) {
    g.beginPath()
    g.moveTo(x0, RIDGE_Z)
    g.lineTo(x1, RIDGE_Z)
    g.stroke()
  }

  // 9) 古代石環、月泉、星晶林
  g.fillStyle = 'rgba(225, 216, 190, 0.9)'
  g.strokeStyle = '#8f8670'
  g.lineWidth = 0.6
  g.beginPath()
  g.arc(RUINS.x, RUINS.z, RUINS.r + 0.6, 0, Math.PI * 2)
  g.fill()
  g.stroke()
  g.fillStyle = '#9fe0e8'
  g.strokeStyle = '#5fb4c4'
  g.beginPath()
  g.arc(SPRING.x, SPRING.z, SPRING.r, 0, Math.PI * 2)
  g.fill()
  g.stroke()
  g.fillStyle = 'rgba(190, 236, 255, 0.85)'
  g.strokeStyle = '#7fc8e8'
  g.beginPath()
  g.arc(GROVE.x, GROVE.z, GROVE.r, 0, Math.PI * 2)
  g.fill()
  g.stroke()

  // 10) 新區域的大地標：星見塔的台地、古堡的山丘、世界巨樹
  g.fillStyle = 'rgba(225, 216, 190, 0.95)'
  g.strokeStyle = '#8f8670'
  g.lineWidth = 0.7
  g.beginPath()
  g.arc(VISTA.tower.x, VISTA.tower.z, TOWER_BASE_R, 0, Math.PI * 2)
  g.fill()
  g.stroke()
  g.fillStyle = 'rgba(140, 126, 104, 0.8)'
  g.beginPath()
  g.ellipse(VISTA.castle.x, VISTA.castle.z, CASTLE_HILL.a, CASTLE_HILL.b, -VISTA.castle.rot, 0, Math.PI * 2)
  g.fill()
  g.stroke()
  g.fillStyle = 'rgba(30, 96, 58, 0.85)'
  g.strokeStyle = '#1d4a2f'
  g.beginPath()
  g.arc(VISTA.giantTree.x, VISTA.giantTree.z, 15, 0, Math.PI * 2)
  g.fill()
  g.stroke()
  g.fillStyle = '#6b4a2e'
  g.beginPath()
  g.arc(VISTA.giantTree.x, VISTA.giantTree.z, GIANT_TRUNK_R, 0, Math.PI * 2)
  g.fill()
}

/** 整個世界的底圖（不快取；測試量時間用） */
export function buildBaseMap(): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.round(MAP.w * BASE_PPM)
  c.height = Math.round(MAP.h * BASE_PPM)
  const g = c.getContext('2d')!
  g.scale(BASE_PPM, BASE_PPM)
  g.translate(-MAP.x0, -MAP.z0)
  paintTerrain(g, { x0: MAP.x0, z0: MAP.z0, w: MAP.w, h: MAP.h }, false)
  return c
}

let baseCanvas: HTMLCanvasElement | null = null
export function baseMap(): HTMLCanvasElement {
  baseCanvas ??= buildBaseMap()
  return baseCanvas
}

// ── 細節瓦片 ─────────────────────────────────────────
const tiles = new Map<number, HTMLCanvasElement>()
const tileKey = (ix: number, iz: number) => ix * 4096 + iz
function renderTile(ix: number, iz: number): HTMLCanvasElement {
  const span = TILE + TILE_MARGIN * 2
  const c = document.createElement('canvas')
  c.width = c.height = Math.round(span * TILE_PPM)
  const g = c.getContext('2d')!
  const x0 = ix * TILE - TILE_MARGIN
  const z0 = iz * TILE - TILE_MARGIN
  g.scale(TILE_PPM, TILE_PPM)
  g.translate(-x0, -z0)
  paintTerrain(g, { x0, z0, w: span, h: span }, true)
  return c
}

/**
 * 畫出 box 範圍內的地形（g 已經設成世界座標）：先貼底圖，放大到看得出細節時再貼細節瓦片。
 * sPx = 目前每公尺幾個畫面像素。瓦片每幀最多花 TILE_BUDGET_MS 補畫（至少一塊），還沒畫好的先用底圖頂著。
 */
function drawTerrain(g: CanvasRenderingContext2D, box: Box, sPx: number) {
  const x0 = Math.max(box.minX, MAP.x0)
  const x1 = Math.min(box.maxX, MAP.x0 + MAP.w)
  const z0 = Math.max(box.minZ, MAP.z0)
  const z1 = Math.min(box.maxZ, MAP.z0 + MAP.h)
  if (x1 <= x0 || z1 <= z0) return
  g.drawImage(baseMap(), (x0 - MAP.x0) * BASE_PPM, (z0 - MAP.z0) * BASE_PPM, (x1 - x0) * BASE_PPM, (z1 - z0) * BASE_PPM, x0, z0, x1 - x0, z1 - z0)
  if (sPx < BASE_PPM * 1.3) return
  const ix0 = Math.floor(x0 / TILE)
  const ix1 = Math.floor((x1 - 1e-6) / TILE)
  const iz0 = Math.floor(z0 / TILE)
  const iz1 = Math.floor((z1 - 1e-6) / TILE)
  if ((ix1 - ix0 + 1) * (iz1 - iz0 + 1) > TILE_VISIBLE_MAX) return
  const end = performance.now() + TILE_BUDGET_MS
  let drew = false
  for (let iz = iz0; iz <= iz1; iz++)
    for (let ix = ix0; ix <= ix1; ix++) {
      const k = tileKey(ix, iz)
      let t = tiles.get(k)
      if (t) {
        tiles.delete(k) // 用過的移到最後（最近用到）
        tiles.set(k, t)
      } else {
        if (drew && performance.now() > end) continue
        t = renderTile(ix, iz)
        drew = true
        tiles.set(k, t)
        if (tiles.size > TILE_MAX) tiles.delete(tiles.keys().next().value as number)
      }
      g.drawImage(t, ix * TILE - TILE_MARGIN, iz * TILE - TILE_MARGIN, TILE + TILE_MARGIN * 2, TILE + TILE_MARGIN * 2)
    }
}

// ── 標記 ─────────────────────────────────────────────
const DARK = 'rgba(30, 22, 40, 0.85)'

function badge(g: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string, text?: string, stroke = DARK) {
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.fillStyle = fill
  g.fill()
  g.lineWidth = Math.max(1, r * 0.22)
  g.strokeStyle = stroke
  g.stroke()
  if (text) {
    g.fillStyle = '#fff'
    g.font = `900 ${Math.round(r * 1.25)}px system-ui, "Noto Sans TC", sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(text, x, y + r * 0.06)
  }
}
function label(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color = '#fff') {
  g.font = `800 ${size}px system-ui, "Noto Sans TC", sans-serif`
  g.textAlign = 'center'
  g.textBaseline = 'top'
  g.lineWidth = Math.max(2, size * 0.28)
  g.strokeStyle = 'rgba(30, 22, 40, 0.8)'
  g.lineJoin = 'round'
  g.strokeText(text, x, y)
  g.fillStyle = color
  g.fillText(text, x, y)
}
function arrowHead(g: CanvasRenderingContext2D, x: number, y: number, ang: number, size: number, fill: string, stroke = DARK) {
  g.save()
  g.translate(x, y)
  g.rotate(ang)
  g.beginPath()
  g.moveTo(0, -size)
  g.lineTo(size * 0.72, size * 0.78)
  g.lineTo(0, size * 0.36)
  g.lineTo(-size * 0.72, size * 0.78)
  g.closePath()
  g.fillStyle = fill
  g.fill()
  g.lineWidth = Math.max(1, size * 0.15)
  g.strokeStyle = stroke
  g.lineJoin = 'round'
  g.stroke()
  g.restore()
}
function star(g: CanvasRenderingContext2D, x: number, y: number, r: number, pulse: number, fill = '#ffd84a', line = '#7a4a00', glow = '255, 224, 120') {
  g.beginPath()
  g.arc(x, y, r * (1.5 + pulse * 0.7), 0, Math.PI * 2)
  g.fillStyle = `rgba(${glow}, ${0.32 - pulse * 0.22})`
  g.fill()
  g.beginPath()
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 ? r * 0.5 : r
    const a = -Math.PI / 2 + (i * Math.PI) / 5
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr)
  }
  g.closePath()
  g.fillStyle = fill
  g.fill()
  g.lineWidth = Math.max(1, r * 0.2)
  g.strokeStyle = line
  g.lineJoin = 'round'
  g.stroke()
}
/** 傳送石：青色菱形 */
const STONE_FILL = '#7fe0ff'
function stoneMark(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  g.beginPath()
  g.moveTo(x, y - r * 1.25)
  g.lineTo(x + r, y)
  g.lineTo(x, y + r * 1.25)
  g.lineTo(x - r, y)
  g.closePath()
  g.fillStyle = STONE_FILL
  g.fill()
  g.lineWidth = Math.max(1.2, r * 0.24)
  g.strokeStyle = '#1d4a78'
  g.lineJoin = 'round'
  g.stroke()
  g.beginPath()
  g.moveTo(x, y - r * 0.6)
  g.lineTo(x + r * 0.4, y)
  g.lineTo(x, y + r * 0.6)
  g.lineTo(x - r * 0.4, y)
  g.closePath()
  g.fillStyle = '#ffffff'
  g.fill()
}
/** 營火：橘色火焰 */
const FIRE_FILL = '#ff8a2a'
function fireMark(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  g.beginPath()
  g.moveTo(x, y - r * 1.3)
  g.quadraticCurveTo(x + r * 1.05, y - r * 0.1, x, y + r * 0.95)
  g.quadraticCurveTo(x - r * 1.05, y - r * 0.1, x, y - r * 1.3)
  g.closePath()
  g.fillStyle = FIRE_FILL
  g.fill()
  g.lineWidth = Math.max(1.2, r * 0.22)
  g.strokeStyle = '#7a2a00'
  g.lineJoin = 'round'
  g.stroke()
  g.beginPath()
  g.moveTo(x, y - r * 0.4)
  g.quadraticCurveTo(x + r * 0.45, y + r * 0.1, x, y + r * 0.6)
  g.quadraticCurveTo(x - r * 0.45, y + r * 0.1, x, y - r * 0.4)
  g.closePath()
  g.fillStyle = '#ffe27a'
  g.fill()
}

/** 地圖上的固定地標（有名字的地方） */
const LANDMARKS: { x: number; z: number; text: string; glyph: string; fill: string }[] = [
  { x: WINDMILL.x, z: WINDMILL.z, text: '風車', glyph: '風', fill: '#8fb8d8' },
  { x: ELDER_TREE.x, z: ELDER_TREE.z, text: '古老巨木', glyph: '樹', fill: '#4f9a62' },
  { x: VISTA.tower.x, z: VISTA.tower.z, text: VISTA.tower.name, glyph: '塔', fill: '#a9b4d8' },
  { x: VISTA.castle.x, z: VISTA.castle.z, text: VISTA.castle.name, glyph: '堡', fill: '#b09a76' },
  { x: VISTA.giantTree.x, z: VISTA.giantTree.z, text: VISTA.giantTree.name, glyph: '樹', fill: '#3f9a62' },
]

export interface RegionLabel {
  id: RegionId
  x: number
  z: number
  /** 等級範圍文字（例如 LV.4～7）；安全區與緩衝帶沒有 */
  levels: string | null
}
/** 區域名稱的位置：多邊形內離邊界最遠的點（每 2 m 取樣），區域形狀改了名稱會自己跟著移動 */
function labelSpot(id: RegionId): RegionLabel {
  const shape = REGION_SHAPES[id]
  const b = polyBox(shape)
  let best = { x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2, d: -1 }
  for (let x = b.minX + 1; x < b.maxX; x += 2)
    for (let z = b.minZ + 1; z < b.maxZ; z += 2) {
      if (!pointInPolygon(x, z, shape)) continue
      const d = distToPolygon(x, z, shape)
      if (d > best.d) best = { x, z, d }
    }
  const lv = REGIONS[id].levels
  return { id, x: best.x, z: best.z, levels: lv ? `LV.${lv[0]}～${lv[1]}` : null }
}
export const REGION_LABELS: RegionLabel[] = REGION_IDS.map(labelSpot)

// ── 探索：霧與標記的露出條件 ──────────────────────────────
/** 霧的顏色（RGB）：沒去過的區域蓋這個顏色 */
export const FOG: [number, number, number] = [150, 160, 186]
const FOG_ALPHA = 0.95
/** 玩家目前在哪個區域（大地圖側欄用） */
export const hereRegion = () => regionAt(runtime.player.x, runtime.player.z)
/** 這個區域是不是蓋著霧：沒去過（progress.regions 沒有）、而且人也不在裡面 */
export const regionFogged = (id: RegionId) => !progress.regions.includes(id) && id !== hereRegion()
/** 區域有關卡的話，關卡開了嗎（緩衝帶後面的新區域；舊區域沒有關卡） */
const gateOpenFor = (id: RegionId) => {
  const g = FRONTIER_GATES.find((q) => q.region === id)
  return !g || frontierOpen(g.id)
}
/** 這一點的標記能不能露出來：所在區域沒蓋霧、而且（新區域）關卡已經開了 */
export const revealed = (x: number, z: number) => {
  const id = regionAt(x, z)
  return !regionFogged(id) && gateOpenFor(id)
}
const unlockedStones = (): WaypointDef[] => WAYPOINTS.filter((w) => progress.waypoints.includes(w.id))
/** 已解鎖（劇情到了）的營火 */
const unlockedFires = () => CAMPFIRES.filter((c) => storyReached(c.from))

export interface DrawOpts {
  mode: 'mini' | 'full'
  /** 動畫時間（秒），任務星星的呼吸用 */
  time: number
  /** 大地圖：被點選、等著確認傳送的傳送石 */
  selected?: string | null
}

/** 目前任務目標在地圖上的位置（沒有就 null） */
export const mapQuestTarget = () => questTarget()

/** 大地圖的標記大小（畫面像素）：隨畫布大小；縮得很小（整個世界）時小一點，免得擠成一團 */
const fullUnit = (W: number, H: number) => Math.max(5.5, Math.min(W, H) / 62)
/** 放大到看得清楚的程度：標記旁邊才寫字（營地等級、名字）。
 * 以「整個世界」的縮放比（fitView）為準，不用標記大小：「目前區域」視角依區域長寬決定倍率（高的區域如巨樹倍率較小），
 * 但永遠 ≥ fitView × 1.6，所以只要比整個世界放大 1.5 倍以上就算放大，每一區、每種螢幕都畫出細節 */
const isZoomedIn = (v: MapView, W: number, H: number) => v.s >= fitView(W, H).s * 1.5

/** 小地圖：正北標記 N 的位置與大小（圓心在圓框邊上） */
function northMarker(v: MapView, size: number) {
  const r = Math.max(5, size * 0.05)
  const rr = size / 2 - r
  return { r, rr, x: v.cx + rr * Math.sin(v.a), y: v.cy - rr * Math.cos(v.a) }
}
/**
 * 小地圖：目標超出範圍時，指針貼在圓框邊緣（朝目標的方向）。
 * 正北剛好有目標時，指針會落在 N 標記底下被蓋住，這種情況往圓心縮一點、停在 N 的內側。
 */
function edgePointer(v: MapView, W: number, u: number, dx: number, dy: number): [number, number] {
  const d = Math.hypot(dx, dy) || 1
  const ps = u * 1.1
  const n = northMarker(v, W)
  let R = W / 2 - u * 1.9
  const at = (r: number): [number, number] => [v.cx + (dx / d) * r, v.cy + (dy / d) * r]
  const [x, y] = at(R)
  if (Math.hypot(x - n.x, y - n.y) < n.r + ps * 1.2) R = n.rr - n.r - ps * 1.5
  return at(R)
}

/** 把世界轉成畫面後畫出動態標記 */
export function drawMarkers(g: CanvasRenderingContext2D, v: MapView, o: DrawOpts, W: number, H: number) {
  const full = o.mode === 'full'
  const zoomed = !full || isZoomedIn(v, W, H)
  const u = (full ? fullUnit(W, H) : Math.max(3.2, W / 34)) * (zoomed ? 1 : 0.75) // 標記基本大小（畫面像素）
  const inView = (x: number, y: number, pad = 0) => (full ? x > -pad && y > -pad && x < W + pad && y < H + pad : Math.hypot(x - v.cx, y - v.cy) < W / 2 + pad)
  const unlocked = progress.unlocks.includes('east_bridge')
  // 大地圖：霧裡的、關卡沒開的標記不露出；小地圖看的是眼前的環境，只擋關卡沒開的新區域
  const shown = full ? revealed : (x: number, z: number) => gateOpenFor(regionAt(x, z))

  // 吊橋：放下前畫成虛線的缺口，放下後是橋
  for (const b of BRIDGES) {
    if (!b.locked || !shown(b.x, b.z)) continue
    const [x, y] = project(v, b.x, b.z)
    if (!inView(x, y, u * 3)) continue
    g.save()
    g.translate(x, y)
    g.rotate(-b.rot + v.a)
    const w = (b.hw * 2 + 0.4) * v.s
    const l = b.len * v.s
    if (unlocked) {
      g.fillStyle = '#a67c52'
      g.fillRect(-w / 2, -l / 2, w, l)
      g.strokeStyle = '#6e5a42'
      g.lineWidth = 1
      g.strokeRect(-w / 2, -l / 2, w, l)
    } else {
      g.strokeStyle = 'rgba(110, 90, 66, 0.9)'
      g.lineWidth = Math.max(1, v.s * 0.3)
      g.setLineDash([v.s * 0.9, v.s * 0.7])
      g.strokeRect(-w / 2, -l / 2, w, l)
      g.setLineDash([])
    }
    g.restore()
  }

  // 大地圖：區域名稱（名稱在多邊形中心、下面是等級範圍）；沒去過的區域名稱也寫，方便規劃要不要去
  if (full) {
    const here = hereRegion()
    // 縮得很小時（整個世界）村子、森林、石環的標籤會擠在一起：依序排（目前區域、野外、安全區、緩衝帶），
    // 撞到已經排好的就把字縮小，縮到最小還撞就不寫（目前區域一定寫）
    const rank = (id: RegionId) => (id === here ? 0 : REGIONS[id].kind === 'field' ? 1 : REGIONS[id].kind === 'safe' ? 2 : 3)
    const placed: [number, number, number, number][] = []
    const textW = (s: string, size: number) => {
      g.font = `800 ${size}px system-ui, "Noto Sans TC", sans-serif`
      return g.measureText(s).width
    }
    for (const r of [...REGION_LABELS].sort((a, b) => rank(a.id) - rank(b.id))) {
      const [x, y] = project(v, r.x, r.z)
      if (!inView(x, y, u * 6)) continue
      const name = REGIONS[r.id].name
      const base = u * (REGIONS[r.id].kind === 'road' ? 1.35 : 1.8)
      const fog = regionFogged(r.id)
      for (const k of zoomed ? [1] : [1, 0.8, 0.64]) {
        const size = base * k
        const w = Math.max(textW(name, size), r.levels ? textW(r.levels, size * 0.72) : 0) / 2 + 2
        const top = y - size * (r.levels ? 0.95 : 0.5)
        const rect: [number, number, number, number] = [x - w, top - 1, x + w, top + size * (r.levels ? 1.8 : 1.1)]
        const clash = placed.some((q) => rect[0] < q[2] && rect[2] > q[0] && rect[1] < q[3] && rect[3] > q[1])
        if (clash && !zoomed && !(r.id === here && k === 0.64)) continue
        placed.push(rect)
        label(g, name, x, top, size, r.id === here ? '#ffe9a8' : fog ? 'rgba(245,247,255,0.95)' : 'rgba(255,255,255,0.95)')
        if (r.levels) label(g, r.levels, x, y + size * 0.15, size * 0.72, r.id === here ? '#ffe9a8' : fog ? 'rgba(228,233,248,0.95)' : 'rgba(255,244,214,0.95)')
        break
      }
    }
  }

  // 地標
  for (const m of LANDMARKS) {
    if (!shown(m.x, m.z)) continue
    const [x, y] = project(v, m.x, m.z)
    if (!inView(x, y, u * 2)) continue
    badge(g, x, y, u * 0.95, m.fill, full && zoomed ? m.glyph : undefined)
    if (full && zoomed) label(g, m.text, x, y + u * 1.2, u * 1.4)
  }
  {
    const e = ENTRANCES[0]
    const [x, y] = project(v, e.x, e.z)
    if (inView(x, y, u * 2)) {
      badge(g, x, y, u * 1.15, '#e0a85a', full && zoomed ? '城' : undefined)
      if (full && zoomed) label(g, '星光鎮', x, y + u * 1.4, u * 1.5)
    }
  }

  // 怪物營地（大地圖：固定標示等級；小地圖改畫即時的怪物）、營火、傳送石
  if (full) {
    for (const c of CAMPS) {
      if (!shown(c.x, c.z)) continue
      const [x, y] = project(v, c.x, c.z)
      if (!inView(x, y, u * 4)) continue
      const elite = c.tier === 'elite'
      g.beginPath()
      g.arc(x, y, v.s * 3.2, 0, Math.PI * 2)
      g.fillStyle = elite ? 'rgba(255, 150, 60, 0.28)' : 'rgba(255, 80, 90, 0.26)'
      g.fill()
      g.lineWidth = 1
      g.strokeStyle = elite ? 'rgba(255, 150, 60, 0.9)' : 'rgba(255, 80, 90, 0.85)'
      g.setLineDash([3, 3])
      g.stroke()
      g.setLineDash([])
      if (zoomed) label(g, 'Lv' + c.level, x, y - u * 0.7, u * 1.35, '#fff3f3')
    }
    for (const b of AREA_BOSSES) {
      if (!shown(b.x, b.z)) continue
      const [x, y] = project(v, b.x, b.z)
      if (!inView(x, y, u * 4)) continue
      badge(g, x, y, u * 1.05, b.tier === 'boss' ? '#a85bf0' : '#f08a3c', b.tier === 'boss' ? '王' : '精')
      if (zoomed) label(g, b.name, x, y - u * 2.5, u * 1.3)
    }
    for (const c of unlockedFires()) {
      if (!shown(c.x, c.z)) continue
      const [x, y] = project(v, c.x, c.z)
      if (!inView(x, y, u * 3)) continue
      fireMark(g, x, y, u * 0.9)
      if (zoomed) label(g, c.name, x, y + u * 1.3, u * 1.3)
    }
    for (const w of unlockedStones()) {
      const [x, y] = project(v, w.x, w.z)
      if (!inView(x, y, u * 3)) continue
      if (o.selected === w.id) {
        g.beginPath()
        g.arc(x, y, u * 2, 0, Math.PI * 2)
        g.strokeStyle = '#fff'
        g.lineWidth = Math.max(2, u * 0.3)
        g.stroke()
      }
      stoneMark(g, x, y, u * 0.95)
      if (zoomed) label(g, `${REGIONS[w.region].name}傳送石`, x, y + u * 1.5, u * 1.3, '#d6f4ff')
    }
  }

  // 可互動物件：村長、商人、寶箱、調查點、待招募的夥伴
  for (const it of interactables()) {
    if (it.kind === 'notice') continue
    if (full && !zoomed) break // 整個世界的比例看不清楚這些小東西，放大才畫
    if (!shown(it.x, it.z)) continue
    const [x, y] = project(v, it.x, it.z)
    if (!inView(x, y, u * 2)) continue
    const text = full && zoomed
    switch (it.kind) {
      case 'elder':
        badge(g, x, y, u * 1.05, '#f2b134', it.marker ? '!' : '村')
        if (text) label(g, '村長', x, y + u * 1.3, u * 1.4)
        break
      case 'merchant':
        badge(g, x, y, u * 0.95, '#35b3a6', '商')
        if (text) label(g, '商人', x, y + u * 1.2, u * 1.4)
        break
      case 'companion':
        badge(g, x, y, u * 1.05, '#4aa3ff', '!')
        if (text) label(g, '夥伴', x, y + u * 1.3, u * 1.4)
        break
      case 'chest':
        g.fillStyle = '#ffc94a'
        g.strokeStyle = '#7a4a00'
        g.lineWidth = 1.2
        g.fillRect(x - u * 0.75, y - u * 0.55, u * 1.5, u * 1.1)
        g.strokeRect(x - u * 0.75, y - u * 0.55, u * 1.5, u * 1.1)
        if (text) label(g, '寶箱', x, y + u * 0.8, u * 1.3)
        break
      case 'lever':
        if (full) {
          badge(g, x, y, u * 0.85, '#9a8fa8', '轉')
          if (text) label(g, '絞盤', x, y + u * 1.1, u * 1.3)
        }
        break
      default: {
        // 石環祭壇、月光石碑、星晶簇、月泉：任務進行到那裡才亮成金色
        badge(g, x, y, u * 0.95, it.marker ? '#f2b134' : '#7f86d8', it.marker ? '!' : '◆')
        if (text) label(g, it.name, x, y + u * 1.2, u * 1.4)
      }
    }
  }

  // 小地圖：即時的怪物（紅＝一般、橘＝精英、紫＝Boss）
  if (!full) {
    const range = MINI_RADIUS + 3
    const hero = combat.units.find((q) => q.team === 'party')
    for (const e of combat.units) {
      if (e.team !== 'enemy' || !e.alive) continue
      if (Math.abs(e.x - v.px) > range || Math.abs(e.z - v.pz) > range) continue
      const [x, y] = project(v, e.x, e.z)
      if (!inView(x, y, 0)) continue
      const tier = e.tier
      const r = tier === 'boss' ? u * 1.05 : tier === 'elite' ? u * 0.85 : u * 0.6
      badge(g, x, y, r, tier === 'boss' ? '#a85bf0' : tier === 'elite' ? '#f08a3c' : '#ff5d6c', undefined, 'rgba(60, 10, 20, 0.85)')
      if (hero && hero.targetId === e.id) {
        g.beginPath()
        g.arc(x, y, r + u * 0.45, 0, Math.PI * 2)
        g.strokeStyle = '#fff'
        g.lineWidth = 1.5
        g.stroke()
      }
    }
  }

  // 任務目標：金色星星；小地圖超出範圍時貼在邊緣當指針
  const qt = questTarget()
  if (qt) {
    const pulse = (Math.sin(o.time * 4) + 1) / 2
    let [x, y] = project(v, qt.x, qt.z)
    if (full) star(g, x, y, u * 1.55, pulse)
    else {
      const dx = x - v.cx
      const dy = y - v.cy
      const d = Math.hypot(dx, dy)
      if (d > W / 2 - u * 1.9) {
        ;[x, y] = edgePointer(v, W, u, dx, dy)
        arrowHead(g, x, y, Math.atan2(dx, -dy), u * 1.1, '#ffd84a', '#7a4a00')
      } else star(g, x, y, u * 1.35, pulse)
    }
  }

  // 新夥伴：綠色星星（跟任務目標的金色星星分開）
  const st = sideTarget()
  if (st) {
    const pulse = (Math.sin(o.time * 4 + 1.5) + 1) / 2
    let [x, y] = project(v, st.x, st.z)
    if (full) {
      star(g, x, y, u * 1.55, pulse, '#7dffb0', '#0e5a3a', '125, 255, 176')
      label(g, st.name, x, y + u * 1.9, u * 1.4)
    } else {
      const dx = x - v.cx
      const dy = y - v.cy
      const d = Math.hypot(dx, dy)
      if (d > W / 2 - u * 1.9) {
        ;[x, y] = edgePointer(v, W, u, dx, dy)
        arrowHead(g, x, y, Math.atan2(dx, -dy), u * 1.1, '#7dffb0', '#0e5a3a')
      } else star(g, x, y, u * 1.35, pulse, '#7dffb0', '#0e5a3a', '125, 255, 176')
    }
  }

  // 隊友與主角
  const party = combat.units.filter((q) => q.team === 'party')
  for (let i = party.length - 1; i >= 0; i--) {
    const q = party[i]
    const cls = q.classId ? CLASSES[q.classId] : null
    const [x, y] = project(v, i === 0 ? runtime.player.x : q.x, i === 0 ? runtime.player.z : q.z)
    if (!inView(x, y, 0)) continue
    if (i > 0) {
      badge(g, x, y, u * 0.78, q.alive ? cls?.colors.primary ?? '#fff' : '#888', undefined, cls?.colors.accent ?? '#fff')
    } else {
      arrowHead(g, x, y, heroArrowAngle(runtime.player.facing, v.a), u * 1.75, '#ffffff', '#3a2c4a')
      g.beginPath()
      g.arc(x, y, u * 0.34, 0, Math.PI * 2)
      g.fillStyle = cls?.colors.primary ?? '#e8588a'
      g.fill()
    }
  }
}

/** 主角箭頭在畫面上的角度（從正上方順時針）：facing 是世界方向（0 = 南、π/2 = 東），再加上地圖旋轉 */
export const heroArrowAngle = (facing: number, mapRot: number) => Math.atan2(Math.sin(facing), -Math.cos(facing)) + mapRot

/** 小地圖：圓形、鏡頭前方朝上，畫面像素 size × size */
export function drawMini(g: CanvasRenderingContext2D, size: number, time: number) {
  const p = runtime.player
  const v: MapView = { cx: size / 2, cy: size / 2, s: size / 2 / MINI_RADIUS, a: runtime.cam.yaw, px: p.x, pz: p.z }
  g.clearRect(0, 0, size, size)
  g.save()
  g.beginPath()
  g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
  g.clip()
  g.fillStyle = '#2f4f48'
  g.fillRect(0, 0, size, size)
  g.save()
  g.translate(v.cx, v.cy)
  g.rotate(v.a)
  g.scale(v.s, v.s)
  g.translate(-v.px, -v.pz)
  const r = MINI_RADIUS + 3
  drawTerrain(g, { minX: v.px - r, maxX: v.px + r, minZ: v.pz - r, maxZ: v.pz + r }, v.s)
  g.restore()
  // 邊緣暗角，讓圓框看起來有深度
  const grad = g.createRadialGradient(v.cx, v.cy, size * 0.36, v.cx, v.cy, size / 2)
  grad.addColorStop(0, 'rgba(20, 16, 30, 0)')
  grad.addColorStop(1, 'rgba(20, 16, 30, 0.38)')
  g.fillStyle = grad
  g.fillRect(0, 0, size, size)
  drawMarkers(g, v, { mode: 'mini', time }, size, size)
  g.restore()
  // 正北標記 N（跟著地圖轉）
  const n = northMarker(v, size)
  badge(g, n.x, n.y, n.r, '#3c3050', 'N', 'rgba(255,255,255,0.7)')
}

// ── 大地圖：縮放與拖曳的視角 ─────────────────────────────
/** 大地圖的視角：每公尺幾個畫布像素、對準畫布中心的世界座標 */
export interface FullView {
  s: number
  px: number
  pz: number
}
/** 整個世界外框外多留的邊（公尺） */
const WORLD_VIEW_PAD = 6
const worldCenter = () => ({ x: (WORLD_BOX.minX + WORLD_BOX.maxX) / 2, z: (WORLD_BOX.minZ + WORLD_BOX.maxZ) / 2 })

/** 整個世界：縮放到剛好放得下，置中 */
export function fitView(W: number, H: number): FullView {
  const c = worldCenter()
  const s = Math.min(W / (WORLD_BOX.maxX - WORLD_BOX.minX + WORLD_VIEW_PAD * 2), H / (WORLD_BOX.maxZ - WORLD_BOX.minZ + WORLD_VIEW_PAD * 2))
  return { s, px: c.x, pz: c.z }
}
/** 最大放大倍率：短邊看到約 36 公尺 */
export const maxScale = (W: number, H: number) => Math.min(W, H) / 36
/** 目前區域：縮放到剛好放得下這個區域的外框（至少是整個世界的 1.6 倍、短邊不少於 60 公尺），置中在外框中心 */
export function regionView(W: number, H: number, id: RegionId): FullView {
  const b = REGIONS[id].box
  const pad = 14
  const fit = fitView(W, H).s
  const want = Math.min(W / (b.maxX - b.minX + pad), H / (b.maxZ - b.minZ + pad))
  const s = Math.max(fit * 1.6, Math.min(want, Math.min(W, H) / 60))
  return { s, px: (b.minX + b.maxX) / 2, pz: (b.minZ + b.maxZ) / 2 }
}
/** 把視角限制在合理範圍：倍率在「整個世界」與最大倍率之間，中心不能離開世界外框 */
export function clampView(W: number, H: number, v: FullView): FullView {
  const s = Math.max(fitView(W, H).s, Math.min(maxScale(W, H), v.s))
  return { s, px: Math.max(WORLD_BOX.minX, Math.min(WORLD_BOX.maxX, v.px)), pz: Math.max(WORLD_BOX.minZ, Math.min(WORLD_BOX.maxZ, v.pz)) }
}

let lastFull: MapView | null = null
/** 最近一次畫大地圖用的視角（點擊、測試要把世界座標換成畫布座標用） */
export const getFullView = (): MapView => lastFull ?? { cx: 0, cy: 0, s: 1, a: 0, px: 0, pz: 0 }

/** 沒去過的區域蓋霧：填霧色、畫輪廓（實線白邊＋內側虛線） */
function drawFog(g: CanvasRenderingContext2D, v: MapView) {
  for (const id of REGION_IDS) {
    if (!regionFogged(id)) continue
    g.beginPath()
    REGION_SHAPES[id].forEach((p, i) => {
      const [x, y] = project(v, p.x, p.z)
      if (i) g.lineTo(x, y)
      else g.moveTo(x, y)
    })
    g.closePath()
    g.fillStyle = `rgba(${FOG[0]}, ${FOG[1]}, ${FOG[2]}, ${FOG_ALPHA})`
    g.fill()
    g.lineJoin = 'round'
    g.strokeStyle = 'rgba(255, 255, 255, 0.92)'
    g.lineWidth = 2
    g.stroke()
  }
}

/** 大地圖：正北朝上；opts.view 沒給就是整個世界 */
export function drawFull(g: CanvasRenderingContext2D, W: number, H: number, time: number, opts: { view?: FullView; selected?: string | null } = {}): MapView {
  const fv = opts.view ?? fitView(W, H)
  const v: MapView = { cx: W / 2, cy: H / 2, s: fv.s, a: 0, px: fv.px, pz: fv.pz }
  lastFull = v
  g.clearRect(0, 0, W, H)
  g.fillStyle = HILL
  g.fillRect(0, 0, W, H)
  g.imageSmoothingQuality = 'high'
  g.save()
  g.translate(v.cx, v.cy)
  g.scale(v.s, v.s)
  g.translate(-v.px, -v.pz)
  const hw = W / 2 / v.s
  const hh = H / 2 / v.s
  drawTerrain(g, { minX: v.px - hw, maxX: v.px + hw, minZ: v.pz - hh, maxZ: v.pz + hh }, v.s)
  g.restore()
  drawFog(g, v)
  drawMarkers(g, v, { mode: 'full', time, selected: opts.selected }, W, H)
  return v
}

/** 點在大地圖上的哪一座已解鎖的傳送石（畫布像素座標，半徑 r 內最近的一座）；沒有就 null */
export function hitWaypoint(v: MapView, sx: number, sy: number, r: number): WaypointDef | null {
  let best: WaypointDef | null = null
  let bestD = r
  for (const w of unlockedStones()) {
    const [x, y] = project(v, w.x, w.z)
    const d = Math.hypot(x - sx, y - sy)
    if (d <= bestD) {
      best = w
      bestD = d
    }
  }
  return best
}
