// 分區塊畫出世界：每個區塊有自己的地面、道路與河流片段、草花石頭蕨類（InstancedMesh）、
// 樹木、星晶與蘑菇、山脊與邊界岩壁。區塊卸載時只丟掉自己建立的網格與材質，
// 所有區塊共用的幾何體與材質放在模組層，永遠不會被丟棄。
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { LOOK_UP_RANGE, RIVER, TALL_LANDMARKS, groundHeight, type Boulder } from '../data/terrain'
import { ROADS, type TreeDef, type Tuft } from '../data/world'
import { regionAtStrict } from '../data/regionShapes'
import { runtime } from '../game/runtime'
import { hero, unitById } from '../game/combat/state'
import { blocksView, fieldTreeGeometry, treeShadow } from './fieldTrees'
import { fieldRockGeometry, fieldRockShape } from './fieldRocks'
import { CS, chunkContent, chunkKey, type ChunkContent } from '../world/chunks'
import { activeKeys, markReady, pumpStream, subscribe, updateStream } from '../world/stream'
import { RIVER_POINTS, buildGround, buildRibbon, roadColor, waterTexture } from './terrainMeshes'
import type { P2 } from '../data/terrain'

// ── 共用資源（所有區塊共用，不會被卸載） ──
// 每個實例的顏色同時用於漫反射與自發光，保留主晶、側晶和菌傘各自的亮度。
function glowMaterial(flatShading: boolean) {
  const mat = new THREE.MeshLambertMaterial({ flatShading })
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute float glowPower;\nvarying float vGlowPower;\n' +
      shader.vertexShader.replace('#include <color_vertex>', '#include <color_vertex>\nvGlowPower = glowPower;')
    shader.fragmentShader = 'varying float vGlowPower;\n' +
      shader.fragmentShader.replace('#include <color_fragment>',
        '#include <color_fragment>\ntotalEmissiveRadiance = diffuseColor.rgb * vGlowPower;')
  }
  return mat
}

function withGlow(g: THREE.BufferGeometry, power: number) {
  g.setAttribute('glowPower', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(power), 1))
  return g
}

function crystalCluster() {
  const gem = new THREE.OctahedronGeometry(1, 0).scale(0.38, 1.25, 0.38)
  const main = withGlow(gem.clone().translate(0, 1.1, 0), 0.55)
  const side = withGlow(gem.clone().scale(0.55, 0.55, 0.55).rotateZ(-0.5).translate(0.45, 0.6, 0.1), 0.5)
  const small = withGlow(gem.scale(0.45, 0.45, 0.45).rotateZ(0.6).rotateX(0.3).translate(-0.35, 0.5, -0.2), 0.5)
  return { visible: mergeGeometries([main, side, small]), shadow: mergeGeometries([main, side]) }
}
const crystals = crystalCluster()
const MAT = {
  crystal: glowMaterial(true),
  cap: glowMaterial(false),
  vcol: new THREE.MeshLambertMaterial({ vertexColors: true }),
  inst: new THREE.MeshLambertMaterial(),
  instFlat: new THREE.MeshLambertMaterial({ flatShading: true }),
  fieldRock: new THREE.MeshLambertMaterial({ flatShading: true, vertexColors: true }),
  water: (() => {
    const t = waterTexture()
    t.repeat.set(1, 0.35)
    return new THREE.MeshLambertMaterial({ map: t, transparent: true, opacity: 0.88, emissive: '#2f8fc0', emissiveIntensity: 0.18 })
  })(),
  stem: new THREE.MeshLambertMaterial({ color: '#f4ead8' }),
}
const GEO = {
  grass: new THREE.ConeGeometry(0.06, 0.24, 4),
  flower: new THREE.SphereGeometry(0.07, 8, 6),
  rock: new THREE.DodecahedronGeometry(1, 0),
  meadow: fieldRockGeometry('meadow'),
  forest: fieldRockGeometry('forest'),
  pine: new THREE.ConeGeometry(1.6, 5, 7),
  fern: new THREE.ConeGeometry(0.42, 0.55, 5),
  boulder: new THREE.DodecahedronGeometry(1, 0),
  crystal: crystals.visible,
  stem: new THREE.CylinderGeometry(0.16, 0.24, 1, 10),
  cap: withGlow(new THREE.SphereGeometry(0.75, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.7, 1), 0.18),
}
/**
 * 只畫進陰影的圖層：主鏡頭看不到，太陽的陰影鏡頭看得到（GameScene 的 Lighting 打開）。
 * 區塊的樹、岩石、星晶、蘑菇本身不投影，改由每個區塊一個合併的低面數網格投影：陰影 pass 從每區塊幾十次 draw call 降到 1 次。
 */
