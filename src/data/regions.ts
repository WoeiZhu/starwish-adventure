// 區域定義：名稱、種類、等級、外框（由 regionShapes 的多邊形算出）、配色。之後新增區域只要在 regionShapes 畫多邊形、在這裡加一筆，
// 地面配色、道路色調、HUD 區域名稱、分區尋路都會跟著使用。
import { polyBox, type Box } from './geo'
import { REGION_SHAPES, regionAt, type RegionId } from './regionShapes'

export { regionAt, type RegionId }

export interface RegionPalette {
  /** 地面主色與變化色（用雜訊混合） */
  ground: [string, string]
  /** 道路顏色與路肩（外框）顏色 */
  road: [string, string]
  /** 草的色相範圍（HSL 的 h），用來替草叢重新上色 */
  grassHue: [number, number]
  grassLight: [number, number]
}

/**
 * 區域的植被：各種裝飾每 100 m² 的數量（「放得下的面積」，已扣掉空地、道路、河、房屋；
 * 數字是改成逐區塊生成之前，舊的全域亂數撒點在各區實測的結果），
 * 加上樹種比例與各種顏色。草的顏色由 palette 的色相與亮度範圍決定。
 */
export interface FloraConfig {
  trees: number
  rocks: number
  grass: number
  flowers: number
  ferns: number
  crystals: number
  shrooms: number
  /** 樹種的相對比例（不必加起來是 1） */
  treeKinds: { round: number; pine: number; birch: number }
  /** 圓樹與松樹的樹冠顏色（白樺固定用淺綠） */
  treeColors: string[]
  petals: string[]
  gems: string[]
  caps: string[]
  /** 石頭的兩種顏色（沒寫就是原本的灰色；依位置雜湊二選一） */
  rockColors?: [string, string]
  /** 樹的大小倍率（沒寫就是 1；巨樹區的巨木用） */
  treeScale?: number
}

export interface RegionDef {
  id: RegionId
  name: string
  /** 區域種類：field = 野外（放營地）、road = 緩衝帶（山道、林道，不放營地與首領）、safe = 安全區（星光村） */
  kind: 'field' | 'road' | 'safe'
  /** 怪物等級範圍（含兩端）；安全區為 null */
  levels: [number, number] | null
  /** 外框：由多邊形算出，分區尋路用的網格範圍 */
  box: Box
  palette: RegionPalette
  flora: FloraConfig
}

const GREENS = ['#58b368', '#6cc070', '#4fa860', '#7ccf7a', '#5db87a']
const TEAL = ['#3f8f7a', '#4a9c86', '#36806f', '#5aa58e', '#4d8f9c']
const MEADOW_PETALS = ['#ffffff', '#ffd6e7', '#fff3a3', '#c9b6ff', '#ffb38a']
const VALLEY_PETALS = ['#bfe9ff', '#d9c9ff', '#ffffff', '#9ff0e0']
const GEMS = ['#8fd8ff', '#b9a6ff', '#9ff0e0']
const CAPS = ['#d98ad8', '#f0a0c0', '#c4a0f0', '#e8b07a']
/** 沒有星晶與蘑菇的區域：密度 0，顏色欄位照樣填滿（不會用到） */
const NO_GLOW = { crystals: 0, shrooms: 0, gems: GEMS, caps: CAPS }
const LAWN_KINDS = { round: 0.7, pine: 0.3, birch: 0 }
// 新四區（設計 5.5）：高原偏白的草與雪白岩石、荒原黃褐色地面與深色枯樹、海岸沙地與珊瑚色星晶、巨樹區深綠地面與大量蕨類蘑菇
const SNOW_PINES = ['#5f8f7f', '#6c9c8a', '#7aa996', '#55856f']
const SNOW_PETALS = ['#ffffff', '#dfeaff', '#cfe0ff']
const FROST_GEMS = ['#d6efff', '#b8dcff', '#eef8ff']
const DEAD_TREES = ['#6b5a44', '#5e5040', '#7a6a4f', '#665238']
const DRY_PETALS = ['#e8c07a', '#d9a066', '#f0dca0']
const PALMS = ['#4fae6a', '#5dbb73', '#3f9e5f', '#6cc47a']
const SHELLS = ['#fff3e6', '#ffd9c9', '#ffe7a8']
const CORALS = ['#ff8f8f', '#ffa98a', '#ff9fc4']
const DEEP_GREENS = ['#2f6b45', '#3a7a4f', '#2a5f3e', '#457f52']
const ROOT_CAPS = ['#c98ad8', '#e8b07a', '#d98a6a', '#b6a0f0']

