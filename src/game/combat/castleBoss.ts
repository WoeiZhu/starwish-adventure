// 霧隱古堡 Boss 的招式。每一招都先出紅圈（hazards），至少留 1 秒讓玩家走開或翻滾。
// 由 sim.ts 的 enemySpecial 每幀呼叫；回傳前都會先設好下一招的倒數（special）。
import { castleBoss } from '../../data/castle'
import { sfx } from '../../systems/sfx'
import { burst, pillar, ring, shake } from './fx'
import { addFeed, addFloater, combat, dist, setEnemyLevel, spawnEnemy } from './state'
import type { Hazard, Unit } from './types'

/** 同時存在的手下最多幾隻（狂暴、督軍的援軍共用） */
export const MAX_MINIONS = 3
const minions = (e: Unit) => combat.units.filter((u) => u.castle === 'minion' && u.tag === e.tag && u.alive).length

/** 讓畫面播放一次動作片段 */
function action(e: Unit, clip: string) {
  e.actionClip = clip
  e.actionSeq++
}

function circle(e: Unit, x: number, z: number, radius: number, delay: number, power: number, extra: Partial<Hazard> = {}) {
  combat.hazards.push({ owner: e, x, z, radius, delay, total: delay, power, ...extra })
}

/** 站著蓄力：期間不移動、不普攻 */
function hold(e: Unit, time: number, label: string) {
  e.castT = time
  e.castKind = 'hold'
  e.atkTimer = Math.max(e.atkTimer, time + 0.2)
  addFloater(e, label, '#ff8f8f', true, 3.4)
  sfx.taunt()
}

/** 召喚手下（一起算在 MAX_MINIONS 內） */
export function callMinions(e: Unit, count: number) {
  const def = castleBoss(e.castle)
  if (!def) return
  const n = Math.min(count, MAX_MINIONS - minions(e))
  for (let i = 0; i < n; i++) {
    const side = i % 2 ? 1 : -1
    const m = spawnEnemy({ ...def.summon, x: e.x + side * (2.6 + i * 0.4), z: e.z + 1.4, level: Math.max(1, e.level - 2), tag: e.tag ?? 'castle' })
    m.castle = 'minion'
    setEnemyLevel(m, m.level) // 標成城堡的怪之後，改用城堡的成長方式重算
    ring(m.x, m.z, def.color, 0.3, 2.2, 0.5)
  }
}

/** 威嚇（砂鱗督軍）完成：召來援軍，並提高攻速 */
export function finishRoar(e: Unit) {
  callMinions(e, 2)
  e.interval = Math.max(0.6, e.interval * 0.88)
  addFloater(e, '戰意高昂！', '#ffb03a', true, 3.4)
  addFeed(`${e.name}的威嚇召來了援軍！`, '#e0525a')
  pillar(e.x, e.z, '#ffb03a', 1.2, 6, 1)
  ring(e.x, e.z, '#ffb03a', 0.5, 7, 0.7)
  shake(0.35)
}

/** 十字或直線：從 e 往 (dx, dz) 方向連續落下的圈 */
function line(e: Unit, dx: number, dz: number, count: number, step: number, radius: number, delay: number, power: number) {
  for (let i = 1; i <= count; i++) circle(e, e.x + dx * step * i, e.z + dz * step * i, radius, delay + i * 0.12, power)
}

