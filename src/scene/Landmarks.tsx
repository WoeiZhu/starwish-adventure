// 第一階段的地標：三座橋（含可放下的吊橋）、北方隘口的石拱門、
// 草原風車、森林巨木、石環斷牆、村子路燈、營火、傳送石、區域入口與關卡（河流、山脊、山壁在 Chunks.tsx）。
// 幾何體與材質都在模組層共用，卸載時不會被丟棄（第二階段分區塊載入時可直接重用）。
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useLoader } from '@react-three/fiber'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { LAYOUT, TOWN_GATE_URL, TOWN_PORTAL, WORLD_GATE_VOLUME } from '../data/town'
import { useGame } from '../game/store'
import { LoadBoundary } from './ErrorBoundary'
import { prepareStatic, useGateFade, withMeshopt } from './gltf'
import { PortalRing } from './Town'
import {
  BRIDGES,
  CAMPFIRES,
  ELDER_TREE,
  ENTRANCES,
  FRONTIER_GATES,
  LAMPS,
  MOON_CAVE,
  PASS_ARCH,
  RUIN_PIECES,
  WINDMILL,
  type FrontierGateDef,
  type GateDef,
  type RuinPiece as RuinPieceDef,
} from '../data/terrain'
import { WAYPOINTS } from '../data/waypoints'
import { modelUrl } from '../data/appearance'
import { frontierOpen, refreshFrontier } from '../game/frontier'
import { progress } from '../game/progress'
import { Bridge } from './Bridge'
import { regionAtStrict } from '../data/regionShapes'
import { RuinFragment } from './Ruins'
import { Campfire } from './Campfire'
import { ElderTree } from './ElderTree'
import { MoonCave } from './MoonCave'
import { axleY, axleZ, buildWindmill } from './windmillModel'
import { runtime } from '../game/runtime'
import { InChunk } from './Chunks'

// ── 共用幾何與材質 ──
const BOX = new THREE.BoxGeometry(1, 1, 1)
const CYL8 = new THREE.CylinderGeometry(1, 1, 1, 8)
const SPHERE = new THREE.SphereGeometry(1, 14, 10)
const mat = (color: string, extra: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial({ color, ...extra })
const M = {
  stone: mat('#c9c2b2', { flatShading: true }),
  stoneDark: mat('#a59e90', { flatShading: true }),
  wood: mat('#a8743f'),
  woodDark: mat('#7d5532'),
  rope: mat('#d9c49a'),
  lamp: mat('#ffe6a8', { emissive: '#ffcf6a', emissiveIntensity: 0.9 }),
  iron: mat('#5d5a63'),
  sign: mat('#d9a066'),
  runeOff: mat('#7d8fa8', { flatShading: true }),
  runeOn: mat('#9ff0ff', { emissive: '#3fd0ff', emissiveIntensity: 1.1, flatShading: true }),
}
const OCTA = new THREE.OctahedronGeometry(1)
const RING = new THREE.RingGeometry(1.7, 2.05, 36)
const RUNE_RING = new THREE.MeshBasicMaterial({ color: '#7fe8ff', transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide })

/** 北方隘口的石拱門：兩根石柱與橫樑；從村子往北看，遠方的星見塔剛好框在拱門中間 */
function PassArch() {
  const a = PASS_ARCH
  // 拱門自己的材質：鏡頭隔著拱門看主角時淡出，避免橫樑擋住畫面
  const am = useMemo(() => ({ stone: M.stone.clone(), dark: M.stoneDark.clone() }), [])
  // 這兩份材質是拱門自己的：卸載時丟掉
  useEffect(
    () => () => {
      am.stone.dispose()
      am.dark.dispose()
    },
    [am],
  )
  useFrame((s, dt) => {
    const p = runtime.player
    const cz = s.camera.position.z
    const between = (p.z - a.z) * (cz - a.z) < 0 && Math.abs(p.x - a.x) < a.span + 1.5 && Math.abs(p.z - a.z) < 10
    const target = between ? 0.22 : 1
    for (const m of [am.stone, am.dark]) {
      m.opacity += (target - m.opacity) * (1 - Math.exp(-dt * 8))
      const tr = m.opacity < 0.98
      if (m.transparent !== tr) {
        m.transparent = tr
        m.needsUpdate = true
      }
    }
  })
  return (
    <group position={[a.x, 0, a.z]}>
      {[-1, 1].map((s) => (
        <group key={s} position={[(s * a.span) / 2, 0, 0]}>
          <mesh geometry={CYL8} material={am.stone} position={[0, a.h / 2, 0]} scale={[0.55, a.h, 0.55]} castShadow receiveShadow />
          <mesh geometry={BOX} material={am.dark} position={[0, 0.2, 0]} scale={[0.85, 0.4, 0.85]} />
          <mesh geometry={SPHERE} material={M.lamp} position={[0, a.h - 0.9, 0.45]} scale={0.16} />
        </group>
      ))}
      <mesh geometry={BOX} material={am.dark} position={[0, a.h + 0.2, 0]} scale={[a.span + 1.4, 0.5, 0.8]} castShadow />
      <mesh geometry={BOX} material={am.stone} position={[0, a.h + 0.6, 0]} scale={[a.span * 0.5, 0.35, 0.6]} castShadow />
    </group>
  )
}

const mill = buildWindmill()
const millWall = new THREE.MeshLambertMaterial({ vertexColors: true })
const millCloth = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })

