// 遠景：漸層天空、環繞的山脈，以及三個地標（星見高原的星見塔、古堡荒原的古堡遺跡、世界巨樹區的世界巨樹）。
// 山脈與地標的遠景版本是簡化的低面數模型、不吃霧（顏色事先混入天空色當作空氣遠近感），一直掛著；
// 地標現在走得到：主角走到 60 m 內換成細節較多、會吃霧的近景版本（離開到 64 m 外才換回來，避免在邊界來回閃）。
// 每個版本把所有零件烘成一個頂點色網格（一個 draw call），遠景版本的空氣感隨主角距離淡入淡出。
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { mergeGeometries as mergeGeo } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { PEAKS, VISTA, mulberry32 } from '../data/terrain'
import { runtime } from '../game/runtime'
import { inOverworld } from '../world/maps'

const SKY_TOP = new THREE.Color('#7fc3f2')
const SKY_HORIZON = new THREE.Color('#d6eefa')
/** 遠景顏色往天空色偏，越遠越淡 */
const HAZE = new THREE.Color('#cfe8f7')
/** 走到地標多近換成近景版本；離開多遠才換回遠景版本 */
const NEAR_IN = 60
const NEAR_OUT = 64
/** 遠景版本的空氣感：離地標 60 m 時沒有、150 m（霧的盡頭）以外全滿 */
const HAZE_FROM = 60
const HAZE_SPAN = 90

function haze(c: THREE.Color, k: number) {
  return c.lerp(HAZE, k)
}

