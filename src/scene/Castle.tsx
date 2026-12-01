// 霧隱古堡場景：縮小過的 v002 環境模型＋程式補上的暮色氣氛。
//   - 天空、霧、火光與紫色光暈、飄浮光點都不在 GLB 裡，由這裡補上（參考 v002 的 atmosphere.json）。
//   - 原本 157 萬三角形的松林換成 InstancedMesh（位置來自 data/castleForest.json）。
//   - 光暈用加色貼片代替後製，點光源數量依畫質減少，手機才跑得動。
//   - 離開城堡時釋放環境模型（和城鎮相同的做法）。
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useLoader } from '@react-three/fiber'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import {
  BARRACKS,
  BARRACKS_URL,
  CASTLE_BOSSES,
  CASTLE_ENV_URL,
  CASTLE_EXIT,
  CASTLE_FLOOR,
  CASTLE_GATE_MATERIAL,
  CASTLE_GATE_VOLUME,
} from '../data/castle'
import FOREST from '../data/castleForest.json'
import { combat } from '../game/combat/state'
import { runtime } from '../game/runtime'
import { useGame } from '../game/store'
import { townLoadFailed } from '../game/travel'
import { inCastle, setMapLoading } from '../world/maps'
import { LoadBoundary } from './ErrorBoundary'
import { disposeScene, prepareStatic, useGateFade, withMeshopt } from './gltf'
import { handleGroundClick } from './groundClick'
import { PortalRing } from './Town'

export const CASTLE_SKY = '#4d5a86'
export const castleStats = { meshes: 0, triangles: 0 }

/** 會發光的材質：原檔的發光強度是給有色調映射的畫面用的，直接用會爆成一整塊純色 */
const EMISSIVE: Record<string, [string, string, number]> = {
  'Amber fire core': ['#d9601a', '#ff7a1f', 0.55],
  'Fire yellow tip': ['#ffb347', '#ffc24a', 0.7],
  'Lantern amber': ['#e0913a', '#ffa640', 0.6],
  'Cursed crystal light': ['#6f3fc0', '#8a45e0', 0.45],
  'Subtle purple runes': ['#5b2fa0', '#7a3fd0', 0.7],
}
function calmEmissive(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
    if (!m || Array.isArray(m) || !('emissive' in m)) return
    const e = EMISSIVE[m.name]
    if (!e) {
      m.emissiveIntensity = Math.min(m.emissiveIntensity, 1)
      return
    }
    m.color.set(e[0])
    m.emissive.set(e[1])
    m.emissiveIntensity = e[2]
  })
}

function clearCastleCache() {
  for (const url of [CASTLE_ENV_URL, BARRACKS_URL]) useLoader.clear(GLTFLoader, url)
}

function CastleModel() {
  const quality = useGame((s) => s.quality)
  const env = useLoader(GLTFLoader, CASTLE_ENV_URL, withMeshopt).scene
  const barracks = useLoader(GLTFLoader, BARRACKS_URL, withMeshopt).scene

  useLayoutEffect(() => {
    calmEmissive(env)
    const a = prepareStatic(env, quality === 'high')
    const b = prepareStatic(barracks, quality === 'high')
    Object.assign(castleStats, { meshes: a.meshes + b.meshes, triangles: a.triangles + b.triangles })
  }, [env, barracks, quality])

  // 城門擋住鏡頭時淡出（進城時鏡頭在主角身後、隔著城門）
  const gateMats = useMemo(() => {
    const out = new Set<THREE.Material>()
    env.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined
      if (m && !Array.isArray(m) && m.name === CASTLE_GATE_MATERIAL) out.add(m)
    })
    return [...out]
  }, [env])
  useGateFade(gateMats, CASTLE_GATE_VOLUME)

  useEffect(() => setMapLoading(false), [])
  // 真正離開城堡時才釋放（開發模式會先模擬一次卸載再重掛，那時還在城堡裡，不能釋放）
  useEffect(
    () => () => {
      if (inCastle()) return
      disposeScene(env)
      disposeScene(barracks)
      clearCastleCache()
    },
    [env, barracks],
  )

  return (
    <>
      <primitive object={env} position={[0, -CASTLE_FLOOR, 0]} onClick={handleGroundClick} />
      <primitive object={barracks} position={[BARRACKS.x, 0, BARRACKS.z]} onClick={handleGroundClick} />
    </>
  )
}