export function castleSpecial(e: Unit, t: Unit) {
  if (e.special > 0) return
  const d = dist(e, t) || 1
  if (d > 12) return
  const angry = e.enraged
  const party = combat.units.filter((u) => u.team === 'party' && u.alive)
  // 輪流出招：combo 每次加一
  const n = e.combo++
  switch (e.castle) {
    case 'boar': {
      // 衝撞；狂暴後連衝三次（第四次之間休息）
      const last = !angry || n % 3 === 2
      e.special = last ? (angry ? 5 : 5.5) : 1.9
      const delay = 1.1
      circle(e, t.x, t.z, 2.2, delay, 1.45, { dash: true, dashClip: 'Attack' })
      hold(e, delay - 0.3, angry ? `連續衝撞 ${(n % 3) + 1}！` : '蓄力衝撞！')
      return
    }
    case 'bat': {
      e.special = angry ? 5 : 6.5
      if (n % 2 === 0) {
        // 每位隊員腳下各一圈
        for (const u of party) circle(e, u.x, u.z, 1.9, 1.3, 1.2, { color: '#b06bff' })
        action(e, 'Attack')
        hold(e, 1, '暗影音波！')
      } else {
        circle(e, t.x, t.z, 2, 1.1, 1.4, { dash: true, dashClip: 'Attack' })
        hold(e, 0.8, '俯衝！')
      }
      return
    }
    case 'crab': {
      e.special = angry ? 5 : 6.5
      if (n % 2 === 0) {
        line(e, (t.x - e.x) / d, (t.z - e.z) / d, 5, 2.4, 1.8, 1.1, 1.5)
        action(e, 'Attack')
        hold(e, 1.1, '裂地！')
      } else {
        circle(e, e.x, e.z, angry ? 5 : 4.4, 1.5, 1.6)
        hold(e, 1.4, '巨螯迴旋！')
      }
      return
    }
    case 'crystal': {
      e.special = angry ? 5 : 6.5
      action(e, 'Shoot')
      if (n % 2 === 0) {
        // 外圈：站在中央是安全的
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2
          circle(e, t.x + Math.cos(a) * 3.6, t.z + Math.sin(a) * 3.6, 1.55, 1.4, 1.2, { color: '#b06bff' })
        }
        hold(e, 1, '星晶環！')
      } else {
        circle(e, t.x, t.z, 3.2, 1.4, 1.5, { color: '#b06bff' })
        hold(e, 1, '星晶墜落！')
      }
      return
    }
    case 'lizard': {
      if (n % 3 === 1) {
        // 威嚇：1.8 秒內暈眩可以打斷
        e.special = angry ? 5.5 : 7
        e.castT = 1.8
        e.castKind = 'roar'
        e.atkTimer = Math.max(e.atkTimer, 2)
        action(e, 'Threaten')
        addFloater(e, '威嚇…', '#ffb03a', true, 3.4)
        addFeed(`${e.name}正在威嚇！用暈眩技能打斷牠`, '#e0525a')
        ring(e.x, e.z, '#ffb03a', 0.5, 6, 1.6)
        sfx.taunt()
        return
      }
      e.special = angry ? 4.5 : 6
      // 矛雨：隊伍附近隨機落下
      for (let i = 0; i < (angry ? 8 : 6); i++) {
        const u = party[i % party.length]
        const a = Math.random() * Math.PI * 2
        const r = i < party.length ? 0.4 : 1.5 + Math.random() * 2
        circle(e, u.x + Math.cos(a) * r, u.z + Math.sin(a) * r, 1.5, 1.2 + (i % 3) * 0.15, 1.15)
      }
      action(e, 'Attack')
      hold(e, 1, '矛雨！')
      return
    }
    case 'golem': {
      e.special = angry ? 4.2 : 5.8
      e.attackAnim = 1
      const k = n % 3
      if (k === 0) {
        circle(e, t.x, t.z, 4, 1.4, 1.7)
        hold(e, 1.3, '星核重擊！')
      } else if (k === 1) {
        // 十字地裂：第一條對準目標；狂暴時變成米字（八個方向）
        const a0 = Math.atan2(t.z - e.z, t.x - e.x)
        const dirs = angry ? 8 : 4
        for (let i = 0; i < dirs; i++) {
          const a = a0 + (i / dirs) * Math.PI * 2
          line(e, Math.cos(a), Math.sin(a), 4, 2.5, 1.5, 1.3, 1.4)
        }
        hold(e, 1.4, '十字地裂！')
      } else {
        // 外圈落石：貼近魔像是安全的
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2
          circle(e, e.x + Math.cos(a) * 6, e.z + Math.sin(a) * 6, 1.8, 1.5, 1.5, { color: '#b06bff' })
        }
        hold(e, 1.3, '落石環！靠近魔像')
      }
      burst(e.x, 0.4, e.z, '#b58cff', 18, 4, { up: 3, gravity: 6, size: 0.12, life: 0.7 })
      return
    }
  }
}