/** 翠綠草原的風車 */
function Windmill() {
  const blades = useRef<THREE.Mesh>(null!)
  useFrame((_, dt) => {
    blades.current.rotation.z += dt * 0.6
  })
  return (
    <group name="meadow-windmill" position={[WINDMILL.x, 0, WINDMILL.z]} rotation={[0, WINDMILL.rot, 0]}>
      <mesh geometry={mill.tower} material={millWall} castShadow receiveShadow />
      <mesh ref={blades} geometry={mill.sails} material={millCloth} position={[0, axleY, axleZ]} castShadow />
    </group>
  )
}

/** 古堡荒原沿用乾燥的灰石構件。 */
function RuinPiece({ p }: { p: RuinPieceDef }) {
  return p.kind === 'wall' ? (
    <group position={[p.x, 0, p.z]} rotation={[0, p.rot, 0]}>
      <mesh geometry={BOX} material={M.stone} position={[0, p.h / 2, 0]} scale={[p.len, p.h, 0.5]} castShadow receiveShadow />
      <mesh geometry={BOX} material={M.stoneDark} position={[p.len * 0.22, p.h + 0.3, 0]} scale={[p.len * 0.45, 0.6, 0.5]} castShadow />
    </group>
  ) : (
    <group position={[p.x, 0.42, p.z]} rotation={[0, p.rot, 0]}>
      <mesh geometry={CYL8} material={M.stone} rotation={[0, 0, Math.PI / 2]} scale={[0.42, p.len, 0.42]} castShadow receiveShadow />
    </group>
  )
}

/** 村子的路燈 */
function Lamp({ x, z }: { x: number; z: number }) {
  return (
    <group position={[x, 0, z]}>
      <mesh geometry={CYL8} material={M.woodDark} position={[0, 1.1, 0]} scale={[0.07, 2.2, 0.07]} castShadow />
      <mesh geometry={BOX} material={M.iron} position={[0, 2.25, 0]} scale={[0.26, 0.08, 0.26]} />
      <mesh geometry={BOX} material={M.lamp} position={[0, 2.05, 0]} scale={[0.18, 0.3, 0.18]} />
    </group>
  )
}

function MeadowCairn() {
  const gltf = useLoader(GLTFLoader, modelUrl('starwish-field-ai3d-v1/meadow-cairn.web.glb'))
  const scene = useMemo(() => gltf.scene.clone(), [gltf])
  const quality = useGame((s) => s.quality)
  useLayoutEffect(() => void prepareStatic(scene, quality !== 'saver'), [scene, quality])
  return <primitive object={scene} />
}

function StoneBase() {
  return (
    <>
      <mesh geometry={CYL8} material={M.stoneDark} position={[0, 0.14, 0]} scale={[1.55, 0.28, 1.55]} castShadow receiveShadow />
      {Array.from({ length: 6 }, (_, i) => {
        const a = (i / 6) * Math.PI * 2
        return <mesh key={i} geometry={BOX} material={M.stone} position={[Math.cos(a) * 1.15, 0.5, Math.sin(a) * 1.15]} rotation={[0, -a, 0.12]} scale={[0.32, 0.8 + (i % 2) * 0.35, 0.22]} castShadow />
      })}
      <mesh geometry={BOX} material={M.stone} position={[0, 0.95, 0]} scale={[0.7, 1.35, 0.7]} castShadow />
      <mesh geometry={BOX} material={M.stoneDark} position={[0, 1.7, 0]} scale={[0.92, 0.16, 0.92]} castShadow />
    </>
  )
}

