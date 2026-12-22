import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { mulberry32 } from '../data/terrain'

type Point = [number, number, number]
type Ring = [number, number, number, number]
const tau = Math.PI * 2
const bark = '#864b38', ridge = '#ae6845', groove = '#542e31'
const moss = '#79bb57', gold = '#ffdc75'
const radial = (a: number, r: number, y: number): Point => [r * Math.sin(a), y, r * Math.cos(a)]
const ring = (a: number, r: number, y: number, w: number): Ring => [...radial(a, r, y), w]

/** +Z 面向森林小徑。樹皮、苔根、樹冠和發光裝飾共用一個頂點色網格。 */
export function buildElderTree() {
  const rnd = mulberry32(1617)
  const parts: THREE.BufferGeometry[] = []
  const glows: number[] = [0, 1.97, 1.8, 2.32]
  const sun = new THREE.Vector3(-0.52, 0.81, 0.42).normalize()
  const normal = new THREE.Vector3(), tint = new THREE.Color()
  const gem = new THREE.Vector3(0, 1.95, 1.38)
  const point = new THREE.Vector3()
  // 將朝光面、葉底陰影和星晶反光烘進頂點，夜光部分保留原色。
  function paint(shape: THREE.BufferGeometry, color: string, glow = false, foliage = false) {
    const geo = shape.index ? shape.toNonIndexed() : shape
    geo.deleteAttribute('uv')
    geo.computeVertexNormals()
    const pos = geo.attributes.position
    const rgb = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3)
    const base = new THREE.Color(color)
    for (let i = 0; i < pos.count; i++) {
      normal.fromBufferAttribute(geo.attributes.normal, i)
      point.fromBufferAttribute(pos, i)
      const y = point.y
      const light = Math.max(0, normal.dot(sun))
      tint.copy(base)
      if (!glow) {
        const shade = foliage ? 0.5 + 0.34 * normal.y + 0.56 * light : 0.69 + 0.48 * light + 0.2 * normal.y
        tint.multiplyScalar(shade * (0.45 + 0.55 * THREE.MathUtils.smoothstep(y, 0, 0.36)))
        if (foliage) {
          tint.r += 0.1 * light * light
          tint.b += 0.034 * (1 - light)
        } else {
          const d2 = point.distanceToSquared(gem)
          const energy = Math.max(0, normal.dot(point.sub(gem).normalize().negate())) * 0.09 / (0.12 + d2)
          tint.g += energy
          tint.b += energy
        }
      }
      rgb.setXYZ(i, tint.r, tint.g, tint.b)
    }
    geo.deleteAttribute('normal')
    parts.push(geo.setAttribute('color', rgb))
  }
  // 每一圈沿中心線法面展開，保留上一圈的方向，避免彎折時扭轉。
  function limb(path: Ring[], color: string, sides = 7, fluted = false) {
    const positions: number[] = [], faces: number[] = []
    const centers = path.map(([x, y, z]) => new THREE.Vector3(x, y, z))
    const axis = new THREE.Vector3(), u = new THREE.Vector3(1, 0, 0), v = new THREE.Vector3()
    path.forEach(([, , , radius], i) => {
      axis.subVectors(centers[Math.min(i + 1, path.length - 1)], centers[Math.max(0, i - 1)]).normalize()
      if (Math.abs(axis.dot(u)) > 0.99) u.set(0, 0, 1)
      v.crossVectors(axis, u).normalize()
      u.crossVectors(v, axis).normalize()
      for (let j = 0; j < sides; j++) {
        const a = j * tau / sides + (fluted ? 0.09 * i : 0)
        const r = radius * (fluted && j % 2 ? 0.87 : 1)
        point.copy(centers[i]).addScaledVector(u, r * Math.cos(a)).addScaledVector(v, r * Math.sin(a))
        positions.push(point.x, point.y, point.z)
        if (!i) continue
        const p = (i - 1) * sides + j, q = (i - 1) * sides + (j + 1) % sides
        faces.push(p, q, p + sides, q, q + sides, p + sides)
      }
    })
    const shape = new THREE.BufferGeometry()
    shape.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    shape.setIndex(faces)
    paint(shape, color)
  }
  function tuft(p: Point, w: number, h: number, color: string, angle = 0) {
    paint(new THREE.OctahedronGeometry(1).scale(w, h, w * 0.8).rotateZ(angle).translate(...p), color, false, true)
  }
  function jewel(p: Point, r: number, color: string) {
    const crystal = new THREE.OctahedronGeometry(1).scale(r, r * 1.72, r).rotateY(0.3)
    paint(crystal.translate(...p), color, true)
  }
  limb([[0, -0.25, 0, 1.7], [0, 0.63, 0, 1.5], [0, 1.6, 0, 1.21],
    [-0.17, 3, -0.08, 1.04], [0.19, 4.34, -0.16, 0.98], [0.42, 5.7, -0.26, 0.81],
    [-0.25, 7.25, -0.33, 0.64], [-0.35, 9.54, 0, 0.3]], bark, 24, true)

  // 板根沿樹幹爬升，接近泥土時分岔並收細。低矮末端可跨越。
  for (let i = 0; i < 10; i++) {
    const a = (i + 0.5) * tau / 10 + 0.085 * rnd()
    const reach = 2.55 + 0.84 * rnd()
    const bend = i % 2 ? -0.19 : 0.19
    limb([ring(a - 0.35, 0.68, 3.82 + rnd(), 0.1), ring(a - 0.12, 1, 2.5, 0.18),
      ring(a, 1.08, 1.4, 0.32), ring(a + 0.06, 1.39, 0.59, 0.4),
      ring(a + bend, 1.91, 0.15, 0.27), ring(a + bend * 0.7, reach - 0.34, 0.035, 0.15),
      ring(a, reach, -0.11, 0.015)], i % 3 ? bark : ridge, 8)
    limb([ring(a + 0.08, 1.44, 0.45, 0.18), ring(a - bend, 2.06, 0.1, 0.16),
      ring(a - bend * 1.35, reach, -0.07, 0.02)], '#703b2d', 5)
    limb([ring(a, 1.38, 1.26, 0.014), ring(a + 0.06, 1.62, 0.89, 0.085),
      ring(a + bend, 1.98, 0.4, 0.094), ring(a + bend * 0.7, reach - 0.3, 0.2, 0.015)], moss, 5)
    limb([ring(a + 0.33, 1.38, 0.06, 0.025), ring(a + 0.29, 1.2, 1.11, 0.076),
      ring(a + 0.21, 1.03, 2.26, 0.05), ring(a + 0.1, 0.86, 3.31, 0.012)], groove, 5)
  }

  // 樹洞、扭結的木紋，與洞內具有不同亮面的菱形星晶。
  paint(new THREE.IcosahedronGeometry(1, 2).scale(0.69, 1.11, 0.23).rotateX(-0.2).translate(0, 1.95, 1.155), '#211936', true)
  for (const s of [-1, 1]) {
    limb([[0, 0.45, 1.48, 0.12], [0.62 * s, 1.18, 1.38, 0.21], [0.75 * s, 2.02, 1.13, 0.18],
      [0.54 * s, 2.7, 0.99, 0.2], [s * 0.09, 3.12, 1, 0.17], [-s * 0.33, 3.72, 0.9, 0.078],
      [-s * 0.18, 4.6, 0.69, 0.03]], ridge, 8)
    limb([[s * 0.27, 0.93, 1.54, 0.008], [s * 0.55, 1.47, 1.44, 0.044],
      [s * 0.6, 2.02, 1.27, 0.04], [s * 0.45, 2.6, 1.18, 0.047], [0, 3, 1.14, 0.015]], '#efb458', 5)
    jewel([0.48 * s, 1.89, 1.45], 0.073, gold)
  }
  const facet = ['#36c8ee', '#96ffff', '#53f5fa', '#2685bc', '#3ac7fa', '#7bfbff']
  for (let i = 0; i < 6; i++) {
    const a = i * tau / 6 - 0.52
    const p = radial(a, 0.365, 0.04), q = radial(a + tau / 6, 0.365, 0.04)
    for (const up of [true, false]) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(
        up ? [...p, ...q, 0, 0.7, 0] : [...q, ...p, 0, -0.66, 0], 3))
      paint(g.translate(...gem.toArray()), up ? facet[i] : facet[(i + 3) % 6], true)
    }
  }
  const star = new THREE.Shape()
  for (let i = 0; i < 8; i++) {
    const r = i % 2 ? 0.056 : 0.198, a = i * tau / 8
    if (!i) star.moveTo(0, r * 1.52)
    else star.lineTo(Math.sin(a) * r, Math.cos(a) * r * 1.52)
  }
  star.closePath()
  paint(new THREE.ShapeGeometry(star).translate(0, 1.99, 1.71), '#fffbd3', true)

  // 多層扁平樹冠，外圈從深青到嫩綠。每支枝椏接到葉團中心。
  function crown(x: number, y: number, z: number, r: number, color: string) {
    const g = new THREE.IcosahedronGeometry(1, 1).rotateY(rnd() * tau).rotateZ(rnd() * 0.26)
    paint(g.scale(r, r * 0.56, r * 0.91).translate(x, y, z), color, false, true)
  }
  for (let i = 0; i < 9; i++) {
    const a = (i + 0.5) * tau / 9
    const r = 2.72 + rnd() * 0.93, y = 6.05 + rnd() * 1.5
    const p = radial(a, r, y)
    limb([[0.1, 3.6 + rnd(), -0.14, 0.47], ring(a + 0.22, 1.36, y - 1.93, 0.44),
      ring(a, r - 0.43, y - 1.17, 0.26), [...p, 0.18]], i % 2 ? ridge : bark, 8)
    limb([ring(a, r - 0.54, y - 1.23, 0.19), ring(a - 0.27, r, y - 0.96, 0.11),
      ring(a - 0.34, r + 0.56, y - 0.28, 0.046)], bark, 6)
    crown(...p, 2.04, i % 2 ? '#228876' : '#227d64')
    crown(...radial(a - 0.27, r + 0.42, y - 0.16), 1.21, '#36a979')
    crown(...radial(a + 0.08, r + 0.25, y + 0.64), 1.25, '#65bc68')
    crown(...radial(a + 0.21, 1.97, y + 1.74), 2.27, i % 2 ? '#49af73' : '#35996e')
    // 樹簷的藤蔓交錯垂落，花串從紫色漸變為淺粉。
    for (let j = 0; j < 3; j++) {
      const b = a + (j - 1) * 0.17, d = r + 1.07 + rnd() * 0.25
      const bottom = y - 1.32 - 1.74 * rnd()
      limb([ring(b, d, y, 0.055), ring(b - 0.04, d, (bottom + y) / 2, 0.032),
        ring(b, d, bottom, 0.014)], '#3f8443', 4)
      for (let k = 0; k < 4; k++) {
        const s = k % 2 ? -1 : 1
        tuft(radial(b - 0.02 + s * 0.025, d, bottom + 0.16 + k * 0.27), 0.115, 0.24,
          k % 2 ? '#b2d960' : '#69c073', s * 0.59)
      }
      if (j === 1) jewel(radial(b, d, bottom - 0.13), 0.098, gold)
      else for (let k = 0; k < 4; k++) {
        const petal = new THREE.OctahedronGeometry(1).scale(0.235 - k * 0.045, 0.275, 0.2 - k * 0.037)
        paint(petal.translate(...radial(b, d, bottom - k * 0.19)), ['#8666cd', '#a57af4', '#d197ff', '#ffcbfa'][k], true)
      }
    }
  }
  crown(-0.35, 9.44, -0.07, 2.93, '#75c95e')
  crown(-1.42, 9.99, 0.42, 1.52, '#a3d969')

  // 根部的蕨葉與夜光傘菇，沿根系留出通往星晶的空隙。
  for (let i = 0; i < 19; i++) {
    const a = (i + 0.5) * tau / 19, d = 1.82 + 0.73 * rnd()
    const [x, , z] = radial(a, d, 0)
    for (let j = -2; j <= 2; j++) {
      tuft([x + j * 0.106, 0.18, z + 0.16 * rnd()], 0.113, 0.24 + rnd() * 0.34,
        j % 2 ? '#9fd457' : '#419f63', j * -0.46)
    }
    if (i % 2 || Math.cos(a) > 0.97) continue
    for (let j = 0; j < 3; j++) {
      const [px, , pz] = radial(a + (j - 1) * 0.154, d + 0.3 + j * 0.12, 0)
      const h = [0.43, 0.68, 0.28][j] * (0.76 + 0.4 * rnd()), r = h * 0.52
      const blue = (i / 2 + j) % 3 !== 0
      const cap = blue ? '#37dedf' : '#b267f0'
      glows.push(px, h + r * 0.19, pz, (blue ? 1 : -1) * (r * 4.3))
      paint(new THREE.CylinderGeometry(r * 0.15, r * 0.36, h, 6).translate(px, h / 2, pz), '#ffe9ba')
      paint(new THREE.CylinderGeometry(r, r * 0.76, 0.086, 8).translate(px, h - 0.043, pz), '#fff1c9', true)
      paint(new THREE.CylinderGeometry(0.78 * r, r, r * 0.43, 8, 1, true).translate(px, h + r * 0.215, pz), cap, true)
      paint(new THREE.CylinderGeometry(0.32 * r, 0.78 * r, r * 0.29, 8).translate(px, h + r * 0.575, pz),
        blue ? '#80ffff' : '#e3acff', true)
      for (let k = 0; k < 3; k++) {
        const t = k * tau / 3
        paint(new THREE.OctahedronGeometry(r * 0.14).translate(px + Math.sin(t) * r * 0.75,
          h + r * 0.48, pz + Math.cos(t) * r * 0.75), '#fffde2', true)
      }
    }
  }
  return { tree: mergeGeometries(parts), glows }
}