/** 整圈山脈合併成一個網格：每座山是一個有雜訊的圓錐，高的山有雪頂 */
function buildMountains() {
  const geos: THREE.BufferGeometry[] = []
  const rock = new THREE.Color()
  for (const p of PEAKS) {
    const g = new THREE.ConeGeometry(p.r, p.h, 7, 4).toNonIndexed()
    const rnd = mulberry32(p.seed)
    const pos = g.getAttribute('position') as THREE.BufferAttribute
    const cols = new Float32Array(pos.count * 3)
    // 同一個頂點位置要有相同的偏移，才不會裂開：用位置當 key
    const jitter = new Map<string, [number, number]>()
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      const key = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`
      if (!jitter.has(key)) jitter.set(key, [(rnd() - 0.5) * p.r * 0.28, (rnd() - 0.5) * p.h * 0.1])
      const [j, jy] = jitter.get(key)!
      const top = y > p.h / 2 - 0.01
      pos.setXYZ(i, x + (top ? 0 : j), y + (top ? 0 : jy), z + (top ? 0 : j * 0.7))
      const t = (y + p.h / 2) / p.h
      if (p.snow && t > 0.68) rock.set('#f7fbff')
      else rock.set(t < 0.3 ? '#7fa88c' : '#8f9fb4').lerp(new THREE.Color('#a7b3c6'), t)
      haze(rock, 0.42)
      cols[i * 3] = rock.r
      cols[i * 3 + 1] = rock.g
      cols[i * 3 + 2] = rock.b
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3))
    g.translate(p.x, p.h / 2 - 4, p.z)
    g.computeVertexNormals()
    geos.push(g)
  }
  return mergeGeometries(geos)
}

/** 簡單的幾何合併（只合併 position / normal / color） */
function mergeGeometries(list: THREE.BufferGeometry[]) {
  let n = 0
  for (const g of list) n += g.getAttribute('position').count
  const pos = new Float32Array(n * 3)
  const nor = new Float32Array(n * 3)
  const col = new Float32Array(n * 3)
  let o = 0
  for (const g of list) {
    pos.set(g.getAttribute('position').array as Float32Array, o)
    nor.set(g.getAttribute('normal').array as Float32Array, o)
    col.set(g.getAttribute('color').array as Float32Array, o)
    o += g.getAttribute('position').count * 3
    g.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  out.setAttribute('color', new THREE.BufferAttribute(col, 3))
  return out
}

/** 漸層天空：跟著相機移動的大圓球（只畫內側）；半徑跟著相機的 far（主線世界 900、城鎮實驗場 500） */
function SkyDome() {
  const ref = useRef<THREE.Mesh>(null!)
  const geo = useMemo(() => {
    const g = new THREE.SphereGeometry(1, 32, 16)
    const pos = g.getAttribute('position')
    const cols = new Float32Array(pos.count * 3)
    const c = new THREE.Color()
    for (let i = 0; i < pos.count; i++) {
      const t = Math.max(0, pos.getY(i))
      c.copy(SKY_HORIZON).lerp(SKY_TOP, Math.pow(t, 0.6))
      cols[i * 3] = c.r
      cols[i * 3 + 1] = c.g
      cols[i * 3 + 2] = c.b
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3))
    return g
  }, [])
  useFrame(({ camera }) => {
    // 天空跟著鏡頭；外層可能有變換（城裡的遠景會轉 180°），換成父層的本地座標
    const p = ref.current.parent
    ref.current.position.copy(camera.position)
    if (p) p.worldToLocal(ref.current.position)
    ref.current.scale.setScalar((camera as THREE.PerspectiveCamera).far * 0.94)
  })
  return (
    <mesh ref={ref} geometry={geo} renderOrder={-10}>
      <meshBasicMaterial vertexColors side={THREE.BackSide} fog={false} depthWrite={false} />
    </mesh>
  )
}

// ── 把零件烘成一個頂點色網格 ──
type V3 = [number, number, number]
interface Part {
  g: THREE.BufferGeometry
  c: string
  p?: V3
  r?: V3
  s?: V3 | number
  /** 遠景版本混入天空色的比例 */
  k?: number
}
interface Baked {
  geo: THREE.BufferGeometry
  /** 原本的顏色（遠景淡入淡出用） */
  base: Float32Array
  /** 每個頂點混入天空色的比例 */
  k: Float32Array
}
const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _e = new THREE.Euler()
const _p = new THREE.Vector3()
const _s = new THREE.Vector3()
const _c = new THREE.Color()
function bake(parts: Part[]): Baked {
  const list: THREE.BufferGeometry[] = []
  const ks: number[] = []
  for (const pt of parts) {
    const g = pt.g.index ? pt.g.toNonIndexed() : pt.g.clone()
    pt.g.dispose()
    g.deleteAttribute('uv')
    const s = typeof pt.s === 'number' ? [pt.s, pt.s, pt.s] : (pt.s ?? [1, 1, 1])
    _m.compose(_p.set(...(pt.p ?? [0, 0, 0])), _q.setFromEuler(_e.set(...(pt.r ?? [0, 0, 0]))), _s.set(s[0], s[1], s[2]))
    g.applyMatrix4(_m)
    const n = g.getAttribute('position').count
    const col = new Float32Array(n * 3)
    _c.set(pt.c)
    for (let i = 0; i < n; i++) {
      col[i * 3] = _c.r
      col[i * 3 + 1] = _c.g
      col[i * 3 + 2] = _c.b
      ks.push(pt.k ?? 0)
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    list.push(g)
  }
  const geo = mergeGeo(list)!
  for (const g of list) g.dispose()
  geo.computeVertexNormals()
  return { geo, base: (geo.getAttribute('color').array as Float32Array).slice(), k: Float32Array.from(ks) }
}
/** 遠景版本的空氣感：t = 0 是原色，1 是各零件自己的 k */
function setHaze(b: Baked, t: number) {
  const a = b.geo.getAttribute('color') as THREE.BufferAttribute
  const arr = a.array as Float32Array
  const h = [HAZE.r, HAZE.g, HAZE.b]
  for (let v = 0; v < b.k.length; v++) {
    const f = b.k[v] * t
    for (let j = 0; j < 3; j++) arr[v * 3 + j] = b.base[v * 3 + j] + (h[j] - b.base[v * 3 + j]) * f
  }
  a.needsUpdate = true
}

const FAR_MAT = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false })
const NEAR_MAT = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })

const cyl = (top: number, bottom: number, seg: number, h = 1) => new THREE.CylinderGeometry(top, bottom, h, seg)
const box = () => new THREE.BoxGeometry(1, 1, 1)
const ball = (w: number, h: number) => new THREE.SphereGeometry(1, w, h)
const rock = () => new THREE.DodecahedronGeometry(1, 0)

/**
 * 一個地標的遠近兩個版本：主角在主線世界、離地標中心 60 m 內顯示近景版本，其他時候（含城裡）顯示遠景版本。
 * 遠景版本的空氣感隨距離淡入淡出：走近時顏色變清楚，接上會吃霧的近景版本。
 */
function Landmark({ id, x, z, rot = 0, scale = 1, far, near }: { id: string; x: number; z: number; rot?: number; scale?: number; far: () => Part[]; near: () => Part[] }) {
  const farRef = useRef<THREE.Mesh>(null!)
  const nearRef = useRef<THREE.Mesh>(null!)
  const lastT = useRef(-1)
  const farB = useMemo(() => {
    const b = bake(far())
    setHaze(b, 1)
    return b
  }, [far])
  const nearB = useMemo(() => bake(near()), [near])
  useFrame(() => {
    const d = inOverworld() ? Math.hypot(runtime.player.x - x, runtime.player.z - z) : Infinity
    const isNear = d < (nearRef.current.visible ? NEAR_OUT : NEAR_IN)
    nearRef.current.visible = isNear
    farRef.current.visible = !isNear
    if (isNear) return
    const t = Math.min(1, Math.max(0, (d - HAZE_FROM) / HAZE_SPAN))
    if (Math.abs(t - lastT.current) < 0.01) return
    lastT.current = t
    setHaze(farB, t)
  })
  return (
    <group position={[x, 0, z]} rotation={[0, rot, 0]} scale={scale}>
      <mesh ref={farRef} name={`vista-far-${id}`} geometry={farB.geo} material={FAR_MAT} />
      <mesh ref={nearRef} name={`vista-near-${id}`} geometry={nearB.geo} material={NEAR_MAT} visible={false} receiveShadow />
    </group>
  )
}

// ── 星見塔：底座台地高 10（圓台，底半徑 16、頂 9.6，從 y −2 到 10）、塔身 24，塔頂的星晶會發光 ──
const T = VISTA.tower
const TOWER_TOP = 10 + T.h
function towerFar(): Part[] {
  return [
    { g: cyl(0.6, 1, 7), c: '#8e9cb0', p: [0, 4, 0], s: [T.base, 12, T.base], k: 0.4 },
    { g: cyl(0.7, 1, 10), c: '#e8e2f2', p: [0, 10 + T.h / 2, 0], s: [2.4, T.h, 2.4], k: 0.3 },
    ...[0.4, 0.75].map((k): Part => ({ g: cyl(1, 1, 10), c: '#6f7fd0', p: [0, 10 + T.h * k, 0], s: [2.8 - k, 0.7, 2.8 - k], k: 0.3 })),
    { g: new THREE.ConeGeometry(1, 1, 10), c: '#6f7fd0', p: [0, TOWER_TOP + 2.5, 0], s: [2.2, 5, 2.2], k: 0.3 },
  ]
}
function towerNear(): Part[] {
  const rnd = mulberry32(2051)
  const parts: Part[] = [
    { g: cyl(0.6, 1, 20), c: '#8e9cb0', p: [0, 4, 0], s: [T.base, 12, T.base] },
    // 台地頂緣的石垛
    ...Array.from({ length: 14 }, (_, i): Part => {
      const a = (i / 14) * Math.PI * 2
      return { g: box(), c: '#7d8aa0', p: [Math.cos(a) * 9, 10.5, Math.sin(a) * 9], r: [0, -a, 0], s: [1.3, 1, 1.1] }
    }),
    // 山腳的落石（嵌在台地斜面裡，碰撞圓半徑 ≈ 14.9）
    ...Array.from({ length: 11 }, (_, i): Part => {
      const a = (i / 11) * Math.PI * 2 + rnd() * 0.3
      const r = 1.6 + rnd() * 1.1
      return { g: rock(), c: i % 2 ? '#9aa6b8' : '#8592a6', p: [Math.cos(a) * 14.2, r * 0.35, Math.sin(a) * 14.2], r: [rnd(), rnd() * 3, 0], s: [r, r * 0.8, r] }
    }),
    { g: cyl(0.7, 1, 16), c: '#e8e2f2', p: [0, 10 + T.h / 2, 0], s: [2.4, T.h, 2.4] },
    ...[0.4, 0.75].map((k): Part => ({ g: cyl(1, 1, 16), c: '#6f7fd0', p: [0, 10 + T.h * k, 0], s: [2.8 - k, 0.7, 2.8 - k] })),
    { g: new THREE.ConeGeometry(1, 1, 16), c: '#6f7fd0', p: [0, TOWER_TOP + 2.5, 0], s: [2.2, 5, 2.2] },
    // 塔門與窗
    { g: box(), c: '#5a4a6a', p: [0, 11.1, 2.3], s: [1.2, 2.2, 0.4] },
  ]
  for (const [y, a0] of [
    [16, 0.6],
    [21, 2.4],
    [27, 4.2],
    [31, 1.4],
  ]) {
    for (const da of [0, Math.PI]) {
      const a = a0 + da
      const rr = 2.4 * (1 - ((y - 10) / T.h) * 0.3) + 0.02
      parts.push({ g: box(), c: '#3c4470', p: [Math.sin(a) * rr, y, Math.cos(a) * rr], r: [0, a, 0], s: [0.55, 1, 0.2] })
    }
  }
  return parts
}
function TowerGem() {
  const gem = useRef<THREE.Mesh>(null!)
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#d8f2ff', fog: false }), [])
  useFrame((s) => {
    gem.current.rotation.y = s.clock.elapsedTime * 0.5
    gem.current.scale.setScalar(1.8 + Math.sin(s.clock.elapsedTime * 1.4) * 0.2)
  })
  return (
    <mesh ref={gem} material={mat} position={[T.x, TOWER_TOP + 7, T.z]}>
      <octahedronGeometry args={[1, 0]} />
    </mesh>
  )
}

// ── 古堡遺跡：壓扁的半球山丘上幾座高低不一、塔頂殘缺的圓塔與城牆（整組縮成 0.8 倍，碰撞見 data/world.ts） ──
const C = VISTA.castle
const CASTLE_TOWERS: [number, number, number, number][] = [
  [-14, 0, 22, 3.6],
  [0, -8, 30, 4.4],
  [13, 3, 17, 3.2],
  [4, 12, 24, 3.8],
]
const HILL = '#a3a07c'
function castleFar(): Part[] {
  const parts: Part[] = [{ g: ball(14, 8), c: HILL, s: [38, 16, 30], k: 0.45 }]
  CASTLE_TOWERS.forEach(([x, z, h, r], i) => {
    parts.push({ g: cyl(0.9, 1, 9), c: '#c4bba8', p: [x, 12 + h / 2, z], s: [r, h, r], k: 0.42 })
    for (let k = 0; k < 6; k++) if (k !== i % 6) parts.push({ g: box(), c: '#9a8f7e', p: [x + Math.cos(k) * r * 0.9, 12 + h + 0.8, z + Math.sin(k) * r * 0.9], s: [1.2, 1.6 + (k % 2), 1.2], k: 0.42 })
  })
  parts.push({ g: box(), c: '#c4bba8', p: [-7, 18, -4], r: [0, 0.5, 0], s: [18, 9, 2], k: 0.42 })
  parts.push({ g: box(), c: '#c4bba8', p: [8, 17, 7], r: [0, -0.8, 0], s: [14, 6, 2], k: 0.42 })
  return parts
}
function castleNear(): Part[] {
  const rnd = mulberry32(7310)
  const parts: Part[] = [{ g: new THREE.SphereGeometry(1, 30, 12, 0, Math.PI * 2, 0, Math.PI / 2), c: HILL, s: [38, 16, 30] }]
  CASTLE_TOWERS.forEach(([x, z, h, r], i) => {
    parts.push({ g: cyl(0.9, 1, 16), c: '#c4bba8', p: [x, 12 + h / 2, z], s: [r, h, r] })
    // 殘缺的塔頂：缺一角的牆垛
    for (let k = 0; k < 8; k++) {
      if (k === i % 8 || k === (i + 1) % 8) continue
      const a = (k / 8) * Math.PI * 2
      parts.push({ g: box(), c: '#9a8f7e', p: [x + Math.cos(a) * r * 0.88, 12 + h + 0.8, z + Math.sin(a) * r * 0.88], r: [0, -a, 0], s: [1.3, 1.6 + (k % 2) * 0.8, 1.1] })
    }
    // 窄窗
    for (const [fy, a] of [
      [0.45, 0.4 + i],
      [0.75, 2.6 + i],
    ]) {
      const rr = r * (1 - fy * 0.1) + 0.05
      parts.push({ g: box(), c: '#4a4238', p: [x + Math.sin(a) * rr, 12 + h * fy, z + Math.cos(a) * rr], r: [0, a, 0], s: [0.5, 1.6, 0.3] })
    }
  })
  // 城牆與牆垛、城門
  for (const [wx, wy, wz, ry, len, wh] of [
    [-7, 18, -4, 0.5, 18, 9],
    [8, 17, 7, -0.8, 14, 6],
  ]) {
    parts.push({ g: box(), c: '#c4bba8', p: [wx, wy, wz], r: [0, ry, 0], s: [len, wh, 2] })
    const n = Math.floor(len / 2.4)
    for (let k = 0; k < n; k++) {
      if (k % 3 === 2) continue
      const t = (k + 0.5) / n - 0.5
      parts.push({ g: box(), c: '#9a8f7e', p: [wx + Math.cos(ry) * t * len, wy + wh / 2 + 0.5, wz - Math.sin(ry) * t * len], r: [0, ry, 0], s: [1.2, 1, 2.2] })
    }
  }
  parts.push({ g: box(), c: '#4a4238', p: [-7 + Math.sin(0.5) * 1.05, 15.5, -4 + Math.cos(0.5) * 1.05], r: [0, 0.5, 0], s: [3, 4, 0.3] })
  // 山腳的落石（貼著山腳，不超出碰撞圈太多）
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + rnd() * 0.3
    const r = 1.2 + rnd() * 1
    parts.push({ g: rock(), c: i % 3 ? '#b5ab96' : '#9a8f7e', p: [Math.cos(a) * 38 * 0.97, r * 0.4, Math.sin(a) * 30 * 0.97], r: [rnd(), rnd() * 3, 0], s: [r, r * 0.75, r] })
  }
  return parts
}

// ── 世界巨樹：遠遠就能看到的巨大樹冠；樹幹在地面的半徑 7.7（碰撞見 data/world.ts） ──
const G = VISTA.giantTree
const CROWN: [number, number, number, number][] = [
  [0, G.h * 0.85, 0, 26],
  [16, G.h * 0.72, 6, 17],
  [-15, G.h * 0.75, -5, 18],
  [3, G.h * 0.7, -15, 16],
  [-4, G.h * 1.02, 4, 15],
]
function treeFar(): Part[] {
  return [
    { g: cyl(0.6, 1.1, 9), c: '#8a6a52', p: [0, G.h * 0.35, 0], s: [7, G.h * 0.7, 7], k: 0.4 },
    ...CROWN.map(([x, y, z, r], i): Part => ({ g: ball(12, 8), c: i % 2 ? '#64ad74' : '#4f9a6a', p: [x, y, z], s: [r, r * 0.65, r], k: 0.38 })),
  ]
}
function treeNear(): Part[] {
  const rnd = mulberry32(9127)
  const parts: Part[] = [
    { g: cyl(0.6, 1.1, 18), c: '#8a6a52', p: [0, G.h * 0.35, 0], s: [7, G.h * 0.7, 7] },
    ...CROWN.map(([x, y, z, r], i): Part => ({ g: ball(18, 12), c: i % 2 ? '#64ad74' : '#4f9a6a', p: [x, y, z], s: [r, r * 0.65, r] })),
    // 樹冠下緣多幾團小葉叢
    ...[0.6, 1.9, 3.1, 4.4, 5.5].map((a, i): Part => ({ g: ball(14, 10), c: i % 2 ? '#5aa66e' : '#478f60', p: [Math.cos(a) * 20, G.h * 0.62, Math.sin(a) * 20], s: [9, 6, 9] })),
  ]
  // 盤根：從樹幹往外伸、貼著地面的粗根
  // （Rz 把圓柱軸轉成水平、粗的一端朝樹幹；外端稍微往下埋進地裡，主角走過去只會碰到細細的根梢）
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + rnd() * 0.3
    const len = 4 + rnd() * 1.5
    const mid = 7 + len * 0.3
    parts.push({ g: cyl(1, 0.35, 8), c: '#7a5a44', p: [Math.cos(a) * mid, 0.6, Math.sin(a) * mid], r: [0, -a, Math.PI / 2 - 0.12], s: [1.1, len, 1.1] })
  }
  return parts
}
/** 巨樹下飄浮的光點（近景才有） */
function TreeGlow() {
  const ref = useRef<THREE.Mesh>(null!)
  const { geo, mat } = useMemo(() => {
    const rnd = mulberry32(441)
    const list: THREE.BufferGeometry[] = []
    for (let i = 0; i < 18; i++) {
      const a = rnd() * Math.PI * 2
      const r = 9 + rnd() * 12
      list.push(new THREE.OctahedronGeometry(0.22, 0).translate(Math.cos(a) * r, 1.2 + rnd() * 3.5, Math.sin(a) * r))
    }
    const geo = mergeGeo(list)!
    for (const g of list) g.dispose()
    return { geo, mat: new THREE.MeshBasicMaterial({ color: '#f2ffd6' }) }
  }, [])
  useFrame((s) => {
    const d = inOverworld() ? Math.hypot(runtime.player.x - G.x, runtime.player.z - G.z) : Infinity
    ref.current.visible = d < NEAR_OUT
    ref.current.position.y = Math.sin(s.clock.elapsedTime * 0.8) * 0.35
    ref.current.rotation.y = s.clock.elapsedTime * 0.03
  })
  return (
    <group position={[G.x, 0, G.z]}>
      <mesh ref={ref} geometry={geo} material={mat} visible={false} />
    </group>
  )
}

export function Vista() {
  const mountains = useMemo(buildMountains, [])
  return (
    <>
      <SkyDome />
      <mesh geometry={mountains}>
        <meshLambertMaterial vertexColors flatShading fog={false} />
      </mesh>
      <Landmark id="tower" x={T.x} z={T.z} far={towerFar} near={towerNear} />
      <TowerGem />
      <Landmark id="castle" x={C.x} z={C.z} rot={C.rot} scale={C.scale} far={castleFar} near={castleNear} />
      <Landmark id="tree" x={G.x} z={G.z} far={treeFar} near={treeNear} />
      <TreeGlow />
    </>
  )
}
