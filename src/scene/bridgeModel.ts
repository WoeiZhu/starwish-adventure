import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { mulberry32, type BridgeDef } from '../data/terrain'

type Point = [number, number, number]
const tau = Math.PI * 2
const ink = '#37344a', iron = '#47556b', steel = '#8295a5', brass = '#edaa42', gold = '#ffe296'
const walnut = '#653425', oak = '#a35933', honey = '#d78c49', rope = '#f5cd86'
const teal = '#146977', blue = '#2696a2', ivory = '#fff0cc'
const up = new THREE.Vector3(0, 1, 0)

// 本地座標沿 +Z 往北。橋面與水面的高差只有幾公分，地面鑲嵌限制在橋板表面。
function builder() {
  const parts: THREE.BufferGeometry[] = []
  function add(g: THREE.BufferGeometry, p: Point, color: string, gain = 1.22) {
    const geo = g.index ? g.toNonIndexed() : g
    geo.translate(...p)
    geo.deleteAttribute('uv')
    geo.computeVertexNormals()
    const c = new THREE.Color(color).multiplyScalar(gain)
    const rgb = new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3)
    for (let i = 0; i < rgb.count; i++) rgb.setXYZ(i, c.r, c.g, c.b)
    parts.push(geo.setAttribute('color', rgb))
  }
  function box(x: number, y: number, z: number, w: number, h: number, d: number, color: string, yaw = 0) {
    add(new THREE.BoxGeometry(w, h, d).rotateY(yaw), [x, y, z], color)
  }
  function beam(from: Point, to: Point, r: number, color: string, n = 6, end = r) {
    const a = new THREE.Vector3(...from), v = new THREE.Vector3(...to).sub(a)
    const mid = a.addScaledVector(v, 0.5)
    const g = new THREE.CylinderGeometry(end, r, v.length(), n)
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, v.normalize()))
    add(g, mid.toArray(), color)
  }
  function drum(x: number, y: number, z: number, low: number, high: number, h: number, color: string, n = 8, glow = false) {
    add(new THREE.CylinderGeometry(high, low, h, n, 1, false, Math.PI / n), [x, y, z], color, glow ? 3.3 : 1.22)
  }
  function star(x: number, y: number, z: number, r: number, color: string, underside = false) {
    const shape = new THREE.Shape()
    for (let i = 0; i < 16; i++) {
      const a = i * tau / 16, s = r * (i % 2 ? 0.31 : i % 4 ? 0.61 : 1)
      if (!i) shape.moveTo(0, s)
      else shape.lineTo(s * Math.sin(a), s * Math.cos(a))
    }
    shape.closePath()
    add(new THREE.ShapeGeometry(shape).rotateX(underside ? Math.PI / 2 : -Math.PI / 2), [x, y, z], color)
  }
  function lantern(x: number, y: number, z: number) {
    drum(x, y, z, 0.235, 0.2, 0.086, teal)
    drum(x, y + 0.071, z, 0.201, 0.201, 0.056, brass)
    drum(x, y + 0.267, z, 0.154, 0.185, 0.339, '#ffcc58', 6, true)
    for (let i = 0; i < 6; i++) {
      const a = i * tau / 6
      beam([x + Math.sin(a) * 0.152, y + 0.094, z + Math.cos(a) * 0.152],
        [x + Math.sin(a) * 0.19, y + 0.45, z + Math.cos(a) * 0.19], 0.017, ink, 4)
    }
    drum(x, y + 0.45, z, 0.271, 0.27, 0.051, brass)
    drum(x, y + 0.568, z, 0.29, 0.073, 0.192, teal)
    add(new THREE.OctahedronGeometry(0.078).scale(1, 1.5, 1), [x, y + 0.705, z], gold)
  }
  function plants(x: number, z: number, side: number) {
    for (let i = -3; i <= 3; i++) {
      const g = new THREE.OctahedronGeometry(1).scale(0.089, i % 2 ? 0.34 : 0.24, 0.105)
      add(g.rotateZ(i * 0.21).rotateX(side * 0.36), [x - i * 0.085, 0.192, z + side * 0.075], i % 2 ? '#90c44a' : '#368455')
    }
    for (let i = -1; i <= 1; i++) {
      add(new THREE.IcosahedronGeometry(i ? 0.082 : 0.104), [x + i * 0.144, i ? 0.34 : 0.48, z], i ? '#ffc1d6' : '#fff0b1')
    }
  }
  function finish() {
    const result = mergeGeometries(parts)
    parts.length = 0
    return result
  }
  return { add, box, beam, drum, star, lantern, plants, finish }
}

