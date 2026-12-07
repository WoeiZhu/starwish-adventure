// 新四區（星見高原、古堡荒原、星砂海岸、世界巨樹，設計 5.5）的內容：營地、精英、區域首領、寶箱、預留空地。
// world.ts 把這裡的資料併進 CAMPS／AREA_BOSSES／CHESTS／CLEARINGS；營火在 terrain.ts 的 CAMPFIRES，關卡在 FRONTIER_GATES。
// 座標直接寫世界座標，照分隔規則（設計 5.3，world-qa 的 levels／content 區段會檢查）排：
//   不同區域的營地中心相隔至少 40 m、營地離自己區域的邊界至少 10 m、同區的營地互相至少 16 m（一次只拉一個營地）；
//   緩衝帶沒有營地與首領，營地離星見塔、古堡山丘、世界巨樹與斷牆都有一段距離。
// 營地等級從入口往深處遞增（入口 = 關卡後面的區域邊界），涵蓋區域的等級範圍；三隻以上的營地每三隻有一隻 +1，所以營地最高只排到範圍上限 −1。
// 這個檔案只用型別引用 world.ts（world.ts 反過來引用這裡），不會形成執行期的循環。
import type { AreaBossDef, CampDef, ChestDef } from './world'
import type { RegionId } from './regionShapes'

type Kinds = CampDef['kinds']
// 顏色必須是 6 位數十六進位（enemyTint 遇到格式錯誤的字串會沿用上一個顏色）。
// 史萊姆直接用這個顏色；其他物種用「乘色」，所以挑色相和彩度明顯不同的顏色，明暗不重要。
// ── 星見高原：冰雪與星空 ──
const HL_SLIME: Kinds = [{ name: '霜雪史萊姆', color: '#bfe6ff' }]
const HL_WOLF: Kinds = [{ name: '高原雪狼', color: '#dbe7ff' }]
const HL_BAT: Kinds = [{ name: '夜空蝠', color: '#8f9cff' }]
const HL_CRYSTAL: Kinds = [{ name: '寒星魔靈', color: '#d0d8ff' }]
// ── 古堡荒原：鏽、灰燼與枯骨 ──
const WS_GOBLIN: Kinds = [{ name: '荒原哥布林', color: '#c9a24a' }]
const WS_BOAR: Kinds = [{ name: '鏽牙野豬', color: '#c46a3c' }]
const WS_SHROOM: Kinds = [{ name: '灰燼蘑菇', color: '#b59a86' }]
const WS_LIZARD: Kinds = [{ name: '骸骨蜥兵', color: '#e8e0c8' }]
// ── 星砂海岸：潮水與珊瑚 ──
const CS_SLIME: Kinds = [{ name: '潮汐史萊姆', color: '#4fd1c5' }]
const CS_CRAB: Kinds = [{ name: '礁岩甲蟹', color: '#ff8a6b' }]
const CS_BAT: Kinds = [{ name: '海霧蝠', color: '#9fd0d8' }]
const CS_CRYSTAL: Kinds = [{ name: '珊瑚魔靈', color: '#ff8fa8' }]
// ── 世界巨樹：深綠與樹根 ──
const WT_WOLF: Kinds = [{ name: '翠影狼', color: '#5fcf8a' }]
const WT_SHROOM: Kinds = [{ name: '根鬚蘑菇', color: '#b08a5a' }]
const WT_GOBLIN: Kinds = [{ name: '樹精哥布林', color: '#4a9a5a' }]
const WT_LIZARD: Kinds = [{ name: '古樹蜥兵', color: '#3f8a5a' }]

const elite = (id: string, x: number, z: number, species: CampDef['species'], kinds: Kinds, level: number): CampDef => ({ id, x, z, species, kinds, level, count: 1, tier: 'elite' })