/**
 * 傳送石（設計 7.1，程式生成）：地上一圈小石頭圍著中間的石柱，柱頂懸著一顆緩緩轉動的晶體。
 * 還沒解鎖時晶體是灰藍色；解鎖後晶體發亮、地上多一圈光環（每幀看一次 progress.waypoints，讀檔、剛解鎖都會跟上）。
 */
function WaypointStone({ id, x, z }: { id: string; x: number; z: number }) {
  const crystal = useRef<THREE.Mesh>(null!)
  const ring = useRef<THREE.Mesh>(null!)
  useFrame((s) => {
    const on = progress.waypoints.includes(id)
    const t = s.clock.elapsedTime
    crystal.current.material = on ? M.runeOn : M.runeOff
    crystal.current.rotation.y = t * 0.9
    crystal.current.position.y = 2.2 + Math.sin(t * 1.7) * 0.1
    ring.current.visible = on
    ring.current.scale.setScalar(1 + Math.sin(t * 2.2) * 0.04)
  })
  return (
    <group position={[x, 0, z]}>
      <mesh ref={ring} geometry={RING} material={RUNE_RING} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.07, 0]} />
      {id === 'wp_meadow' ? (
        <LoadBoundary fallback={<StoneBase />}>
          <Suspense fallback={<StoneBase />}><MeadowCairn /></Suspense>
        </LoadBoundary>
      ) : <StoneBase />}
      <mesh ref={crystal} geometry={OCTA} material={M.runeOff} position={[0, 2.2, 0]} scale={[0.32, 0.5, 0.32]} />
    </group>
  )
}

/** 封閉的區域入口：石柱、木頭路障與告示牌（之後接上新區域時拆掉） */
function Entrance({ g }: { g: GateDef }) {
  return (
    <group position={[g.x, 0, g.z]} rotation={[0, g.rot, 0]}>
      {[-1, 1].map((s) => (
        <mesh geometry={BOX} key={s} material={M.stone} position={[s * 2.3, 1.2, 0]} scale={[0.7, 2.4, 0.7]} castShadow />
      ))}
      {[-0.5, 0.5].map((r) => (
        <mesh geometry={BOX} key={r} material={M.wood} position={[0, 0.75, 0.1]} rotation={[0, 0, r]} scale={[4.2, 0.22, 0.12]} castShadow />
      ))}
      <mesh geometry={BOX} material={M.woodDark} position={[0, 1.35, 0.15]} scale={[4.4, 0.18, 0.12]} />
      <mesh geometry={BOX} material={M.sign} position={[1.4, 1.6, -0.35]} rotation={[0, Math.PI, 0]} scale={[1.2, 0.5, 0.08]} />
    </group>
  )
}

/**
 * 新區域的關卡（設計 5.6）：窄口兩側的石柱與橫樑一直都在；還沒開放時中間架著木頭路障與掛牌，
 * 開放後路障拆掉（碰撞由 game/frontier.ts 換掉，這裡每幀看一次狀態切換顯示）。旁邊的告示牌是可互動物件（Interactables.tsx）。
 */
function FrontierGate({ g }: { g: FrontierGateDef }) {
  const bar = useRef<THREE.Group>(null!)
  useFrame(() => {
    bar.current.visible = !frontierOpen(g.id)
  })
  return (
    <group position={[g.x, 0, g.z]} rotation={[0, g.rot, 0]}>
      {[-1, 1].map((s) => (
        <group key={s} position={[s * 3.4, 0, 0]}>
          <mesh geometry={BOX} material={M.stone} position={[0, 1.7, 0]} scale={[0.8, 3.4, 0.8]} castShadow />
          <mesh geometry={BOX} material={M.stoneDark} position={[0, 3.5, 0]} scale={[1, 0.3, 1]} />
        </group>
      ))}
      <mesh geometry={BOX} material={M.woodDark} position={[0, 3.3, 0]} scale={[7.6, 0.35, 0.4]} castShadow />
      <group ref={bar}>
        {[-0.45, 0.45].map((r) => (
          <mesh geometry={BOX} key={r} material={M.wood} position={[0, 0.8, 0.1]} rotation={[0, 0, r]} scale={[6.6, 0.24, 0.14]} castShadow />
        ))}
        <mesh geometry={BOX} material={M.woodDark} position={[0, 1.4, 0.15]} scale={[6.8, 0.2, 0.14]} />
        {/* 掛牌（面向舊區域那一側） */}
        <mesh geometry={BOX} material={M.sign} position={[0, 2.5, -0.25]} scale={[1.6, 0.6, 0.08]} />
        <mesh geometry={BOX} material={M.rope} position={[0, 2.95, -0.2]} scale={[0.06, 0.3, 0.06]} />
      </group>
    </group>
  )
}

