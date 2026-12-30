import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { prepareFieldShaders } from './fieldShaders'
import { ELDER_TREE, mulberry32 } from '../data/terrain'
import { hero, unitById } from '../game/combat/state'
import { runtime } from '../game/runtime'
import { buildElderTree } from './elderTreeModel'

const { tree, glows } = buildElderTree()
const random = mulberry32(1618)
const seeds = new THREE.BufferGeometry()
const positions = Array.from({ length: 56 * 3 }, () => random())
const widths = new Array<number>(56).fill(0)
for (let i = 0; i < glows.length; i += 4) {
  positions.push(glows[i], glows[i + 1], glows[i + 2])
  widths.push(glows[i + 3])
}
seeds.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
seeds.setAttribute('width', new THREE.Float32BufferAttribute(widths, 1))
seeds.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3, 0), 6)
const vertexShader = `
  uniform float time;
  uniform float height;
  attribute float width;
  varying float halo;
  varying float light;
  varying float hue;
  void main() {
    halo = width;
    if (width != 0.0) {
      vec4 center = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * center;
      gl_PointSize = clamp(height * abs(width) / max(0.1,-center.z), 1.0, 190.0);
      light = 0.5 + 0.1 * sin(time * 1.9 + position.x);
      hue = 0.0;
      return;
    }
    float a = position.x * 6.283 + 0.14 * sin(time * 0.63 + position.z * 19.0);
    float radius = 1.52 + position.y * 2.74;
    float y = 0.52 + 4.68 * position.z + 0.21 * sin(time + a * 5.0);
    vec4 mv = modelViewMatrix * vec4(radius * cos(a), y, radius * sin(a), 1.0);
    light = 0.55 + 0.45 * sin(time * (1.7 + position.y) + 55.0 * position.x);
    hue = position.z;
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(height * (0.17 + 0.14 * light) / max(0.1,-mv.z), 3.0, 35.0);
  }
`
const fragmentShader = `
  varying float halo;
  varying float light;
  varying float hue;
  void main() {
    vec2 p = abs(gl_PointCoord - 0.5) * 2.0;
    float glow = pow(max(0.0, 1.0 - length(p)), 2.5);
    if (halo != 0.0) {
      vec3 aura = halo > 0.0 ? vec3(0.08,0.92,1.0) : vec3(0.85,0.3,1.0);
      gl_FragColor = vec4(aura, glow * light);
      return;
    }
    float core = 1.0 - smoothstep(0.06, 0.27, p.x + p.y * 0.66);
    vec3 tint = mix(vec3(1.0, 0.88, 0.24), vec3(0.26, 1.0, 0.94), step(0.72, hue));
    gl_FragColor = vec4(tint, (core + 0.66 * glow) * light);
  }
`

// 苔土和傘菇的接地陰影共用一張小貼圖，不另加動態光源。
function forestFloor() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')!
  ctx.translate(128, 128)
  ctx.scale(32, 32)
  function spot(x: number, z: number, r: number, color: string) {
    const gradient = ctx.createRadialGradient(x, z, 0, x, z, r)
    gradient.addColorStop(0, color)
    gradient.addColorStop(0.52, color + 'aa')
    gradient.addColorStop(1, color + '00')
    ctx.fillStyle = gradient
    ctx.fillRect(x - r, z - r, r * 2, r * 2)
  }
  spot(0, 0, 3.92, '#203531')
  for (let i = 4; i < glows.length; i += 4) spot(glows[i], glows[i + 2], 0.48, '#122128')
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  return map
}
const soil = forestFloor()

// 樹幹與寬樹冠分開測，站在樹前看星晶時不會觸發淡出。
function obscures(camera: THREE.Vector3, x: number, z: number) {
  const dx = camera.x - x, dz = camera.z - z
  const tx = ELDER_TREE.x - x, tz = ELDER_TREE.z - z
  const t = THREE.MathUtils.clamp((dx * tx + dz * tz) / Math.max(0.001, dx * dx + dz * dz), 0, 1)
  const y = 0.78 + (camera.y - 0.78) * t
  const r = y > 4.9 ? 4.85 : y > 3.6 ? 2.6 : 1.46
  return y < 11 && (tx - t * dx) ** 2 + (tz - t * dz) ** 2 < r * r
}

export function ElderTree() {
  const root = useRef<THREE.Group>(null!)
  const get = useThree(s => s.get)
  useEffect(() => {
    prepareFieldShaders(get(), [root.current])?.catch(() => { /* 入鏡時仍可正常編譯 */ })
  }, [get])
  const body = useRef<THREE.MeshBasicMaterial>(null!)
  const lights = useRef<THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>>(null!)
  useFrame(({ camera, clock, size, gl }, dt) => {
    const target = unitById(hero()?.targetId ?? null)
    const hidden = obscures(camera.position, runtime.player.x, runtime.player.z) ||
      (target?.alive && target.team === 'enemy' && obscures(camera.position, target.x, target.z))
    const mat = body.current
    const opacity = hidden ? 0.09 : 1
    if (mat.opacity !== opacity) {
      mat.opacity = THREE.MathUtils.damp(mat.opacity, opacity, hidden ? 18 : 8, dt)
      if (Math.abs(opacity - mat.opacity) < 0.003) mat.opacity = opacity
      if (mat.transparent !== (mat.opacity < 1)) {
        mat.transparent = mat.opacity < 1
        mat.depthWrite = !mat.transparent
        mat.needsUpdate = true
      }
    }
    const fx = lights.current
    fx.visible = !hidden && (camera.position.x - ELDER_TREE.x) ** 2 + (camera.position.z - ELDER_TREE.z) ** 2 < 32 ** 2
    if (fx.visible) {
      fx.material.uniforms.time.value = clock.elapsedTime
      fx.material.uniforms.height.value = size.height * gl.getPixelRatio()
    }
  })
  return (
    <group name="elder-tree" ref={root} position={[ELDER_TREE.x, 0, ELDER_TREE.z]} rotation-y={0.96}>
      <mesh geometry={tree} castShadow>
        <meshBasicMaterial ref={body} vertexColors />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.022}>
        <planeGeometry args={[8, 8]} />
        <meshBasicMaterial map={soil} transparent depthWrite={false} />
      </mesh>
      <points geometry={seeds} ref={lights}>
        <shaderMaterial vertexShader={vertexShader} fragmentShader={fragmentShader} transparent depthWrite={false}
          blending={THREE.AdditiveBlending} uniforms={{ time: { value: 0 }, height: { value: 540 } }} />
      </points>
    </group>
  )
}