export const REGIONS: Record<RegionId, RegionDef> = {
  village: {
    id: 'village',
    name: '星光村',
    kind: 'safe',
    levels: null,
    box: polyBox(REGION_SHAPES.village),
    palette: { ground: ['#93d670', '#a3dc7c'], road: ['#efdcae', '#c9b88d'], grassHue: [0.25, 0.3], grassLight: [0.46, 0.58] },
    flora: { trees: 2.9, rocks: 1.7, grass: 46.7, flowers: 5.3, ferns: 0, ...NO_GLOW, treeKinds: LAWN_KINDS, treeColors: GREENS, petals: MEADOW_PETALS },
  },
  meadow: {
    id: 'meadow',
    name: '翠綠草原',
    kind: 'field',
    levels: [1, 4],
    box: polyBox(REGION_SHAPES.meadow),
    palette: { ground: ['#8fd36c', '#a2df7a'], road: ['#ecd9a8', '#cdb98a'], grassHue: [0.24, 0.3], grassLight: [0.44, 0.56] },
    flora: { trees: 3.6, rocks: 1.5, grass: 46.9, flowers: 4.9, ferns: 0, ...NO_GLOW, treeKinds: LAWN_KINDS, treeColors: GREENS, petals: MEADOW_PETALS },
  },
  forest: {
    id: 'forest',
    name: '迷霧森林',
    kind: 'field',
    levels: [4, 7],
    box: polyBox(REGION_SHAPES.forest),
    palette: { ground: ['#5e9e63', '#4f9060'], road: ['#b99f78', '#8d7a5c'], grassHue: [0.3, 0.38], grassLight: [0.3, 0.42] },
    flora: { trees: 5.2, rocks: 0.7, grass: 49, flowers: 5.7, ferns: 27.1, ...NO_GLOW, treeKinds: LAWN_KINDS, treeColors: GREENS, petals: MEADOW_PETALS },
  },
  ruins: {
    id: 'ruins',
    name: '古代石環',
    kind: 'field',
    levels: [7, 10],
    box: polyBox(REGION_SHAPES.ruins),
    palette: { ground: ['#b5c983', '#c6c88e'], road: ['#d9d2bf', '#a8a08c'], grassHue: [0.14, 0.2], grassLight: [0.5, 0.6] },
    flora: { trees: 3, rocks: 0, grass: 46.9, flowers: 6.5, ferns: 0, ...NO_GLOW, treeKinds: LAWN_KINDS, treeColors: GREENS, petals: MEADOW_PETALS },
  },
  northwoods: {
    id: 'northwoods',
    name: '北境林道',
    // 有自己的等級範圍和 2 個營地（world.ts 的 p1、p2），所以算野外；緩衝帶是沒有營地的 road（之後的山道、街道、小徑）
    kind: 'field',
    levels: [9, 11],
    box: polyBox(REGION_SHAPES.northwoods),
    palette: { ground: ['#79bd82', '#86c48c'], road: ['#d8cba4', '#ab9d7c'], grassHue: [0.3, 0.36], grassLight: [0.38, 0.5] },
    // 林道是一條窄帶，路、山脊岩石與河佔掉大半，放得下的地方種得很密（白樺為主）
    flora: { trees: 14.7, rocks: 3, grass: 43.7, flowers: 6.2, ferns: 0, ...NO_GLOW, treeKinds: { round: 0.4, pine: 0, birch: 0.6 }, treeColors: GREENS, petals: MEADOW_PETALS },
  },
  valley: {
    id: 'valley',
    name: '月光山谷',
    kind: 'field',
    levels: [10, 14],
    box: polyBox(REGION_SHAPES.valley),
    palette: { ground: ['#5fa69a', '#4f8f95'], road: ['#d6e4e8', '#9fb3bd'], grassHue: [0.36, 0.46], grassLight: [0.38, 0.5] },
    // 星晶林四周的一圈星晶是固定的地標，不算在 crystals 裡（flora.ts 另外放）
    flora: { trees: 5, rocks: 1.3, grass: 47.6, flowers: 6.5, ferns: 0, crystals: 2.8, shrooms: 2.5, treeKinds: { round: 0.35, pine: 0.65, birch: 0 }, treeColors: TEAL, petals: VALLEY_PETALS, gems: GEMS, caps: CAPS },
  },
  // ── 新四區與緩衝帶（加在最後：flora 的亂數種子用區域在 REGION_IDS 的位置，現有六區的裝飾才不會變） ──
  pass_north: {
    id: 'pass_north',
    name: '北方山道',
    kind: 'road',
    levels: null,
    box: polyBox(REGION_SHAPES.pass_north),
    palette: { ground: ['#a9c29f', '#b8ccae'], road: ['#e2ddd2', '#b0a898'], grassHue: [0.26, 0.33], grassLight: [0.55, 0.66] },
    flora: { trees: 2.5, rocks: 4, grass: 36, flowers: 1.5, ferns: 0, ...NO_GLOW, treeKinds: { round: 0, pine: 1, birch: 0 }, treeColors: SNOW_PINES, petals: SNOW_PETALS, rockColors: ['#e9edf1', '#d4dae2'] },
  },
  highland: {
    id: 'highland',
    name: '星見高原',
    kind: 'field',
    levels: [15, 22],
    box: polyBox(REGION_SHAPES.highland),
    palette: { ground: ['#d3e6cc', '#e2eedb'], road: ['#f1f2f4', '#c3cad1'], grassHue: [0.25, 0.33], grassLight: [0.68, 0.8] },
    flora: { trees: 3.2, rocks: 3, grass: 38, flowers: 2.5, ferns: 0, crystals: 0.6, shrooms: 0, treeKinds: { round: 0, pine: 0.85, birch: 0.15 }, treeColors: SNOW_PINES, petals: SNOW_PETALS, gems: FROST_GEMS, caps: CAPS, rockColors: ['#f2f4f7', '#dfe4ea'] },
  },
  road_east: {
    id: 'road_east',
    name: '東方街道',
    kind: 'road',
    levels: null,
    box: polyBox(REGION_SHAPES.road_east),
    palette: { ground: ['#b9c98a', '#c5c98f'], road: ['#e5d6aa', '#bca97f'], grassHue: [0.17, 0.24], grassLight: [0.46, 0.56] },
    flora: { trees: 2, rocks: 2.5, grass: 38, flowers: 3, ferns: 0, ...NO_GLOW, treeKinds: LAWN_KINDS, treeColors: GREENS, petals: MEADOW_PETALS },
  },
  wasteland: {
    id: 'wasteland',
    name: '古堡荒原',
    kind: 'field',
    levels: [23, 30],
    box: polyBox(REGION_SHAPES.wasteland),
    palette: { ground: ['#c7b07a', '#b9a06a'], road: ['#dccba0', '#a8936b'], grassHue: [0.1, 0.15], grassLight: [0.42, 0.52] },
    flora: { trees: 1.6, rocks: 6, grass: 22, flowers: 1, ferns: 0, ...NO_GLOW, treeKinds: { round: 0.5, pine: 0.5, birch: 0 }, treeColors: DEAD_TREES, petals: DRY_PETALS, rockColors: ['#a89c86', '#968a74'] },
  },
  path_coast: {
    id: 'path_coast',
    name: '海岸小徑',
    kind: 'road',
    levels: null,
    box: polyBox(REGION_SHAPES.path_coast),
    palette: { ground: ['#d7cc98', '#cfc28a'], road: ['#f0e3bd', '#c9b78f'], grassHue: [0.17, 0.23], grassLight: [0.5, 0.6] },
    flora: { trees: 1.2, rocks: 1.5, grass: 25, flowers: 2, ferns: 0, ...NO_GLOW, treeKinds: { round: 1, pine: 0, birch: 0 }, treeColors: PALMS, petals: SHELLS, rockColors: ['#e6dcc4', '#d4c7a8'] },
  },
  coast: {
    id: 'coast',
    name: '星砂海岸',
    kind: 'field',
    levels: [31, 40],
    box: polyBox(REGION_SHAPES.coast),
    palette: { ground: ['#eedfae', '#e6d39c'], road: ['#f6ecd2', '#cdbd96'], grassHue: [0.2, 0.26], grassLight: [0.5, 0.6] },
    flora: { trees: 1.5, rocks: 1, grass: 12, flowers: 1.5, ferns: 0, crystals: 1.2, shrooms: 0, treeKinds: { round: 1, pine: 0, birch: 0 }, treeColors: PALMS, petals: SHELLS, gems: CORALS, caps: CAPS, rockColors: ['#e6dcc4', '#d4c7a8'] },
  },
  road_west: {
    id: 'road_west',
    name: '西方林道',
    kind: 'road',
    levels: null,
    box: polyBox(REGION_SHAPES.road_west),
    palette: { ground: ['#55955f', '#4c8a58'], road: ['#ad9474', '#806c52'], grassHue: [0.3, 0.38], grassLight: [0.3, 0.42] },
    flora: { trees: 6, rocks: 0.7, grass: 48, flowers: 4, ferns: 18, ...NO_GLOW, treeKinds: { round: 0.6, pine: 0.4, birch: 0 }, treeColors: GREENS, petals: MEADOW_PETALS },
  },
  worldtree: {
    id: 'worldtree',
    name: '世界巨樹',
    kind: 'field',
    levels: [41, 50],
    box: polyBox(REGION_SHAPES.worldtree),
    palette: { ground: ['#3f7d4f', '#468556'], road: ['#9c8466', '#75644c'], grassHue: [0.31, 0.4], grassLight: [0.26, 0.38] },
    flora: { trees: 5, rocks: 0.8, grass: 48, flowers: 3, ferns: 30, crystals: 0, shrooms: 3.5, treeKinds: { round: 0.6, pine: 0.4, birch: 0 }, treeColors: DEEP_GREENS, petals: MEADOW_PETALS, gems: GEMS, caps: ROOT_CAPS, treeScale: 1.5 },
  },
}
export const REGION_IDS = Object.keys(REGIONS) as RegionId[]
export const REGION_NAME = Object.fromEntries(REGION_IDS.map((r) => [r, REGIONS[r].name])) as Record<RegionId, string>