function stoneBridge(b: BridgeDef) {
  const { box, drum, star, lantern, plants, finish } = builder()
  const rand = mulberry32(1701)
  const edge = b.hw + 0.215, half = b.len / 2, width = 2 * b.hw + 0.2
  const stone = ['#dfc9aa', '#edd7b7', '#e9d2b2', '#dac1a1', '#d5bca0']
  box(0, 0.014, 0, width, 0.09, b.len, '#856d60')
  // 錯縫鋪石與邊帶
  const step = b.len / 12
  for (let j = 0; j < 12; j++) {
    const span = width / 4
    for (let i = 0; i < 4 + j % 2; i++) {
      const left = Math.max(0, i - (j % 2) / 2), right = Math.min(4, i + 1 - (j % 2) / 2)
      box(((left + right) / 2 - 2) * span, 0.063, (j - 5.5) * step, (right - left) * span - 0.024,
        0.026, step - 0.024, stone[Math.floor(rand() * stone.length)])
    }
  }
  for (const s of [-1, 1]) {
    const x = s * edge
    box(s * (b.hw - 0.13), 0.08, 0, 0.17, 0.008, b.len, '#987758')
    box(s * (b.hw - 0.13), 0.086, 0, 0.059, 0.008, b.len, gold)
    box(x, 0.114, 0, 0.414, 0.216, b.len, '#80665b')
    for (let i = -4; i <= 4; i++) {
      const z = i * 0.61, h = 0.38 + 0.13 * (1 - (i / 4) ** 2)
      box(x, 0.21 + h / 2, z, 0.31, h, 0.598, stone[(i + 5) % 5])
      box(x, h + 0.24, z, 0.42, 0.094, 0.608, '#9d785f')
      box(x, h + 0.306, z, 0.444, 0.077, 0.6, '#ffe2b4')
      if (i % 2 === 0) {
        box(x, 0.425, z, 0.337, 0.235, 0.31, '#aa805a')
        box(x, 0.425, z, 0.351, 0.167, 0.23, teal)
      }
    }
    for (const e of [-1, 1]) {
      const z = e * (half - 0.23)
      box(x, 0.12, z, 0.66, 0.24, 0.64, '#88756b')
      box(x, 0.55, z, 0.49, 0.74, 0.49, '#e7cbaa')
      box(x, 0.55, z, 0.27, 0.46, 0.51, teal)
      box(x, 0.55, z, 0.074, 0.31, 0.52, brass)
      box(x, 0.9, z, 0.545, 0.093, 0.545, brass)
      box(x, 0.996, z, 0.625, 0.14, 0.625, '#f0cf99')
      lantern(x, 1.1, z)
      plants(x + 0.36 * s, z + e * 0.2, e)
    }
  }
  // 中央羅盤的四個主尖沿橋軸排列。
  drum(0, 0.081, 0, 0.956, 0.956, 0.01, '#876750', 24)
  drum(0, 0.089, 0, 0.895, 0.895, 0.01, brass, 24)
  drum(0, 0.096, 0, 0.826, 0.826, 0.008, teal, 24)
  star(0, 0.104, 0, 0.798, gold)
  drum(0, 0.108, 0, 0.187, 0.187, 0.008, blue)
  star(0, 0.116, 0, 0.155, ivory)
  return finish()
}

function woodDeck(b: BridgeDef, kit: ReturnType<typeof builder>) {
  const { box, drum, add } = kit
  const rand = mulberry32(1702)
  const draw = b.style === 'draw', width = b.hw * 2 + 0.205
  const shades = draw ? ['#965037', '#864531', '#ab5a36', '#955338'] : [oak, '#bb713d', '#c78049', '#b96c38']
  const n = 14, step = b.len / n
  for (const s of [-1, 1]) box(s * (b.hw - 0.16), -0.057, 0, 0.22, 0.132, b.len, walnut)
  for (let i = 0; i < n; i++) {
    const z = -b.len / 2 + (i + 0.5) * step
    box(0, 0.038, z, width + rand() * 0.094, 0.08, step - 0.022, shades[Math.floor(rand() * 4)])
    box(0, 0.078, z - step * 0.43, width, 0.005, 0.023, honey)
    for (let j = 0; j < 4; j++) {
      const len = 0.27 + rand() * 0.69
      const sliver = new THREE.BufferGeometry()
      sliver.setAttribute('position', new THREE.Float32BufferAttribute(
        [-len / 2, 0, 0, -0.18 * len, 0, 0.022, len / 2, 0, 0], 3))
      add(sliver, [(rand() - 0.5) * 1.52, 0.081, z - 0.12 + 0.071 * j], j % 2 ? '#864128' : '#e19a57')
    }
    for (const s of [-1, 1]) {
      const x = s * (b.hw - 0.16)
      if (draw) box(x, 0.086, z, 0.188, 0.022, step - 0.012, iron)
      drum(x, draw ? 0.105 : 0.086, z, 0.048, 0.039, 0.02, draw ? brass : walnut, 6)
    }
  }
}

