// 遊戲規則層狀態（低頻變動）：角色資料、暫停、選單、對話、存檔。
import { create } from 'zustand'
import { CLASSES, type ClassId } from '../data/classes'
import type { MapId } from '../data/town'
import { SPAWN, type RegionId } from '../data/world'
import { initCombat } from './combat/state'
import { refreshFrontier } from './frontier'
import { resetProgress } from './progress'
import { resetRuntime, runtime } from './runtime'
import { applySave, clearSave, firstFreeSlot, getActiveSlot, listSaves, readSave, setActiveSlot, writeSave, type SaveProfile as Profile } from './save'
import { arriveFromSave, resetMap, travel } from './travel'
import { isTouch } from '../systems/mobile'
import { mapState } from '../world/maps'
import { primeStream } from '../world/stream'

const PROFILE_KEY = 'starwish.profile.v1'

function loadProfile(): Profile {
  const fallback: Profile = { name: '小星', gender: 'girl', classId: 'archer' }
  try {
    const raw = localStorage.getItem(PROFILE_KEY)
    if (!raw) return fallback
    const p = JSON.parse(raw) as Partial<Profile>
    return {
      name: typeof p.name === 'string' && p.name.trim() ? p.name.slice(0, 8) : fallback.name,
      gender: p.gender === 'boy' ? 'boy' : 'girl',
      classId: p.classId && p.classId in CLASSES ? p.classId : fallback.classId,
    }
  } catch {
    return fallback
  }
}
function saveProfile(p: Profile) {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(p))
  } catch {
    /* 無痕模式等情況下略過存檔 */
  }
}

const QUALITY_KEY = 'starwish.quality'
/** 畫質：高（陰影 2048、解析度最高 2 倍）／中（陰影 1024、解析度最高 1.5 倍）／低（陰影 1024、不放大、少陰影）。 */
export type Quality = 'high' | 'mid' | 'saver'
function loadQuality(): Quality {
  try {
    const q = localStorage.getItem(QUALITY_KEY)
    if (q === 'high' || q === 'mid' || q === 'saver') return q
  } catch {
    /* 略過 */
  }
  return isTouch ? 'saver' : 'high'
}

const CAMFOLLOW_KEY = 'starwish.camfollow'
function loadCamFollow(): boolean {
  try {
    return localStorage.getItem(CAMFOLLOW_KEY) !== 'off'
  } catch {
    return true
  }
}

const MINIMAP_KEY = 'starwish.minimap'
function loadMinimap(): boolean {
  try {
    return localStorage.getItem(MINIMAP_KEY) !== 'off'
  } catch {
    return true
  }
}

export type ZoomLabel = 'far' | 'mid' | 'near'
export type MenuTab = 'party' | 'bag' | 'tree' | 'map'
/** 對話最後一句出現的選項 */
export interface Choice {
  label: string
  desc?: string
  /** 有值時選項不可選，並顯示此原因 */
  disabled?: string
  run: () => void
}
export interface DialogState {
  speaker: string
  lines: string[]
  index: number
  choices?: Choice[]
  /** 沒有選項的對話結束時呼叫 */
  onEnd?: () => void
}
/** 標題畫面顯示用的存檔摘要 */
export interface SaveSummary {
  /** 第幾個角色欄位（1–3） */
  slot: number
  name: string
  classId: ClassId
  level: number
  savedAt: number
}

