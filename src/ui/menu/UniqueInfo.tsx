// 城堡專屬裝備的說明：特殊效果，以及套裝加成（標出這位角色已經湊到幾件）。
import { SETS, uniqueOf } from '../../data/castleGear'
import type { ClassId } from '../../data/classes'
import { SLOTS, type Item } from '../../data/items'
import { equippedItem } from '../../game/progress'

export function UniqueInfo({ item, classId, compact = false }: { item: Item; classId: ClassId; compact?: boolean }) {
  const u = uniqueOf(item)
  if (!u) return null
  const set = SETS[u.set]
  const have = SLOTS.filter((s) => uniqueOf(equippedItem(classId, s))?.set === u.set).length
  if (compact)
    return (
      <div className="uniq compact">
        {u.text}（{set.name}套裝 {have}/3）
      </div>
    )
  return (
    <div className="uniq">
      <b>{u.text}</b>
      <br />
      {set.name}套裝（同一位角色 {have}/3）
      <div className={have >= 2 ? 'on' : ''}>2 件：{set.twoText}</div>
      <div className={have >= 3 ? 'on' : ''}>3 件：{set.threeText}</div>
    </div>
  )
}