export const FRONTIER_CAMPS: CampDef[] = [
  // 星見高原（15～22）：入口在南端 (15, −150)，往北越來越高；星見塔在 (10, −205)
  { id: 'hl1', x: 34, z: -172, species: 'slime', kinds: HL_SLIME, level: 15, count: 3 },
  { id: 'hl2', x: -8, z: -172, species: 'wolf', kinds: HL_WOLF, level: 15, count: 3 },
  { id: 'hl3', x: 66, z: -176, species: 'bat', kinds: HL_BAT, level: 16, count: 3 },
  { id: 'hl4', x: 50, z: -198, species: 'slime', kinds: HL_SLIME, level: 17, count: 4 },
  { id: 'hl5', x: -38, z: -180, species: 'wolf', kinds: HL_WOLF, level: 17, count: 3 },
  { id: 'hl6', x: 72, z: -222, species: 'bat', kinds: HL_BAT, level: 19, count: 3 },
  { id: 'hl7', x: -52, z: -208, species: 'slime', kinds: HL_SLIME, level: 20, count: 4 },
  { id: 'hl8', x: -30, z: -228, species: 'wolf', kinds: HL_WOLF, level: 20, count: 3 },
  { id: 'hl9', x: 40, z: -232, species: 'bat', kinds: HL_BAT, level: 21, count: 3 },
  elite('hlE1', -28, -206, 'crystal', HL_CRYSTAL, 18),
  elite('hlE2', -12, -232, 'crystal', HL_CRYSTAL, 21),

  // 古堡荒原（23～30）：入口在西端 (95, 4)，往東、往北走向古堡遺跡 (170, −36)；山丘與斷牆都要繞開
  { id: 'ws1', x: 111, z: 15, species: 'goblin', kinds: WS_GOBLIN, level: 23, count: 3 },
  { id: 'ws2', x: 120, z: -24, species: 'boar', kinds: WS_BOAR, level: 23, count: 3 },
  { id: 'ws3', x: 134, z: 3, species: 'mushroom', kinds: WS_SHROOM, level: 24, count: 3 },
  { id: 'ws4', x: 156, z: 12, species: 'goblin', kinds: WS_GOBLIN, level: 25, count: 4 },
  { id: 'ws5', x: 136, z: -60, species: 'boar', kinds: WS_BOAR, level: 26, count: 3 },
  { id: 'ws6', x: 131, z: -82, species: 'mushroom', kinds: WS_SHROOM, level: 27, count: 3 },
  { id: 'ws7', x: 196, z: 2, species: 'goblin', kinds: WS_GOBLIN, level: 28, count: 3 },
  { id: 'ws8', x: 170, z: -86, species: 'boar', kinds: WS_BOAR, level: 29, count: 3 },
  elite('wsE1', 176, 8, 'lizard', WS_LIZARD, 27),
  elite('wsE2', 150, -72, 'lizard', WS_LIZARD, 29),

  // 星砂海岸（31～40）：入口在北端 (143, 57)，往南、往東走向岸邊；營地離海至少 10 m
  { id: 'cs1', x: 114, z: 76, species: 'slime', kinds: CS_SLIME, level: 31, count: 3 },
  { id: 'cs2', x: 170, z: 78, species: 'bat', kinds: CS_BAT, level: 31, count: 3 },
  { id: 'cs3', x: 194, z: 68, species: 'crab', kinds: CS_CRAB, level: 32, count: 3 },
  { id: 'cs4', x: 122, z: 100, species: 'slime', kinds: CS_SLIME, level: 33, count: 3 },
  { id: 'cs5', x: 158, z: 104, species: 'bat', kinds: CS_BAT, level: 34, count: 4 },
  { id: 'cs6', x: 198, z: 92, species: 'crab', kinds: CS_CRAB, level: 35, count: 3 },
  { id: 'cs7', x: 146, z: 126, species: 'slime', kinds: CS_SLIME, level: 36, count: 3 },
  { id: 'cs8', x: 112, z: 126, species: 'bat', kinds: CS_BAT, level: 37, count: 3 },
  { id: 'cs9', x: 184, z: 116, species: 'crab', kinds: CS_CRAB, level: 38, count: 3 },
  elite('csE1', 140, 84, 'crystal', CS_CRYSTAL, 34),
  elite('csE2', 168, 130, 'crystal', CS_CRYSTAL, 39),

  // 世界巨樹（41～50）：入口在東端 (−95, 19)，往西越來越深；巨樹在 (−162, −2)
  { id: 'wt1', x: -120, z: 30, species: 'wolf', kinds: WT_WOLF, level: 41, count: 3 },
  { id: 'wt2', x: -120, z: -4, species: 'mushroom', kinds: WT_SHROOM, level: 41, count: 3 },
  { id: 'wt3', x: -140, z: 45, species: 'goblin', kinds: WT_GOBLIN, level: 43, count: 3 },
  { id: 'wt4', x: -142, z: -30, species: 'wolf', kinds: WT_WOLF, level: 44, count: 4 },
  { id: 'wt5', x: -170, z: 40, species: 'mushroom', kinds: WT_SHROOM, level: 45, count: 3 },
  { id: 'wt6', x: -140, z: -52, species: 'goblin', kinds: WT_GOBLIN, level: 46, count: 3 },
  { id: 'wt7', x: -190, z: 22, species: 'wolf', kinds: WT_WOLF, level: 47, count: 3 },
  { id: 'wt8', x: -185, z: -40, species: 'mushroom', kinds: WT_SHROOM, level: 48, count: 3 },
  { id: 'wt9', x: -175, z: -55, species: 'goblin', kinds: WT_GOBLIN, level: 49, count: 3 },
  elite('wtE1', -160, 22, 'lizard', WT_LIZARD, 45),
  elite('wtE2', -165, -28, 'lizard', WT_LIZARD, 49),
]

