import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { mulberry32 } from '../data/terrain'

const tau = Math.PI * 2
const wood = '#87442a', dark = '#562d28', oak = '#bf733e', brass = '#ffb747'
const teal = '#197681', mint = '#47b1ab', red = '#e54c38', linen = '#fff4ce'
export const axleY = 5.72, axleZ = 1.87

/** 塔身與風帆各合併成一個網格。建模座標朝 +Z，yaw 將細節繞塔或輪軸排列。 */
export function buildWindmill() {
  const parts: THREE.BufferGeometry[] = []
  const random = mulberry32(153)
  let yaw = 0, roll = 0
  function add(g: THREE.BufferGeometry, color: string, x: number, y: number, z: number) {
    const geo = g.index ? g.toNonIndexed() : g
    geo.deleteAttribute('uv')
    geo.translate(x, y, z).rotateY(yaw).rotateZ(roll)
    geo.computeVertexNormals()
    // 塔門朝背光面，給灰泥與帆布補一點暖色反光。
    const c = new THREE.Color(color).multiplyScalar(1.42)
    const rgb = new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3)
    for (let i = 0; i < rgb.count; i++) rgb.setXYZ(i, c.r, c.g, c.b)
    parts.push(geo.setAttribute('color', rgb))
  }
  function box(x: number, y: number, z: number, w: number, h: number, d: number, color: string, angle = 0) {
    add(new THREE.BoxGeometry(w, h, d).rotateZ(angle), color, x, y, z)
  }
  function band(y: number, h: number, low: number, high: number, color: string, n = 16) {
    add(new THREE.CylinderGeometry(high, low, h, n, 1, false, -Math.PI / n), color, 0, y, 0)
  }
  function disc(x: number, y: number, z: number, r: number, depth: number, color: string) {
    add(new THREE.CylinderGeometry(r, r, depth, 12).rotateX(Math.PI / 2), color, x, y, z)
  }
  function grain(x: number, y: number, z: number, length: number, color: string) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0, 0, 0.012, length * 0.28, 0, 0.004, length, 0,
    ], 3))
    add(g, color, x, y, z)
  }
  function star(x: number, y: number, z: number, r: number, color: string) {
    const shape = new THREE.Shape()
    for (let i = 0; i < 8; i++) {
      const a = i * tau / 8, s = i % 2 ? r * 0.41 : r
      if (i === 0) shape.moveTo(0, r)
      else shape.lineTo(s * Math.sin(a), s * Math.cos(a))
    }
    shape.closePath()
    add(new THREE.ShapeGeometry(shape), color, x, y, z)
  }

  // 奶油色灰泥、交錯砌石地基與兩層木構。
  band(3, 6, 1.43, 1.02, '#fff0ce')
  band(0.29, 0.58, 1.49, 1.46, '#795447')
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 16; i++) {
      yaw = (i + row * 0.5) * tau / 16
      if (Math.cos(yaw) > 0.88) continue
      box(0, row * 0.27 + 0.135, 1.4 - row * 0.024, 0.55, 0.24, 0.22,
        ['#cf9e77', '#eec697', '#be8e70', '#ffe0ad'][Math.floor(random() * 4)])
    }
  }
  yaw = 0
  for (const [y, r] of [[0.6, 1.5], [2.34, 1.4], [4.6, 1.23], [5.95, 1.26]]) {
    band(y, 0.17, r, r, dark)
    band(y + 0.055, 0.085, r + 0.015, r + 0.015, oak)
  }
  for (let i = 0; i < 8; i++) {
    yaw = (i + 0.5) * tau / 8
    add(new THREE.BoxGeometry(0.135, 5.39, 0.12).rotateX(-0.068), wood, 0, 3.28, 1.213)
    for (const s of [-1, 1]) {
      box(s * 0.21, 4.27, 1.13, 0.095, 0.7, 0.13, wood, -s * 0.73)
      box(s * 0.19, 5.66, 1.055, 0.1, 0.68, 0.12, wood, -s * 0.65)
    }
  }
  // 上層百葉窗、底層圓窗。窗扇與窗台分開凸出。
  for (let i = 0; i < 4; i++) {
    yaw = i * tau / 4
    box(0, 3.46, 1.21, 0.64, 0.99, 0.15, dark)
    box(0, 3.47, 1.296, 0.48, 0.81, 0.04, '#ffdb78')
    box(0, 3.46, 1.33, 0.055, 0.87, 0.04, wood)
    box(0, 3.48, 1.33, 0.53, 0.059, 0.04, wood)
    for (const s of [-1, 1]) {
      box(s * 0.43, 3.46, 1.145, 0.22, 0.9, 0.13, teal)
      for (const y of [3.17, 3.45, 3.74]) box(s * 0.43, y, 1.219, 0.22, 0.05, 0.04, mint)
    }
    box(0, 2.94, 1.245, 0.95, 0.13, 0.33, oak)
    box(0, 4.01, 1.22, 0.83, 0.11, 0.28, red)
    if (i === 0) continue
    disc(0, 1.53, 1.32, 0.41, 0.23, wood)
    disc(0, 1.53, 1.45, 0.33, 0.06, brass)
    disc(0, 1.53, 1.49, 0.27, 0.05, '#346574')
    for (const s of [0, Math.PI / 2]) box(0, 1.53, 1.52, 0.565, 0.055, 0.04, linen, s)
  }
  yaw = 0
  // 拱門上緣、門板與兩條鐵鉸鏈。
  box(0, 0.74, 1.39, 1.22, 1.48, 0.26, dark)
  disc(0, 1.43, 1.39, 0.61, 0.26, dark)
  for (let i = -3; i <= 3; i++) {
    const x = i * 0.14, h = 1.41 + Math.sqrt(0.49 ** 2 - x ** 2)
    box(x, h / 2, 1.537, 0.135, h, 0.055, i % 2 ? teal : '#288c91')
    grain(x - 0.036, 0.22 + Math.abs(i) * 0.11, 1.566, 0.44, '#145764')
    grain(x + 0.03, 0.99 - Math.abs(i) * 0.074, 1.566, 0.53, mint)
  }
  for (let i = -4; i <= 4; i++) {
    const a = i * Math.PI / 9
    box(0.585 * Math.sin(a), 1.43 + 0.585 * Math.cos(a), 1.496, 0.192, 0.163, 0.155, i ? oak : brass, -a)
  }
  for (const s of [-1, 1]) {
    box(s * 0.58, 0.71, 1.48, 0.16, 1.42, 0.18, wood)
    grain(s * 0.54, 0.15, 1.572, 0.78, oak)
    grain(s * 0.61, 0.64, 1.572, 0.65, dark)
    for (const y of [0.24, 1.35]) {
      box(s * 0.58, y, 1.49, 0.18, 0.127, 0.2, dark)
      disc(s * 0.58, y, 1.603, 0.032, 0.032, brass)
    }
  }
  for (const y of [0.46, 1.08]) {
    box(-0.33, y, 1.58, 0.34, 0.082, 0.05, dark)
    disc(-0.22, y, 1.615, 0.025, 0.025, brass)
  }
  disc(0.34, 0.85, 1.6, 0.082, 0.09, brass)
  disc(0, 1.47, 1.59, 0.25, 0.06, dark)
  disc(0, 1.47, 1.63, 0.209, 0.04, brass)
  disc(0, 1.47, 1.66, 0.164, 0.03, teal)
  star(0, 1.47, 1.68, 0.153, '#fff1aa')
  box(0, 0.067, 1.62, 1.45, 0.14, 0.43, '#d4a880')
  for (let i = 0; i < 6; i++) {
    const g = new THREE.CylinderGeometry(0.32, 0.345, 0.06, 7).scale(1.41, 1, 0.77).rotateY(random() * 0.42)
    add(g, i % 2 ? '#d1aa83' : '#e7c49b', i % 2 ? -0.32 : 0.38, 0.008, 2.03 + i * 0.31)
  }

  // 門邊蜀葵和麥穗。花叢保持低矮，留出通行空間。
  for (const s of [-1, 1]) {
    for (let i = 0; i < 17; i++) {
      const a = 0.5 + random() * 1.65, r = 1.54 + random() * 0.32
      const x = s * Math.sin(a) * r, z = Math.cos(a) * r
      const h = 0.26 + random() * 0.43
      for (const k of [-1, 1]) {
        const leaf = new THREE.OctahedronGeometry(1).scale(0.1, h * 0.51, 0.105).rotateZ(k * 0.49)
        add(leaf, k > 0 ? '#629538' : '#9fbf3c', x - k * 0.104, h * 0.34, z)
      }
      if (i % 3) {
        box(x, h * 0.5, z, 0.026, h, 0.026, '#6c9236')
        for (let j = 0; j < 3; j++) {
          const k = j % 2 ? 1 : -1
          add(new THREE.OctahedronGeometry(1).scale(0.053, 0.126, 0.054).rotateZ(k * 0.4),
            j === 2 ? '#ffdc67' : '#f9a02d', x - k * 0.03, h + j * 0.076, z)
        }
      } else {
        for (let j = 0; j < 5; j++) {
          const a = j * tau / 5
          add(new THREE.IcosahedronGeometry(0.07), i % 2 ? '#ff756c' : '#fff5d0',
            x + 0.08 * Math.cos(a), h + 0.065 * Math.sin(a), z - 0.04 * Math.sin(a))
        }
        add(new THREE.IcosahedronGeometry(0.064), brass, x, h + 0.04, z + 0.054)
      }
    }
  }

  // 逐層外挑的瓦簷、塔尖銅飾與燕尾旗。
  band(6.09, 0.22, 1.35, 1.69, wood)
  band(6.2, 0.083, 1.7, 1.7, brass)
  for (let j = 0; j < 5; j++) {
    const r = 1.74 - j * 0.316
    band(6.42 + j * 0.36, 0.42, r, r - 0.409, ['#ce4336', '#ed6043', '#d74539', '#f6714d', '#e7593c'][j])
    band(6.23 + j * 0.36, 0.06, r, r, '#9b342b')
  }
  band(8.11, 0.35, 0.237, 0.059, teal, 10)
  band(8.61, 0.9, 0.033, 0.033, brass, 6)
  add(new THREE.IcosahedronGeometry(0.105), brass, 0, 9.06, 0)
  const flag = new THREE.Shape()
  flag.moveTo(0, 0)
  flag.lineTo(1.14, -0.16)
  flag.lineTo(0.84, -0.3)
  flag.lineTo(1, -0.53)
  flag.lineTo(0, -0.41)
  flag.closePath()
  add(new THREE.ExtrudeGeometry(flag, { depth: 0.03, bevelEnabled: false }), teal, 0, 8.95, 0)
  star(0.3, 8.695, 0.036, 0.155, linen)
  disc(0, axleY, 1.35, 0.21, 1, dark)
  const tower = mergeGeometries(parts)
  parts.length = 0

  // 梯形帆布略向後鼓起，深色骨架與帆尖雙色條紋在遠景仍清楚。
  for (let i = 0; i < 4; i++) {
    roll = i * Math.PI / 2
    box(0, 2.065, 0, 0.128, 4.13, 0.12, wood)
    box(-0.031, 2.095, 0.067, 0.036, 4.05, 0.02, oak)
    for (const y of [0.53, 0.68, 4.02]) box(0, y, 0, 0.165, 0.084, 0.158, brass)
    const width = (y: number) => 0.36 + 0.163 * y
    const rows = [0.91, 1.45, 2, 2.55, 3.1, 3.27, 3.72, 3.81, 4.02]
    const colors = [linen, '#fff9e3', linen, '#fff9e3', linen, teal, brass, red]
    for (let j = 0; j < rows.length - 1; j++) {
      const pos: number[] = []
      for (const y of [rows[j], rows[j + 1]]) {
        for (const f of [0, 0.5, 1]) pos.push(width(y) * f, y, f === 0.5 ? -0.124 : 0)
      }
      const cloth = new THREE.BufferGeometry()
      cloth.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      cloth.setIndex([0, 1, 3, 1, 4, 3, 1, 2, 4, 2, 5, 4])
      add(cloth, colors[j], 0, 0, 0)
    }
    for (const y of [0.91, 1.45, 2, 2.55, 3.1, 4.02]) {
      box(width(y) / 2, y, -0.034, width(y) + 0.15, 0.051, 0.066, oak)
    }
    box(width(2.465), 2.465, 0, 0.05, 3.21, 0.06, wood, -Math.atan(0.163))
    star(0.472, 3.5, -0.059, 0.172, '#ffe289')
  }
  roll = 0
  disc(0, 0, 0.06, 0.44, 0.26, dark)
  disc(0, 0, 0.21, 0.37, 0.095, brass)
  disc(0, 0, 0.273, 0.3, 0.063, teal)
  star(0, 0, 0.31, 0.272, '#fff1a4')
  return { tower, sails: mergeGeometries(parts) }
}
