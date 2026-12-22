// 存檔：localStorage 單一存檔。記錄角色、成長、背包與所在位置。
import { CASTLE_BOSSES, CASTLE_PORTAL, CASTLE_SPAWN } from '../data/castle'
import { isUniqueId } from '../data/castleGear'
import { CLASSES, CLASS_ORDER, HERO_CLASSES, MAX_ACTIVE, MAX_LEVEL, type ClassId } from '../data/classes'
import type { Gender, KnightOutfit } from '../data/appearance'
import { QUALITIES, SLOTS, type Item } from '../data/items'
import { BRIDGES } from '../data/terrain'
import { TOWN_BOUNDS, TOWN_ID, TOWN_PORTAL, TOWN_SPAWN, type MapId } from '../data/town'
import { stretch } from '../data/layout'
import { REGION_IDS } from '../data/regions'
import { WAYPOINTS } from '../data/waypoints'
import { BOUNDS, SPAWN, regionAt, type RegionId } from '../data/world'
import { refreshFrontier } from './frontier'
import { isTownBlocked, nearestWalkableOverworld } from '../systems/pathfinding'
import { CASTLE_ID } from '../world/maps'
import { STORY_STEPS, progress, type CastleProgress, type MemberProgress, type StoryState } from './progress'
import { combat } from './combat/state'
import type { MapSpot } from './travel'

// 存檔鍵沿用 v1 的名稱，舊存檔才找得到；格式版本記在資料裡的 version
const SAVE_KEY = 'starwish.save.v1'
/** 最多幾個角色（每個角色一個存檔欄位）。第 1 欄就是原本的單一存檔，舊存檔自動成為第 1 個角色 */
export const SLOT_COUNT = 3
/** 記著最後一次玩的是第幾欄 */
const ACTIVE_KEY = 'starwish.slot.active'
const slotKey = (n: number) => (n === 1 ? SAVE_KEY : `${SAVE_KEY}.s${n}`)
let activeSlot = 1
/**
 * 版本紀錄：
 *   1：角色、成長、背包、劇情、位置
 *   2：加上 unlocks（地圖捷徑）與 region（所在區域）。讀到 1 版會自動轉換：
 *      捷徑視為未解鎖；位置若剛好落在新地形（河流、山脊）裡，移到最近的可走處
 *   3：加上 mapId（所在地圖：主線世界 / 星光鎮）與 returnPortal（在城裡時，出城後回到的位置）。
 *      讀到 1、2 版：當作在主線世界、沒有返回位置，其他進度照舊
 *   4：世界拉開（村外距離 ×2，layout.ts 的 stretch）。野外座標是新座標。讀到 1～3 版：
 *      野外的 pos 與 returnPortal 先限制在舊的可走範圍，再套 stretch，之後照原流程移到最近的可走處；
 *      城鎮、古堡裡的 pos 不換算
 *   （3 版之後加的 bench＝休息名單是選填欄位：沒有就當作全員出戰，不用升版本）
 *   （4 版之後加的 waypoints＝已解鎖的傳送石、regions＝去過的區域也是選填欄位，不用升版本：沒有 waypoints 就是都沒解鎖；
 *    沒有 regions 就依主線進度補上已經去過的區域，不分版本，因為這個欄位加進來之前存的 4 版也沒有）
 */
const VERSION = 4
/** 4 版以前的野外座標（拉伸前）：可走範圍與舊的後備位置 */
const LEGACY_BOUNDS = { minX: -37, maxX: 37, minZ: -72, maxZ: 37 }
const LEGACY_FALLBACK = { x: 0, z: 6 }
// 'intro_town'：第一次進星光鎮的過場已經看過（game/cutscene.ts 的 INTRO_FLAG；這裡寫死字串，避免模組互相引用）
const UNLOCK_IDS = new Set([...BRIDGES.filter((b) => b.locked).map((b) => b.id), 'intro_town'])
const STEPS: readonly StoryState['step'][] = STORY_STEPS

