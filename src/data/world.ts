// 主線地圖：星光村、翠綠草原、迷霧森林、古代石環、北境林道、月光山谷。
// 道路、房屋、營地、首領、空地與地標的固定資料，以及判斷「這裡能不能放裝飾」的保留區（isReserved）。
// 樹、草、花、石頭等裝飾不在這裡存成陣列：由 world/flora.ts 依區塊座標逐區塊生成，
// 碰撞體由 world/chunks.ts 的 chunkColliders 提供。河流、山脊、步道、地標的形狀定義在 terrain.ts。
import * as THREE from 'three'
import type { Species } from './enemies'
import { S, unstretch } from './layout'
import { REGION_NAME, regionAt, type RegionId } from './regions'
import { CORE_BOX } from './regionShapes'
import { FRONTIER_BOSSES, FRONTIER_CAMPS, FRONTIER_CHESTS, RESERVED_CLEARINGS } from './frontier'
import { TOWN_PORTAL, TOWN_SHELL_COLLIDERS } from './town'
import { WAYPOINTS } from './waypoints'
import {
  BRIDGES,
  CAMPFIRES,
  CAVE_WALLS,
  MOON_CAVE,
  CASTLE_HILL,
  DRAW_LEVER,
  DRAW_NOTICE,
  ELDER_TREE,
  FRONTIER_GATES,
  GATE_HALF,
  GIANT_TRUNK_R,
  LAMPS,
  TOWER_BASE_R,
  VISTA,
  gateNotice,
  type FrontierGateDef,
  PASS_ARCH,
  RIDGE_ROCKS,
  RUIN_PIECES,
  TRAILS,
  WALK,
  WINDMILL,
  distToRiver,
  distToTown,
  mulberry32,
  RIVER,
  RIVER_SAMPLES,
  riverZ,
} from './terrain'

export { REGION_NAME, regionAt, type RegionId }

export interface Vec2 {
  x: number
  z: number
}

/** 玩家可行走範圍的外框（整個世界）；實際能走的形狀是各區多邊形的聯集（regionShapes 的 inWalk / clampToWalk） */
export const BOUNDS = WALK
// 這個檔案裡的座標都寫舊座標，經 S（layout.ts 的 stretch）換成拉伸後的值：星光村外框內的點不動，村外距離 ×2；半徑、長度不乘
export const SPAWN: Vec2 = S(0, 6)
export const PLAZA = { x: 0, z: -9, r: 6 }

// ── 道路 ─────────────────────────────────────────────
export interface RoadDef {
  curve: THREE.CatmullRomCurve3
  width: number
}
const v = (x: number, z: number) => new THREE.Vector3(x, 0, z)
/** 道路的控制點：舊座標拉伸後 */
const sv = (x: number, z: number) => {
  const p = S(x, z)
  return v(p.x, p.z)
}
/** 最早的三條路 */
const LEGACY_ROADS: RoadDef[] = [
  {
    curve: new THREE.CatmullRomCurve3([sv(0, 44), sv(1.5, 30), sv(-2.5, 19), sv(1.2, 9), sv(0, 0), sv(-0.5, -6)]),
    width: 2.4,
  },
  {
    curve: new THREE.CatmullRomCurve3([sv(0, 0.5), sv(8, 2.5), sv(17, -0.5), sv(27, 2), sv(44, 0)]),
    width: 2,
  },
  // 第二章：從村子廣場往北穿過林帶，通往月光山谷深處的月泉
  {
    curve: new THREE.CatmullRomCurve3([sv(3, -13), sv(5.2, -19), sv(6, -27), sv(3.5, -35), sv(1.5, -43), sv(-1, -51), sv(0, -57)]),
    width: 2.2,
  },
]
/** 全部道路：舊路＋第一階段的步道與岔路 */
export const ROADS: RoadDef[] = [
  ...LEGACY_ROADS,
  ...TRAILS.map((t) => ({ curve: new THREE.CatmullRomCurve3(t.points.map((p) => v(p.x, p.z))), width: t.width })),
]
// 道路取樣點放進 8 m 的格子，查距離時只看自己與相鄰的格子（逐區塊生成裝飾時每個候選點都要查一次）
interface RoadSample {
  x: number
  z: number
  hw: number
}
const ROAD_CELL = 8
const roadBuckets = new Map<number, RoadSample[]>()
const roadKey = (ix: number, iz: number) => ix * 100003 + iz
for (const r of ROADS) {
  for (const p of r.curve.getSpacedPoints(Math.ceil(r.curve.getLength() / 0.6))) {
    const s = { x: p.x, z: p.z, hw: r.width / 2 }
    const k = roadKey(Math.floor(s.x / ROAD_CELL), Math.floor(s.z / ROAD_CELL))
    const list = roadBuckets.get(k)
    if (list) list.push(s)
    else roadBuckets.set(k, [s])
  }
}
/**
 * 到任一條道路（含廣場）邊緣的距離，負值代表在路上。
 * 距離超過約 6 m 時只保證回傳一個「很大」的值，不保證精確（呼叫端都只比對幾公尺內的門檻）。
 */