/** 暮色天空：地平線偏紫、往上變深藍，加一層緩慢的雲 */
function DuskSky() {
  const ref = useRef<THREE.Mesh>(null!)
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `varying vec3 vDir;
          float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
            return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
          void main(){
            vec3 d = normalize(vDir);
            float h = clamp(d.y, 0.0, 1.0);
            // 顏色直接寫 sRGB：地平線和霧同色，遠景才接得起來
            vec3 c = mix(vec3(0.302, 0.353, 0.525), vec3(0.604, 0.427, 0.659), smoothstep(0.0, 0.13, h));
            c = mix(c, vec3(0.125, 0.157, 0.361), smoothstep(0.1, 0.65, h));
            float cloud = noise(d.xz / (h + 0.25) * 2.2) * 0.6 + noise(d.xz / (h + 0.25) * 5.0) * 0.4;
            c = mix(c, vec3(0.42, 0.36, 0.62), smoothstep(0.55, 0.9, cloud) * 0.45 * smoothstep(0.02, 0.2, h));
            float star = step(0.9975, hash(floor(d.xz / (h + 0.15) * 90.0)));
            c += star * smoothstep(0.3, 0.7, h) * 0.5;
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    [],
  )
  useEffect(() => () => mat.dispose(), [mat])
  useFrame((state) => ref.current.position.copy(state.camera.position))
  return (
    <mesh ref={ref} material={mat} frustumCulled={false} renderOrder={-10}>
      <sphereGeometry args={[360, 32, 18]} />
    </mesh>
  )
}

/** 松林：一棵樹三層圓錐（48 個三角形），依原本的位置與樹高擺放 */
function Forest() {
  const quality = useGame((s) => s.quality)
  const ref = useRef<THREE.InstancedMesh>(null!)
  // 低畫質少一半
  const trees = useMemo(() => (FOREST as number[][]).filter((_, i) => quality !== 'saver' || i % 2 === 0), [quality])
  const geo = useMemo(() => {
    const layers = [
      [0.26, 0.5, 0.3],
      [0.2, 0.42, 0.55],
      [0.13, 0.36, 0.8],
    ]
    const pos: number[] = []
    const col: number[] = []
    const c = new THREE.Color()
    layers.forEach(([r, h, y], k) => {
      const g = new THREE.ConeGeometry(r, h, 8, 1, true).toNonIndexed()
      g.translate(0, y, 0)
      const p = g.getAttribute('position')
      for (let i = 0; i < p.count; i++) {
        pos.push(p.getX(i), p.getY(i), p.getZ(i))
        c.set('#1f3a4a').lerp(new THREE.Color('#4d7a84'), THREE.MathUtils.clamp((p.getY(i) - 0.05) * 0.7 + k * 0.06, 0, 1))
        col.push(c.r, c.g, c.b)
      }
      g.dispose()
    })
    const out = new THREE.BufferGeometry()
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    out.computeVertexNormals()
    return out
  }, [])
  useEffect(() => () => geo.dispose(), [geo])
  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const up = new THREE.Vector3(0, 1, 0)
    trees.forEach(([x, y, z, h], i) => {
      q.setFromAxisAngle(up, (x * 7 + z * 3) % 6.28)
      m.compose(new THREE.Vector3(x, y - CASTLE_FLOOR, z), q, new THREE.Vector3(h, h, h))
      ref.current.setMatrixAt(i, m)
    })
    ref.current.instanceMatrix.needsUpdate = true
    ref.current.computeBoundingSphere()
  }, [trees])
  return (
    <instancedMesh key={trees.length} ref={ref} args={[geo, undefined, trees.length]}>
      <meshLambertMaterial vertexColors flatShading side={THREE.DoubleSide} />
    </instancedMesh>
  )
}

const WARM = '#ff9a45'
const CURSE = '#a45cff'
/** 火盆與詛咒水晶的位置（v002 的 lights.json） */
const FIXTURES: [number, number, number, string][] = [
  [4.1, 1.5, 44, WARM],
  [-5.8, 1.5, 33.5, WARM],
  [5.8, 1.5, 33.5, WARM],
  [-9, 1.5, 17, WARM],
  [9, 1.5, 17, WARM],
  [-15, 1.5, 8, CURSE],
  [15, 1.5, 7, CURSE],
  [-11, 1.5, -9, CURSE],
  [11, 1.5, -9, CURSE],
  [-19, 1.5, 20.9, WARM],
  [-19.3, 1.5, 5.9, WARM],
  [-18.75, 1.5, -8.1, WARM],
  [19.3, 1.5, 19.9, WARM],
  [19.3, 1.5, 2.9, WARM],
  [0, 2.6, 4, CURSE],
  [0, 6, -14, CURSE],
]
/** 點光源（位置、顏色、強度、距離）：依畫質取前幾盞，最重要的排前面 */
const POINTS: [number, number, number, string, number, number][] = [
  [0, 3.2, 4, CURSE, 46, 22],
  [0, 4, 31, WARM, 40, 22],
  [0, 5, -11, CURSE, 42, 20],
  [-16, 3, 14, WARM, 26, 18],
  [16, 3, 14, WARM, 26, 18],
]

function makeHaloTexture() {
  const cv = document.createElement('canvas')
  cv.width = cv.height = 64
  const ctx = cv.getContext('2d')!
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(255,255,255,.75)')
  g.addColorStop(0.25, 'rgba(255,255,255,.25)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(cv)
}

/** 火光與詛咒光：加色光暈貼片（會閃爍）＋少量點光源 */
function Glow() {
  const quality = useGame((s) => s.quality)
  const group = useRef<THREE.Group>(null!)
  const tex = useMemo(makeHaloTexture, [])
  useEffect(() => () => tex.dispose(), [tex])
  useFrame((state) => {
    const t = state.clock.elapsedTime
    group.current.children.forEach((o, i) => {
      const mat = (o as THREE.Sprite).material
      // 火光閃得快，詛咒光慢慢呼吸
      mat.opacity = FIXTURES[i][3] === WARM ? 0.62 + Math.sin(t * 9 + i * 2.1) * 0.06 + Math.sin(t * 5.3 + i) * 0.07 : 0.55 + Math.sin(t * 1.6 + i) * 0.15
    })
  })
  const n = quality === 'high' ? POINTS.length : quality === 'mid' ? 3 : 1
  return (
    <>
      <group ref={group}>
        {FIXTURES.map(([x, y, z, color], i) => (
          <sprite key={i} position={[x, y, z]} scale={z === -14 ? 9 : i === 14 ? 7 : 3.4}>
            <spriteMaterial map={tex} color={color} transparent depthWrite={false} blending={THREE.AdditiveBlending} fog={false} />
          </sprite>
        ))}
      </group>
      {POINTS.slice(0, n).map(([x, y, z, color, power, range], i) => (
        <pointLight key={i} position={[x, y, z]} color={color} intensity={power} distance={range} decay={1.8} />
      ))}
    </>
  )
}

/** 飄浮的紫色光點：跟著主角，位置在著色器裡算，不用每幀更新陣列 */
function Motes() {
  const quality = useGame((s) => s.quality)
  const count = quality === 'saver' ? 60 : 160
  const ref = useRef<THREE.Points>(null!)
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry()
    const seed = new Float32Array(count * 3)
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random()
    g.setAttribute('position', new THREE.BufferAttribute(seed, 3))
    return g
  }, [count])
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { t: { value: 0 }, c: { value: new THREE.Vector2() } },
        vertexShader: `uniform float t; uniform vec2 c; varying float vA; varying float vK;
          void main(){
            // 以 36 m 為一格循環，主角走到哪光點就在哪
            vec2 base = position.xy * 36.0 + vec2(sin(t * 0.3 + position.z * 20.0), cos(t * 0.25 + position.x * 20.0)) * 1.2;
            vec2 p = mod(base - c + 18.0, 36.0) - 18.0 + c;
            float life = fract(position.z + t * (0.04 + position.x * 0.04));
            vec4 mv = viewMatrix * vec4(p.x, 0.2 + life * 6.0, p.y, 1.0);
            vA = sin(life * 3.14159); vK = position.y;
            gl_Position = projectionMatrix * mv;
            gl_PointSize = (40.0 + position.x * 40.0) / -mv.z;
          }`,
        fragmentShader: `varying float vA; varying float vK;
          void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d);
            gl_FragColor = vec4(mix(vec3(0.72, 0.45, 1.0), vec3(1.0, 0.68, 0.4), step(0.75, vK)), a * a * vA * 0.75); }`,
      }),
    [],
  )
  useEffect(() => () => geo.dispose(), [geo])
  useEffect(() => () => mat.dispose(), [mat])
  useFrame((_, dt) => {
    mat.uniforms.t.value += Math.min(dt, 0.05)
    mat.uniforms.c.value.set(runtime.player.x, runtime.player.z)
  })
  return <points ref={ref} geometry={geo} material={mat} frustumCulled={false} />
}

/** Boss 腳下的法陣與一道光柱：遠遠就看得出還有誰沒打倒 */
function BossMarks() {
  const groups = useRef<(THREE.Group | null)[]>([])
  useFrame((state) => {
    const t = state.clock.elapsedTime
    CASTLE_BOSSES.forEach((b, i) => {
      const g = groups.current[i]
      if (!g) return
      const u = combat.units.find((x) => x.castle === b.id && x.alive)
      g.visible = !!u
      if (!u) return
      g.position.set(u.x, 0, u.z)
      g.children[0].rotation.z = t * 0.5
      g.children[1].rotation.z = -t * 0.8
      // 交戰中把光柱收起來，不擋視線
      const beam = (g.children[2] as THREE.Mesh).material as THREE.MeshBasicMaterial
      const want = u.targetId === null ? 0.13 + Math.sin(t * 2 + i) * 0.03 : 0
      beam.opacity += (want - beam.opacity) * 0.08
    })
  })
  return (
    <>
      {CASTLE_BOSSES.map((b, i) => (
        <group key={b.id} ref={(g) => void (groups.current[i] = g)} visible={false}>
          <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[1.75, 1.95, 6]} />
            <meshBasicMaterial color={b.color} transparent opacity={0.75} depthWrite={false} blending={THREE.AdditiveBlending} />
          </mesh>
          <mesh position={[0, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[2.1, 2.2, 40]} />
            <meshBasicMaterial color={b.color} transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} />
          </mesh>
          {/* 光柱從頭頂上方開始，不蓋住 Boss */}
          <mesh position={[0, 11.5, 0]}>
            <cylinderGeometry args={[0.45, 0.25, 15, 12, 1, true]} />
            <meshBasicMaterial color={b.color} transparent opacity={0} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} fog={false} />
          </mesh>
        </group>
      ))}
    </>
  )
}

export function Castle() {
  return (
    <>
      <DuskSky />
      <LoadBoundary
        onError={() => {
          clearCastleCache()
          townLoadFailed()
        }}
      >
        <Suspense fallback={null}>
          <CastleModel />
        </Suspense>
      </LoadBoundary>
      <Forest />
      <Glow />
      <Motes />
      <BossMarks />
      <PortalRing {...CASTLE_EXIT} />
    </>
  )
}