export interface SaveProfile {
  name: string
  gender: Gender
  classId: ClassId
  knightOutfit?: KnightOutfit
  knightPonytail?: boolean
}

export interface SaveData {
  version: number
  savedAt: number
  profile: SaveProfile
  /** 所在地圖上的位置 */
  pos: { x: number; z: number }
  /** 存檔時所在地圖：讀檔時先載入這張地圖，再放上人物 */
  mapId: MapId
  /** 在城裡存檔時：出城後回到的主線世界位置；在野外時為 null */
  returnPortal: MapSpot | null
  /** 存檔時所在區域（在城裡時是城門外那一區）：讀檔時先準備這一區，再放上人物 */
  region: RegionId
  members: Record<ClassId, MemberProgress>
  inventory: Item[]
  gold: number
  potions: number
  kills: number
  recruited: ClassId[]
  /** 休息中的隊友（舊存檔沒有：全員出戰） */
  bench: ClassId[]
  /** 事件 Boss 的血量比例（選填欄位，舊存檔沒有） */
  bossHp: Record<string, number>
  story: StoryState
  unlocks: string[]
  /** 霧隱古堡的挑戰進度（選填欄位，舊存檔沒有） */
  castle: CastleProgress
  /** 已解鎖的傳送石 id（選填欄位，舊存檔沒有：都沒解鎖） */
  waypoints: string[]
  /** 去過的區域（選填欄位，舊存檔沒有：依主線進度補） */
  regions: RegionId[]
}

const WAYPOINT_IDS = new Set(WAYPOINTS.map((w) => w.id))
const REGION_SET = new Set<string>(REGION_IDS)

/** 沒有 regions 欄位的存檔（不分版本）：依主線進度補上已經去過的區域。星光村一律補；到過 talk 補草原、森林、石環；到過 c2_scout 補林道與山谷 */
function backfillRegions(step: StoryState['step']): RegionId[] {
  const reached = (s: StoryState['step']) => STEPS.indexOf(step) >= STEPS.indexOf(s)
  const out: RegionId[] = ['village']
  if (reached('talk')) out.push('meadow', 'forest', 'ruins')
  if (reached('c2_scout')) out.push('northwoods', 'valley')
  return out
}

/** 去過的區域：沒有欄位就依進度補；有欄位就只留認得的、不重複，星光村一律在 */
function readRegions(r: unknown, step: StoryState['step']): RegionId[] {
  if (!Array.isArray(r)) return backfillRegions(step)
  const list = [...new Set(r.filter((x): x is RegionId => typeof x === 'string' && REGION_SET.has(x)))]
  return list.includes('village') ? list : ['village', ...list]
}

/** 專屬裝備的資料要完整（部位、品質、編號都要對），不然丟掉 */
const validUnique = (i: Item) => isUniqueId(i?.unique) && typeof i.uid === 'string' && SLOTS.includes(i.slot) && !!QUALITIES[i.quality] && !!i.stats && typeof i.stats === 'object'

function readCastle(c: Partial<CastleProgress> | undefined, owned: Set<string>): CastleProgress {
  const ids = new Set<string>(CASTLE_BOSSES.map((b) => b.id))
  const claimed = c?.claimed && typeof c.claimed === 'object' ? c.claimed : {}
  return {
    beaten: Array.isArray(c?.beaten) ? [...new Set(c.beaten.filter((b) => ids.has(b)))] : [],
    claimed: Object.fromEntries(Object.entries(claimed).filter(([k, v]) => ids.has(k) && /^\d{4}-\d{2}-\d{2}$/.test(String(v)))),
    // 背包裡已經有的不重複補發
    pending: Array.isArray(c?.pending) ? c.pending.filter((i) => validUnique(i) && !owned.has(i.uid)) : [],
  }
}