export const distToAnyRoad = (x: number, z: number) => {
  let best = Math.hypot(x - PLAZA.x, z - PLAZA.z) - PLAZA.r
  const ix = Math.floor(x / ROAD_CELL)
  const iz = Math.floor(z / ROAD_CELL)
  for (let i = ix - 1; i <= ix + 1; i++) {
    for (let j = iz - 1; j <= iz + 1; j++) {
      const list = roadBuckets.get(roadKey(i, j))
      if (!list) continue
      for (const s of list) {
        const d = Math.hypot(x - s.x, z - s.z) - s.hw
        if (d < best) best = d
      }
    }
  }
  return best
}


// ── 房屋 ─────────────────────────────────────────────
export interface HouseDef {
  x: number
  z: number
  w: number
  d: number
  wallH: number
  roofH: number
  wall: string
  roof: string
}
export const HOUSES: HouseDef[] = [
  { x: -10, z: -11, w: 5.2, d: 4.2, wallH: 2.5, roofH: 1.9, wall: '#fff3dc', roof: '#e8735a' },
  { x: 9.5, z: -12, w: 4.6, d: 4, wallH: 2.4, roofH: 1.8, wall: '#fdebd0', roof: '#5aa9e6' },
  { x: -1, z: -19.5, w: 6, d: 4.6, wallH: 2.8, roofH: 2.2, wall: '#fff8ec', roof: '#f2a65a' },
  { x: 14, z: -4.5, w: 4.2, d: 3.8, wallH: 2.3, roofH: 1.7, wall: '#f8efe0', roof: '#7bc67b' },
]

export const WELL: Vec2 = { x: 3.2, z: -10.5 }
export const SIGN: Vec2 = S(2.2, 2.6)
export const NPC_ELDER = { x: -2.6, z: -5.2, facing: 0.5, name: '莉莉安村長' }
export const MERCHANT = { x: 5.4, z: -5.4, facing: -0.6, name: '行商人波可' }

// ── 區域與事件地點（區域範圍定義在 regions.ts） ─────────
/** 山谷入口的月光石碑、東側的星晶林、最深處的月泉（第二章 Boss 戰場） */
export const STELE: Vec2 = S(4.2, -44.5)
export const GROVE = { ...S(25, -55), r: 5 }
export const SPRING = { ...S(0, -63), r: 5 }
/** 古代石環：地圖東北，Boss 戰場 */
export const RUINS = { ...S(27, -19), r: 6 }
export const RUIN_PILLARS: Vec2[] = Array.from({ length: 8 }, (_, i) => {
  const a = (i / 8) * Math.PI * 2 + Math.PI / 8
  return { x: RUINS.x + Math.cos(a) * RUINS.r, z: RUINS.z + Math.sin(a) * RUINS.r }
})
/** 三個招募事件的地點 */
export const EVENT_SPOTS = {
  meadow: S(17, 13),
  forest: S(-27, 6),
  ruins: S(21, -12.5),
}
/** 第二章的兩位夥伴（月光山谷）：藥師在蘑菇群附近採藥、暗殺者在西側追蹤狼群 */
export const VALLEY_SPOTS = {
  herb: S(6, -51),
  shadow: S(-17, -51),
}
export interface ChestDef {
  id: string
  x: number
  z: number
  rot: number
  /** 新四區的寶箱才有：獎勵的裝備等級用這個區域的等級上限（舊的四個寶箱沒有，跟著主角等級） */
  region?: RegionId
}
export const CHESTS: ChestDef[] = [
  { id: 'c_meadow', ...S(-3, 33), rot: 0 },
  { id: 'c_forest', ...S(-31, -9), rot: 1.2 },
  { id: 'c_ruins', ...S(34, -24), rot: -0.8 },
  { id: 'c_valley', ...MOON_CAVE, rot: 0.6 },
  ...FRONTIER_CHESTS,
]
// ── 怪物營地（只在村外；村子與出生點一帶是安全區） ──
export interface CampDef {
  id: string
  x: number
  z: number
  species: Species
  /** 營地裡怪物的名稱與顏色，依序輪流使用 */
  kinds: { name: string; color: string }[]
  /** 營地的等級（固定；營地裡每三隻有一隻 +1） */
  level: number
  /** 營地裡的怪物數量（2～4 隻，擠在一起，要一隻一隻拉） */
  count: number
  /** 精英營地：單獨一隻比較強的怪，重生比較慢 */
  tier?: 'normal' | 'elite'
}
export const SLIME_KINDS = [
  { name: '草原史萊姆', color: '#7ed957', crest: 'sprout' as const },
  { name: '水藍史萊姆', color: '#6ec3f4', crest: 'drop' as const },
  { name: '蜜桃史萊姆', color: '#ff9ec4', crest: 'blossom' as const },
]
const FOREST_GOBLIN = [{ name: '森林哥布林', color: '#7a9a4a' }]
const RUINS_GOBLIN = [{ name: '石環哥布林', color: '#9a8a6a' }]
const WOLF = [{ name: '月影幼狼', color: '#8fa6d8' }]
const SHROOM = [{ name: '孢子蘑菇', color: '#c98ad8' }]
const CRYSTAL = [{ name: '星晶魔靈', color: '#8fd8ff' }]
const BOAR = [{ name: '鐵牙野豬', color: '#ffffff' }]
const BAT = [{ name: '月翼蝠', color: '#ffffff' }]
const LIZARD = [{ name: '砂鱗蜥兵', color: '#ffffff' }]
const CRAB = [{ name: '裂岩甲蟹', color: '#ffffff' }]
/**
 * 翠綠草原是史萊姆，離村子越遠等級越高；迷霧森林與石環外圍是哥布林。
 * 等級是固定的（不跟著主角），要落在所屬區域的等級範圍內（regions.ts），而且營地裡每三隻有一隻 +1，所以三隻以上的營地等級最高只能到範圍上限 −1。
 * 座標是拉伸後的值，照分隔規則（設計 5.3）直接排：不同區域的營地中心相隔至少 40 m、營地離自己區域的邊界至少 10 m（world-qa 的 levels 區段會檢查）。
 * 原本用 S() 換算舊座標的營地不符合規則，所以改成直接寫座標；每個營地仍在原本的區域。
 */
