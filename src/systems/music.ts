// 背景音樂：播放 public/audio 裡的音檔，循環。
//   目前三種地圖（草原、城鎮、霧隱古堡）用同一首，換地圖不會從頭播；之後要分開只要改 TRACKS。
// 用 <audio> 串流播放（三分鐘的曲子整首解碼成 AudioBuffer 在手機上太吃記憶體），音量接到 WebAudio 才能淡入淡出
// （iPhone 不能直接改 <audio> 的音量）。第一次有使用者操作後才會出聲（瀏覽器規定）；切到背景時暫停。
import { audioOut } from './sfx'

export type Theme = 'field' | 'town' | 'castle'

/** 《Across the Green Glade》，約 2 分 57 秒 */
const BGM = `${import.meta.env.BASE_URL}audio/across-the-green-glade.mp3`
const TRACKS: Record<Theme, string> = { field: BGM, town: BGM, castle: BGM }
/** 接在音效總音量（0.32）之後；音檔約 -16 LUFS，這個值讓音樂墊在音效底下 */
const VOLUME = 0.6
const FADE_IN = 1.6
const FADE_OUT = 0.8

interface Player {
  el: HTMLAudioElement
  gain: GainNode
  ctx: AudioContext
  on: boolean
}
const players = new Map<string, Player>()

let enabled = (() => {
  try {
    return localStorage.getItem('starwish.music') !== 'off'
  } catch {
    return true
  }
})()
let want: Theme | null = null

function ramp(p: Player, to: number, seconds: number) {
  const g = p.gain.gain
  const t = p.ctx.currentTime
  g.cancelScheduledValues(t)
  g.setValueAtTime(g.value, t)
  g.linearRampToValueAtTime(to, t + seconds)
}

/** 第一次要播某首時才建立（音樂關閉的人不會下載音檔） */
function player(url: string): Player | null {
  const have = players.get(url)
  if (have && !have.el.error) return have
  const a = audioOut()
  if (!a) return null
  const el = new Audio(url)
  el.loop = true
  el.preload = 'auto'
  const gain = a.ctx.createGain()
  gain.gain.value = 0
  a.ctx.createMediaElementSource(el).connect(gain).connect(a.out)
  have?.gain.disconnect()
  const p = { el, gain, ctx: a.ctx, on: false }
  players.set(url, p)
  return p
}

function play(p: Player) {
  // 播不出來（還沒有使用者操作、下載失敗）：標成沒在播，下次操作時再試
  p.el.play().catch(() => {
    p.on = false
  })
}

function start(p: Player) {
  p.on = true
  ramp(p, VOLUME, FADE_IN)
  if (!document.hidden) play(p)
}

function stop(p: Player) {
  p.on = false
  ramp(p, 0, FADE_OUT)
  setTimeout(
    () => {
      if (p.on) return // 淡出途中又要播了
      p.el.pause()
      p.el.currentTime = 0
    },
    FADE_OUT * 1000 + 100,
  )
}

function sync() {
  const url = enabled && want ? TRACKS[want] : null
  for (const [u, p] of players) if (p.on && u !== url) stop(p)
  if (!url || players.get(url)?.on) return
  const p = player(url)
  if (p) start(p)
}

document.addEventListener('visibilitychange', () => {
  for (const p of players.values()) {
    if (!p.on) continue
    if (document.hidden) p.el.pause()
    else play(p)
  }
})

/** 現在是哪種地圖的音樂（null 停止）；聲音還沒解鎖時先記著，之後 tryResume 會補播 */
export function setMusic(theme: Theme | null) {
  want = theme
  sync()
}
/** 使用者操作後呼叫：聲音解鎖了就開始播 */
export function tryResumeMusic() {
  sync()
}
export const musicEnabled = () => enabled
export function setMusicEnabled(on: boolean) {
  enabled = on
  try {
    localStorage.setItem('starwish.music', on ? 'on' : 'off')
  } catch {
    /* 無痕模式 */
  }
  sync()
}
export const musicState = () => {
  const p = want ? players.get(TRACKS[want]) : undefined
  return { want, playing: p?.on ? want : null, enabled }
}
/** 測試用：目前音檔的播放狀態 */
export const musicDebug = () =>
  [...players.entries()].map(([url, p]) => ({
    url,
    on: p.on,
    paused: p.el.paused,
    time: p.el.currentTime,
    duration: p.el.duration,
    loop: p.el.loop,
    volume: p.gain.gain.value,
    error: p.el.error?.code ?? null,
  }))