/** 事件 Boss（石環史萊姆王、月泉靈鹿）受傷的血量比例：場上還活著就記下目前的，已經不在場就沿用先前的 */
function snapshotBossHp() {
  for (const tag of ['boss', 'boss2']) {
    const u = combat.units.find((x) => x.tag === tag && x.alive)
    if (u && u.hp < u.maxHp) progress.bossHp[tag] = Math.max(0.02, u.hp / u.maxHp)
  }
  return { ...progress.bossHp }
}

/** 目前（最後一次玩）的存檔欄位 */
export const getActiveSlot = () => activeSlot
export function setActiveSlot(n: number) {
  activeSlot = Math.max(1, Math.min(SLOT_COUNT, Math.round(n)))
  try {
    localStorage.setItem(ACTIVE_KEY, String(activeSlot))
  } catch {
    /* 略過 */
  }
}

export function writeSave(profile: SaveProfile, pos: { x: number; z: number }, mapId: MapId, returnPortal: MapSpot | null) {
  const ret = mapId === 'overworld' ? null : returnPortal ?? { ...(mapId === CASTLE_ID ? CASTLE_PORTAL.ret : TOWN_PORTAL.ret) }
  const outside = ret ?? pos
  const data: SaveData = {
    version: VERSION,
    savedAt: Date.now(),
    profile,
    pos: { x: pos.x, z: pos.z },
    mapId,
    returnPortal: ret && { x: ret.x, z: ret.z, facing: ret.facing },
    region: regionAt(outside.x, outside.z),
    members: progress.members,
    inventory: progress.inventory,
    gold: progress.gold,
    potions: progress.potions,
    kills: progress.kills,
    recruited: progress.recruited,
    bench: progress.bench,
    bossHp: snapshotBossHp(),
    story: progress.story,
    unlocks: progress.unlocks,
    castle: progress.castle,
    waypoints: progress.waypoints,
    regions: progress.regions,
  }
  try {
    localStorage.setItem(slotKey(activeSlot), JSON.stringify(data))
    return true
  } catch {
    return false // 無痕模式或空間不足時略過
  }
}

const num = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback

