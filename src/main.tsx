import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import * as cstate from './game/combat/state'
import { combat } from './game/combat/state'
import * as nav from './systems/pathfinding'
import * as stream from './world/stream'
import * as sim from './game/combat/sim'
import * as actions from './game/combat/actions'
import { progress } from './game/progress'
import * as prog from './game/progress'
import * as items from './data/items'
import * as townData from './data/town'
import * as castleData from './data/castle'
import * as castleGear from './data/castleGear'
import * as castle from './game/castle'
import * as music from './systems/music'
import { runtime } from './game/runtime'
import { useGame } from './game/store'
import * as story from './game/story'
import * as travel from './game/travel'
import * as save from './game/save'
import * as maps from './world/maps'
import { mapState } from './world/maps'
import { townStats } from './scene/Town'
import { castleStats } from './scene/Castle'
import * as cutsceneMod from './game/cutscene'
import * as mapDraw from './ui/mapDraw'
import * as layout from './data/layout'
import * as shapes from './data/regionShapes'
import * as worldData from './data/world'
import * as frontier from './game/frontier'
import * as waypoints from './game/waypoints'
import { loadUi } from './ui/LoadingScreen'
import './styles.css'
import './menu.css'
import './hud.css'
import './mobile.css'
import './menu2.css'
import './skillbar.css'

// 開發模式下把遊戲狀態掛到 window，方便在主控台檢查與自動化測試
if (import.meta.env.DEV || import.meta.env.MODE === 'town-test') {
  Object.assign(window, {
    __sw: { layout, shapes, worldData, frontier, waypoints, combat, cstate, sim, actions, runtime, useGame, progress, prog, items, townData, castleData, castleGear, castle, music, story, nav, travel, save, mapState, maps, townStats, castleStats, cutscene: cutsceneMod, loadUi, mapDraw, stream: { ...stream, stats: stream.streamStats } },
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