export const CAMPS: CampDef[] = [
  // 翠綠草原（1～4）
  { id: 'm1', x: -6.5, z: 45, species: 'slime', kinds: SLIME_KINDS, level: 1, count: 3 },
  { id: 'm2', x: 10, z: 46, species: 'slime', kinds: SLIME_KINDS, level: 1, count: 3 },
  { id: 'm7', x: 9, z: 34, species: 'slime', kinds: SLIME_KINDS, level: 1, count: 2 },
  { id: 'm3', x: -6.5, z: 58, species: 'slime', kinds: SLIME_KINDS, level: 2, count: 4 },
  { id: 'm4', x: 9, z: 68, species: 'slime', kinds: SLIME_KINDS, level: 3, count: 4 },
  { id: 'm5', x: 40, z: 30, species: 'slime', kinds: SLIME_KINDS, level: 2, count: 4 },
  { id: 'm6', x: 37, z: 54, species: 'slime', kinds: SLIME_KINDS, level: 3, count: 4 },
  // 迷霧森林（4～7）：營地排在最西側，離草原的邊界（x = −17）夠遠
  { id: 'f1', x: -52, z: -10, species: 'goblin', kinds: FOREST_GOBLIN, level: 4, count: 3 },
  { id: 'f2', x: -50, z: 8, species: 'goblin', kinds: FOREST_GOBLIN, level: 5, count: 3 },
  { id: 'f3', x: -48, z: 46, species: 'goblin', kinds: FOREST_GOBLIN, level: 5, count: 4 },
  { id: 'f4', x: -49, z: 62, species: 'goblin', kinds: FOREST_GOBLIN, level: 6, count: 3 },
  // 古代石環（7～10）：營地排在東側，避開石環中央的 Boss 戰場與北境林道
  { id: 'r1', x: 55, z: -15, species: 'goblin', kinds: RUINS_GOBLIN, level: 7, count: 3 },
  { id: 'r2', x: 42, z: -37, species: 'goblin', kinds: RUINS_GOBLIN, level: 9, count: 3 },
  // 月光山谷（第二章，10～14）：幼狼成群、蘑菇放毒霧，兩側各有一隻遊蕩的星晶魔靈；營地都在北邊，離南界的河與北境林道的營地夠遠
  { id: 'v1', x: -12, z: -82, species: 'wolf', kinds: WOLF, level: 10, count: 3 },
  { id: 'v2', x: 16, z: -80, species: 'mushroom', kinds: SHROOM, level: 10, count: 3 },
  { id: 'v3', x: -30, z: -92, species: 'wolf', kinds: WOLF, level: 11, count: 4 },
  { id: 'v4', x: 20, z: -100, species: 'mushroom', kinds: SHROOM, level: 12, count: 3 },
  { id: 'v5', x: 14, z: -110, species: 'wolf', kinds: WOLF, level: 13, count: 3 },
  { id: 'v6', x: -32, z: -108, species: 'mushroom', kinds: SHROOM, level: 12, count: 4 },
  // 新怪物：野豬在迷霧森林深處、蜥兵守石環外圍、蝙蝠與甲蟹在山谷兩側
  { id: 'n1', x: -37, z: 0, species: 'boar', kinds: BOAR, level: 5, count: 2 },
  { id: 'n2', x: 55, z: -30, species: 'lizard', kinds: LIZARD, level: 8, count: 3 },
  { id: 'n3', x: -14, z: -100, species: 'bat', kinds: BAT, level: 12, count: 3 },
  { id: 'n4', x: 46, z: -82, species: 'crab', kinds: CRAB, level: 11, count: 2 },
  { id: 'v7', x: -45, z: -76, species: 'crystal', kinds: CRYSTAL, level: 11, count: 1, tier: 'elite' },
  { id: 'v8', x: 45, z: -108, species: 'crystal', kinds: CRYSTAL, level: 14, count: 1, tier: 'elite' },
  // 北境林道（9～11）：村子到山谷的路。山脊、河與森林、石環的邊界把它夾得很窄，兩個營地都排在中段。
  // 兩營地只隔 9 m（設計 5.3 規則 5 想拉開到 16 m 以上），但試過了：往西離河的邊界 < 10 m（規則 2），往東離石環的 r2、石環 Boss 不到 40 m（規則 1），
  // 林道這一小塊放不下 16 m 的間隔，所以維持原位（world-qa content 區段只印出距離，不要求）。
  { id: 'p1', x: -10.5, z: -35.5, species: 'wolf', kinds: WOLF, level: 9, count: 3 },
  { id: 'p2', x: -1.5, z: -35.5, species: 'boar', kinds: BOAR, level: 10, count: 2 },
  // 新四區（data/frontier.ts）：高原、荒原、海岸、巨樹各 8～9 個一般營地加 2 個精英
  ...FRONTIER_CAMPS,
]