/** 讀取並檢查存檔（預設讀目前這一欄）；格式不對就當作沒有存檔 */
export function readSave(slot = activeSlot): SaveData | null {
  try {
    const raw = localStorage.getItem(slotKey(slot))
    if (!raw) return null
    const d = JSON.parse(raw) as Partial<SaveData>
    if (![1, 2, 3, VERSION].includes(d.version ?? 0) || !d.profile || !d.members || !(d.profile.classId in CLASSES) || !HERO_CLASSES.includes(d.profile.classId)) return null
    const heroClass = d.profile.classId
    // 1、2 版沒有 mapId：一律當作在主線世界
    const mapId: MapId = d.mapId === TOWN_ID || d.mapId === CASTLE_ID ? d.mapId : 'overworld'
    const defaultRet = mapId === CASTLE_ID ? CASTLE_PORTAL.ret : TOWN_PORTAL.ret
    // 4 版以前的野外座標是拉伸前的：先限制在舊範圍內，再套 stretch（落點、後備位置 (0, 6) 拉伸後就是 SPAWN）
    const legacy = (d.version ?? 0) < 4
    const bounds = legacy ? LEGACY_BOUNDS : BOUNDS
    const fallback = legacy ? LEGACY_FALLBACK : SPAWN
    const toWorld = (p: { x: number; z: number }) => (legacy ? stretch(p) : p)
    let pos: { x: number; z: number }
    let returnPortal: MapSpot | null = null
    if (mapId === 'overworld') {
      // 位置：限制在可行走範圍內；落在障礙物裡（例如舊存檔站的地方後來變成河）就移到最近的可走處
      pos = nearestWalkableOverworld(toWorld({ x: num(d.pos?.x, bounds.minX, bounds.maxX, fallback.x), z: num(d.pos?.z, bounds.minZ, bounds.maxZ, fallback.z) }))
    } else {
      // 城裡：位置要在城鎮範圍內的可走處，不行就放回進城落點
      const p = { x: num(d.pos?.x, TOWN_BOUNDS.minX, TOWN_BOUNDS.maxX, TOWN_SPAWN.x), z: num(d.pos?.z, TOWN_BOUNDS.minZ, TOWN_BOUNDS.maxZ, TOWN_SPAWN.z) }
      pos = isTownBlocked(p.x, p.z) ? { x: TOWN_SPAWN.x, z: TOWN_SPAWN.z } : p
      // 城堡：讀檔一律從石橋開始（Boss 會回到滿血，不能一進來就站在牠面前）
      if (mapId === CASTLE_ID) pos = { x: CASTLE_SPAWN.x, z: CASTLE_SPAWN.z }
      // 返回位置：缺少或超出野外範圍就用城門外的預設位置；落在障礙物裡就移到最近的可走處
      const r = d.returnPortal
      const ok = r && Number.isFinite(r.x) && Number.isFinite(r.z) && r.x >= bounds.minX && r.x <= bounds.maxX && r.z >= bounds.minZ && r.z <= bounds.maxZ
      returnPortal = ok
        ? { ...nearestWalkableOverworld(toWorld(r)), facing: Number.isFinite(r.facing) ? r.facing : defaultRet.facing }
        : { ...defaultRet }
    }
    const outside = returnPortal ?? pos
    // 階段 C 的舊存檔沒有招募名單：當作第一章三位夥伴都已加入
    const recruited = Array.isArray(d.recruited)
      ? CLASS_ORDER.filter((c) => c !== heroClass && d.recruited!.includes(c)).sort((a, b) => d.recruited!.indexOf(a) - d.recruited!.indexOf(b))
      : HERO_CLASSES.filter((c) => c !== heroClass)
    // 休息名單：只留名單上的人，且出戰的不超過上限（多的從後面加入的開始休息）
    const bench = Array.isArray(d.bench) ? recruited.filter((c) => d.bench!.includes(c)) : []
    for (const c of [...recruited].reverse()) if (recruited.length - bench.length > MAX_ACTIVE && !bench.includes(c)) bench.push(c)
    const inventory = (Array.isArray(d.inventory) ? d.inventory : []).filter(
      (i): i is Item => !!i && typeof i.uid === 'string' && SLOTS.includes(i.slot) && typeof i.stats === 'object',
    )
    const uids = new Set(inventory.map((i) => i.uid))
    // 階段 C 的舊存檔沒有劇情欄位：直接挑戰 Boss
    const story: StoryState =
      d.story && STEPS.includes(d.story.step)
        ? {
            step: d.story.step,
            huntKills: Math.round(num(d.story.huntKills, 0, 99, 0)),
            chests: Array.isArray(d.story.chests) ? d.story.chests.filter((c) => typeof c === 'string') : [],
            // 第二章以前的存檔沒有這兩個欄位
            c2Wolf: Math.round(num(d.story.c2Wolf, 0, 99, 0)),
            c2Shroom: Math.round(num(d.story.c2Shroom, 0, 99, 0)),
          }
        : { step: 'boss', huntKills: 0, chests: [], c2Wolf: 0, c2Shroom: 0 }
    const members = {} as Record<ClassId, MemberProgress>
    for (const c of CLASS_ORDER) {
      const m = d.members[c]
      const equip: MemberProgress['equip'] = {}
      for (const s of SLOTS) {
        const uid = m?.equip?.[s]
        if (uid && uids.has(uid)) equip[s] = uid
      }
      members[c] = {
        level: Math.round(num(m?.level, 1, MAX_LEVEL, 1)),
        exp: num(m?.exp, 0, 1e9, 0),
        nodes: m?.nodes && typeof m.nodes === 'object' ? { ...m.nodes } : {},
        equip,
      }
    }
    return {
      version: VERSION,
      savedAt: num(d.savedAt, 0, Number.MAX_SAFE_INTEGER, 0),
      profile: {
        name: String(d.profile.name ?? '小星').slice(0, 8) || '小星',
        gender: d.profile.gender === 'boy' ? 'boy' : 'girl',
        classId: d.profile.classId,
        knightOutfit: heroClass === 'knight' && d.profile.knightOutfit === 'jade' ? 'jade' : undefined,
        knightPonytail: heroClass === 'knight' && d.profile.knightPonytail === true || undefined,
      },
      pos,
      mapId,
      returnPortal,
      region: regionAt(outside.x, outside.z),
      members,
      inventory,
      gold: Math.round(num(d.gold, 0, 1e9, 0)),
      potions: Math.round(num(d.potions, 0, 999, 0)),
      kills: Math.round(num(d.kills, 0, 1e9, 0)),
      recruited,
      bench,
      bossHp: Object.fromEntries(
        Object.entries(d.bossHp && typeof d.bossHp === 'object' ? d.bossHp : {}).filter(([k, v]) => (k === 'boss' || k === 'boss2') && typeof v === 'number' && v > 0 && v < 1),
      ),
      story,
      // 1 版沒有這個欄位；只保留目前地圖上存在的捷徑 id
      unlocks: Array.isArray(d.unlocks) ? [...new Set(d.unlocks.filter((u) => typeof u === 'string' && UNLOCK_IDS.has(u)))] : [],
      castle: readCastle(d.castle, uids),
      // 選填欄位：沒有就沒解鎖任何傳送石；只留目前存在的 id
      waypoints: Array.isArray(d.waypoints) ? [...new Set(d.waypoints.filter((w): w is string => typeof w === 'string' && WAYPOINT_IDS.has(w)))] : [],
      regions: readRegions(d.regions, story.step),
    }
  } catch {
    return null
  }
}

