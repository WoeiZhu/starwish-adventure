// 背景音樂：進入遊戲後依地圖告訴 music.ts 要播哪種；第一次點擊／按鍵後才會開始（瀏覽器規定）。
import { useEffect } from 'react'
import { useGame } from '../game/store'
import { setMusic, tryResumeMusic } from '../systems/music'
import { unlockAudio } from '../systems/sfx'

export function Music() {
  const phase = useGame((s) => s.phase)
  const mapId = useGame((s) => s.mapId)
  useEffect(() => {
    setMusic(phase === 'playing' ? (mapId === 'overworld' ? 'field' : mapId === 'mistveil-castle' ? 'castle' : 'town') : null)
  }, [phase, mapId])
  useEffect(() => {
    const on = () => {
      unlockAudio()
      tryResumeMusic()
    }
    // 觸控裝置要到手指放開（pointerup／touchend）才算「使用者操作」，只聽 pointerdown 播不出音檔
    const events = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const
    for (const e of events) window.addEventListener(e, on, true)
    return () => {
      for (const e of events) window.removeEventListener(e, on, true)
    }
  }, [])
  return null
}