export const SHADOW_ONLY_LAYER = 1
/** 投影零件的低面數版本（影子貼圖解析度看不出差別）；key 是畫面上用的幾何體 */
const SHADOW_GEO = new Map<THREE.BufferGeometry, THREE.BufferGeometry>([
  [GEO.crystal, crystals.shadow],
  [GEO.stem, new THREE.CylinderGeometry(0.16, 0.24, 1, 6)],
  [GEO.cap, new THREE.SphereGeometry(0.75, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.7, 1)],
])
const treeShadows = { round: treeShadow('round'), pine: treeShadow('pine'), birch: treeShadow('birch') }
const SHADOW_MAT = new THREE.MeshBasicMaterial()
/** 標記「要投影」的零件（取代 castShadow），由 buildShadowProxy 合併 */
const CAST = { shadowProxy: true }
/** 測試用：所有區塊共用的資源（卸載時不能被丟棄） */
export const SHARED_RESOURCES = { MAT, GEO, SHADOW_GEO, SHADOW_MAT }

/** 把區塊裡標記 CAST 的零件換成低面數版本，合併成一個只投影的網格（座標相對於區塊群組） */
function buildShadowProxy(root: THREE.Object3D): THREE.Mesh | null {
  root.updateMatrixWorld(true)
  const inv = root.matrixWorld.clone().invert()
  const m = new THREE.Matrix4()
  const v = new THREE.Vector3()
  const pos: number[] = []
  const idx: number[] = []
  const instance = new THREE.Matrix4()
  function append(g: THREE.BufferGeometry, matrix: THREE.Matrix4) {
    const base = pos.length / 3
    const p = g.attributes.position
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(matrix)
      pos.push(v.x, v.y, v.z)
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i))
    else for (let i = 0; i < p.count; i++) idx.push(base + i)
  }
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.userData.shadowProxy) return
    const g = SHADOW_GEO.get(o.geometry) ?? o.geometry
    m.multiplyMatrices(inv, o.matrixWorld)
    if (o instanceof THREE.InstancedMesh) {
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, instance)
        append(g, instance.premultiply(m))
      }
    } else append(g, m)
  })
  if (!idx.length) return null
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setIndex(idx)
  geo.computeBoundingSphere()
  const proxy = new THREE.Mesh(geo, SHADOW_MAT)
  proxy.name = 'chunk-shadow'
  proxy.castShadow = true
  proxy.layers.set(SHADOW_ONLY_LAYER)
  return proxy
}

type Shape = (t: Tuft) => [number, number, number]
const SHAPE = {
  crystal: ((t) => [0, t.s, t.s]) as Shape,
  stem: ((t) => [0.5 * t.s, t.s, t.s]) as Shape,
  cap: ((t) => [0.95 * t.s, t.s, t.s]) as Shape,
  grass: ((t) => [0.12 * t.s, t.s, t.s]) as Shape,
  flower: ((t) => [0.1, t.s, t.s * 0.7]) as Shape,
  rock: ((t) => [t.s * 0.45, t.s, t.s * 0.7]) as Shape,
  pine: ((t) => [groundHeight(t.x, t.z) + 2.5 * t.s - 0.3, t.s, t.s]) as Shape,
  fern: ((t) => [0.2 * t.s, t.s * 1.1, t.s * 0.75]) as Shape,
}

function Inst({ items, geometry, material, shape, castShadow, tint = true, name }: {
  items: Tuft[]
  geometry: THREE.BufferGeometry
  material: THREE.Material
  shape: Shape
  castShadow?: boolean
  tint?: boolean
  name?: string
}) {
  const ref = useRef<THREE.InstancedMesh>(null!)
  useLayoutEffect(() => {
    if (!ref.current) return // 沒有物件時不建立 InstancedMesh
    const m = new THREE.Object3D()
    const c = new THREE.Color()
    items.forEach((t, i) => {
      const [y, sxz, sy] = shape(t)
      m.position.set(t.x, y, t.z)
      m.rotation.set(0, t.rot, 0)
      m.scale.set(sxz, sy, sxz)
      m.updateMatrix()
      ref.current.setMatrixAt(i, m.matrix)
      if (tint) ref.current.setColorAt(i, c.set(t.color))
    })
    ref.current.instanceMatrix.needsUpdate = true
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true
    ref.current.computeBoundingSphere()
  }, [items, shape, tint])
  if (!items.length) return null
  return <instancedMesh ref={ref} args={[geometry, material, items.length]} name={name} userData={castShadow ? CAST : undefined} receiveShadow={!castShadow} />
}

