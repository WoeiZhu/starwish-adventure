import { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { mulberry32, type CampfireDef } from '../data/terrain'
import { storyReached } from '../game/progress'
import { buildCampfire } from './campfireModel'

// 將主焰與六道外焰做成一個立體網格。uv 存相對高度與各自的擺動相位。
function flameGeometry() {
  const positions: number[] = [], uv: number[] = [], faces: number[] = []
  const profile = [[0, 0.64], [0.16, 0.98], [0.31, 0.91], [0.5, 0.64], [0.68, 0.39], [0.86, 0.18], [1, 0.006]]
  const sides = 10
  for (const [i, height] of [1.34, 0.64, 0.92, 0.51, 0.84, 0.72, 1.02].entries()) {
    const phase = i * Math.PI / 3
    const width = i ? 0.18 : 0.325
    const start = positions.length / 3
    profile.forEach(([h, radius], layer) => {
      const offset = i ? 0.32 + h * 0.05 - h * h * 0.19 : 0
      for (let j = 0; j < sides; j++) {
        const angle = j * Math.PI * 2 / sides
        positions.push(
          Math.cos(phase) * offset + Math.cos(angle) * width * radius,
          0.095 + (height + 0.17) * h,
          Math.sin(phase) * offset + Math.sin(angle) * width * radius,
        )
        uv.push(h, i * 2.4)
        if (!layer) continue
        const a = start + (layer - 1) * sides + j
        const b = start + (layer - 1) * sides + (j + 1) % sides
        faces.push(a, a + sides, b, b, a + sides, b + sides)
      }
    })
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setIndex(faces)
  geometry.computeVertexNormals()
  return geometry
}

const flames = flameGeometry()
const flameVertex = `
  uniform float time;
  varying float heat;
  void main() {
    float h = uv.x;
    float beat = time * 6.4 + uv.y;
    float wave = beat - h * 7.5;
    vec3 p = position;
    p.y += h * (0.108 * sin(beat) + 0.052 * sin(beat * 1.63));
    p.x += h * (0.145 * sin(wave) + 0.075 * cos(time * 3.4) + 0.08 * h);
    p.z += h * (0.09 * cos(wave * 0.87) + 0.035 * sin(time * 4.5));
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float edge = 1.0 - max(0.0, dot(normalMatrix * normal, normalize(-mv.xyz)));
    heat = clamp(h * 0.91 + 0.35 * edge * edge + 0.045 * sin(wave), 0.0, 1.0);
    gl_Position = projectionMatrix * mv;
  }`
const flameFragment = `
  varying float heat;
  void main() {
    vec3 color = mix(vec3(1.0, 1.0, 0.82), vec3(1.0, 0.91, 0.18), smoothstep(0.23, 0.51, heat));
    color = mix(color, vec3(1.0, 0.46, 0.035), smoothstep(0.38, 0.73, heat));
    color = mix(color, vec3(0.99, 0.19, 0.045), smoothstep(0.7, 1.0, heat));
    gl_FragColor = vec4(color, 1.0);
  }`

// 火星用一次繪製完成；每顆有獨立的起飛時間、偏移方向與熄滅高度。
function sparkGeometry() {
  const random = mulberry32(258)
  const geometry = new THREE.BufferGeometry()
  const seeds = Float32Array.from({ length: 24 * 3 }, () => random())
  geometry.setAttribute('position', new THREE.BufferAttribute(seeds, 3))
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.5, 0), 1.9)
  return geometry
}
const sparks = sparkGeometry()
const sparkVertex = `
  uniform float time;
  varying float brightness;
  void main() {
    float age = fract(position.z + time * (0.42 + 0.49 * position.y));
    float a = 6.283 * position.x + age * 1.7;
    float r = 0.14 + 0.33 * position.y;
    vec3 p = vec3(r * cos(a) + age * (0.22 + 0.21 * sin(time * 3.0 + a)),
      0.44 + (1.0 + 1.52 * position.x) * age, r * sin(a));
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    brightness = sin(age * 3.14159);
    gl_PointSize = clamp((14.0 + 18.0 * position.y) / -mv.z, 1.0, 9.0);
    gl_Position = projectionMatrix * mv;
  }`
const sparkFragment = `
  varying float brightness;
  void main() {
    vec2 d = abs(gl_PointCoord - 0.5);
    float alpha = 1.0 - smoothstep(0.23, 0.51, d.x * 1.5 + d.y);
    gl_FragColor = vec4(1.0, 0.48 + brightness * 0.45, 0.24, brightness * alpha);
  }`

