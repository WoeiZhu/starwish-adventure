// 霧隱古堡的專屬裝備（神話品質）：每隻 Boss 固定掉一件，帶特殊效果；
// 同一位角色身上湊到同一套 2 件、3 件有套裝加成。野外、商店、寶箱都不會出現（rollQuality 抽不到神話）。
import type { ClassId } from './classes'
import type { CastleBossId } from './castle'
import { makeItem, type Item, type Slot } from './items'

/** 裝備效果的加總（每位角色各自計算） */
export interface GearFx {
  /** 造成傷害時回復生命（傷害的比例） */
  lifesteal: number
  /** 暴擊傷害增加（加在原本的 160% 上） */
  critDmg: number
  /** 自己生命低於一半時，造成的傷害增加 */
  lowHp: number
  /** 受到的傷害減少 */
  guard: number
  /** 把受到的傷害反彈給怪物（不會打倒怪物） */
  reflect: number
  /** 技能威力增加 */
  skill: number
  /** 每秒回復最大生命的比例 */
  regen: number
  /** 攻擊力、最大生命、暴擊率（只由套裝提供） */
  atkPct: number
  hpPct: number
  crit: number
}
export const NO_FX: GearFx = { lifesteal: 0, critDmg: 0, lowHp: 0, guard: 0, reflect: 0, skill: 0, regen: 0, atkPct: 0, hpPct: 0, crit: 0 }

export type SetId = 'hunter' | 'bulwark'
interface SetDef {
  name: string
  two: Partial<GearFx>
  three: Partial<GearFx>
  twoText: string
  threeText: string
}
export const SETS: Record<SetId, SetDef> = {
  hunter: {
    name: '夜獵',
    two: { crit: 0.08 },
    three: { atkPct: 0.15 },
    twoText: '暴擊率 +8%',
    threeText: '攻擊力 +15%',
  },
  bulwark: {
    name: '磐岩',
    two: { hpPct: 0.12 },
    three: { guard: 0.1, regen: 0.01 },
    twoText: '最大生命 +12%',
    threeText: '受到的傷害 −10%，每秒回復 1% 生命',
  },
}

export interface UniqueDef {
  boss: CastleBossId
  set: SetId
  slot: Slot
  /** 武器名稱會接上職業的武器種類 */
  name: string
  fx: Partial<GearFx>
  text: string
}
/** 每隻 Boss 的專屬裝備（以 Boss 編號當作裝備編號） */
export const UNIQUES: Record<CastleBossId, UniqueDef> = {
  bat: { boss: 'bat', set: 'hunter', slot: 'weapon', name: '夜翼', fx: { lifesteal: 0.04 }, text: '造成傷害時，回復傷害 4% 的生命' },
  boar: { boss: 'boar', set: 'hunter', slot: 'armor', name: '狂牙戰甲', fx: { lowHp: 0.15 }, text: '生命低於一半時，造成的傷害 +15%' },
  crystal: { boss: 'crystal', set: 'hunter', slot: 'accessory', name: '幽晶之瞳', fx: { critDmg: 0.25 }, text: '暴擊傷害 +25%' },
  golem: { boss: 'golem', set: 'bulwark', slot: 'weapon', name: '星核', fx: { skill: 0.12 }, text: '技能威力 +12%' },
  crab: { boss: 'crab', set: 'bulwark', slot: 'armor', name: '裂岩重甲', fx: { guard: 0.1 }, text: '受到的傷害 −10%' },
  lizard: { boss: 'lizard', set: 'bulwark', slot: 'accessory', name: '督軍戰符', fx: { reflect: 0.15 }, text: '把受到傷害的 15% 反彈給怪物（不會打倒怪物）' },
}
export const isUniqueId = (id: unknown): id is CastleBossId => typeof id === 'string' && Object.hasOwn(UNIQUES, id)
export const uniqueOf = (i: Item | undefined): UniqueDef | undefined => (i && isUniqueId(i.unique) ? UNIQUES[i.unique] : undefined)

const WEAPON_KIND: Record<ClassId, string> = { archer: '長弓', mage: '法杖', knight: '聖劍', cleric: '聖杖', assassin: '雙刃', apothecary: '藥典' }

/** 產生一件專屬裝備；武器要指定職業 */
export function makeUnique(boss: CastleBossId, level: number, classId: ClassId): Item {
  const u = UNIQUES[boss]
  const item = makeItem(u.slot, level, 5, u.slot === 'weapon' ? classId : undefined)
  item.unique = boss
  item.name = u.slot === 'weapon' ? `${u.name}${WEAPON_KIND[classId]}` : u.name
  // 飾品的能力值固定（一般飾品是隨機的）：進攻套給攻擊，防禦套給生命
  if (boss === 'crystal') item.stats = { atk: Math.round((1.5 + level * 0.5) * 3.6), crit: 0.06 }
  if (boss === 'lizard') item.stats = { hp: Math.round((15 + level * 6) * 3.6), def: Math.round((1 + level * 0.3) * 3.6) }
  return item
}

/** 一位角色身上裝備的效果加總（含套裝） */
export function gearFx(items: (Item | undefined)[]): GearFx {
  const out = { ...NO_FX }
  const add = (p: Partial<GearFx>) => {
    for (const k of Object.keys(p) as (keyof GearFx)[]) out[k] += p[k]!
  }
  const count: Record<SetId, number> = { hunter: 0, bulwark: 0 }
  for (const i of items) {
    const u = uniqueOf(i)
    if (!u) continue
    add(u.fx)
    count[u.set]++
  }
  for (const s of Object.keys(SETS) as SetId[]) {
    if (count[s] >= 2) add(SETS[s].two)
    if (count[s] >= 3) add(SETS[s].three)
  }
  return out
}