function ChunkRocks({ rocks }: { rocks: Tuft[] }) {
  const groups = useMemo(() => {
    const result: Record<'meadow' | 'forest' | 'other', Tuft[]> = { meadow: [], forest: [], other: [] }
    for (const rock of rocks) {
      const region = regionAtStrict(rock.x, rock.z)
      result[region === 'meadow' || region === 'forest' ? region : 'other'].push(rock)
    }
    return result
  }, [rocks])
  return (
    <>
      <Inst items={groups.meadow} geometry={GEO.meadow} material={MAT.fieldRock} shape={fieldRockShape} castShadow />
      <Inst items={groups.forest} geometry={GEO.forest} material={MAT.fieldRock} shape={fieldRockShape} castShadow />
      <Inst items={groups.other} geometry={GEO.rock} material={MAT.instFlat} shape={SHAPE.rock} castShadow />
    </>
  )
}

function Boulders({ items, sink }: { items: Boulder[]; sink: number }) {
  const ref = useRef<THREE.InstancedMesh>(null!)
  useLayoutEffect(() => {
    if (!ref.current) return // 沒有物件時不建立 InstancedMesh
    const m = new THREE.Object3D()
    const c = new THREE.Color()
    items.forEach((b, i) => {
      m.position.set(b.x, groundHeight(b.x, b.z) + b.h * (0.5 - sink), b.z)
      m.rotation.set(0, b.rot, 0)
      m.scale.set(b.r, b.h / 2 + sink * b.h, b.r * 0.9)
      m.updateMatrix()
      ref.current.setMatrixAt(i, m.matrix)
      ref.current.setColorAt(i, c.set(b.color))
    })
    ref.current.instanceMatrix.needsUpdate = true
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true
    ref.current.computeBoundingSphere()
  }, [items, sink])
  if (!items.length) return null
  return <instancedMesh ref={ref} args={[GEO.boulder, MAT.instFlat, items.length]} userData={CAST} receiveShadow />
}

function createSightLines() {
  return {
    player: new THREE.Line3(), enemy: new THREE.Line3(), locked: false,
    landmark: new THREE.Line3(), base: new THREE.Line3(), lookingUp: false,
  }
}
export const SightCtx = createContext(createSightLines())

function ChunkTrees({ trees }: { trees: TreeDef[] }) {
  const sight = useContext(SightCtx)
  const models = useMemo(() => trees.map((tree) => {
    const geometry = fieldTreeGeometry(tree)
    SHADOW_GEO.set(geometry, treeShadows[tree.kind])
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: tree.kind !== 'round' })
    return { tree, geometry, material }
  }), [trees])
  useEffect(() => () => models.forEach(({ material }) => material.dispose()), [models])
  useFrame((_, dt) => {
    const fadeOut = 1 - Math.exp(-dt * 18)
    const restore = 1 - Math.exp(-dt * 8)
    for (const { tree, material } of models) {
      const blocked = blocksView(tree, sight.player) || (sight.locked && blocksView(tree, sight.enemy)) ||
        (sight.lookingUp && (blocksView(tree, sight.landmark) || blocksView(tree, sight.base)))
      const opacity = blocked ? 0.09 : 1
      if (material.opacity === opacity) continue
      material.opacity += (opacity - material.opacity) * (blocked ? fadeOut : restore)
      if (Math.abs(material.opacity - opacity) < 0.003) material.opacity = opacity
      const transparent = material.opacity < 1
      if (material.transparent !== transparent) {
        material.transparent = transparent
        material.depthWrite = !transparent
        material.needsUpdate = true
      }
    }
  })
  return (
    <>
      {models.map(({ tree, geometry, material }, i) => (
        <mesh key={i} geometry={geometry} material={material} userData={CAST}
          position={[tree.x, 0, tree.z]} rotation={[0, tree.rot, 0]} scale={tree.s} />
      ))}
    </>
  )
}

