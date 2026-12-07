// 霧隱古堡（Boss 挑戰）：獨立地圖的資料。
// 素材在 public/models/mistveil-castle-v002/（tools/assets/build-castle.mjs 從 v002 原檔縮小產生）。
// 角色一律站在 y = 0，所以只開放平坦的庭院、城門與石橋；主堡前的階梯與平台有高度，不開放。
import { modelUrl } from './appearance'
import type { Species } from './enemies'
import { S } from './layout'
import type { GateVolume, Trigger } from './town'
import type { Collider } from './world'

export const CASTLE_NAME = '霧隱古堡'
const DIR = 'mistveil-castle-v002/'
export const CASTLE_ENV_URL = modelUrl(DIR + 'castle-environment.web.glb')
export const BARRACKS_URL = modelUrl(DIR + 'monster-barracks.web.glb')
/** 模型的庭院地面高度：整個環境往下移這麼多，地面才會在 y = 0 */
export const CASTLE_FLOOR = 0.17

// ── 進出 ──
/** 進城堡的落點：石橋上、城門外，面向城內（-Z） */
export const CASTLE_SPAWN = { x: 0, z: 40, facing: Math.PI }
/** 石橋南端：走進去就離開城堡 */
export const CASTLE_EXIT: Trigger = { x: 0, z: 47.6, r: 1.6, box: { minX: -2.9, maxX: 2.9, minZ: 46.6, maxZ: 48.6 } }
/** 石橋（城門外）是安全區：怪物不會追出來，可以在這裡整隊 */
export const CASTLE_SAFE_Z = 33.5
/** 入口的挑戰石碑：看進度、重新挑戰 */
export const CASTLE_STELE = { x: -2.1, z: 36.6 }
/** 主線世界（星光村）裡的傳送門，第一章完成後出現；離開城堡時回到門前 */
export const CASTLE_PORTAL = { ...S(6.5, 0), facing: -0.35, ret: { ...S(5.4, 2.3), facing: -0.35 } }

export const CASTLE_BOUNDS = { minX: -31, maxX: 31, minZ: -29, maxZ: 48.6 }
/** 怪物兵營（模型約 10×7 m，正面朝 +Z） */
export const BARRACKS = { x: 25, z: -26.3, w: 10, d: 7, h: 8.8 }
/** 城門擋住鏡頭時淡出的範圍與材質 */
export const CASTLE_GATE_VOLUME: GateVolume = { minX: -7.5, maxX: 7.5, minZ: 28, maxZ: 33.2, maxY: 10.6 }
export const CASTLE_GATE_MATERIAL = 'Material_0'

/** soft：鏡頭不會因為它拉近 */
const box = (minX: number, maxX: number, minZ: number, maxZ: number, h: number, soft = false): Collider => ({ kind: 'box', minX, maxX, minZ, maxZ, h, soft })
const circle = (x: number, z: number, r: number, h?: number): Collider => ({ kind: 'circle', x, z, r, h })