/** 新區域的關卡跟著劇情與等級開放：每幀確認一次（沒有變化時什麼都不做）；讀檔時隊伍還沒建好也不會漏 */
function FrontierSync() {
  useFrame(() => refreshFrontier())
  return null
}

/** 星光鎮城門（Meshy 模型），放在南方街道盡頭；門洞下的發光圓就是入口 */
function TownGateModel() {
  const quality = useGame((s) => s.quality)
  const gltf = useLoader(GLTFLoader, TOWN_GATE_URL, withMeshopt)
  // 每次掛上都用一份複本（共用網格與材質），區塊卸載再載入時不會跟舊的打架
  const scene = useMemo(() => gltf.scene.clone(), [gltf])
  useLayoutEffect(() => void prepareStatic(scene, quality !== 'saver'), [scene, quality])
  // 剛出城時鏡頭在主角身後、隔著城門：城門淡出
  const mats = useMemo(() => {
    const out = new Set<THREE.Material>()
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined
      if (m && !Array.isArray(m)) out.add(m)
    })
    return [...out]
  }, [scene])
  useGateFade(mats, WORLD_GATE_VOLUME)
  return <primitive object={scene} />
}

function TownGate({ g }: { g: GateDef }) {
  const t = TOWN_PORTAL.trigger
  return (
    <>
      <group position={[TOWN_PORTAL.x, 0, TOWN_PORTAL.z]} rotation={[0, TOWN_PORTAL.rot, 0]}>
        {/* 模型載入失敗時退回原本的石柱 */}
        <LoadBoundary fallback={<Entrance g={{ ...g, x: 0, z: 0, rot: 0 }} />}>
          <Suspense fallback={null}>
            <TownGateModel />
          </Suspense>
        </LoadBoundary>
      </group>
      <PortalRing x={t.x} z={t.z} r={t.r} />
    </>
  )
}

/** 地標：每一件都放在自己所在的區塊，區塊載入時才畫（河流、山脊岩石、邊界山壁在 Chunks.tsx 分區塊畫） */
export function Landmarks() {
  return (
    <>
      {BRIDGES.map((b) => (
        <InChunk key={b.id} x={b.x} z={b.z}>
          <Bridge b={b} />
        </InChunk>
      ))}
      <InChunk x={PASS_ARCH.x} z={PASS_ARCH.z}>
        <PassArch />
      </InChunk>
      <InChunk x={WINDMILL.x} z={WINDMILL.z}>
        <Windmill />
      </InChunk>
      <InChunk x={ELDER_TREE.x} z={ELDER_TREE.z}>
        <ElderTree />
      </InChunk>
      <InChunk {...MOON_CAVE}>
        <MoonCave />
      </InChunk>
      {RUIN_PIECES.map((p, i) => (
        <InChunk key={i} x={p.x} z={p.z}>
          {regionAtStrict(p.x, p.z) === 'wasteland' ? <RuinPiece p={p} /> : <RuinFragment p={p} index={i} />}
        </InChunk>
      ))}
      {LAMPS.map((l, i) => (
        <InChunk key={i} x={l.x} z={l.z}>
          <Lamp x={l.x} z={l.z} />
        </InChunk>
      ))}
      {CAMPFIRES.map((c) => (
        <InChunk key={c.id} x={c.x} z={c.z}>
          <Campfire site={c} />
        </InChunk>
      ))}
      {WAYPOINTS.map((w) => (
        <InChunk key={w.id} x={w.x} z={w.z}>
          <WaypointStone id={w.id} x={w.x} z={w.z} />
        </InChunk>
      ))}
      {ENTRANCES.map((g) => (
        <InChunk key={g.id} x={g.x} z={g.z}>
          {g.id === TOWN_PORTAL.gateId && TOWN_PORTAL.enabled ? LAYOUT ? null : <TownGate g={g} /> : <Entrance g={g} />}
        </InChunk>
      ))}
      {FRONTIER_GATES.map((g) => (
        <InChunk key={g.id} x={g.x} z={g.z}>
          <FrontierGate g={g} />
        </InChunk>
      ))}
      <FrontierSync />
    </>
  )
}
