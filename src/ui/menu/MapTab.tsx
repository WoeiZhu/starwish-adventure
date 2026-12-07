// 大地圖分頁：整個世界（正北朝上），標示你、隊友、任務目標、怪物營地、首領、寶箱、調查點、營火與已解鎖的傳送石；
// 沒去過的區域蓋霧。可以縮放（整個世界／目前區域／滾輪／＋－）與拖曳（滑鼠、觸控都行）；點傳送石 → 確認 → 傳送。
// 選單開著時遊戲是暫停的，所以只需要偶爾重畫（任務星星的呼吸動畫）；拖曳、縮放時立刻重畫。
import { useEffect, useRef, useState } from 'react'
import { REGIONS, REGION_IDS } from '../../data/regions'
import { WAYPOINTS, WAYPOINT_UNLOCK_R, waypointById } from '../../data/waypoints'
import { REGION_NAME } from '../../data/world'
import { progress } from '../../game/progress'
import { runtime } from '../../game/runtime'
import { useGame } from '../../game/store'
import { questInfo, questTarget } from '../../game/story'
import { teleportTo, waypointName } from '../../game/waypoints'
import { clampView, drawFull, fitView, getFullView, hereRegion, hitWaypoint, maxScale, regionFogged, regionView, type FullView } from '../mapDraw'

const LEGEND: [string, string, string][] = [
  ['▲', '#fff', '你（箭頭朝向）'],
  ['●', '#6cc0ff', '隊友'],
  ['★', '#ffd84a', '任務目標'],
  ['★', '#7dffb0', '新夥伴所在'],
  ['◆', '#7fe0ff', '傳送石（點它傳送）'],
  ['火', '#ff8a2a', '營火（倒下時的復活點）'],
  ['●', '#ff5d6c', '怪物營地（Lv 為等級）'],
  ['王', '#a85bf0', '區域首領'],
  ['商', '#35b3a6', '商人、村長與調查點'],
  ['霧', '#96a0ba', '還沒去過的區域'],
]

/** 傳送失敗的原因（teleportTo 的回傳）；'chased' 的文字和遊戲裡的提示一樣 */
const REFUSE: Record<string, string> = {
  locked: '這座傳送石還沒解鎖',
  chased: '強敵還在追你，現在不能傳送',
  busy: '現在不能傳送（對話中、過場中、載入中或倒下時）',
}

type Zoom = 'world' | 'region' | 'free'
/** 記住上次選的縮放（關掉再開還是同一個）；拖曳出來的自由視角不記 */
let lastZoom: 'world' | 'region' = 'world'
/** 手指或滑鼠移動超過這麼多 CSS 像素才算拖曳，不然是點擊 */
const DRAG_PX = 6
/** 點傳送石的容許範圍（CSS 像素）：手指比滑鼠粗 */
const HIT_PX = 20

