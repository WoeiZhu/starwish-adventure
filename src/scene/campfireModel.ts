import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { mulberry32 } from '../data/terrain'

type Point = [number, number, number]
const up = new THREE.Vector3(0, 1, 0)

/** 固定種子的營地，所有區域共用同一份頂點色模型。將火光烘在迎火面，省去逐盞點光源。 */
export function buildCampfire() {
  const random = mulberry32(3741)
  const parts: THREE.BufferGeometry[] = []
  const sun = new THREE.Vector3(0.45, 0.84, 0.3).normalize()
  const fire = new THREE.Vector3(0, 0.56, 0)
  const amber = new THREE.Color('#ff7625')
  const toFire = new THREE.Vector3()
  const normal = new THREE.Vector3()
  const color = new THREE.Color()
  function paint(shape: THREE.BufferGeometry, hex: string, glowing = false) {
    const geo = shape.index ? shape.toNonIndexed() : shape
    geo.deleteAttribute('uv')
    geo.computeVertexNormals()
    const pos = geo.attributes.position
    const rgb = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3)
    const base = new THREE.Color(hex)
    for (let i = 0; i < pos.count; i++) {
      normal.fromBufferAttribute(geo.attributes.normal, i)
      toFire.fromBufferAttribute(pos, i).sub(fire).negate()
      const d2 = toFire.lengthSq()
      const facing = Math.max(0, normal.dot(toFire.normalize()))
      const sky = 0.48 + 0.48 * Math.max(0, normal.dot(sun)) + 0.14 * normal.y
      const contact = THREE.MathUtils.smoothstep(pos.getY(i), 0, 0.2)
      color.copy(base)
      if (!glowing) {
        color.multiplyScalar(sky * (0.53 + 0.47 * contact))
        const warmth = (0.07 + facing) * 0.26 / (0.19 + d2)
        color.r += amber.r * warmth
        color.g += amber.g * warmth
        color.b += amber.b * warmth
      }
      rgb.setXYZ(i, color.r, color.g, color.b)
    }
    parts.push(geo.setAttribute('color', rgb))
  }
  function rod(from: Point, to: Point, r: number, tint: string, endRadius = r, sides = 8, glow = false) {
    const axis = new THREE.Vector3(...to).sub(new THREE.Vector3(...from))
    const center = new THREE.Vector3(...from).addScaledVector(axis, 0.5)
    const cylinder = new THREE.CylinderGeometry(endRadius, r, axis.length(), sides)
    cylinder.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, axis.normalize()))
    paint(cylinder.translate(center.x, center.y, center.z), tint, glow)
  }
  function stone(x: number, y: number, z: number, width: number, height: number, depth: number, yaw: number, tint: string, glow = false) {
    const piece = width > 0.2 ? new THREE.DodecahedronGeometry(1) : new THREE.IcosahedronGeometry(1)
    piece.rotateY(random()).rotateZ(random() * 0.6).scale(width, height, depth)
    paint(piece.rotateY(yaw).translate(x, y, z), tint, glow)
  }
  const tau = Math.PI * 2
  const slate = ['#786573', '#a3968b', '#87818a', '#655e65', '#b3a390']
  for (let i = 0; i < 13; i++) {
    const a = tau * (i + 0.09 * random()) / 13
    const r = 0.88 + random() * 0.07
    const h = 0.13 + random() * 0.13
    stone(Math.sin(a) * r, h * 0.5, Math.cos(a) * r, 0.24 + random() * 0.09, h, 0.18 + random() * 0.09, a, slate[i % 5])
  }
  for (let i = 0; i < 31; i++) {
    const a = random() * tau
    const r = 1.04 + random() ** 2 * 0.52
    const size = 0.025 + random() * 0.072
    stone(Math.sin(a) * r, size * 0.3, Math.cos(a) * r, size * 1.3, size * 0.72, size, a, slate[i % 5])
  }
  // 黑炭之間透出熾紅的餘燼。
  for (let i = 0; i < 55; i++) {
    const a = random() * tau
    const r = 0.7 * Math.sqrt(random())
    const size = 0.045 + random() * 0.09
    const hot = i % 3 === 0
    stone(Math.sin(a) * r, 0.076, Math.cos(a) * r, size, size * 0.63, size * 0.8, a,
      hot ? (i % 2 ? '#ff5018' : '#ffac34') : '#3a222c', true)
  }

  function log(from: Point, to: Point, r: number, burning: boolean) {
    const start = new THREE.Vector3(...from)
    const end = new THREE.Vector3(...to)
    const axis = end.clone().sub(start).normalize()
    const side = axis.clone().cross(up).normalize()
    const top = side.clone().cross(axis)
    rod(from, to, r, burning ? '#542e26' : '#77412d', r * 0.93, 10)
    // 外露的木芯、年輪和樹皮縱向裂痕。
    for (const [p, sign] of [[start, -1], [end, 1]] as const) {
      for (const [i, tint] of ['#dc9352', '#ad6331', '#ffc680', '#934d2d'].entries()) {
        const center = p.clone().addScaledVector(axis, sign * 0.002 * (i + 1))
        const endGrain = new THREE.CircleGeometry(r * [0.78, 0.59, 0.47, 0.21][i], 9)
        endGrain.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis.clone().multiplyScalar(sign)))
        paint(endGrain.translate(center.x, center.y, center.z), tint)
      }
    }
    for (let i = 0; i < 5; i++) {
      const a = i * 0.74
      const offset = side.clone().multiplyScalar(Math.cos(a) * r * 0.94).addScaledVector(top, Math.sin(a) * r * 0.94)
      const p = start.clone().lerp(end, 0.07 + random() * 0.3).add(offset)
      const q = start.clone().lerp(end, 0.65 + random() * 0.27).add(offset)
      const hot = burning && i % 2 === 1
      rod(p.toArray(), q.toArray(), r * 0.085, hot ? '#ff7c24' : '#391e21', 0.003, 4, hot)
    }
  }
  for (const s of [-1, 1]) {
    log([s * 0.23, 0.2, -0.65], [s * 0.26, 0.19, 0.67], 0.125, true)
    log([-0.65, 0.4, s * 0.23], [0.64, 0.39, s * 0.19], 0.107, true)
  }
  // 火床側邊的備柴，兩道草繩束緊。
  for (const [x, y] of [[1.16, 0.12], [1.4, 0.12], [1.28, 0.31]]) {
    log([x - 0.18, y, -1.1 - random() * 0.1], [x + 0.16, y, -0.26 + random() * 0.14], 0.118, false)
  }
  for (const z of [-0.91, -0.43]) {
    const x = 1.27 + (z + 0.67) * 0.36
    const strap = new THREE.TorusGeometry(0.216, 0.025, 5, 12).rotateY(0.36).translate(x, 0.18, z)
    paint(strap, '#efc783')
  }

  // 木架與黃銅提燈，燈罩沿用星光鎮的藍綠色。
  const brass = '#e5a444', teal = '#176068'
  rod([-1.29, 0, -0.73], [-1.32, 1.84, -0.73], 0.084, '#663728', 0.057)
  rod([-1.49, 1.63, -0.73], [-0.61, 1.76, -0.73], 0.052, '#9e5737', 0.037)
  rod([-1.31, 1.22, -0.73], [-0.96, 1.69, -0.73], 0.036, '#78402f')
  for (const y of [1.52, 1.58, 1.72, 1.78]) rod([-1.32, y, -0.73], [-1.32, y + 0.043, -0.73], 0.082, '#efc37c')
  // 木架上的藍綠燕尾旗與四芒星，從遠處也能辨認復活點。
  const banner = new THREE.Shape()
  banner.moveTo(-1.49, 1.56)
  banner.lineTo(-1.17, 1.56)
  banner.lineTo(-1.17, 0.91)
  banner.lineTo(-1.33, 1.04)
  banner.lineTo(-1.49, 0.91)
  banner.closePath()
  paint(new THREE.ExtrudeGeometry(banner, { depth: 0.025, bevelEnabled: false }).translate(0, 0, -0.635), teal)
  const star = new THREE.Shape()
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4
    const radius = i % 2 ? 0.046 : 0.119
    const x = -1.33 + radius * Math.sin(angle)
    const y = 1.29 + radius * 1.44 * Math.cos(angle)
    if (i === 0) star.moveTo(x, y)
    else star.lineTo(x, y)
  }
  star.closePath()
  paint(new THREE.ShapeGeometry(star).translate(0, 0, -0.606), '#ffe796', true)
  for (const y of [1.58, 1.47]) {
    paint(new THREE.TorusGeometry(0.063, 0.012, 5, 10).scale(0.73, 1.32, 1).translate(-0.78, y + 0.06, -0.73), brass)
  }
  function lantern(y: number, h: number, bottom: number, top: number, tint: string, glow = false) {
    rod([-0.78, y, -0.73], [-0.78, y + h, -0.73], bottom, tint, top, 6, glow)
  }
  lantern(0.85, 0.11, 0.06, 0.19, teal)
  lantern(0.96, 0.045, 0.19, 0.19, brass)
  lantern(1, 0.27, 0.143, 0.164, '#fff298', true)
  lantern(1.27, 0.04, 0.217, 0.217, brass)
  lantern(1.31, 0.13, 0.22, 0.055, teal)
  lantern(1.44, 0.054, 0.06, 0.044, brass)
  for (let i = 0; i < 6; i++) {
    const a = tau * i / 6
    rod([-0.78 + Math.sin(a) * 0.15, 0.99, -0.73 + Math.cos(a) * 0.15],
      [-0.78 + Math.sin(a) * 0.17, 1.28, -0.73 + Math.cos(a) * 0.17], 0.015, '#754432', 0.015, 5)
  }
  return mergeGeometries(parts)
}