// 每區塊至多繪製三次，各實例保留位置、朝向、大小及顏色。
function GlowProps({ crystals, shrooms }: { crystals: Tuft[]; shrooms: Tuft[] }) {
  return (
    <>
      <Inst name="valley-crystal" items={crystals} geometry={GEO.crystal} material={MAT.crystal} shape={SHAPE.crystal} castShadow />
      <Inst name="valley-stem" items={shrooms} geometry={GEO.stem} material={MAT.stem} shape={SHAPE.stem} tint={false} castShadow />
      <Inst name="valley-cap" items={shrooms} geometry={GEO.cap} material={MAT.cap} shape={SHAPE.cap} castShadow />
    </>
  )
}

/** 把一條曲線上落在區塊範圍（多留 1 公尺）內的點切成幾段（曲線可能進出區塊好幾次） */
function runsInside(points: P2[], x0: number, z0: number, pad: number): P2[][] {
  const runs: P2[][] = []
  let cur: P2[] | null = null
  const inside = (p: P2) => p.x >= x0 - pad && p.x <= x0 + CS + pad && p.z >= z0 - pad && p.z <= z0 + CS + pad
  points.forEach((p, i) => {
    if (inside(p)) {
      if (!cur) {
        cur = i > 0 ? [points[i - 1]] : []
        runs.push(cur)
      }
      cur.push(p)
    } else if (cur) {
      cur.push(p)
      cur = null
    }
  })
  return runs.filter((r) => r.length >= 2)
}
const ROAD_POINTS = ROADS.map((r) => ({
  width: r.width,
  pts: r.curve.getSpacedPoints(Math.ceil(r.curve.getLength() / 0.7)).map((p) => ({ x: p.x, z: p.z })),
}))

function useChunkGeometry(c: ChunkContent) {
  const geo = useMemo(() => {
    const x0 = c.cx * CS
    const z0 = c.cz * CS
    const solid: THREE.BufferGeometry[] = []
    const strips: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = []
    ROAD_POINTS.forEach((r, i) => {
      for (const run of runsInside(r.pts, x0, z0, r.width)) {
        solid.push(buildRibbon(run, r.width + 0.55, 0.022 + i * 0.002, roadColor(true)))
        solid.push(buildRibbon(run, r.width, 0.03 + i * 0.002, roadColor(false)))
      }
    })
    for (const run of runsInside(RIVER_POINTS, x0, z0, RIVER.hw + 1.5)) {
      solid.push(buildRibbon(run, RIVER.hw * 2 + 2.4, 0.02, (_, col) => col.set('#d8c99a')))
      solid.push(buildRibbon(run, RIVER.hw * 2 + 0.7, 0.03, (_, col) => col.set('#4fa3c9')))
      strips.push({ geo: buildRibbon(run, RIVER.hw * 2 + 0.1, 0.05), mat: MAT.water })
    }
    // 保留獨立的地面點擊與透明水面，只合併同材質的道路和河床。
    if (solid.length) strips.push({ geo: mergeGeometries(solid), mat: MAT.vcol })
    return { ground: buildGround(x0, z0, CS, 2), strips }
  }, [c])
  // 卸載時丟掉這個區塊自己建立的網格（共用的幾何體與材質不動）
  useEffect(
    () => () => {
      geo.ground.dispose()
      for (const s of geo.strips) s.geo.dispose()
    },
    [geo],
  )
  return geo
}