// 地面焦土、石塊接觸陰影與暖光，沿外圈平滑混入各區草地。
function fireTexture(ground: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = ground ? 256 : 64
  const ctx = canvas.getContext('2d')!
  const half = canvas.width / 2
  ctx.translate(half, half)
  ctx.scale(half, half)
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  if (ground) {
    gradient.addColorStop(0, '#ff5b19')
    gradient.addColorStop(0.21, '#942c14')
    gradient.addColorStop(0.33, '#301c24')
    gradient.addColorStop(0.44, '#493129')
    gradient.addColorStop(0.56, '#93613dd9')
    gradient.addColorStop(0.67, '#e498455c')
    gradient.addColorStop(1, '#ffbf5900')
  } else {
    gradient.addColorStop(0, '#fff3bdee')
    gradient.addColorStop(0.32, '#ff9d3a94')
    gradient.addColorStop(0.66, '#ff591a31')
    gradient.addColorStop(1, '#ff551000')
  }
  ctx.fillStyle = gradient
  ctx.fillRect(-1, -1, 2, 2)
  if (ground) {
    // 貼圖上方是世界的 -Z。木架、備柴與石圈接觸地面處需要短而柔的陰影。
    ctx.scale(1 / 2.1, 1 / 2.1)
    function shadow(x: number, z: number, width: number, depth: number, angle: number) {
      ctx.save()
      ctx.translate(x, z)
      ctx.rotate(angle)
      ctx.scale(width, depth)
      const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
      shade.addColorStop(0, '#1c101bc9')
      shade.addColorStop(0.5, '#21111b86')
      shade.addColorStop(1, '#21111b00')
      ctx.fillStyle = shade
      ctx.fillRect(-1, -1, 2, 2)
      ctx.restore()
    }
    shadow(-1.29, -0.73, 0.29, 0.19, 0)
    shadow(1.27, -0.65, 0.39, 0.78, -0.36)
    for (let i = 0; i < 13; i++) {
      const a = i * Math.PI * 2 / 13
      shadow(Math.sin(a) * 0.92, Math.cos(a) * 0.92, 0.4, 0.28, -a)
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

const hearth = buildCampfire()
const hearthMaterial = new THREE.MeshBasicMaterial({ vertexColors: true })
const ground = new THREE.PlaneGeometry(4.2, 4.2).rotateX(-Math.PI / 2)
const soil = new THREE.MeshBasicMaterial({ map: fireTexture(true), transparent: true, depthWrite: false })
const halo = fireTexture(false)
const lantern = new THREE.SpriteMaterial({ map: halo, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.7 })

export function Campfire({ site }: { site: CampfireDef }) {
  const root = useRef<THREE.Group>(null!)
  const flame = useRef<THREE.ShaderMaterial>(null!)
  const embers = useRef<THREE.ShaderMaterial>(null!)
  const bloom = useRef<THREE.SpriteMaterial>(null!)
  const details = useRef<THREE.Group>(null!)
  useFrame(({ clock, camera }) => {
    root.current.visible = storyReached(site.from)
    if (!root.current.visible) return
    const time = clock.elapsedTime + site.x * 0.13 + site.z
    flame.current.uniforms.time.value = time
    details.current.visible = camera.position.distanceToSquared(root.current.position) < 26 * 26
    if (!details.current.visible) return
    embers.current.uniforms.time.value = time
    bloom.current.opacity = 0.58 + 0.08 * Math.sin(7 * time) + 0.05 * Math.sin(13 * time)
  })
  return (
    <group ref={root} name={`campfire-${site.id}`} position={[site.x, 0, site.z]}>
      <mesh geometry={ground} material={soil} position-y={0.026} />
      <mesh geometry={hearth} material={hearthMaterial} castShadow />
      <mesh geometry={flames}>
        <shaderMaterial ref={flame} vertexShader={flameVertex} fragmentShader={flameFragment} uniforms={{ time: { value: 0 } }} />
      </mesh>
      <group ref={details}>
        <sprite position={[0, 0.76, 0]} scale={[2.65, 2.65, 1]}>
          <spriteMaterial ref={bloom} map={halo} depthWrite={false} blending={THREE.AdditiveBlending} />
        </sprite>
        <sprite position={[-0.78, 1.13, -0.73]} scale={[0.98, 0.98, 1]} material={lantern} />
        <points geometry={sparks}>
          <shaderMaterial ref={embers} vertexShader={sparkVertex} fragmentShader={sparkFragment}
            uniforms={{ time: { value: 0 } }} transparent depthWrite={false} />
        </points>
      </group>
    </group>
  )
}