interface GameState {
  phase: 'title' | 'playing'
  paused: boolean
  /** 開啟中的選單分頁；開啟時遊戲暫停 */
  menu: MenuTab | null
  /** 賣東西畫面（商店、背包的「賣東西」開啟；開啟時遊戲暫停） */
  sell: boolean
  showHelp: boolean
  hero: Profile
  dialog: DialogState | null
  zoom: ZoomLabel
  /** 鏡頭模式（會記住） */
  camMode: 'explore' | 'immersive'
  /** 走路時鏡頭自動轉到前進方向背後（自己轉動視角會暫停；會記住） */
  camFollow: boolean
  hint: string | null
  toast: { id: number; text: string } | null
  cameraResetTick: number
  /** HUD 重繪用：戰鬥數值每 0.1 秒遞增一次 */
  tick: number
  /** 裝備變更時遞增，讓角色模型重新套用武器外觀 */
  gearVersion: number
  setKnightLook: (look: Pick<Profile, 'knightOutfit' | 'knightPonytail'>) => void
  /** 標題畫面選到的角色（最後一次玩的）；沒有存檔是 null */
  save: SaveSummary | null
  /** 所有角色的存檔摘要（最近玩的排最前面） */
  saves: SaveSummary[]
  /** 目前存檔欄位（1–3）：開始新冒險與存檔都寫進這一欄 */
  slot: number
  /** 隊伍成員變動時遞增，讓場景重新建立隊友模型 */
  partyVersion: number
  /** 剛完成的章節（顯示章節完成畫面）；0 = 不顯示 */
  chapterDone: number
  region: RegionId
  /** 目前所在地圖（場景切換用；每幀判斷用 world/maps.ts 的 mapState） */
  mapId: MapId
  /** 畫質：高畫質 / 省電（手機預設省電） */
  quality: Quality
  /** 小地圖開關（會記住） */
  minimap: boolean

  setMinimap: (on: boolean) => void
  setQuality: (q: Quality) => void
  setMap: (id: MapId) => void
  setProfile: (p: Partial<Profile>) => void
  /** 開始新冒險；沒指定欄位就寫進目前這一欄（會覆蓋），標題畫面的「創新人物」會傳空欄位 */
  startGame: (slot?: number) => void
  continueGame: () => void
  /** 標題畫面切換角色：換預覽的人物 */
  selectSlot: (slot: number) => void
  /** 刪除一個角色的存檔 */
  deleteSlot: (slot: number) => void
  /** 創新人物：回傳可用的空欄位（全滿是 null），並把預覽換成預設的新角色 */
  newSlot: () => number | null
  saveGame: () => boolean
  backToTitle: () => void
  togglePause: () => void
  openMenu: (tab: MenuTab) => void
  closeMenu: () => void
  openSell: () => void
  closeSell: () => void
  bumpGear: () => void
  partyChanged: () => void
  setChapterDone: (chapter: number) => void
  setRegion: (r: RegionId) => void
  openDialog: (d: DialogState) => void
  choose: (i: number) => void
  toggleHelp: () => void
  resetCamera: () => void
  setZoom: (z: ZoomLabel) => void
  setCamMode: (m: 'explore' | 'immersive') => void
  setCamFollow: (on: boolean) => void
  setHint: (h: string | null) => void
  showToast: (text: string) => void
  advanceDialog: () => void
  closeDialog: () => void
}

/** 所有角色的摘要，最近玩的排最前面 */
function readSummaries(): SaveSummary[] {
  return listSaves()
    .map(({ slot, data: d }) => ({
      slot,
      name: d.profile.name,
      classId: d.profile.classId,
      level: d.members[d.profile.classId].level,
      savedAt: d.savedAt,
    }))
    .sort((a, b) => b.savedAt - a.savedAt)
}
const pickSummary = (list: SaveSummary[]) => list.find((x) => x.slot === getActiveSlot()) ?? null

let toastSeq = 0
// 有存檔就以最後一次玩的角色為預設（標題畫面的人物預覽、職業都跟著它）
const initialSave = readSave()
const initialProfile: Profile = initialSave?.profile ?? loadProfile()
// 標題畫面也要顯示人物與史萊姆，所以啟動時先建立一次戰鬥單位
initCombat(initialProfile.name, initialProfile.classId)