/** 碰撞：來自 v002 的 navigation.json（換成 Three 座標），加上城牆、橋邊、階梯與兵營 */
export const CASTLE_COLLIDERS: Collider[] = [
  // 主堡平台與階梯（有高度，不開放）
  box(-16.3, 16.3, -40, -14.2, 2.2, true),
  box(-8.3, 8.3, -14.4, -7.3, 0, true),
  box(-13.7, 13.7, -32.6, -15.3, 20),
  // 四面城牆：鏡頭也要擋住（不能是 soft），不然鏡頭會跑到牆外，整個畫面都是牆
  box(-40, -7.3, 29.2, 33.2, 8.2),
  box(7.3, 40, 29.2, 33.2, 8.2),
  box(-40, -33.8, -40, 33.2, 8.2),
  box(33.8, 40, -40, 33.2, 8.2),
  box(-40, 40, -40, -30, 8.2),
  // 城門墩（擋住鏡頭時淡出）
  box(-7.3, -2.7, 27.4, 33.2, 10, true),
  box(2.7, 7.3, 27.4, 33.2, 10, true),
  // 石橋兩側
  box(-40, -3.3, 33.2, 60, 0, true),
  box(3.3, 40, 33.2, 60, 0, true),
  // 塔樓
  ...[
    [-34, 30],
    [34, 30],
    [-34, -1],
    [34, -1],
    [-34, -32],
    [34, -32],
  ].map(([x, z]) => circle(x, z, 3.8, 14)),
  // 噴泉（中央的詛咒水晶）
  circle(0, 4, 5.02),
  // 五間店、兵營
  box(-26.95, -19.05, 11.88, 22.12, 7.5),
  box(-26.6, -19.4, -2.7, 6.7, 7),
  box(-27.15, -18.85, -17.33, -6.67, 8),
  box(19.42, 26.58, 11.63, 20.37, 6.9),
  box(19.4, 26.6, -5.7, 3.7, 7),
  box(BARRACKS.x - BARRACKS.w / 2, BARRACKS.x + BARRACKS.w / 2, BARRACKS.z - BARRACKS.d / 2, BARRACKS.z + BARRACKS.d / 2, BARRACKS.h),
  // 路燈
  ...[
    [-18.2, 14.8],
    [-18.5, -0.2],
    [-18.1, -14.2],
    [18, 13.8],
    [18.5, -3.2],
    [-11, 7],
    [11, 7],
    [-11, -9],
    [11, -9],
  ].map(([x, z]) => circle(x, z, 0.4)),
  // 火盆
  ...[
    [4.1, 44],
    [-5.8, 33.5],
    [5.8, 33.5],
    [-9, 17],
    [9, 17],
    [-15, 8],
    [15, 7],
    [-18.95, 20.9],
    [-19.3, 5.9],
    [-18.75, -8.1],
    [19.32, 19.9],
    [19.3, 2.9],
  ].map(([x, z]) => circle(x, z, 0.62)),
  // 物資箱
  box(-19, -17.5, 9.9, 11.9, 0.9, true),
  box(-19, -17.6, -4.7, -2.7, 0.9, true),
  box(-18.4, -17.2, -19.3, -17.4, 0.9, true),
  box(17.6, 19.2, 9.6, 11.6, 0.9, true),
  box(17.9, 19, -7.7, -5.7, 0.9, true),
  // 破旗、雨棚柱
  ...[
    [-11, 23],
    [12, 24],
    [-14, -5],
    [14, -4],
    [-27, -23],
  ].map(([x, z]) => circle(x, z, 0.3)),
  ...[
    [-16.5, 19.4],
    [-16.5, 14.6],
    [-16.85, 4.4],
    [-16.85, -0.4],
    [-16.3, -9.6],
    [-16.3, -14.4],
    [16.87, 18.4],
    [16.87, 13.6],
    [16.85, 1.4],
    [16.85, -3.4],
  ].map(([x, z]) => circle(x, z, 0.13)),
]

/** 尋路網格：由碰撞算出（格距 0.5 m，外擴 0.45 m） */
export const CASTLE_GRID = (() => {
  const cell = 0.5
  const R = 0.45
  const b = CASTLE_BOUNDS
  const nx = Math.ceil((b.maxX - b.minX) / cell)
  const nz = Math.ceil((b.maxZ - b.minZ) / cell)
  const blocked = new Uint8Array(nx * nz)
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = b.minX + (i + 0.5) * cell
      const z = b.minZ + (j + 0.5) * cell
      const hit = CASTLE_COLLIDERS.some((c) =>
        c.kind === 'circle' ? Math.hypot(x - c.x, z - c.z) < c.r + R : x > c.minX - R && x < c.maxX + R && z > c.minZ - R && z < c.maxZ + R,
      )
      blocked[j * nx + i] = hit ? 1 : 0
    }
  }
  return { cell, minX: b.minX, minZ: b.minZ, nx, nz, blocked }
})()