/** 把存檔內容套用到成長資料 */
export function applySave(d: SaveData) {
  progress.members = d.members
  progress.inventory = d.inventory
  progress.gold = d.gold
  progress.potions = d.potions
  progress.kills = d.kills
  progress.recruited = d.recruited
  progress.bench = [...d.bench]
  progress.bossHp = { ...d.bossHp }
  progress.story = d.story
  progress.unlocks = [...d.unlocks]
  progress.castle = d.castle
  progress.waypoints = [...d.waypoints]
  progress.regions = [...d.regions]
  // 吊橋與新區域的關卡（劇情與等級剛換成存檔的值）。這時隊伍還是讀檔前的，heroLevel() 看的主角可能不是存檔的那一位：
  // 流程裡要等隊伍重建後再刷新一次（store.ts 的 continueGame），這裡的只負責不看隊伍的部分（吊橋）
  refreshFrontier()
}

export function clearSave(slot = activeSlot) {
  try {
    localStorage.removeItem(slotKey(slot))
  } catch {
    /* 略過 */
  }
}

/** 所有有存檔的欄位 */
export function listSaves(): { slot: number; data: SaveData }[] {
  const out: { slot: number; data: SaveData }[] = []
  for (let n = 1; n <= SLOT_COUNT; n++) {
    const data = readSave(n)
    if (data) out.push({ slot: n, data })
  }
  return out
}

/** 第一個還沒有存檔的欄位；全滿回傳 null */
export function firstFreeSlot(): number | null {
  for (let n = 1; n <= SLOT_COUNT; n++) if (!readSave(n)) return n
  return null
}

/** 啟動時決定預設欄位：記住的那一欄有存檔就用它，否則用最近玩過的，都沒有就第 1 欄 */
export function initActiveSlot() {
  let want = 1
  try {
    want = Number(localStorage.getItem(ACTIVE_KEY)) || 1
  } catch {
    /* 略過 */
  }
  want = Math.max(1, Math.min(SLOT_COUNT, Math.round(want)))
  if (!readSave(want)) {
    const latest = listSaves().sort((a, b) => b.data.savedAt - a.data.savedAt)[0]
    if (latest) want = latest.slot
  }
  activeSlot = want
}
initActiveSlot()
