// 背景音樂測試（本機 Edge 無頭，先開 dev server：port 5183）
//   node music-qa.mjs
// 檢查：進遊戲前不下載不播；第一次操作後播音檔並循環；換地圖接著播不從頭；接近結尾會接回開頭；
//       音樂開關、重新開啟、切到背景暫停；音樂關閉的人不下載；手機觸控點一下就會播；主控台無錯誤
import { chromium } from 'playwright-core'

const URL_ = process.env.QA_URL ?? 'http://localhost:5183/'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(ok ? '✔' : '✘', name, detail)
}
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const errs = []

async function open(options, before) {
  const ctx = await browser.newContext(options)
  if (before) await ctx.addInitScript(before)
  const page = await ctx.newPage()
  const got = []
  page.on('request', (r) => r.url().endsWith('.mp3') && got.push(r.url()))
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message))
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
  await page.goto(URL_, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 30000 })
  const ev = (f, a) => page.evaluate(f, a)
  const state = () => ev(() => ({ ...window.__sw.music.musicState(), tracks: window.__sw.music.musicDebug() }))
  const startGame = async () => {
    await ev(() => {
      const sw = window.__sw
      sw.useGame.getState().setProfile({ classId: 'knight', name: '音樂' })
      sw.useGame.getState().startGame()
      for (const u of sw.combat.units) if (u.team === 'enemy') (u.alive = false), (u.deadTime = -1e6)
      sw.useGame.setState({ dialog: null })
    })
    await page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 60000 })
  }
  return { ctx, page, ev, state, startGame, got }
}
const wait = (p, ms) => p.page.waitForTimeout(ms)

// ───── 電腦 ─────
const d = await open({ viewport: { width: 1280, height: 720 } })
await wait(d, 1500)
let s = await d.state()
check('標題畫面：不下載也不播音樂', d.got.length === 0 && s.tracks.length === 0 && s.want === null, JSON.stringify({ got: d.got.length, want: s.want }))
await d.startGame()
await d.page.keyboard.press('Shift')
await wait(d, 2500)
s = await d.state()
let t = s.tracks[0]
check('進遊戲並按鍵後：播放音檔，草原曲', s.playing === 'field' && s.tracks.length === 1 && t && !t.paused && t.time > 0.5, JSON.stringify(s))
check('音檔正確、長度約 177 秒、設定循環、沒有錯誤', t?.url.endsWith('audio/across-the-green-glade.mp3') && Math.abs(t.duration - 176.85) < 1 && t.loop && t.error === null, JSON.stringify(t))
check('淡入後音量到位（0.6）', Math.abs(t.volume - 0.6) < 0.02, String(t.volume))

const before = (await d.state()).tracks[0].time
await d.ev(() => window.__sw.travel.enterMap(window.__sw.townData.TOWN_ID, window.__sw.townData.TOWN_SPAWN))
await d.page.waitForFunction(() => !window.__sw.mapState.loading, null, { timeout: 90000 })
await wait(d, 800)
s = await d.state()
check('換到城鎮：同一首接著播，不從頭', s.playing === 'town' && s.tracks.length === 1 && !s.tracks[0].paused && s.tracks[0].time > before, JSON.stringify({ before, now: s.tracks[0].time, playing: s.playing }))
await d.ev(() => window.__sw.travel.enterMap('mistveil-castle', window.__sw.castleData.CASTLE_SPAWN))
await d.page.waitForFunction(() => !window.__sw.mapState.loading, null, { timeout: 90000 })
await wait(d, 800)
s = await d.state()
check('換到城堡：同一首接著播', s.playing === 'castle' && s.tracks.length === 1 && !s.tracks[0].paused && s.tracks[0].time > before)
check('音檔只下載一個網址', new Set(d.got).size === 1, `${d.got.length} 次請求`)

// 循環：跳到結尾前 1.5 秒
await d.ev(() => {
  window.__audios = []
  const proto = HTMLMediaElement.prototype
  const orig = proto.play
  proto.play = function () {
    window.__audios.push(this)
    return orig.call(this)
  }
})
await d.ev(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
  document.dispatchEvent(new Event('visibilitychange'))
})
await wait(d, 300)
s = await d.state()
check('切到背景：暫停', s.tracks[0].paused && s.tracks[0].on, JSON.stringify(s.tracks[0]))
await d.ev(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
  document.dispatchEvent(new Event('visibilitychange'))
})
await wait(d, 600)
s = await d.state()
check('切回來：繼續播', !s.tracks[0].paused)
await d.ev(() => {
  const el = window.__audios.at(-1)
  el.currentTime = el.duration - 1.5
})
await wait(d, 4000)
s = await d.state()
check('播到結尾後接回開頭繼續（循環）', !s.tracks[0].paused && s.tracks[0].time > 0.5 && s.tracks[0].time < 10, `time=${s.tracks[0].time.toFixed(2)}`)

// 開關
await d.ev(() => window.__sw.music.setMusicEnabled(false))
await wait(d, 1500)
s = await d.state()
check('音樂關閉：淡出後暫停', s.playing === null && s.tracks[0].paused && s.tracks[0].volume < 0.02, JSON.stringify(s.tracks[0]))
await d.ev(() => window.__sw.music.setMusicEnabled(true))
await wait(d, 1500)
s = await d.state()
check('重新開啟：從頭播', s.playing === 'castle' && !s.tracks[0].paused && s.tracks[0].time < 3, `time=${s.tracks[0].time.toFixed(2)}`)
await d.ev(() => {
  window.__sw.music.setMusicEnabled(false)
  setTimeout(() => window.__sw.music.setMusicEnabled(true), 200)
})
await wait(d, 1800)
s = await d.state()
check('快速關了又開：不會停掉', !s.tracks[0].paused && s.tracks[0].on && s.tracks[0].volume > 0.5, JSON.stringify(s.tracks[0]))
await d.ctx.close()

// ───── 音樂關閉的人 ─────
const off = await open({ viewport: { width: 1280, height: 720 } }, () => localStorage.setItem('starwish.music', 'off'))
await off.startGame()
await off.page.keyboard.press('Shift')
await wait(off, 1500)
s = await off.state()
check('音樂設定是關：不下載音檔、不播', off.got.length === 0 && s.playing === null && s.enabled === false, JSON.stringify({ got: off.got.length }))
await off.ctx.close()

// ───── 手機觸控 ─────
const m = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true })
await m.startGame()
await m.page.touchscreen.tap(422, 120)
await wait(m, 2200)
s = await m.state()
check('手機點一下畫面就開始播', s.playing === 'field' && s.tracks[0] && !s.tracks[0].paused && s.tracks[0].time > 0.3, JSON.stringify(s.tracks[0] ?? null))
await m.ctx.close()

check('主控台沒有錯誤', errs.length === 0, errs.slice(0, 3).join(' | '))
const fail = results.filter((r) => !r.ok)
console.log(`\n結果：${results.length - fail.length}/${results.length} 通過`)
for (const f of fail) console.log('✘', f.name, f.detail)
await browser.close()
process.exit(fail.length ? 1 : 0)
