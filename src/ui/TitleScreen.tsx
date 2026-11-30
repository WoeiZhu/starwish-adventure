// 進遊戲前的畫面：
//   全新遊戲 → 創建角色（名字、四職業），左側 3D 人物即時預覽。
//   玩過 → 預設最後一次玩的角色（直接「繼續冒險」），可切換其他角色、刪除，或按「創新人物」另開一個（最多 3 個）。
import { useState } from 'react'
import { CLASSES, HERO_CLASSES as CLASS_ORDER } from '../data/classes'
import { SLOT_COUNT } from '../game/save'
import { useGame } from '../game/store'
import { enterAppMode } from '../systems/mobile'

export function TitleScreen() {
  const hero = useGame((s) => s.hero)
  const setProfile = useGame((s) => s.setProfile)
  const startGame = useGame((s) => s.startGame)
  const continueGame = useGame((s) => s.continueGame)
  const selectSlot = useGame((s) => s.selectSlot)
  const deleteSlot = useGame((s) => s.deleteSlot)
  const newSlot = useGame((s) => s.newSlot)
  const save = useGame((s) => s.save)
  const saves = useGame((s) => s.saves)
  const slot = useGame((s) => s.slot)
  const cls = CLASSES[hero.classId]

  // 創新人物：記下要寫進哪一欄；null = 不在創建畫面（有存檔時才有「不創建」的狀態）
  const [creating, setCreating] = useState<number | null>(null)
  const [confirmDel, setConfirmDel] = useState(false)
  const full = saves.length >= SLOT_COUNT
  const showCreate = !save || creating !== null

  const begin = () => {
    void enterAppMode()
    startGame(creating ?? slot)
  }
  const openCreate = () => {
    const free = newSlot()
    if (free !== null) setCreating(free)
  }
  const cancelCreate = () => {
    setCreating(null)
    if (save) selectSlot(save.slot) // 預覽換回原本的角色
  }

  return (
    <div className="title">
      <div className="title-logo">
        <div className="title-en">✦ STARWISH ADVENTURE</div>
        <h1>星願冒險團</h1>
        <p>可愛 3D 奇幻冒險 · 第一～二章 · 探索、戰鬥與成長</p>
      </div>

      {showCreate ? (
        <form
          className="panel create"
          onSubmit={(e) => {
            e.preventDefault()
            begin()
          }}
        >
          <h2>{save ? '創建新角色' : '創建你的冒險者'}</h2>
          {save && <div className="create-note">新角色有自己的存檔，不會影響「{save.name}」。</div>}

          <label className="field-label" htmlFor="hero-name">
            名字
          </label>
          <input
            id="hero-name"
            className="text-input"
            value={hero.name}
            maxLength={8}
            onChange={(e) => setProfile({ name: e.target.value })}
          />

          <div className="field-label">職業</div>
          <div className="class-grid">
            {CLASS_ORDER.map((id) => {
              const c = CLASSES[id]
              return (
                <button
                  type="button"
                  key={id}
                  className={'class-card' + (hero.classId === id ? ' on' : '')}
                  onClick={() => setProfile({ classId: id })}
                >
                  <span className="class-dot" style={{ background: c.colors.primary, borderColor: c.colors.accent }} />
                  <span className="class-name">{c.name}</span>
                  <span className="class-role">{c.role}</span>
                </button>
              )
            })}
          </div>
          <div className="class-detail">
            <b>{cls.name}</b>　{cls.desc}
            <br />
            職業強化 · {cls.buff.name}：{cls.buff.desc}
          </div>

          <button type="submit" className="btn-primary">
            開始冒險
          </button>
          {save && (
            <button type="button" className="btn back-btn" onClick={cancelCreate}>
              ← 返回「{save.name}」
            </button>
          )}
        </form>
      ) : (
        <div className="panel create welcome">
          <h2>歡迎回來</h2>
          <div className="hero-card">
            <span className="class-dot" style={{ background: CLASSES[save.classId].colors.primary, borderColor: CLASSES[save.classId].colors.accent }} />
            <div className="hero-card-text">
              <b className="hero-card-name">{save.name}</b>
              <span>
                {CLASSES[save.classId].name} · LV.{save.level}
              </span>
              <span className="hero-card-time">最後遊玩 {new Date(save.savedAt).toLocaleString('zh-TW')}</span>
            </div>
          </div>
          <div className="class-detail">{CLASSES[save.classId].desc}</div>

          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              void enterAppMode()
              continueGame()
            }}
          >
            繼續冒險
          </button>

          {saves.length > 1 && (
            <>
              <div className="field-label">我的角色</div>
              <div className="slot-list">
                {saves.map((s) => (
                  <button
                    type="button"
                    key={s.slot}
                    className={'slot-chip' + (s.slot === save.slot ? ' on' : '')}
                    onClick={() => {
                      setConfirmDel(false)
                      selectSlot(s.slot)
                    }}
                  >
                    <span className="class-dot" style={{ background: CLASSES[s.classId].colors.primary, borderColor: CLASSES[s.classId].colors.accent }} />
                    <span>
                      {s.name}
                      <small>
                        {CLASSES[s.classId].name} LV.{s.level}
                      </small>
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}

          <div className="welcome-actions">
            <button type="button" className="btn new-char" disabled={full} onClick={openCreate}>
              ＋ 創新人物
            </button>
            {confirmDel ? (
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  setConfirmDel(false)
                  deleteSlot(save.slot)
                }}
              >
                確定刪除「{save.name}」？
              </button>
            ) : (
              <button type="button" className="btn" onClick={() => setConfirmDel(true)}>
                刪除此角色
              </button>
            )}
          </div>
          {full && <div className="create-note">角色已滿 {SLOT_COUNT} 個，先刪除一個才能創新人物。</div>}
          {confirmDel && (
            <button type="button" className="btn back-btn" onClick={() => setConfirmDel(false)}>
              不刪了
            </button>
          )}
        </div>
      )}
    </div>
  )
}