export interface MonsterDef {
  id: string
  x: number
  z: number
  color: string
  name: string
  level: number
  species: Species
  tier: 'normal' | 'elite'
}
/** 營地內每隻怪物的出生點：繞著營地中心排成一圈（用固定亂數種子，每次載入都一樣） */
export const MONSTERS: MonsterDef[] = []
{
  const rnd = mulberry32(5150)
  const RING = [0, 0, 1.3, 1.9, 2.4]
  for (const c of CAMPS) {
    const phase = rnd() * Math.PI * 2
    for (let i = 0; i < c.count; i++) {
      const a = phase + (i / c.count) * Math.PI * 2
      const k = c.kinds[i % c.kinds.length]
      MONSTERS.push({
        id: `${c.id}-${i}`,
        x: c.x + Math.cos(a) * RING[c.count] + (rnd() - 0.5) * 0.6,
        z: c.z + Math.sin(a) * RING[c.count] + (rnd() - 0.5) * 0.6,
        color: k.color,
        name: k.name,
        level: c.level + (i % 3 === 2 ? 1 : 0),
        species: c.species,
        tier: c.tier ?? 'normal',
      })
    }
  }
}

// ── 區域首領：定期重生，可以反覆挑戰刷裝備 ──
export interface AreaBossDef {
  id: string
  name: string
  color: string
  tier: 'elite' | 'boss'
  species: Species
  x: number
  z: number
  /** 被擊敗後多少秒重生 */
  respawn: number
  /** 解鎖後第一次出現前的等待秒數 */
  firstDelay: number
  /** 固定等級（不跟著主角；落在所屬區域的等級範圍內） */
  level: number
  /** 訊息用的地點名稱 */
  place: string
}
export const AREA_BOSSES: AreaBossDef[] = [
  // 迷霧森林的精英：救出森林夥伴之後，會固定在森林深處徘徊
  { id: 'ab_forest', name: '迷霧史萊姆王子', color: '#8a7bd8', tier: 'elite', species: 'slime', ...S(-31, 14), respawn: 120, firstDelay: 30, level: 6, place: '迷霧森林' },
  // 石環 Boss：第一章打倒之後，每隔一段時間再度甦醒
  { id: 'ab_ruins', name: '史萊姆王', color: '#b06bff', tier: 'boss', species: 'slime', x: RUINS.x, z: RUINS.z - 2.5, respawn: 240, firstDelay: 60, level: 9, place: '古代石環' },
  // 第二章：星晶林的魔靈、月泉的靈鹿（殘留的星晶讓牠們一再失控）
  { id: 'ab_grove', name: '星晶魔靈・核', color: '#8fd8ff', tier: 'elite', species: 'crystal', x: GROVE.x, z: GROVE.z, respawn: 150, firstDelay: 40, level: 12, place: '星晶林' },
  { id: 'ab_spring', name: '苔蘚靈鹿', color: '#7cc98a', tier: 'boss', species: 'stag', x: SPRING.x, z: SPRING.z, respawn: 300, firstDelay: 60, level: 14, place: '月泉' },
  // 新四區：每區中段一隻精英首領、最深處一隻 Boss；所在區域的關卡開放後才會出現（story.ts 的 areaBossUnlocked）
  ...FRONTIER_BOSSES,
]

