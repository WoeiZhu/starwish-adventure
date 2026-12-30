// 3D 場景層入口：光照、世界、主角、NPC、史萊姆與相機。
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { Canvas, events, extend, useFrame, useThree } from '@react-three/fiber'
import { ActorGroup, activeActorHit } from './actorTransforms'
import { ENEMY_SLOTS, enemyAt, hero } from '../game/combat/state'
import { runtime } from '../game/runtime'
import { useGame, type Quality } from '../game/store'
import { updatePortals } from '../game/travel'
import { CASTLE_ID } from '../world/maps'
import { TOWN_ID } from '../data/town'
import { isTouch } from '../systems/mobile'
import { CameraRig } from './CameraRig'
import { FieldView, SUN_OFFSET } from './fieldShadows'
import { FieldBatches } from './FieldBatches'
import { SHADOW_ONLY_LAYER } from './Chunks'
import { CombatLayer } from './CombatLayer'
import { Interactables } from './Interactables'
import { MoveMarker, Player } from './Player'
import { SkillVfx, skillVfxRef } from './SkillVfx'
import { vfxBus } from '../vfx/bus'
import { Enemy } from './Enemy'
import { Castle, CASTLE_SKY } from './Castle'
import { Town } from './Town'
import { TownVistaFrame } from './town2/TownMaps'
import { Vista } from './Vista'
import { World } from './World'

/** 每幀檢查主角有沒有走進城門（進城／出城） */
function Portals() {
  useFrame(() => updatePortals())
  return null
}

const EnemySlot = extend(ActorGroup)

// 骨架網格的靜態外框不含動畫。用槽位外層一次判斷整隻怪，保留本體、配件與影子的空間。
// 放在 CameraRig 之後，旋轉鏡頭當幀就使用新視角。動畫、鎖定與戰鬥照常更新。
function EnemySlots({ view }: { view: FieldView }) {
  const slots = useRef<(THREE.Group | null)[]>([])
  const { projection, bounds } = useMemo(() => ({
    projection: new THREE.Matrix4(), bounds: new THREE.Sphere(),
  }), [])
  useFrame(({ camera }) => {
    const field = useGame.getState().mapId === 'overworld'
    const target = hero()?.targetId
    if (field) {
      camera.updateMatrixWorld()
      view.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    }
    view.updateSun(field)
    for (let i = 0; i < ENEMY_SLOTS; i++) {
      const slot = slots.current[i]
      if (!slot) continue
      const u = enemyAt(i)
      if (!field || !u || u.tier !== 'normal' || u.castle !== null || u.id === target ||
          u.targetId || u.attackAnim > 0 || !u.alive ||
          (u.x - runtime.player.x) ** 2 + (u.z - runtime.player.z) ** 2 <= 14 ** 2) {
        slot.visible = true
        continue
      }
      bounds.center.set(u.x, 1.5, u.z)
      bounds.radius = Math.max(6, 6 * u.radius)
      slot.visible = view.intersectsSphere(bounds)
    }
  })
  return <>{Array.from({ length: ENEMY_SLOTS }, (_, i) => (
    <EnemySlot key={i} name={`enemy-slot-${i}`} ref={g => { slots.current[i] = g }}>
      <Enemy slot={i} />
    </EnemySlot>
  ))}</>
}

const SKY = '#d6eefa'

/** 陽光與陰影範圍跟著主角移動，讓大地圖也有清楚的影子 */
function Lighting({ castle, view }: { castle: boolean; view: FieldView }) {
  const sun = useRef<THREE.DirectionalLight>(null!)
  const quality = useGame((s) => s.quality)
  // 省電模式用較小的陰影貼圖；換尺寸要丟掉舊貼圖讓它重建
  useEffect(() => {
    const size = quality === 'high' ? 2048 : 1024 // 中／低畫質：陰影貼圖 1024
    const shadow = sun.current.shadow
    if (shadow.mapSize.x === size) return
    shadow.mapSize.set(size, size)
    shadow.map?.dispose()
    shadow.map = null
  }, [quality])
  useEffect(() => {
    const shadow = sun.current.shadow
    const cam = shadow.camera
    cam.left = -34
    cam.right = 34
    cam.top = 34
    cam.bottom = -34
    cam.near = 1
    cam.far = 90
    cam.updateProjectionMatrix()
    cam.layers.enable(SHADOW_ONLY_LAYER) // 區塊合併的影子網格只在這個圖層，主鏡頭看不到
    // 只擴充這盞太陽的陰影檢查，沿用 Three 的世界座標包圍球與原有光源範圍。
    const frustum = shadow.getFrustum()
    const original = frustum.intersectsSphere
    frustum.intersectsSphere = sphere => original.call(frustum, sphere) && view.canCast(sphere)
    return () => { frustum.intersectsSphere = original }
  }, [view])
  useFrame(() => {
    const { x, z } = runtime.player
    sun.current.position.set(x, 0, z).add(SUN_OFFSET)
    sun.current.target.position.set(x, 0, z)
    sun.current.target.updateMatrixWorld()
  })
  return (
    <>
      {/* 古堡是暮色：冷色環境光＋月光；人物仍要看得清楚，所以不會太暗 */}
      <hemisphereLight color={castle ? '#b9c6f2' : '#ffffff'} groundColor={castle ? '#4a3f66' : '#b9e3a0'} intensity={castle ? 1.15 : 1.05} />
      <directionalLight
        ref={sun}
        color={castle ? '#c3cdfa' : '#fff1d6'}
        intensity={castle ? 1.25 : 1.7}
        castShadow
        shadow-bias={-0.0006}
        shadow-normalBias={0.03}
      />
    </>
  )
}