export const useGame = create<GameState>()((set, get) => ({
  phase: 'title',
  paused: false,
  menu: null,
  sell: false,
  showHelp: false,
  hero: initialProfile,
  dialog: null,
  zoom: 'mid',
  camMode: (() => {
    try {
      return localStorage.getItem('starwish.cam') === 'explore' ? 'explore' : 'immersive'
    } catch {
      return 'immersive'
    }
  })(),
  camFollow: loadCamFollow(),
  hint: null,
  toast: null,
  cameraResetTick: 0,
  tick: 0,
  gearVersion: 0,
  save: pickSummary(readSummaries()),
  saves: readSummaries(),
  slot: getActiveSlot(),
  partyVersion: 0,
  chapterDone: 0,
  region: 'village',
  mapId: 'overworld',
  quality: loadQuality(),
  minimap: loadMinimap(),

  setMinimap: (minimap) => {
    try {
      localStorage.setItem(MINIMAP_KEY, minimap ? 'on' : 'off')
    } catch {
      /* 略過 */
    }
    set({ minimap })
  },
  setMap: (mapId) => {
    if (get().mapId !== mapId) set({ mapId })
  },
  setQuality: (quality) => {
    try {
      localStorage.setItem(QUALITY_KEY, quality)
    } catch {
      /* 略過 */
    }
    set({ quality })
  },
  setProfile: (p) => {
    const h = get().hero
    const next: Profile = {
      name: p.name ?? h.name,
      gender: p.gender ?? h.gender,
      classId: p.classId ?? h.classId,
    }
    saveProfile(next)
    set({ hero: next })
  },
  setKnightLook: (look) => {
    const s = get()
    if (s.phase !== 'playing' || s.hero.classId !== 'knight') return
    set({ hero: { ...s.hero, ...look } })
    if (!get().saveGame()) get().showToast('已套用外觀，裝置未能儲存進度')
  },
  /** 開始新冒險：清空成長資料（會覆蓋舊存檔） */
  startGame: (slot) => {
    if (slot) setActiveSlot(slot)
    const h = get().hero
    const hero = { name: h.name.trim() || '小星', classId: h.classId, gender: h.gender }
    saveProfile(hero)
    resetProgress()
    resetRuntime()
    resetMap()
    initCombat(hero.name, hero.classId)
    primeStream(runtime.player.x, runtime.player.z)
    set((s) => ({
      mapId: 'overworld',
      phase: 'playing',
      paused: false,
      menu: null,
      sell: false,
      dialog: null,
      hint: null,
      hero,
      gearVersion: s.gearVersion + 1,
      partyVersion: s.partyVersion + 1,
      chapterDone: 0,
    }))
    get().saveGame()
  },
  /** 讀取存檔繼續 */
  continueGame: () => {
    const d = readSave()
    if (!d) {
      const list = readSummaries()
      set({ save: pickSummary(list), saves: list })
      return get().showToast('找不到存檔')
    }
    applySave(d)
    saveProfile(d.profile)
    resetRuntime()
    runtime.player.x = d.pos.x
    runtime.player.z = d.pos.z
    initCombat(d.profile.name, d.profile.classId, d.pos)
    // 先載入存檔所在的地圖（野外：周圍區塊；城鎮：城鎮模型），主角在載入完成前不會出現、也不能移動
    arriveFromSave(d.mapId, d.pos, d.returnPortal)
    // 新區域的關卡看主角等級（heroLevel 讀戰鬥單位的職業）：隊伍重建完才算得對，applySave 裡那一次看的還是讀檔前的主角
    refreshFrontier()
    set((s) => ({
      mapId: d.mapId,
      phase: 'playing',
      paused: false,
      menu: null,
      sell: false,
      dialog: null,
      hint: null,
      hero: d.profile,
      gearVersion: s.gearVersion + 1,
      partyVersion: s.partyVersion + 1,
      chapterDone: 0,
    }))
  },
  saveGame: () => {
    const s = get()
    if (s.phase !== 'playing') return false
    if (writeSave(s.hero, runtime.player, mapState.id, travel.returnPortal)) {
      const list = readSummaries()
      set({ save: pickSummary(list), saves: list, slot: getActiveSlot() })
      return true
    }
    return false
  },
  selectSlot: (slot) => {
    const d = readSave(slot)
    if (!d) return
    setActiveSlot(slot)
    saveProfile(d.profile)
    const list = readSummaries()
    set({ hero: d.profile, save: pickSummary(list), saves: list, slot })
  },
  deleteSlot: (slot) => {
    clearSave(slot)
    if (slot === getActiveSlot()) {
      // 刪掉的是目前這個：改選最近玩的另一個；都沒有就回到空的第 1 欄
      const next = readSummaries()[0]
      setActiveSlot(next ? next.slot : 1)
    }
    const list = readSummaries()
    set({ save: pickSummary(list), saves: list, slot: getActiveSlot() })
    const cur = readSave()
    if (cur) {
      saveProfile(cur.profile)
      set({ hero: cur.profile })
    } else {
      const { name, gender, classId } = get().hero
      set({ hero: { name, gender, classId } })
    }
  },
  newSlot: () => {
    const free = firstFreeSlot()
    if (free === null) return null
    // 預覽換成預設的新角色（職業先沿用目前的，名字回到預設）
    get().setProfile({ name: '小星' })
    return free
  },
  backToTitle: () => {
    get().saveGame()
    resetRuntime()
    resetMap()
    const h = get().hero
    initCombat(h.name, h.classId, SPAWN)
    primeStream(SPAWN.x, SPAWN.z)
    set((s) => ({
      mapId: 'overworld',
      phase: 'title',
      paused: false,
      menu: null,
      sell: false,
      dialog: null,
      hint: null,
      showHelp: false,
      chapterDone: 0,
      partyVersion: s.partyVersion + 1,
    }))
  },
  togglePause: () => {
    if (get().phase !== 'playing') return
    runtime.path = null
    set((s) => ({ paused: !s.paused, menu: null, sell: false }))
  },
  openMenu: (tab) => {
    const s = get()
    if (s.phase !== 'playing' || s.dialog || s.sell) return
    if (tab === 'map' && s.mapId !== 'overworld') return s.showToast(s.mapId === 'mistveil-castle' ? '城堡裡沒有地圖，跟著箭頭找 Boss' : '星光鎮裡不需要地圖，路標都在眼前')
    // 再按一次同一個分頁的快捷鍵就關閉
    if (s.menu === tab) return s.closeMenu()
    runtime.path = null
    set({ menu: tab, paused: true, showHelp: false })
  },
  closeMenu: () => {
    if (!get().menu) return
    set({ menu: null, paused: false })
    get().saveGame()
  },
  openSell: () => {
    const s = get()
    if (s.phase !== 'playing') return
    runtime.path = null
    set({ sell: true, menu: null, dialog: null, paused: true, showHelp: false })
  },
  closeSell: () => {
    if (!get().sell) return
    set({ sell: false, paused: false })
    get().saveGame()
  },
  bumpGear: () => set((s) => ({ gearVersion: s.gearVersion + 1 })),
  partyChanged: () => set((s) => ({ partyVersion: s.partyVersion + 1, gearVersion: s.gearVersion + 1 })),
  setChapterDone: (chapterDone) => set({ chapterDone }),
  setRegion: (region) => {
    if (get().region !== region) set({ region })
  },
  openDialog: (dialog) => set({ dialog }),
  choose: (i) => {
    const d = get().dialog
    const c = d?.choices?.[i]
    if (!d || !c || c.disabled || d.index < d.lines.length - 1) return
    set({ dialog: null })
    c.run()
  },
  toggleHelp: () => set((s) => ({ showHelp: !s.showHelp })),
  resetCamera: () => set((s) => ({ cameraResetTick: s.cameraResetTick + 1 })),
  setCamMode: (camMode) => {
    if (get().camMode === camMode) return
    set({ camMode })
    try {
      localStorage.setItem('starwish.cam', camMode)
    } catch {
      /* 無痕模式 */
    }
  },
  setCamFollow: (camFollow) => {
    set({ camFollow })
    try {
      localStorage.setItem(CAMFOLLOW_KEY, camFollow ? 'on' : 'off')
    } catch {
      /* 無痕模式 */
    }
  },
  setZoom: (zoom) => {
    if (get().zoom !== zoom) set({ zoom })
  },
  setHint: (hint) => {
    if (get().hint !== hint) set({ hint })
  },
  showToast: (text) => set({ toast: { id: ++toastSeq, text } }),
  advanceDialog: () => {
    const d = get().dialog
    if (!d) return
    if (d.index + 1 < d.lines.length) return set({ dialog: { ...d, index: d.index + 1 } })
    if (d.choices?.length) return // 最後一句有選項：等玩家選擇
    set({ dialog: null })
    d.onEnd?.()
  },
  closeDialog: () => set({ dialog: null }),
}))