function forestBridge(b: BridgeDef) {
  const kit = builder()
  const { drum, beam, plants, add, finish } = kit
  woodDeck(b, kit)
  const span = b.len / 2 - 0.19
  for (const s of [-1, 1]) {
    const x = s * (b.hw + 0.164)
    for (const e of [-1, 0, 1]) {
      const z = e * span
      drum(x, 0.494, z, 0.146, 0.121, 1.03, walnut)
      drum(x, 1.014, z, 0.116, 0.109, 0.022, honey)
      for (const y of [0.225, 0.301, 0.76, 0.838, 0.916]) drum(x, y, z, 0.162, 0.162, 0.061, rope)
      if (e) {
        plants(x + s * 0.21, z + 0.17 * e, e)
        drum(x, 1.083, z, 0.111, 0.173, 0.143, teal)
        drum(x, 1.19, z, 0.2, 0.2, 0.072, brass)
        add(new THREE.IcosahedronGeometry(0.18, 1).scale(1, 1.25, 1), [x, 1.37, z], '#a1fff1', 2.3)
        drum(x, 1.554, z, 0.203, 0.034, 0.137, teal)
      }
    }
    for (const e of [-1, 1]) {
      // 兩段麻繩分別垂到中間立柱，短繩固定上下索距。
      const cable = (t: number, y: number): Point => [x, y - t * (1 - t) * 0.67, e * span * t]
      for (const h of [0.85, 0.397]) {
        for (let i = 0; i < 8; i++) beam(cable(i / 8, h), cable((i + 1) / 8, h), 0.039, rope, 5)
      }
      for (const t of [0.25, 0.5, 0.75]) {
        beam(cable(t, 0.4), cable(t, 0.85), 0.023, '#b57b46', 4)
        add(new THREE.IcosahedronGeometry(0.073), cable(t, 0.85), t === 0.5 ? teal : honey)
      }
      for (let i = 0; i < 6; i++) {
        const [px, py, pz] = cable(0.62 + i * 0.052, 0.85)
        const leaf = new THREE.OctahedronGeometry(1).scale(0.097, 0.2, 0.093).rotateZ(i % 2 ? 0.63 : -0.63)
        add(leaf, [px + (i % 2 ? 0.079 : -0.079), py - 0.1, pz], i % 2 ? '#7ac550' : '#419264')
        if (i % 2) add(new THREE.IcosahedronGeometry(0.075), [px, py + 0.034, pz], '#d7a4f6')
      }
    }
  }
  return finish()
}

export const pulleyY = 3.28
export const eyeDistance = 3.48
export const eyeHeight = 0.18
export const cableX = (b: BridgeDef) => b.hw + 0.122