/**
 * 每區兩隻首領：中段一隻精英首領（區域等級的中間值）、最深處一隻 Boss（區域最高等級）。
 * 解鎖條件：所在區域的關卡已開放（game/story.ts 的 areaBossUnlocked）；開放後定期重生，可以反覆挑戰。
 * 名字不能和霧隱古堡的六隻 Boss 重複（data/castle.ts）。
 */
export const FRONTIER_BOSSES: AreaBossDef[] = [
  { id: 'ab_highland_mid', name: '白狼首領', color: '#eaf2ff', tier: 'elite', species: 'wolf', x: -14, z: -188, respawn: 180, firstDelay: 40, level: 19, place: '星見高原' },
  { id: 'ab_highland_deep', name: '星見魔晶', color: '#b6a6ff', tier: 'boss', species: 'crystal', x: 10, z: -229, respawn: 300, firstDelay: 60, level: 22, place: '星見高原' },
  { id: 'ab_wasteland_mid', name: '荒原豬王', color: '#b0452a', tier: 'elite', species: 'boar', x: 150, z: -6, respawn: 180, firstDelay: 40, level: 27, place: '古堡荒原' },
  { id: 'ab_wasteland_deep', name: '荒原蜥王', color: '#d9b84a', tier: 'boss', species: 'lizard', x: 190, z: -76, respawn: 300, firstDelay: 60, level: 30, place: '古堡荒原' },
  { id: 'ab_coast_mid', name: '潮汐史萊姆王', color: '#2fb4d8', tier: 'elite', species: 'slime', x: 138, z: 112, respawn: 180, firstDelay: 40, level: 36, place: '星砂海岸' },
  { id: 'ab_coast_deep', name: '巨鉗蟹王', color: '#ff5a4a', tier: 'boss', species: 'crab', x: 205, z: 112, respawn: 300, firstDelay: 60, level: 40, place: '星砂海岸' },
  { id: 'ab_worldtree_mid', name: '古樹靈鹿', color: '#3f9a6a', tier: 'elite', species: 'stag', x: -140, z: 10, respawn: 180, firstDelay: 40, level: 46, place: '世界巨樹' },
  { id: 'ab_worldtree_deep', name: '巨樹守護靈鹿', color: '#c9f0a0', tier: 'boss', species: 'stag', x: -190, z: 0, respawn: 300, firstDelay: 60, level: 50, place: '世界巨樹' },
]

/** 每區兩個寶箱；獎勵的裝備等級用所在區域的等級上限（story.ts 的 openChest） */
export const FRONTIER_CHESTS: ChestDef[] = [
  { id: 'c_highland_1', x: -52, z: -170, rot: 0.5, region: 'highland' },
  { id: 'c_highland_2', x: 80, z: -204, rot: -0.7, region: 'highland' },
  { id: 'c_wasteland_1', x: 196, z: -10, rot: 2.2, region: 'wasteland' },
  { id: 'c_wasteland_2', x: 182, z: 16, rot: -1.1, region: 'wasteland' },
  { id: 'c_coast_1', x: 132, z: 92, rot: 0.9, region: 'coast' },
  { id: 'c_coast_2', x: 190, z: 100, rot: -0.4, region: 'coast' },
  { id: 'c_worldtree_1', x: -130, z: -18, rot: 1.5, region: 'worldtree' },
  { id: 'c_worldtree_2', x: -182, z: 50, rot: -2, region: 'worldtree' },
]

/**
 * 預留空地：不長樹、石頭、星晶、蘑菇，也沒有營地，留給之後的採集點與委託目標。
 * 星砂海岸的第一塊 (128, 144) 貼著岸線（中心離海 ≤ 3 m），留一段可以站在水邊的地方。
 */
export const RESERVED_CLEARINGS: { x: number; z: number; r: number; region: RegionId }[] = [
  { x: 50, z: -160, r: 5, region: 'highland' },
  { x: -14, z: -216, r: 5, region: 'highland' },
  { x: 68, z: -196, r: 5, region: 'highland' },
  { x: 136, z: -38, r: 4.5, region: 'wasteland' },
  { x: 198, z: -44, r: 3.5, region: 'wasteland' },
  { x: 128, z: 144, r: 3.5, region: 'coast' },
  { x: 176, z: 92, r: 4, region: 'coast' },
  { x: 104, z: 92, r: 4, region: 'coast' },
  { x: -152, z: -14, r: 4.5, region: 'worldtree' },
  { x: -176, z: 8, r: 4.5, region: 'worldtree' },
  { x: -120, z: 48, r: 4, region: 'worldtree' },
]