/** 這些範圍內不長樹與石頭 */
const CLEARINGS: { x: number; z: number; r: number }[] = [
  { ...RUINS, r: RUINS.r + 3 },
  { ...EVENT_SPOTS.meadow, r: 5 },
  { ...EVENT_SPOTS.forest, r: 5.5 },
  { ...EVENT_SPOTS.ruins, r: 3 },
  { ...VALLEY_SPOTS.herb, r: 3.5 },
  { ...VALLEY_SPOTS.shadow, r: 3.5 },
  { ...MERCHANT, r: 2.5 },
  ...CHESTS.map((c) => ({ x: c.x, z: c.z, r: 2.6 })),
  ...CAMPS.map((c) => ({ x: c.x, z: c.z, r: 4.2 })),
  ...AREA_BOSSES.map((b) => ({ x: b.x, z: b.z, r: 3.5 })),
  { ...SPRING, r: SPRING.r + 3.5 },
  { ...GROVE, r: GROVE.r + 1.5 },
  { ...STELE, r: 3.5 },
  // 新四區的預留空地：留給之後的採集點與委託目標
  ...RESERVED_CLEARINGS.map((c) => ({ x: c.x, z: c.z, r: c.r })),
]

/**
 * 安全區：星光村與出生點周圍。怪物不會追進來，隊伍在裡面也不能攻擊野怪。
 * 出生點周圍 9 m 是跨一段距離的區域（連接村子與出生點的草原），半徑要在舊座標量：
 * 點先換回拉伸前的位置，離（拉伸前的）出生點不到 SAFE_SPAWN_R 就是安全區，也就是舊圓拉伸後的像。
 */
export const SAFE_SPAWN_R = 9
const OLD_SPAWN = unstretch(SPAWN)
export function inSafeZone(x: number, z: number) {
  if (regionAt(x, z) === 'village') return true
  const p = unstretch({ x, z })
  return Math.hypot(p.x - OLD_SPAWN.x, p.z - OLD_SPAWN.z) < SAFE_SPAWN_R
}

function inHouseArea(x: number, z: number, pad: number) {
  return HOUSES.some((h) => Math.abs(x - h.x) < h.w / 2 + pad && Math.abs(z - h.z) < h.d / 2 + pad)
}
/** 固定位置的人物與物件（reservedBy 的 keep 類） */
const KEEP_CLEAR: Vec2[] = [SPAWN, WELL, SIGN, NPC_ELDER, ...MONSTERS]

// ── 裝飾的型別（逐區塊生成的程式在 world/flora.ts） ──
export interface TreeDef {
  x: number
  z: number
  s: number
  kind: 'round' | 'pine' | 'birch'
  color: string
  rot: number
}
/** 草、花、石頭、蕨類、邊界樹、星晶、蘑菇共用的小物件 */
export interface Tuft {
  x: number
  z: number
  s: number
  rot: number
  color: string
}

