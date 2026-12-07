// 霧隱古堡的 Boss 挑戰：進度、每日獎勵、Boss 的生成。
//   - 一次挑戰：五隻 Boss 順序自己選，全部打倒後最終 Boss 才出現。打贏的會記住（離開、倒下、關遊戲都不會重來），
//     直到最終 Boss 被打倒；之後再進城堡就是新的一次。也可以在入口石碑自己重新開始。
//   - 每隻 Boss 每天第一次打倒必得專屬裝備，同一天再打只有經驗和金幣。日期看裝置的時間。
//   - 專屬裝備直接放進背包，不掉在地上；背包滿了先存成「待領」，有空位就自動補發。
//     領取紀錄和裝備寫在同一次存檔，不會只記到其中一個。
import { CASTLE_BOSSES, castleBoss, type CastleBossId } from '../data/castle'
import { UNIQUES, makeUnique } from '../data/castleGear'
import type { ClassId } from '../data/classes'
import { QUALITIES, type Item } from '../data/items'
import { sfx } from '../systems/sfx'
import { inCastle } from '../world/maps'
import { burst, pillar, ring, shake } from './combat/fx'
import { addFeed, addFloater, combat, hero, spawnCastleBoss } from './combat/state'
import type { Unit } from './combat/types'
import { addItem, progress, storyReached } from './progress'
import { useGame } from './store'

/** 第一章完成後開放 */
export const castleUnlocked = () => storyReached('done')