// 同一座標的內容固定。串流清單更新時只掛載新區塊，樹木淡出仍由 useFrame 逐幀處理。
const Chunk = memo(function Chunk({ chunkK, onGroundClick }: { chunkK: string; onGroundClick: (e: ThreeEvent<MouseEvent>) => void }) {
  const t0 = performance.now()
  const [cx, cz] = chunkK.split(',').map(Number)
  const c = chunkContent(cx, cz)
  const geo = useChunkGeometry(c)
  const group = useRef<THREE.Group>(null!)
  // 樹、岩石、星晶、蘑菇合併成一個只投影的網格（子元件已經掛上場景，這裡讀得到位置）；卸載時丟掉
  useLayoutEffect(() => {
    const root = group.current
    const proxy = buildShadowProxy(root)
    if (!proxy) return
    root.add(proxy)
    return () => {
      root.remove(proxy)
      proxy.geometry.dispose()
    }
  }, [c])
  useLayoutEffect(() => {
    markReady(chunkK, performance.now() - t0)
    // 只在第一次掛載時記錄
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chunkK])
  return (
    <group ref={group} name={`chunk ${chunkK}`}>
      <mesh geometry={geo.ground} material={MAT.vcol} receiveShadow onClick={onGroundClick} />
      {geo.strips.map((s, i) => (
        <mesh key={i} geometry={s.geo} material={s.mat} receiveShadow />
      ))}
      <Inst items={c.grass} geometry={GEO.grass} material={MAT.inst} shape={SHAPE.grass} />
      <Inst items={c.flowers} geometry={GEO.flower} material={MAT.inst} shape={SHAPE.flower} />
      {c.rocks.length > 0 && <ChunkRocks rocks={c.rocks} />}
      <Inst items={c.ferns} geometry={GEO.fern} material={MAT.instFlat} shape={SHAPE.fern} />
      <Inst items={c.borderTrees} geometry={GEO.pine} material={MAT.instFlat} shape={SHAPE.pine} />
      <Boulders items={c.boulders} sink={0.25} />
      <Boulders items={c.cliffs} sink={0.3} />
      <GlowProps crystals={c.crystals} shrooms={c.shrooms} />
      {c.trees.length > 0 && <ChunkTrees trees={c.trees} />}
    </group>
  )
})

// ── 目前載入的區塊（給 InChunk 判斷要不要畫地標） ──
const LoadedCtx = createContext<Set<string>>(new Set())
let snapshot = new Set<string>()
const getSnapshot = () => snapshot
const sub = (fn: () => void) =>
  subscribe(() => {
    snapshot = new Set(activeKeys())
    fn()
  })

/** 地標與建築：所在區塊載入時才畫出來 */
export function InChunk({ x, z, children }: { x: number; z: number; children: ReactNode }) {
  const loaded = useContext(LoadedCtx)
  return loaded.has(chunkKey(Math.floor(x / CS), Math.floor(z / CS))) ? <>{children}</> : null
}

/** 依主角位置串流區塊；children（地標、建築）透過 InChunk 決定要不要畫 */
export function StreamedWorld({ onGroundClick, children }: { onGroundClick: (e: ThreeEvent<MouseEvent>) => void; children?: ReactNode }) {
  const loaded = useSyncExternalStore(sub, getSnapshot)
  const sight = useMemo(createSightLines, [])
  // 在各區塊更新前統一取一次鎖定目標，避免每棵樹都搜尋戰鬥單位。
  useFrame(({ camera }) => {
    sight.player.start.copy(camera.position)
    sight.player.end.set(runtime.player.x, 0.8, runtime.player.z)
    // 手動仰視時讓地標前方的樹沿用戰鬥視線的淡出。
    const site = camera.matrixWorld.elements[9] < 0 && TALL_LANDMARKS.find(({ x, z }) =>
      (runtime.player.x - x) ** 2 + (runtime.player.z - z) ** 2 < LOOK_UP_RANGE ** 2)
    sight.lookingUp = !!site
    if (site) {
      sight.landmark.start.copy(camera.position)
      sight.landmark.end.set(site.x, site.focusY, site.z)
      sight.base.start.copy(camera.position)
      sight.base.end.set(site.x, 2, site.z)
    }
    const target = unitById(hero()?.targetId ?? null)
    sight.locked = !!target?.alive && target.team === 'enemy'
    if (sight.locked && target) {
      sight.enemy.start.copy(camera.position)
      sight.enemy.end.set(target.x, Math.max(0.5, target.radius), target.z)
    }
  }, -1)
  useFrame((_, dt) => {
    updateStream(runtime.player.x, runtime.player.z)
    pumpStream()
    const w = MAT.water.map!
    w.offset.y -= dt * 0.12
  })
  return (
    <LoadedCtx.Provider value={loaded}>
      <SightCtx.Provider value={sight}>
        {[...loaded].map((k) => (
          <Chunk key={k} chunkK={k} onGroundClick={onGroundClick} />
        ))}
        {children}
      </SightCtx.Provider>
    </LoadedCtx.Provider>
  )
}