// ── 保留區：裝飾不能長在這裡（空地、地標、河、路…） ──
/** 新地形與地標佔用的範圍（樹、石頭不能長在這裡） */
const FEATURE_CLEAR: { x: number; z: number; r: number }[] = [
  ...RIDGE_ROCKS.map((b) => ({ x: b.x, z: b.z, r: b.r + 1 })),
  { ...WINDMILL, r: 4.2 },
  { ...ELDER_TREE, r: 4.5 },
  { ...MOON_CAVE, r: 7.5 },
  { x: MOON_CAVE.x, z: MOON_CAVE.z + 8.5, r: 6.8 },
  ...RUIN_PIECES.map((p) => ({ x: p.x, z: p.z, r: p.len / 2 + 1.2 })),
  ...LAMPS.map((p) => ({ ...p, r: 1 })),
  ...CAMPFIRES.map((p) => ({ x: p.x, z: p.z, r: 3 })),
  // 草原苔岩周圍留出鏡頭看向角色的空間，避免樹冠遮住初次解鎖的畫面。
  ...WAYPOINTS.map((p) => ({ x: p.x, z: p.z, r: p.id === 'wp_meadow' ? 8 : 2.5 })),
  { x: PASS_ARCH.x, z: PASS_ARCH.z, r: PASS_ARCH.span / 2 + 2 },
  ...BRIDGES.map((b) => ({ x: b.x, z: b.z, r: b.len / 2 + 2 })),
  { ...DRAW_LEVER, r: 2 },
  { ...DRAW_NOTICE, r: 1.6 },
  // 新區域的關卡與告示牌、三個遠景地標的地面範圍
  ...FRONTIER_GATES.map((g) => ({ x: g.x, z: g.z, r: 4 })),
  ...FRONTIER_GATES.map((g) => ({ ...gateNotice(g), r: 1.6 })),
  { x: VISTA.tower.x, z: VISTA.tower.z, r: TOWER_BASE_R + 3 },
  { x: VISTA.giantTree.x, z: VISTA.giantTree.z, r: GIANT_TRUNK_R + 4 },
  ...castleClear(),
]
export const inFeature = (x: number, z: number, pad = 0) => FEATURE_CLEAR.some((c) => Math.hypot(x - c.x, z - c.z) < c.r + pad)

// ── 裝飾的保留區：逐區塊生成裝飾時，每個候選點都用這裡判斷能不能放 ──
/** 每一類障礙要留的邊（公尺）；-Infinity 代表這一類不檢查 */
export interface ReserveMargins {
  /** 空地（營地、事件點、寶箱、首領、月泉、星晶林…）：離圓邊 */
  clear: number
  /** 新地形與地標佔用的範圍（山脊岩石、風車、斷牆、營火、橋、隘口…）：離圓邊 */
  feature: number
  /** 固定位置的人物與物件（出生點、井、告示牌、村長、營地怪物）：離中心 */
  keep: number
  /** 房屋：離外牆 */
  house: number
  /** 道路（含廣場）：離路邊 */
  road: number
  /** 河：離水邊 */
  river: number
  /** 新版城鎮範圍：離外框 */
  town: number
}
const uniformMargins = (pad: number): ReserveMargins => ({ clear: pad, feature: pad, keep: pad, house: pad, road: pad, river: pad, town: pad })

/** 圓形保留區，分三類；放進 8 m 的格子，查詢時只看附近 */
type Obstacle = { x: number; z: number; r: number; cat: 'clear' | 'feature' | 'keep' }
const POINT_R = 0.3
const OBSTACLES: Obstacle[] = [
  ...CLEARINGS.map((c): Obstacle => ({ ...c, cat: 'clear' })),
  ...FEATURE_CLEAR.map((c): Obstacle => ({ ...c, cat: 'feature' })),
  ...KEEP_CLEAR.map((p): Obstacle => ({ x: p.x, z: p.z, r: POINT_R, cat: 'keep' })),
]
const OBS_CELL = 8
/** 格子登記時多算的邊：margins 不能超過它 */
const OBS_PAD = 6
const obsBuckets = new Map<number, Obstacle[]>()
const obsKey = (ix: number, iz: number) => ix * 100003 + iz
for (const o of OBSTACLES) {
  for (let ix = Math.floor((o.x - o.r - OBS_PAD) / OBS_CELL); ix <= Math.floor((o.x + o.r + OBS_PAD) / OBS_CELL); ix++) {
    for (let iz = Math.floor((o.z - o.r - OBS_PAD) / OBS_CELL); iz <= Math.floor((o.z + o.r + OBS_PAD) / OBS_CELL); iz++) {
      const k = obsKey(ix, iz)
      const list = obsBuckets.get(k)
      if (list) list.push(o)
      else obsBuckets.set(k, [o])
    }
  }
}
/** 這個點離各類障礙的距離有沒有小於 margins（各類障礙留的邊可以不同，舊的樹、石頭、草的規則就是這樣組出來的） */
export function reservedBy(x: number, z: number, m: ReserveMargins) {
  const list = obsBuckets.get(obsKey(Math.floor(x / OBS_CELL), Math.floor(z / OBS_CELL)))
  if (list) for (const o of list) if (Math.hypot(x - o.x, z - o.z) < o.r + m[o.cat]) return true
  if (m.house > -Infinity && inHouseArea(x, z, m.house)) return true
  if (m.road > -Infinity && distToAnyRoad(x, z) < m.road) return true
  // 河是東西向、坡度很小：垂直距離遠大於門檻就不必精算
  if (m.river > -Infinity && Math.abs(z - riverZ(x)) < (m.river + RIVER.hw) * 1.2 + 1 && distToRiver(x, z) < m.river) return true
  return m.town > -Infinity && distToTown(x, z) < m.town
}
/** 所有類別留同樣的邊：pad = 0 代表「點本身」不能落在任何東西裡 */
export const isReserved = (x: number, z: number, pad: number) => reservedBy(x, z, uniformMargins(pad))