// ── Boss ──
export type CastleBossId = 'boar' | 'bat' | 'crab' | 'crystal' | 'lizard' | 'golem'
export interface CastleBossDef {
  id: CastleBossId
  name: string
  /** 守在哪裡（任務欄、石碑顯示） */
  place: string
  /** 一句話的打法提示 */
  hint: string
  species: Species
  /** 染色與光環的顏色 */
  color: string
  x: number
  z: number
  facing: number
  /** 比主角高幾級 */
  bonus: number
  /** 在一般 Boss 的生命、攻擊上再乘的倍率 */
  hp: number
  atk: number
  /** 半血狂暴時召喚的手下 */
  summon: { name: string; color: string; species: Species }
  /** 最終 Boss：其他 Boss 全部打倒後才出現 */
  final?: boolean
}

export const CASTLE_BOSSES: CastleBossDef[] = [
  {
    id: 'boar',
    name: '鐵牙豬王',
    place: '西市場',
    hint: '衝撞、踏地震波、獠牙橫掃輪流出；狂暴後連衝三次並留下火痕，別站在火上',
    species: 'boar',
    color: '#ff8a4c',
    // 離南面城牆遠一點，鏡頭才有空間
    x: -11.5,
    z: 14.2,
    facing: 0.6,
    bonus: 1,
    hp: 0.8,
    atk: 0.9,
    summon: { name: '鐵牙野豬', color: '#ffffff', species: 'boar' },
  },
  {
    id: 'bat',
    name: '夜翼領主',
    place: '東市場',
    hint: '音波和俯衝會打每位隊員腳下，回音會跟著人走；狂暴後先打吸血蝠，不然牠會一直回血',
    species: 'bat',
    color: '#9a6bff',
    x: 11.5,
    z: 14.2,
    facing: -0.6,
    bonus: 1,
    hp: 1.2,
    atk: 0.95,
    summon: { name: '月翼蝠', color: '#ffffff', species: 'bat' },
  },
  {
    id: 'crab',
    name: '裂岩巨蟹',
    place: '西廣場',
    hint: '地裂成一直線、旋轉成一圈；狂暴後縮殼時傷害大減，殼爆前離遠一點',
    species: 'crab',
    color: '#ff6a5a',
    x: -12.5,
    z: -1.5,
    facing: 0.9,
    bonus: 2,
    hp: 0.75,
    atk: 0.9,
    summon: { name: '裂岩甲蟹', color: '#ffffff', species: 'crab' },
  },
  {
    id: 'crystal',
    name: '幽晶魔核',
    place: '東廣場',
    hint: '紫色脈衝時躲進綠色安全圈；狂暴後先打連線的星晶碎靈，不然魔核很難打動',
    species: 'crystal',
    color: '#b06bff',
    x: 12.5,
    z: -1.5,
    facing: -0.9,
    bonus: 2,
    hp: 1.1,
    atk: 0.85,
    summon: { name: '星晶碎靈', color: '#8fd8ff', species: 'crystal' },
  },
  {
    id: 'lizard',
    name: '砂鱗督軍',
    place: '怪物兵營',
    hint: '威嚇時用暈眩或集火打斷，不然會召來援軍；旗手在時督軍更痛，先打旗手',
    species: 'lizard',
    color: '#ffb03a',
    // 離南邊的藥劑鋪遠一點，鏡頭才不會被店擋住
    x: 24.5,
    z: -19.4,
    facing: 0,
    bonus: 2,
    hp: 1.1,
    atk: 0.72,
    summon: { name: '砂鱗蜥兵', color: '#ffffff', species: 'lizard' },
  },
  {
    id: 'golem',
    name: '霧隱星核魔像',
    place: '主堡前',
    hint: '三階段換招：重擊、地裂、光束與追蹤落石；最後階段的自爆蝠停下來就快跑開',
    species: 'golem',
    color: '#8d5bff',
    x: 0,
    z: -4.3,
    facing: 0,
    bonus: 3,
    hp: 0.95,
    atk: 0.76,
    summon: { name: '幽光月翼蝠', color: '#b58cff', species: 'bat' },
    final: true,
  },
]
export const castleBoss = (id: string | null | undefined) => CASTLE_BOSSES.find((b) => b.id === id)