/** 今天的日期（裝置時間），例如 2026-12-01；now 給測試用 */
export const castleClock = { now: () => new Date() }
export function today() {
  const d = castleClock.now()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
/** 今天打倒這隻 Boss 還有沒有專屬裝備可拿 */
export const rewardReady = (id: CastleBossId) => progress.castle.claimed[id] !== today()

/** 同一隻 Boss 同一天第一次打倒之後，經驗只剩這個比例 */
export const CASTLE_EXP_REPEAT = 0.25
/**
 * 打倒這隻城堡 Boss 的經驗倍率：今天第一次是 1，之後是 CASTLE_EXP_REPEAT。
 * 看的是和專屬裝備同一份每日紀錄（claimed），所以要在 onCastleBossKilled 更新紀錄之前呼叫（rewards.ts 發經驗時就算）。
 * 手下（'minion'）和不是城堡 Boss 的 id 不打折。
 */
export function castleExpScale(bossId: string): number {
  const def = castleBoss(bossId)
  return def && !rewardReady(def.id) ? CASTLE_EXP_REPEAT : 1
}

const normals = CASTLE_BOSSES.filter((b) => !b.final)
export const castleBeaten = (id: CastleBossId) => progress.castle.beaten.includes(id)
/** 最終 Boss 是不是該出現了 */
export const finalOpen = () => normals.every((b) => castleBeaten(b.id))

/** 把還沒打倒的 Boss 放到場上（已經在場上的不重複放） */
function spawnBosses(announce: boolean) {
  for (const b of CASTLE_BOSSES) {
    if (castleBeaten(b.id) || (b.final && !finalOpen())) continue
    if (combat.units.some((u) => u.castle === b.id && u.alive)) continue
    const u = spawnCastleBoss(b, hero().level + b.bonus)
    if (!announce) continue
    addFeed(`${b.name}在${b.place}現身了！`, '#a96bf0')
    pillar(u.x, u.z, b.color, 1.4, 9, 1.4)
    ring(u.x, u.z, b.color, 0.5, 7, 1)
    burst(u.x, 1, u.z, b.color, 40, 6, { up: 7, gravity: 6, size: 0.15, life: 1.2 })
    shake(0.5)
    sfx.ultimate()
  }
}

/** 進城堡（或在城堡裡讀檔）時呼叫：上一次已經通關就開始新的一次，然後放上 Boss */
export function enterCastle() {
  if (castleBeaten('golem')) progress.castle.beaten = []
  spawnBosses(false)
}

/** 入口石碑的「重新挑戰」：所有 Boss 重新出現（每日獎勵紀錄不變） */
export function restartCastle() {
  progress.castle.beaten = []
  combat.units = combat.units.filter((u) => !u.castle)
  for (const list of [combat.hazards, combat.projectiles, combat.zones]) list.length = 0
  spawnBosses(false)
  useGame.getState().showToast('挑戰重新開始，所有 Boss 都回來了')
  useGame.getState().saveGame()
}

/** 專屬武器給誰：主角優先，再依序給出戰的隊友；先給還沒有這把武器的人，都有了就給等級最低的那一把 */
function weaponClass(boss: CastleBossId): ClassId {
  const classes = combat.units.filter((u) => u.team === 'party' && u.classId).map((u) => u.classId!)
  const all = [...progress.inventory, ...progress.castle.pending]
  const best = (c: ClassId) => Math.max(0, ...all.filter((i) => i.unique === boss && i.classId === c).map((i) => i.level))
  return classes.reduce((a, c) => (best(c) < best(a) ? c : a), classes[0])
}

function announce(item: Item, pending: boolean) {
  const q = QUALITIES[item.quality]
  addFloater(hero(), item.name, q.color, true, 2.6)
  addFeed(pending ? `背包滿了，${item.name}先保管，有空位會自動放進背包` : `獲得 ${q.name}裝備 ${item.name}`, q.color)
  useGame.getState().showToast(pending ? `背包滿了：${item.name}先保管，清出空位就會收到` : `獲得專屬裝備：${item.name}！`)
}

/** 待領的裝備：背包有空位就補發（戰鬥更新時每秒檢查一次） */
export function flushPending() {
  const list = progress.castle.pending
  if (!list.length || useGame.getState().phase !== 'playing') return
  let got = false
  while (list.length && addItem(list[0])) {
    announce(list.shift()!, false)
    got = true
  }
  if (got) useGame.getState().saveGame()
}

/** 城堡 Boss 被打倒（rewards.ts 呼叫；經驗與金幣已經給了） */
export function onCastleBossKilled(e: Unit) {
  const def = castleBoss(e.castle)
  if (!def) return
  // 牠召喚的手下一起消失，不會追著隊伍跑
  for (const u of combat.units) {
    if (u.castle !== 'minion' || u.tag !== e.tag || !u.alive) continue
    u.alive = false
    u.hp = 0
    u.deadTime = 0
    u.targetId = null
    burst(u.x, 0.5, u.z, u.color, 16, 3, { up: 3 })
  }
  if (!castleBeaten(def.id)) progress.castle.beaten.push(def.id)
  pillar(e.x, e.z, def.color, 1.6, 9, 1.6)
  if (rewardReady(def.id)) {
    progress.castle.claimed[def.id] = today()
    const item = makeUnique(def.id, e.level, weaponClass(def.id))
    const ok = addItem(item)
    if (!ok) progress.castle.pending.push(item)
    announce(item, !ok)
    sfx.levelUp()
  } else {
    addFeed(`今天已經拿過${UNIQUES[def.id].name}，這次只有經驗和金幣`, '#8b7f99')
  }
  if (def.final) {
    addFeed('霧隱古堡挑戰完成！離開後再進來，就是新的挑戰', '#e8b318')
    setTimeout(() => useGame.getState().showToast('霧隱古堡挑戰完成！'), 2600)
  } else if (finalOpen() && inCastle()) {
    addFeed('五隻 Boss 都倒下了，主堡的封印正在鬆動…', '#a96bf0')
    spawnBosses(true)
  }
  useGame.getState().saveGame()
}

/** 任務欄：還沒打倒的 Boss，標出今天還有沒有專屬裝備 */
export function castleQuest() {
  if (castleBeaten('golem')) return { title: '霧隱古堡　挑戰完成', lines: ['走到石橋盡頭離開；再進來就是新的挑戰'] }
  const left = CASTLE_BOSSES.filter((b) => !castleBeaten(b.id) && (!b.final || finalOpen()))
  return {
    title: `霧隱古堡 ${progress.castle.beaten.length}/${CASTLE_BOSSES.length}`,
    lines: left.map((b) => `${b.place}：${b.name}${rewardReady(b.id) ? '（有專屬裝備）' : '（今日已領）'}`),
  }
}

/** 指引箭頭：最近一隻還活著的 Boss */
export function castleTarget() {
  const h = hero()
  let best: Unit | null = null
  for (const u of combat.units) {
    if (!u.alive || !castleBoss(u.castle)) continue
    if (!best || Math.hypot(u.x - h.x, u.z - h.z) < Math.hypot(best.x - h.x, best.z - h.z)) best = u
  }
  return best && { x: best.x, z: best.z }
}

/** 石碑上的說明：每隻 Boss 的狀態與打法 */
export function castleBoard(): string[] {
  const row = (id: CastleBossId) => {
    const b = castleBoss(id)!
    const state = castleBeaten(id) ? '已打倒' : b.final && !finalOpen() ? '封印中' : '挑戰中'
    return `${b.name}（${b.place}）${state}，今天的專屬裝備${rewardReady(id) ? '還沒拿' : '已領取'}。${b.hint}。`
  }
  return CASTLE_BOSSES.map((b) => row(b.id))
}