// ── 碰撞體（樹、石頭、星晶、蘑菇的碰撞不在這裡：逐區塊由 world/chunks.ts 的 chunkColliders 提供） ───────────────────────────────────────────
export type Collider =
  /** h：有高度的圓柱（瞭望塔），鏡頭防穿模會擋 */
  | { kind: 'circle'; x: number; z: number; r: number; h?: number }
  /** soft：鏡頭不因它拉近（改由建築淡出處理遮擋） */
  | { kind: 'box'; minX: number; maxX: number; minZ: number; maxZ: number; h: number; soft?: boolean }

export const COLLIDERS: Collider[] = [
  ...HOUSES.map(
    (h): Collider => ({
      kind: 'box',
      minX: h.x - h.w / 2,
      maxX: h.x + h.w / 2,
      minZ: h.z - h.d / 2,
      maxZ: h.z + h.d / 2,
      h: h.wallH + h.roofH,
    }),
  ),
  { kind: 'circle', x: WELL.x, z: WELL.z, r: 1.0 },
  { kind: 'circle', x: SIGN.x, z: SIGN.z, r: 0.25 },
  { kind: 'circle', x: NPC_ELDER.x, z: NPC_ELDER.z, r: 0.42 },
  { kind: 'circle', x: MERCHANT.x, z: MERCHANT.z, r: 0.42 },
  ...RUIN_PILLARS.map((p): Collider => ({ kind: 'circle', x: p.x, z: p.z, r: 0.6 })),
  ...CHESTS.map((c): Collider => ({ kind: 'circle', x: c.x, z: c.z, r: 0.5 })),
  ...CAVE_WALLS.map((w): Collider => ({
    kind: 'box', soft: true, h: 4.4,
    minX: MOON_CAVE.x + w.left, maxX: MOON_CAVE.x + w.right,
    minZ: MOON_CAVE.z + w.back, maxZ: MOON_CAVE.z + w.front,
  })),
  { kind: 'circle', x: STELE.x, z: STELE.z, r: 0.55 },
  ...terrainColliders(),
]

/** 第一階段地形的碰撞：河道（橋的位置留缺口）、山脊、地標 */
function terrainColliders(): Collider[] {
  const out: Collider[] = []
  const circle = (x: number, z: number, r: number) => out.push({ kind: 'circle', x, z, r })
  // 河只流過舊的六區（兩端流出六區的外框就是可走範圍外，新區域都離河口很遠）
  for (const p of RIVER_SAMPLES) {
    if (p.x < CORE_BOX.minX - 1.5 || p.x > CORE_BOX.maxX + 1.5) continue
    if (BRIDGES.some((b) => Math.hypot(p.x - b.x, p.z - b.z) < b.hw + RIVER.hw)) continue
    circle(p.x, p.z, RIVER.hw)
  }
  for (const b of RIDGE_ROCKS) circle(b.x, b.z, b.r * 0.82)
  circle(WINDMILL.x, WINDMILL.z, 1.6)
  circle(ELDER_TREE.x, ELDER_TREE.z, 1.7)
  for (const p of RUIN_PIECES) {
    // 旋轉的斷牆與倒下的石柱：沿長邊排一列小圓
    const n = Math.ceil(p.len / 0.6)
    for (let i = 0; i <= n; i++) {
      const t = (i / n - 0.5) * p.len
      circle(p.x + Math.cos(p.rot) * t, p.z - Math.sin(p.rot) * t, p.kind === 'wall' ? 0.34 : 0.42)
    }
  }
  for (const l of LAMPS) circle(l.x, l.z, 0.16)
  circle(PASS_ARCH.x - PASS_ARCH.span / 2, PASS_ARCH.z, 0.5)
  circle(PASS_ARCH.x + PASS_ARCH.span / 2, PASS_ARCH.z, 0.5)
  circle(DRAW_LEVER.x, DRAW_LEVER.z, 0.35)
  circle(DRAW_NOTICE.x, DRAW_NOTICE.z, 0.18)
  // 三個遠景地標現在走得到：星見塔的底座台地、世界巨樹的樹幹、古堡的山丘（h 讓鏡頭不穿進去）
  out.push({ kind: 'circle', x: VISTA.tower.x, z: VISTA.tower.z, r: TOWER_BASE_R, h: 10 })
  out.push({ kind: 'circle', x: VISTA.giantTree.x, z: VISTA.giantTree.z, r: GIANT_TRUNK_R + 0.1, h: 34 })
  out.push(...castleColliders())
  // 新版城鎮：城牆、塔、放大的城門（由城鎮配置表算出）
  out.push(...TOWN_SHELL_COLLIDERS)
  // 原版星光鎮城門（寬 11 m、深 2.6 m）：兩側門樓擋住，只有中間 2.6 m 寬的門洞能走
  for (const s of TOWN_PORTAL.enabled && !TOWN_SHELL_COLLIDERS.length ? [-1, 1] : []) {
    const a = TOWN_PORTAL.x + s * 1.3
    const b = TOWN_PORTAL.x + s * 5.5
    out.push({ kind: 'box', minX: Math.min(a, b), maxX: Math.max(a, b), minZ: TOWN_PORTAL.z - 1.3, maxZ: TOWN_PORTAL.z + 1.3, h: 6 })
  }
  return out
}