function drawbridge(b: BridgeDef) {
  const kit = builder()
  const { box, beam, drum, star, lantern, add, finish } = kit
  const half = b.len / 2, w = b.hw
  woodDeck(b, kit)
  for (const s of [-1, 1]) {
    box(s * (w + 0.077), 0.041, 0, 0.108, 0.171, b.len, iron)
    box(s * (w + 0.077), 0.14, 0, 0.077, 0.034, b.len, brass)
    box(s * (w - 0.19), -0.09, 0, 0.22, 0.072, b.len, steel)
    box(s * cableX(b), eyeHeight, half - eyeDistance, 0.16, 0.216, 0.226, brass)
    box(0, -0.145, s * (half - 0.19), 2 * w + 0.18, 0.089, 0.266, iron)
    for (const end of [-1, 1]) {
      for (const z of [0.62, 1.51, 2.35, 2.81]) drum(s * (w - 0.19), -0.192, end * z, 0.069, 0.07, 0.04, brass)
    }
    box(0, -0.146, 0, 0.16, 0.08, b.len - 0.26, walnut, s * 0.352)
  }
  // 立起時南岸看見的是橋的背面。放下後紋章收在橋底。
  drum(0, -0.19, 0, 0.84, 0.84, 0.072, brass, 12)
  drum(0, -0.24, 0, 0.729, 0.729, 0.044, teal, 12)
  star(0, -0.27, 0, 0.65, gold, true)
  const deck = finish().translate(0, 0, -half)
  for (const s of [-1, 1]) {
    const x = s * (w + 0.402)
    box(x, 1.68, half, 0.32, 3.36, 0.356, walnut)
    box(x, 0.26, half, 0.56, 0.5, 0.61, iron)
    for (const y of [0.53, 1.04, 2.75, 3.31]) {
      box(x, y, half, 0.409, 0.154, 0.433, steel)
      box(x, y, half, 0.419, 0.067, 0.45, brass)
    }
    for (const z of [half - 0.19, half + 0.19]) {
      box(x, 1.9, z, 0.235, 1.4, 0.035, teal)
      box(x, 1.9, z, 0.067, 0.66, 0.05, gold)
    }
    beam([x, pulleyY, half], [s * (w + 0.02), pulleyY, half], 0.176, iron, 10)
    add(new THREE.TorusGeometry(0.196, 0.046, 5, 12).rotateY(Math.PI / 2), [s * cableX(b), pulleyY, half], brass)
    lantern(x, 3.716, half)
    box(x, 0.132, -half + 0.07, 0.495, 0.235, 0.58, iron)
    box(x, 0.315, -half + 0.07, 0.414, 0.14, 0.426, brass)
    box(x, 0.458, -half + 0.07, 0.348, 0.174, 0.348, teal)
  }
  box(0, 3.52, half, w * 2 + 1.4, 0.24, 0.392, walnut)
  box(0, 3.68, half, w * 2 + 1.42, 0.102, 0.45, brass)
  beam([-w - 0.45, 0.106, half], [w + 0.45, 0.106, half], 0.116, iron, 10)
  return { deck, frame: finish() }
}

export function buildBridge(b: BridgeDef) {
  if (b.style === 'draw') return drawbridge(b)
  return { frame: b.style === 'stone' ? stoneBridge(b) : forestBridge(b), deck: null }
}

/** 北岸的絞盤和南岸警示牌沿用劇情互動點，開通後跟著提示消失。 */
export function buildBridgeControls() {
  const { add, beam, box, finish } = builder()
  for (const s of [-1, 1]) {
    const x = s * 0.38
    box(x, 0.13, 0, 0.27, 0.26, 0.58, iron)
    box(x, 0.62, 0, 0.176, 0.94, 0.21, walnut)
    for (const y of [0.31, 1.053]) box(x, y, 0, 0.21, 0.093, 0.249, brass)
    beam([s * 0.32, 0.82, 0], [s * 0.244, 0.82, 0], 0.28, teal, 10)
  }
  beam([-0.5, 0.82, 0], [0.56, 0.82, 0], 0.153, oak, 10)
  for (let i = -3; i <= 3; i++) {
    add(new THREE.TorusGeometry(0.167, 0.035, 4, 10).rotateY(Math.PI / 2), [i * 0.063, 0.82, 0], rope)
  }
  add(new THREE.TorusGeometry(0.354, 0.049, 6, 16).rotateY(Math.PI / 2), [0.563, 0.82, 0], brass)
  for (let i = 0; i < 6; i++) {
    const a = i * tau / 6
    beam([0.563, 0.82, 0], [0.563, 0.82 + Math.cos(a) * 0.421, Math.sin(a) * 0.421], 0.043, iron)
  }
  beam([0.51, 0.82, 0], [0.647, 0.82, 0], 0.107, gold, 8)
  beam([0.56, 1.17, 0], [0.754, 1.17, 0], 0.055, honey)
  const lever = finish().rotateY(0.87)
  box(0, 0.56, 0, 0.148, 1.12, 0.139, walnut)
  box(0, 0.17, 0, 0.24, 0.34, 0.226, iron)
  box(0, 1.133, 0, 1.04, 0.643, 0.14, walnut)
  for (const s of [-1, 1]) {
    box(0, 1.133, 0.076 * s, 0.918, 0.534, 0.025, '#b53534')
    box(0, 1.133, 0.099 * s, 0.59, 0.119, 0.02, ivory)
    box(0, 1.133 + s * 0.32, 0, 1.1, 0.056, 0.179, honey)
  }
  return { lever, notice: finish() }
}