/** 限山谷試走頁。每秒更新一次，讀取上一幀含陰影的繪製次數。 */
function ValleyMeter() {
  const sample = useRef({ frames: 0, calls: 0, seconds: 0 })
  useFrame(({ gl }, dt) => {
    const s = sample.current
    if (dt > 1 || !gl.info.render.calls) {
      s.frames = s.calls = s.seconds = 0
      return
    }
    s.frames++
    s.calls += gl.info.render.calls
    s.seconds += dt
    if (s.seconds < 1) return
    const meter = document.getElementById('valley-meter')
    if (meter) meter.textContent = `${Math.round(s.frames / s.seconds)} FPS · ${Math.round(s.calls / s.frames)} 次/幀`
    s.frames = s.calls = s.seconds = 0
  })
  return null
}

/** 開發模式：把 renderer 與 scene 掛到 window.__sw，自動化測試用來量效能與記憶體 */
function DevHooks() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  useEffect(() => {
    if (!import.meta.env.DEV && import.meta.env.MODE !== 'town-test') return
    const sw = (window as unknown as { __sw?: Record<string, unknown> }).__sw
    if (sw) Object.assign(sw, { gl, scene, camera, vfx: skillVfxRef, vfxBus })
  }, [gl, scene, camera])
  return null
}

/**
 * 幀率上限：Canvas 改成 frameloop="demand"，這裡自己跑 rAF，每隔 1000/fps 毫秒要一幀。
 * 手機螢幕多是 90～120Hz，不限的話站著不動也每秒畫滿，是發燙的主因之一。
 */
function FrameCap({ fps }: { fps: number }) {
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    const gap = (1000 / fps) * 0.9 // 留 10% 給 rAF 時間戳的誤差：60Hz 螢幕上 30 fps 就是每 2 個 vsync 畫一次
    let last = -Infinity
    let id = requestAnimationFrame(function tick(now) {
      id = requestAnimationFrame(tick)
      if (now - last < gap) return
      last = now
      invalidate()
    })
    return () => cancelAnimationFrame(id)
  }, [fps, invalidate])
  return null
}

/** 省電畫質 30 fps；其他畫質在手機上 60 fps；電腦不限（跟螢幕更新率） */
function frameCap(quality: Quality, touch: boolean) {
  return quality === 'saver' ? 30 : touch ? 60 : 0
}

// 建立 WebGL 的當幀先讓瀏覽器畫出介面，再掛載場景與技能特效。
function SceneStart({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const gl = useThree(s => s.gl)
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      // 第一次上傳貼圖會查詢此擴充。先查好，避免在著色器佇列後等待。
      gl.extensions.has('EXT_texture_filter_anisotropic')
      setReady(true)
    })
    return () => cancelAnimationFrame(frame)
  }, [gl])
  return ready ? children : null
}

export function GameScene() {
  const view = useMemo(() => new FieldView(), [])
  const quality = useGame((s) => s.quality)
  const mapId = useGame((s) => s.mapId)
  const castle = mapId === CASTLE_ID
  const cap = frameCap(quality, isTouch)
  return (
    <Canvas
      events={store => ({ ...events(store), filter: hits => hits.filter(activeActorHit) })}
      frameloop={cap ? 'demand' : 'always'}
      shadows
      flat
      // 解析度倍率上限：低畫質不放大（手機像素密度 3 倍時差很多）、中畫質 1.5、高畫質電腦 2 / 手機 1.5
      dpr={quality === 'saver' ? 1 : quality === 'mid' || isTouch ? [1, 1.5] : [1, 2]}
      // far 要蓋住整個世界：從世界一端看得到另一端的遠景山脈與地標（天空球跟著 far 縮放，見 Vista.tsx）
      camera={{ fov: 40, near: 0.1, far: 900, position: [0, 6, 16] }}
      gl={{ antialias: true }}
    >
      <color key={castle ? 'c-bg' : 'bg'} attach="background" args={[castle ? CASTLE_SKY : SKY]} />
      <fog key={castle ? 'c-fog' : 'fog'} attach="fog" args={castle ? [CASTLE_SKY, 38, 190] : [SKY, 55, 150]} />
      <SceneStart>
        <Lighting castle={castle} view={view} />
        {/* 同一時間只掛一張地圖：離開的那張會卸下並釋放資源 */}
        {mapId === 'overworld' ? <World /> : castle ? <Castle /> : <Town />}
        {/* 天空與遠景山脈兩張地圖共用，一直掛著；新版城鎮裡轉到和主線世界一致的方位 */}
        {/* 一直掛著（換地圖時不重建，避免資源累積），只切換外層的變換 */}
        <group visible={!castle}>
          <TownVistaFrame inTown={mapId === TOWN_ID}>
            <Vista />
          </TownVistaFrame>
        </group>
        <Portals />
        <Player />
        <CombatLayer />
        <SkillVfx />
        <MoveMarker />
        <Interactables view={view} />
        <CameraRig />
        <EnemySlots view={view} />
        {mapId === 'overworld' && <FieldBatches view={view} />}
        {cap > 0 && <FrameCap fps={cap} />}
        <DevHooks />
        {import.meta.env.MODE === 'valley-preview' && <ValleyMeter />}
      </SceneStart>
    </Canvas>
  )
}