/** 古堡山丘本地座標 → 世界座標（山丘繞 y 軸轉 VISTA.castle.rot，和 scene/Vista.tsx 的 group 一樣） */
function castleToWorld(lx: number, lz: number): Vec2 {
  const c = Math.cos(VISTA.castle.rot)
  const s = Math.sin(VISTA.castle.rot)
  return { x: VISTA.castle.x + lx * c + lz * s, z: VISTA.castle.z - lx * s + lz * c }
}
/**
 * 古堡山丘的碰撞：沿山腳（往內縮 3.2 m）一圈 r 3 的圓，裡面沿長軸再塞幾個大圓填滿。
 * 擋住的範圍要留在看得到的山腳橢圓裡（尋路與移動再加約 0.44 m 的間隙，外緣最多超出山腳 0.25 m），不然玩家繞山會撞到空氣。
 * 大圓的半徑取「不超出橢圓的高」與「離長軸端點的距離」兩者較小的，長軸兩端才不會伸出山腳。
 */
function castleColliders(): Collider[] {
  const out: Collider[] = []
  const A = CASTLE_HILL.a - 3.2
  const B = CASTLE_HILL.b - 3.2
  const N = 64
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2
    out.push({ kind: 'circle', ...castleToWorld(A * Math.cos(t), B * Math.sin(t)), r: 3, h: 6 })
  }
  const A2 = CASTLE_HILL.a - 2.2
  const B2 = CASTLE_HILL.b - 2.2
  for (let k = -3; k <= 3; k++) {
    const lx = k * 6
    out.push({ kind: 'circle', ...castleToWorld(lx, 0), r: Math.min(B2 * Math.sqrt(1 - (lx / A2) ** 2), A2 - Math.abs(lx)) - 1, h: CASTLE_HILL.h })
  }
  return out
}
/** 古堡山丘不長樹與石頭：中間一個大圓、長軸兩端各一個 */
function castleClear() {
  const end = CASTLE_HILL.a - 12
  return [
    { ...castleToWorld(0, 0), r: CASTLE_HILL.b + 1 },
    { ...castleToWorld(end, 0), r: 13 },
    { ...castleToWorld(-end, 0), r: 13 },
  ]
}

/**
 * 會隨進度改變的碰撞：還沒放下的吊橋、還沒開放的新區域關卡（一個橫跨窄口的軟方塊＋告示牌）。
 * 解鎖或開放後呼叫 refreshGates，version 會加一，尋路網格看到版本變了就重建。
 * forColliders 每次都會整份檢查這張表，所以關卡只用一個方塊。
 */
export const DYNAMIC = { version: 0, list: [] as Collider[] }
/** 關卡的擋路方塊：窄口都是正南北或正東西向，方塊橫跨道路（本地 x 軸）、厚 1 m */
function gateBox(g: FrontierGateDef): Collider {
  const acrossX = Math.abs(Math.cos(g.rot)) > 0.5
  const hx = acrossX ? GATE_HALF : 0.5
  const hz = acrossX ? 0.5 : GATE_HALF
  return { kind: 'box', minX: g.x - hx, maxX: g.x + hx, minZ: g.z - hz, maxZ: g.z + hz, h: 1.6, soft: true }
}
/** unlocks：已解鎖的機關（吊橋）；openGates：已開放的新區域關卡 id（game/frontier.ts 算） */
export function refreshGates(unlocks: readonly string[], openGates: readonly string[]) {
  const list: Collider[] = BRIDGES.filter((b) => b.locked && !unlocks.includes(b.id)).map((b) => ({ kind: 'circle', x: b.x, z: b.z, r: b.hw + 0.9 }))
  for (const g of FRONTIER_GATES) {
    if (openGates.includes(g.id)) continue
    list.push(gateBox(g))
    list.push({ kind: 'circle', ...gateNotice(g), r: 0.18 })
  }
  DYNAMIC.list = list
  DYNAMIC.version++
}
refreshGates([], [])