export function MapTab() {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const mode = useRef<Zoom>(lastZoom)
  const free = useRef<FullView>({ s: 1, px: 0, pz: 0 })
  const selected = useRef<string | null>(null)
  const draw = useRef<(now: number) => void>(() => {})
  const drag = useRef<{ id: number; x0: number; y0: number; start: FullView; moved: boolean } | null>(null)
  const [zoom, setZoom] = useState<Zoom>(mode.current)
  const [pending, setPending] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [, setTick] = useState(0)
  const stones = progress.waypoints.length
  const shownStones = useRef(stones)

  const size = () => {
    const cv = canvas.current
    return cv ? { W: cv.width, H: cv.height } : { W: 1, H: 1 }
  }
  /** 目前畫面用的視角 */
  const currentView = (W: number, H: number): FullView => (mode.current === 'world' ? fitView(W, H) : mode.current === 'region' ? regionView(W, H, hereRegion()) : clampView(W, H, free.current))
  const setMode = (m: Zoom) => {
    mode.current = m
    if (m !== 'free') lastZoom = m
    setZoom(m)
    draw.current(performance.now())
  }
  /** 改成自由視角（拖曳、滾輪、＋－會用到），回傳這一刻的視角 */
  const toFree = () => {
    const { W, H } = size()
    free.current = currentView(W, H)
    mode.current = 'free'
    setZoom('free')
    return free.current
  }
  const zoomBy = (k: number, sx?: number, sy?: number) => {
    const { W, H } = size()
    const v = toFree()
    const ax = sx ?? W / 2
    const ay = sy ?? H / 2
    const s = Math.max(fitView(W, H).s, Math.min(maxScale(W, H), v.s * k))
    // 游標（或畫面中心）下面的世界點縮放前後留在原處
    free.current = clampView(W, H, { s, px: v.px + (ax - W / 2) / v.s - (ax - W / 2) / s, pz: v.pz + (ay - H / 2) / v.s - (ay - H / 2) / s })
    draw.current(performance.now())
  }

  draw.current = (now: number) => {
    const cv = canvas.current
    const w = wrap.current
    if (!cv || !w) return
    const cw = w.clientWidth
    const ch = w.clientHeight
    if (cw < 20 || ch < 20) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const pw = Math.round(cw * dpr)
    const ph = Math.round(ch * dpr)
    if (cv.width !== pw || cv.height !== ph) {
      cv.width = pw
      cv.height = ph
    }
    const g = cv.getContext('2d')
    if (!g) return
    g.setTransform(1, 0, 0, 1, 0, 0)
    drawFull(g, pw, ph, now / 1000, { view: currentView(pw, ph), selected: selected.current })
    if (progress.waypoints.length !== shownStones.current) {
      shownStones.current = progress.waypoints.length
      setTick((n) => n + 1)
    }
  }

  useEffect(() => {
    let id = 0
    let last = 0
    const tick = (now: number) => {
      id = requestAnimationFrame(tick)
      if (now - last < 66) return
      last = now
      draw.current(now)
    }
    id = requestAnimationFrame(tick)
    const onResize = () => setTick((n) => n + 1)
    window.addEventListener('resize', onResize)
    // 滾輪放大縮小：要擋掉頁面本身的捲動，所以用不是 passive 的原生監聽
    const cv = canvas.current
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = cv!.getBoundingClientRect()
      const k = cv!.width / r.width
      zoomBy(Math.exp(-e.deltaY * 0.0015), (e.clientX - r.left) * k, (e.clientY - r.top) * k)
    }
    cv?.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      cancelAnimationFrame(id)
      window.removeEventListener('resize', onResize)
      cv?.removeEventListener('wheel', onWheel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 失敗的原因顯示 4 秒就收掉
  useEffect(() => {
    if (!msg) return
    const id = window.setTimeout(() => setMsg(''), 4000)
    return () => window.clearTimeout(id)
  }, [msg])

  const choose = (id: string | null) => {
    selected.current = id
    setPending(id)
    setMsg('')
    draw.current(performance.now())
  }

  // ── 拖曳與點擊（滑鼠與觸控都是 pointer 事件）──
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button > 0) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // 合成的事件沒有可抓的指標，照樣能拖
    }
    const { W, H } = size()
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, start: currentView(W, H), moved: false }
  }
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const dx = e.clientX - d.x0
    const dy = e.clientY - d.y0
    if (!d.moved) {
      if (Math.hypot(dx, dy) < DRAG_PX) return
      d.moved = true
      toFree()
    }
    // 地圖跟著手走：畫布像素與 CSS 像素的比例要換算；位置從按下去的那一刻算起，來回拖不會累積誤差
    const cv = e.currentTarget
    const k = cv.width / cv.getBoundingClientRect().width
    const { W, H } = size()
    free.current = clampView(W, H, { s: d.start.s, px: d.start.px - (dx * k) / d.start.s, pz: d.start.pz - (dy * k) / d.start.s })
    draw.current(performance.now())
  }
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    if (d.moved) return
    // 沒拖：算點擊。點到已解鎖的傳送石就選它（跳確認框），點空地就取消選取
    const cv = e.currentTarget
    const r = cv.getBoundingClientRect()
    const k = cv.width / r.width
    const hit = hitWaypoint(getFullView(), (e.clientX - r.left) * k, (e.clientY - r.top) * k, HIT_PX * k)
    choose(hit ? hit.id : null)
  }
  const onPointerCancel = () => {
    drag.current = null
  }

  const confirmTeleport = () => {
    const w = pending ? waypointById(pending) : null
    if (!w) return
    const r = teleportTo(w.id)
    if (r === 'ok') {
      const g = useGame.getState()
      g.showToast(`傳送到${waypointName(w)}`)
      g.closeMenu()
      return
    }
    choose(null)
    setMsg(REFUSE[r] ?? '現在不能傳送')
  }

  const quest = questInfo()
  const t = questTarget()
  const dist = t ? Math.round(Math.hypot(t.x - runtime.player.x, t.z - runtime.player.z)) : null
  const here = hereRegion()
  const pendingStone = pending ? waypointById(pending) : null
  const visited = REGION_IDS.filter((r) => REGIONS[r].kind !== 'road' && !regionFogged(r)).length
  const fields = REGION_IDS.filter((r) => REGIONS[r].kind !== 'road').length

  return (
    <div className="map-tab">
      <div className="map-wrap" ref={wrap}>
        <canvas
          ref={canvas}
          aria-label="大地圖"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        />
        <div className="map-zoom" role="group" aria-label="縮放">
          <button type="button" data-zoom="world" className={zoom === 'world' ? 'on' : ''} onClick={() => setMode('world')}>
            整個世界
          </button>
          <button type="button" data-zoom="region" className={zoom === 'region' ? 'on' : ''} onClick={() => setMode('region')}>
            目前區域
          </button>
          <button type="button" data-zoom="in" aria-label="放大" onClick={() => zoomBy(1.6)}>
            ＋
          </button>
          <button type="button" data-zoom="out" aria-label="縮小" onClick={() => zoomBy(1 / 1.6)}>
            －
          </button>
        </div>
        {pendingStone && (
          <div className="map-confirm" role="alertdialog" aria-label="確認傳送">
            <span>
              傳送到「<b>{waypointName(pendingStone)}</b>」？
            </span>
            <button type="button" className="go" onClick={confirmTeleport}>
              傳送
            </button>
            <button type="button" className="no" onClick={() => choose(null)}>
              取消
            </button>
          </div>
        )}
        {msg && (
          <div className="map-msg" role="status">
            {msg}
          </div>
        )}
      </div>
      <aside className="map-side">
        <div className="map-here">
          <small>目前位置</small>
          <b>{REGION_NAME[here]}</b>
        </div>
        <div className="map-quest">
          <small>任務</small>
          <b>◆ {quest.title}</b>
          {quest.lines.map((l) => (
            <span key={l}>{l}</span>
          ))}
          {dist !== null && <em>目標距離約 {dist} 公尺</em>}
        </div>
        <div className="map-hint">
          <small>
            探索 {visited}/{fields}　傳送石 {stones}/{WAYPOINTS.length}
          </small>
          {stones === 0
            ? `還沒有解鎖的傳送石：走到傳送石旁（${WAYPOINT_UNLOCK_R} 公尺內）就會解鎖，之後可以在這裡點它傳送`
            : '點亮起的傳送石，確認後就傳送過去（免費）。被強敵追著時不能傳送'}
        </div>
        <ul className="map-legend">
          {LEGEND.map(([glyph, color, text]) => (
            <li key={text}>
              <i style={{ color }}>{glyph}</i>
              {text}
            </li>
          ))}
        </ul>
      </aside>
    </div>
  )
}
